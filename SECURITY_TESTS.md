# WorkPilot security tests

## Checks run locally

| Check | Result | What it covers |
| --- | --- | --- |
| `npm test` | Passed: 2 files, 18 tests | Phone/postal validation, generic database error mapping, and static assertions for route protection, session handling, tenant scoping, error handling, role grants, upload limits, migration invariants, and request handling. These source-level checks do not execute Supabase policy/trigger behavior. |
| `npm run build` | Passed | TypeScript project build and Vite production build. Rollup emitted two non-fatal warnings about removable pure-annotation comments in Zod 4. |
| `npm audit --offline --audit-level=low` | Passed: 0 vulnerabilities | Cached advisory data for the installed production and development dependency tree. A final online audit attempt could not reach `registry.npmjs.org` in this environment. |
| `git diff --check` | Passed | Whitespace/error check for changed files. |
| Vercel config JSON parse | Passed | `vercel.json` syntax only; does not verify deployed response headers. |

The static migration tests verify the presence of key protections. They do not execute SQL and are not a substitute for database/RLS tests.

## Requested security scenarios

| Scenario | Status | Evidence/next step |
| --- | --- | --- |
| Unauthenticated access to `/app` | Not integration-tested | Route code redirects to `/login`; add a browser test. |
| Customer access to another customer's booking | Not integration-tested | Public status RPC uses a status-token hash; test two unrelated links in isolated Supabase. |
| Owner access to another business | Not integration-tested | RLS and same-business finance constraints; use two isolated businesses and accounts. |
| Staff access to unassigned admin/business functions | Not integration-tested | Role checks exist; test service and RPC calls with a staff JWT. |
| Role escalation through profile update | Code-reviewed, database test pending | Profile column grants exclude `platform_role`; verify with a direct REST update test. |
| Invalid/expired auth token | Not run | Test each Edge Function and protected route in local Supabase. |
| Expired session and logout invalidation | Not run | Session storage and Supabase Auth behavior need a browser test. |
| Invalid request payloads | Static/code-reviewed | Zod schemas and bounded body reader are present; Edge runtime tests are pending. |
| SQL injection | Code-reviewed; no raw dynamic SQL found | Supabase query builder and scalar RPC parameters are used; add adversarial payload tests in isolated DB. |
| XSS | Static scan found no `dangerouslySetInnerHTML`/`innerHTML` sink | React renders user content as text; add browser payload tests before release. |
| Booking rate limit | Not database-tested | The Edge Function invokes the service-only limiter; send 9 requests from one test IP/key in local Supabase. |
| Duplicate/concurrent booking | Not database-tested | Migration has an advisory-lock overlap trigger; test simultaneous overlapping inserts and same idempotency key. |
| Unauthorized invoice payment change | Static migration test passed; DB test pending | Test table grants and trigger using an authenticated manager JWT; verify paid totals only change from payments. |
| Sensitive error leakage | Partially verified | Generic error mapper is unit-tested; inspect Edge responses with forced RPC errors after deployment. |
| Insecure file access/upload | Code-reviewed; runtime test pending | Test MIME/signature mismatch, oversize bodies, private bucket access, and signed URL expiry in local Supabase. |

## Not run and why

- No production API/IDOR probes were made because the request restricts intrusive production testing and explicitly directs repository inspection where backend access is unavailable.
- The Supabase migration was not applied: no Supabase CLI, `psql`, Docker, local Supabase database, or authorized project connection was available in this workspace.
- Edge Functions were not type-checked or invoked because Deno/Supabase CLI is unavailable here.
- No deployed browser test was run, so CSP compatibility, real CORS preflight, Auth configuration, and service-role behavior remain pending.
- No third-party payment webhook test applies; the repository has no payment-provider webhook integration.

## Required isolated integration gate

Before production release, apply the migration to a backed-up staging database, run the tenant/RLS and finance preflight queries in `SECURE_DEPLOYMENT.md`, then test with at least two business owners and one staff account. Include direct REST/RPC attempts with altered IDs and direct invoice writes, concurrent booking requests, oversized/mismatched uploads, and expired/invalid tokens. Do not use real customer or production records as test data.

