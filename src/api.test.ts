import test from 'node:test';
import assert from 'node:assert';
import { createServer, callsStore } from './api.js';
import http from 'node:http';

function runServer(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        resolve(address.port);
      }
    });
  });
}

test('API Health check', async () => {
  const server = createServer();
  const port = await runServer(server);

  try {
    const res = await fetch(`http://localhost:${port}/v1/health`);
    assert.strictEqual(res.status, 200);
    const data = await res.json() as any;
    assert.strictEqual(data.status, 'ok');
  } finally {
    server.close();
  }
});

test('List calls and filter by status', async () => {
  const server = createServer();
  const port = await runServer(server);

  try {
    const res = await fetch(`http://localhost:${port}/v1/calls`);
    assert.strictEqual(res.status, 200);
    const data = await res.json() as any;
    assert.ok(Array.isArray(data.calls));
    assert.strictEqual(data.calls.length, callsStore.length);

    // Test filter
    const resResolved = await fetch(`http://localhost:${port}/v1/calls?status=resolved`);
    const dataResolved = await resResolved.json() as any;
    assert.ok(dataResolved.calls.every((c: any) => c.state === 'resolved'));
  } finally {
    server.close();
  }
});

test('Get valid call summary with nextAction', async () => {
  const server = createServer();
  const port = await runServer(server);

  try {
    const res = await fetch(`http://localhost:${port}/v1/calls/call-001/summary`);
    assert.strictEqual(res.status, 200);
    const call = await res.json() as any;
    assert.strictEqual(call.callId, 'call-001');
    assert.ok(typeof call.nextAction === 'string');
  } finally {
    server.close();
  }
});

test('Get intentional contract drift fixture call-drift-01 omitting nextAction', async () => {
  const server = createServer();
  const port = await runServer(server);

  try {
    const res = await fetch(`http://localhost:${port}/v1/calls/call-drift-01/summary`);
    assert.strictEqual(res.status, 200);
    const call = await res.json() as any;
    assert.strictEqual(call.callId, 'call-drift-01');
    assert.strictEqual(call.state, 'escalated_pending');
    // Verify intentional drift: nextAction is undefined
    assert.strictEqual(call.nextAction, undefined);
  } finally {
    server.close();
  }
});

test('Create support ticket POST /v1/tickets', async () => {
  const server = createServer();
  const port = await runServer(server);

  try {
    const res = await fetch(`http://localhost:${port}/v1/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: 'cust-900',
        subject: 'Cannot login to billing portal',
        priority: 'high'
      })
    });
    assert.strictEqual(res.status, 201);
    const ticket = await res.json() as any;
    assert.ok(ticket.ticketId);
    assert.strictEqual(ticket.customerId, 'cust-900');
    assert.strictEqual(ticket.priority, 'high');
  } finally {
    server.close();
  }
});
