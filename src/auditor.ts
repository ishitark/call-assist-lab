import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from './api.js';
import yaml from 'yaml';
import type { Server } from 'node:http';

type JsonRecord = Record<string, unknown>;
type Finding = {
  method: string;
  operationPath: string;
  requestPath: string;
  status: number;
  instance: string;
  fieldPath: string;
  kind: 'missing_required' | 'wrong_type' | 'invalid_enum' | 'unexpected_status';
  message: string;
};
type AuditReport = {
  operationsChecked: number;
  responsesChecked: number;
  findings: Finding[];
};
type ApiResponse = { status: number; body: unknown };

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

function resolveReference(document: JsonRecord, reference: string): unknown {
  if (!reference.startsWith('#/')) throw new Error('Only local OpenAPI references are supported: ' + reference);
  let current: unknown = document;
  for (const encodedPart of reference.slice(2).split('/')) {
    const part = encodedPart.replaceAll('~1', '/').replaceAll('~0', '~');
    const record = asRecord(current);
    if (!record || !(part in record)) throw new Error('OpenAPI reference could not be resolved: ' + reference);
    current = record[part];
  }
  return current;
}

function resolveSchema(document: JsonRecord, value: unknown, seen = new Set<string>()): JsonRecord {
  const schema = asRecord(value);
  if (!schema) throw new Error('OpenAPI response schema must be an object.');
  if (typeof schema.$ref !== 'string') return schema;
  if (seen.has(schema.$ref)) throw new Error('Cyclic OpenAPI schema reference: ' + schema.$ref);
  const nextSeen = new Set(seen);
  nextSeen.add(schema.$ref);
  return resolveSchema(document, resolveReference(document, schema.$ref), nextSeen);
}

function successStatus(responses: unknown): string {
  const entries = asRecord(responses);
  if (!entries) throw new Error('OpenAPI operation has no responses object.');
  const statuses = Object.keys(entries)
    .filter((status) => /^2\d\d$/.test(status))
    .sort((left, right) => Number(left) - Number(right));
  if (statuses.length === 0) throw new Error('OpenAPI operation has no documented 2xx response.');
  return statuses[0];
}

function responseSchema(document: JsonRecord, operation: JsonRecord, status: string): JsonRecord | undefined {
  const responses = asRecord(operation.responses);
  const response = responses?.[status] ?? responses?.default;
  const responseRecord = asRecord(response);
  const content = asRecord(responseRecord?.content);
  const jsonContent = asRecord(content?.['application/json']);
  return jsonContent?.schema === undefined ? undefined : resolveSchema(document, jsonContent.schema);
}

function identityFor(value: unknown, fallback: string): string {
  const record = asRecord(value);
  return typeof record?.callId === 'string'
    ? record.callId
    : typeof record?.ticketId === 'string'
      ? record.ticketId
      : fallback;
}

function validateValue(
  document: JsonRecord,
  rawSchema: unknown,
  value: unknown,
  path: string,
  instance: string,
  method: string,
  operationPath: string,
  requestPath: string,
  status: number,
  findings: Finding[],
  unique: Set<string>
): void {
  const schema = resolveSchema(document, rawSchema);
  const addFinding = (kind: Finding['kind'], fieldPath: string, message: string) => {
    const canonicalField = fieldPath.split('.').pop() ?? fieldPath;
    const key = instance + '|' + canonicalField + '|' + kind + '|' + message;
    if (unique.has(key)) return;
    unique.add(key);
    findings.push({ method, operationPath, requestPath, status, instance, fieldPath, kind, message });
  };
  const expectedType = schema.type;

  if (expectedType === 'object' || Array.isArray(schema.required) || asRecord(schema.properties)) {
    const objectValue = asRecord(value);
    if (!objectValue) {
      addFinding('wrong_type', path, 'Expected an object response value.');
      return;
    }
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const field of required) {
      if (typeof field === 'string' && !(field in objectValue)) {
        addFinding('missing_required', path + '.' + field, 'Required response field is missing.');
      }
    }
    const properties = asRecord(schema.properties);
    if (properties) {
      for (const [field, propertySchema] of Object.entries(properties)) {
        if (field in objectValue && propertySchema !== undefined) {
          validateValue(document, propertySchema, objectValue[field], path + '.' + field, identityFor(objectValue[field], instance), method, operationPath, requestPath, status, findings, unique);
        }
      }
    }
  } else if (expectedType === 'array') {
    if (!Array.isArray(value)) {
      addFinding('wrong_type', path, 'Expected an array response value.');
      return;
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => validateValue(document, schema.items, item, path + '[' + index + ']', identityFor(item, instance + '[' + index + ']'), method, operationPath, requestPath, status, findings, unique));
    }
  } else if (expectedType === 'string' && typeof value !== 'string') {
    addFinding('wrong_type', path, 'Expected a string response value.');
  } else if (expectedType === 'integer' && (typeof value !== 'number' || !Number.isInteger(value))) {
    addFinding('wrong_type', path, 'Expected an integer response value.');
  } else if (expectedType === 'number' && typeof value !== 'number') {
    addFinding('wrong_type', path, 'Expected a numeric response value.');
  } else if (expectedType === 'boolean' && typeof value !== 'boolean') {
    addFinding('wrong_type', path, 'Expected a boolean response value.');
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    addFinding('invalid_enum', path, 'Response value is not in the documented enum.');
  }
}

