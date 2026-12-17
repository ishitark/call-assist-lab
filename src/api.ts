import http, { IncomingMessage, ServerResponse } from 'node:http';
import yaml from 'yaml';
import { URL } from 'node:url';

export interface CallSummary {
  callId: string;
  customerId: string;
  agentId: string;
  state: 'resolved' | 'in_progress' | 'escalated_pending';
  durationSeconds: number;
  summaryText: string;
  nextAction?: string; // Intentionally omitted in call-drift-01 per contract drift fixture
}

export interface TicketRequest {
  customerId: string;
  subject: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
}

export const callsStore: CallSummary[] = [
  {
    callId: 'call-001',
    customerId: 'cust-1001',
    agentId: 'agent-42',
    state: 'resolved',
    durationSeconds: 342,
    summaryText: 'Customer inquired about billing statement charges. Verified discount applied correctly.',
    nextAction: 'Send confirmation email receipt'
  },
  {
    callId: 'call-002',
    customerId: 'cust-1002',
    agentId: 'agent-19',
    state: 'in_progress',
    durationSeconds: 180,
    summaryText: 'Assisting with password reset and multi-factor authentication token resend.',
    nextAction: 'Wait for user to verify MFA token'
  },
  {
    callId: 'call-drift-01',
    customerId: 'cust-9999',
    agentId: 'agent-07',
    state: 'escalated_pending',
    durationSeconds: 615,
    summaryText: 'Escalated complex enterprise API routing issue to Tier 3 engineering team.',
    // Intentionally omitting nextAction here to serve as the required contract drift fixture
  }
];

export const ticketsStore: Array<{ ticketId: string; customerId: string; subject: string; priority: string; status: string; createdAt: string }> = [];

export function requestHandler(req: IncomingMessage, res: ServerResponse): void {
  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const method = req.method || 'GET';

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // GET /v1/health
  if (method === 'GET' && pathname === '/v1/health') {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  // GET /v1/calls
  if (method === 'GET' && pathname === '/v1/calls') {
    const statusFilter = parsedUrl.searchParams.get('status');
    let results = callsStore;
    if (statusFilter) {
      results = callsStore.filter(c => c.state === statusFilter);
    }
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    res.end(JSON.stringify({ calls: results }));
    return;
  }

  // GET /v1/calls/{callId}/summary
  const callSummaryMatch = pathname.match(/^\/v1\/calls\/([^/]+)\/summary$/);
  if (method === 'GET' && callSummaryMatch) {
    const callId = callSummaryMatch[1];
    const call = callsStore.find(c => c.callId === callId);
    if (!call) {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Call not found' }));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    res.end(JSON.stringify(call));
    return;
  }

  // POST /v1/tickets
  if (method === 'POST' && pathname === '/v1/tickets') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        const data = JSON.parse(body) as TicketRequest;
        if (!data.customerId || !data.subject) {
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'customerId and subject are required' }));
          return;
        }
        const ticketId = `tkt-${Date.now()}`;
        const newTicket = {
          ticketId,
          customerId: data.customerId,
          subject: data.subject,
          priority: data.priority || 'medium',
          status: 'open',
          createdAt: new Date().toISOString()
        };
        ticketsStore.push(newTicket);
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 201;
        res.end(JSON.stringify(newTicket));
      } catch (err) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
      }
    });
    return;
  }

  // Not Found
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'Not found' }));
}

export function createServer() {
  return http.createServer(requestHandler);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const PORT = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 3000;
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`Call Assist API server running on port ${PORT}`);
  });
}
