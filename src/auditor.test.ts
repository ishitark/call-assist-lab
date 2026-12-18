import test from 'node:test';
import assert from 'node:assert/strict';
import { auditApiContract } from './auditor.js';

test('OpenAPI audit exercises every operation and finds no drift', async () => {
  const report = await auditApiContract();

  assert.equal(report.operationsChecked, 4);
  assert.equal(report.responsesChecked, 6);
  assert.equal(report.findings.length, 0);
});
