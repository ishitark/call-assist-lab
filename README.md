# Call Assist Lab API

Synthetic customer-support and call-center API built as a target for API Nightwatch.

## Notice

**All data in this service is synthetic and simulated.** No real customer data, employer code, credentials, or proprietary material is used.

## Architecture & API Contract

- Built using Node.js, TypeScript, and native Node `http` server (zero runtime dependencies).
- OpenAPI specification defined in `openapi.yaml`.

### Routes
1. `GET /v1/health` - Health check endpoint.
2. `GET /v1/calls` - List customer support calls.
3. `GET /v1/calls/{callId}/summary` - Get call summary and support details.
4. `POST /v1/tickets` - Create a support ticket.

### Intentional API Contract Drift Fixture

To support API Nightwatch contract auditing, an intentional contract drift fixture is seeded in `GET /v1/calls/{callId}/summary`:
- The OpenAPI specification requires `nextAction` in the summary response object (`CallSummary`).
- Call ID `call-drift-01` intentionally omits `nextAction` under its specific simulated state (`escalated_pending`).
- The contract checker (`npm run contract:check`) detects this mismatch and exits with a non-zero exit code (`1`), proving the auditor successfully flags contract drift.
- All other operations strictly conform to the OpenAPI specification. Unit tests verify both conforming calls and the fixture response.

## Development & Scripts

- Install the pinned development tools with `npm ci`.
- Copy `.env.example` to `.env` only if you want to change the local API port; no API keys are used.
- `npm run dev`: Run development server with live reload.
- `npm run build`: Compile TypeScript.
- `npm start`: Run compiled production server.
- `npm run typecheck`: Run TypeScript type checking.
- `npm test`: Run six HTTP and auditor tests using Node.js test runner.
- `npm run contract:audit`: Check all four OpenAPI operations and report findings with exit code 0.
- `npm run contract:check`: Strictly check the contract. It currently exits 1 for the intentional fixture; after Nightwatch repairs `src/api.ts`, it should exit 0.

## License

Apache-2.0