async function startServer(server: Server): Promise<number> {
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine the local API port.');
  return address.port;
}

async function request(baseUrl: string, method: string, path: string, body?: unknown): Promise<ApiResponse> {
  const response = await fetch(baseUrl + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  });
  const contentType = response.headers.get('content-type') ?? '';
  const responseBody = contentType.includes('application/json') ? await response.json() as unknown : undefined;
  return { status: response.status, body: responseBody };
}

function requestBodyFromSpec(operation: JsonRecord): unknown {
  const requestBody = asRecord(operation.requestBody);
  const content = asRecord(requestBody?.content);
  const jsonContent = asRecord(content?.['application/json']);
  const schema = asRecord(jsonContent?.schema);
  const example = jsonContent?.example ?? schema?.example;
  if (example === undefined) throw new Error('OpenAPI operation needs a JSON example request body.');
  return example;
}

function pathSamples(operationPath: string, callIds: string[]): string[] {
  const pathParts = operationPath.split('/');
  const variable = pathParts.find((part) => part.startsWith('{') && part.endsWith('}'));
  if (!variable) return [operationPath];
  const parameter = variable.slice(1, -1);
  const values = parameter === 'callId' ? callIds : [];
  if (values.length === 0) throw new Error('No synthetic values available for path parameter ' + parameter + ' in ' + operationPath);
  return values.map((value) => pathParts.map((part) => part === variable ? encodeURIComponent(value) : part).join('/'));
}

export async function auditApiContract(): Promise<AuditReport> {
  const openApiText = await readFile(resolve(projectRoot, 'openapi.yaml'), 'utf8');
  const document = asRecord(yaml.parse(openApiText));
  const paths = asRecord(document?.paths);
  if (!document || !paths) throw new Error('openapi.yaml must contain a paths object.');

  const server = createServer();
  const port = await startServer(server);
  const baseUrl = 'http://127.0.0.1:' + port;
  const findings: Finding[] = [];
  const unique = new Set<string>();
  let operationsChecked = 0;
  let responsesChecked = 0;
  let callIds: string[] = [];

  try {
    for (const [operationPath, rawPathItem] of Object.entries(paths)) {
      const pathItem = asRecord(rawPathItem);
      if (!pathItem) continue;
      for (const method of ['get', 'post']) {
        const operation = asRecord(pathItem[method]);
        if (!operation) continue;
        operationsChecked += 1;
        const expectedStatus = successStatus(operation.responses);
        const samples = pathSamples(operationPath, callIds);
        for (const requestPath of samples) {
          const body = method === 'post' ? requestBodyFromSpec(operation) : undefined;
          const result = await request(baseUrl, method.toUpperCase(), requestPath, body);
          responsesChecked += 1;
          if (result.status !== Number(expectedStatus)) {
            findings.push({
              method: method.toUpperCase(),
              operationPath,
              requestPath,
              status: result.status,
              instance: identityFor(result.body, requestPath),
              fieldPath: '$status',
              kind: 'unexpected_status',
              message: 'Expected documented success status ' + expectedStatus + '.'
            });
            continue;
          }

          const schema = responseSchema(document, operation, expectedStatus);
          if (schema) validateValue(document, schema, result.body, '$', identityFor(result.body, requestPath), method.toUpperCase(), operationPath, requestPath, result.status, findings, unique);

          if (operationPath === '/v1/calls' && method === 'get') {
            const responseRecord = asRecord(result.body);
            const calls = Array.isArray(responseRecord?.calls) ? responseRecord.calls : [];
            callIds = calls
              .map((call) => asRecord(call)?.callId)
              .filter((callId): callId is string => typeof callId === 'string');
          }
        }
      }
    }
  } finally {
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => error ? reject(error) : resolveClose());
      server.closeAllConnections();
    });
  }

  return { operationsChecked, responsesChecked, findings };
}

async function main(): Promise<void> {
  const strict = process.argv.includes('--strict');
  const report = await auditApiContract();
  console.log(JSON.stringify(report, null, 2));
  if (strict && report.findings.length > 0) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
