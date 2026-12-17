import test from 'node:test';
import assert from 'node:assert/strict';
import { auditApiContract } from './auditor.js';

test('OpenAPI audit exercises every operation and finds only the documented drift fixture', async () => {
  const report = await auditApiContract();

  assert.equal(report.operationsChecked, 4);
  assert.equal(report.responsesChecked, 6);
  assert.equal(report.findings.length, 1);
  assert.deepEqual(report.findings[0], {
    method: 'GET',
    operationPath: '/v1/calls',
    requestPath: '/v1/calls',
    status: 200,
    instance: 'call-drift-01',
    fieldPath: '$.calls[2].nextAction',
    kind: 'missing_required',
    message: 'Required response field is missing.'
  });
});
