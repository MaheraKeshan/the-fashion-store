# The Fashion Store — Frontend & Backend Security Test Plan

| Document field | Value |
|---|---|
| Project | The Fashion Store — MERN ecommerce application |
| Document type | Application security test plan |
| Version | 1.0 |
| Prepared | 11 December 2026 |
| Lifecycle status | **Development-stage plan — not a production security sign-off** |
| Scope | React storefront, Express API, MongoDB, Redis, authentication, administration, orders, inventory and PayHere integration |
| Intended audience | Project owner, developers, reviewers and future security testers |

> **Development-stage notice:** The Fashion Store is still under active development. This plan is intended to guide security checks while features are being built and tested. It does not claim that every test has been implemented or passed, and it is not a penetration-test report, compliance certification, or approval to launch. Execute tests only against local, disposable, or explicitly authorized staging environments. Do not run destructive tests against production data or live payment services.

---

## 1. Purpose

This document defines a practical security testing approach for The Fashion Store. It identifies the security properties the application should maintain, the tests needed to verify them, the test environments and tools to use, and the conditions for accepting changes.

The plan is deliberately incremental. Security checks should be introduced alongside feature development rather than deferred until the application is complete. Higher-risk flows — authentication, customer data, administrator access, pricing, stock, order creation and payment notifications — receive the highest priority.

### 1.1 Objectives

The security test programme aims to verify that:

1. Customers can access only their own private account and order information.
2. Customer accounts cannot perform administrator operations.
3. Browser input and product content cannot execute untrusted script in the storefront.
4. API validation rejects malformed, unexpected or malicious input.
5. Prices, delivery charges, stock, order totals and payment status are controlled by the backend.
6. Session cookies, CSRF controls, CORS policy and logout behavior are correctly enforced.
7. Payment notifications are authentic, correctly matched to an order, validated and safe to replay.
8. Rate limits and transaction controls protect sensitive operations against abuse and race conditions.
9. MongoDB, Redis, application logs, environment variables and backups do not expose secrets or customer data unnecessarily.
10. Dependency and source-code security checks run repeatedly during development and CI.

### 1.2 Non-objectives at this stage

This plan does not currently authorize or require:

- Attacking public systems, third-party infrastructure or payment-provider infrastructure.
- Testing PayHere live payments or using real payment credentials in automated tests.
- Load or denial-of-service testing against shared services or production endpoints.
- Destructive database tests against Atlas databases containing real project or customer data.
- Claiming PCI DSS, ISO 27001, SOC 2, GDPR or other compliance based only on these tests.
- Treating an automated scanner result as proof that the application is secure.

A separate, authorized staging assessment should be planned before production deployment.

---

## 2. Application scope and architecture

The current project is a modular monolith in an npm-workspaces repository.

| Component | Current role | Security concerns |
|---|---|---|
| `apps/web` | React customer storefront and developing admin interface | XSS, unsafe redirects, client-side access assumptions, browser storage, error disclosure and API request handling |
| `apps/api` | Express REST API, versioned under `/api/v1` | Authentication, authorization, input validation, CSRF, CORS, rate limiting, business logic and error handling |
| MongoDB / Mongoose | Products, variants, customers, sessions, carts, orders and settings | Data isolation, injection, schema validation, index integrity, transaction integrity and access controls |
| Redis | Shared rate-limit and related runtime state | Network exposure, authentication, access restrictions, key isolation and availability |
| PayHere | Optional hosted checkout and payment notification integration | Signature validation, order matching, amount/currency verification, replay handling and secret protection |
| Password-reset webhook | External delivery integration configured by the backend | Secret handling, request validation, URL safety, data minimization and failure handling |
| GitHub Actions | CI checks for backend and frontend | Dependency risk, secret leakage, workflow permissions and consistent test execution |

### 2.1 Existing project behaviors to preserve and verify

The following behaviors are part of the current project design and should be covered by regression tests. Their presence in this list is not a statement that every related security scenario has been fully assessed.

- Customer accounts use HTTP-only session cookies and CSRF protection.
- Passwords are stored using salted scrypt hashes, not plaintext.
- Customer profile, delivery-address, saved-cart, wishlist and order-history operations are authenticated.
- Administrator access is private and uses a session cookie and CSRF protection for mutating requests.
- The initial administrator is bootstrapped through private environment settings and a CLI command; public administrator registration is not available.
- The browser persists guest cart and wishlist state, while the server remains authoritative for prices, stock, quotes and orders.
- Order creation recalculates prices and delivery charges server-side and uses MongoDB transactions and idempotency controls.
- Order cancellation restores stock and records the related business/audit changes transactionally.
- PayHere notification handling validates the merchant, signature, amount, currency and matching order, and supports idempotent payment transitions.
- Catalog import `--apply` uses a MongoDB transaction; dry-run mode must not connect to or modify MongoDB.
- Redis-backed rate limiting is used for shared rate-limit behavior where configured.

When implementation details change, update this section and the relevant test cases rather than assuming that an old test still covers the changed code.

### 2.2 Out-of-scope or conditional features

Some controls depend on features that may be introduced later. Add tests only when the related feature exists:

- Product image upload and media-processing security.
- File attachment upload/download security.
- Social login, OAuth or federated identity.
- Multi-role administrator permissions beyond the current administrator role.
- Public APIs, mobile applications or partner integrations.
- Production CDN, WAF, cloud storage or deployment infrastructure controls.

---

## 3. Security principles and requirements

The implementation and tests should follow these principles:

1. **Deny by default:** private API operations require explicit authentication and authorization.
2. **Server-side enforcement:** frontend route guards and hidden buttons are usability controls, not authorization boundaries.
3. **Least privilege:** database, Redis, CI and runtime credentials should have only the permissions required.
4. **Validate at boundaries:** validate request bodies, query parameters, path parameters, webhook payloads and imported files.
5. **Allow-list input:** accept documented fields and values; reject unexpected fields where strict schemas are used.
6. **Encode output:** untrusted text must remain data, not executable markup or script.
7. **Never trust client totals:** product prices, stock, delivery fees, payment state, roles and ownership must be established by the backend.
8. **Protect secrets:** never commit `.env` files, credentials, tokens, session secrets or real payment details.
9. **Fail safely:** errors must not reveal stack traces, credentials, internal paths or database details to clients.
10. **Test negative cases:** verify that unauthorized and malformed requests fail without changing data.
11. **Use transactions for related state:** operations that must succeed together must commit together or roll back together.
12. **Retest after change:** security regression tests should run when relevant application code or dependencies change.

---

## 4. Threat model

### 4.1 Assets to protect

| Asset | Examples | Impact if compromised |
|---|---|---|
| Customer identity | Email, password hash, profile, mobile number, delivery address | Account takeover, privacy breach and fraud |
| Customer sessions | Session cookies, session records, CSRF tokens | Unauthorized account access |
| Administrator access | Admin session and bootstrap credentials | Store-wide administrative compromise |
| Orders | Order details, contact/address snapshots, status and history | Privacy breach, fraud and business disruption |
| Inventory | Product variants, prices and stock quantities | Financial loss and incorrect availability |
| Payment state | PayHere references, paid/chargeback state | Incorrect fulfilment and financial loss |
| Store settings | Delivery charges, coverage and confirmation state | Incorrect checkout calculations |
| Application secrets | MongoDB, Redis, PayHere, session and webhook secrets | System compromise and unauthorized access |
| Audit and operational data | Security events, request IDs and logs | Loss of accountability or accidental data leakage |
| Catalog data | Categories, collections, products and SKUs | Corruption, duplicate ownership or inconsistent catalog state |

### 4.2 Threat actors and misuse cases

- A guest attempts to access customer or administrator resources.
- Customer A changes identifiers to access Customer B's data (IDOR/BOLA).
- A customer edits browser storage or an API request to change a price, stock quantity, role, payment state or delivery fee.
- An attacker submits script, HTML, NoSQL operators or malformed values through public inputs.
- An attacker replays or forges a payment notification.
- A user repeatedly submits login, password-reset, tracking or checkout requests to abuse the service.
- A compromised dependency or CI workflow attempts to expose secrets or modify build output.
- A developer accidentally commits credentials or logs sensitive information.
- A catalog import fails halfway through and leaves partial data behind.

### 4.3 Trust boundaries

Security tests should explicitly examine transitions across:

1. Browser to API.
2. Guest to authenticated customer.
3. Customer to administrator-only operation.
4. One customer account to another customer's records.
5. API to MongoDB and Redis.
6. PayHere to the payment notification endpoint.
7. API to the password-reset delivery webhook.
8. Source repository to GitHub Actions and dependency registries.

---

## 5. Test environments and safety rules

### 5.1 Environment policy

| Environment | Permitted testing | Restrictions |
|---|---|---|
| Local development | Unit tests, component tests, API tests, security regression tests and local manual checks | Use synthetic accounts and disposable test data. |
| Automated integration test environment | MongoDB replica-set test instance, mocked/stubbed external calls and isolated Redis | Tests must clean up their own data and must not connect to Atlas or production. |
| Dedicated staging (when available) | Authenticated dynamic scans, manual security testing and end-to-end tests | Written authorization, synthetic data, known test accounts and rollback plan required. |
| Production | Routine monitoring and explicitly approved non-destructive checks only | No destructive tests, fuzzing, brute force, load tests or payment manipulation without a separate authorization and plan. |

### 5.2 Mandatory safety rules

- Use synthetic email addresses, names, addresses, phone numbers and order data.
- Use a dedicated test database or an in-memory replica set for transaction tests.
- Do not paste `.env` contents, merchant secrets, session cookies, passwords or real payment data into issues, chat, screenshots or test reports.
- Do not disable authentication, CSRF, validation or rate limiting simply to make a test pass.
- Do not add a non-transactional fallback when a transaction is unsupported. A transactional operation must fail safely.
- Do not run catalog imports with `--apply` against real project data as a security test.
- Use PayHere sandbox and mock notification payloads. Never switch to live mode for testing.
- Stop a test if it unexpectedly changes non-test data, triggers a real notification/payment, or reaches an environment outside the authorized scope.
- Record the environment, commit SHA, test account identifiers (synthetic only), command, result and cleanup performed.

### 5.3 Test accounts and fixtures

Prepare reusable fixtures in the automated test environment:

| Fixture | Purpose |
|---|---|
| Guest | Verify public access boundaries |
| Customer A | Verify ownership of account A's data |
| Customer B | Verify cross-customer isolation from A |
| Administrator | Verify privileged operations and admin-only routes |
| Active product with in-stock variant | Normal catalog/cart/checkout tests |
| Active product with zero-stock variant | Availability and checkout rejection tests |
| Inactive product or variant | Visibility and purchase restriction tests |
| Product with two variants | Variant ID and SKU manipulation tests |
| Pending unpaid COD order | Order status and cancellation rules |
| Delivered unpaid COD order | Cash collection transition tests |
| PayHere sandbox order | Notification validation and replay tests |

Fixture passwords must be test-only and must never be reused in any real account.

---

## 6. Frontend security test plan

Frontend tests should verify the behavior visible to users and browser-side controls. They must not be treated as a replacement for backend authorization tests.

| ID | Priority | Area | Test scenario | Expected result | Suggested method |
|---|---|---|---|---|---|
| FE-01 | High | XSS | Render search text containing HTML/script-like input. | Input is rendered as text or safely rejected; no script executes. | Vitest + Testing Library |
| FE-02 | High | XSS | Render product name, description, tag or brand containing HTML-like input. | No executable markup is created from untrusted text. | Component test |
| FE-03 | High | Unsafe HTML | Review any use of `dangerouslySetInnerHTML`. | No untrusted content reaches unsafe HTML rendering without a reviewed sanitizer and tests. | Code review + test |
| FE-04 | High | Authentication UI | Open account pages while signed out. | Private information is not rendered; sign-in flow is shown. | Component test + browser test |
| FE-05 | High | Admin UI | Open admin screens without an admin session. | UI does not expose private admin content; API authorization remains independently enforced. | Browser test |
| FE-06 | High | Storage | Inspect localStorage/sessionStorage after sign-in and during account use. | Passwords, session IDs, access tokens and CSRF secrets are not stored there. | Browser test/manual inspection |
| FE-07 | High | Logout | Sign out, refresh and use browser back navigation. | Protected account data is not available from the active UI; API requests are unauthorized after revocation. | Browser test + API test |
| FE-08 | High | Account switching | Sign out as Customer A and sign in as Customer B. | A's account, order, cart or wishlist data is not displayed as B's data. | Browser test |
| FE-09 | High | Cart manipulation | Edit guest cart storage with invalid variant IDs, negative/huge quantities or duplicates. | UI handles invalid state safely; API rejects or normalizes according to its contract and recalculates authoritative values. | Unit + integration test |
| FE-10 | High | Price integrity | Change displayed price in browser state or intercepted request. | The UI displays the server quote; client-supplied price is never authoritative. | Browser + API test |
| FE-11 | Medium | Error handling | Force API errors, timeouts and malformed response data. | No stack traces, secrets, database details or internal paths are shown. | Component test |
| FE-12 | Medium | Navigation | Supply untrusted redirect/return URL values where supported. | Only approved relative or allow-listed destinations are accepted. | Unit + browser test |
| FE-13 | Medium | URL handling | Render externally supplied links or product image URLs. | Unsafe schemes such as `javascript:` are rejected; links use safe navigation behavior. | Unit test + code review |
| FE-14 | Medium | API response validation | Return malformed/unexpected API response data. | Zod/client validation prevents unsafe or misleading state; application fails safely. | Unit test |
| FE-15 | Medium | Caching | Navigate between customer accounts and inspect cached query data. | Private data is cleared or isolated on logout/account change. | Integration/browser test |
| FE-16 | Medium | Accessibility/security UX | Check security errors and confirmation prompts. | Failures are understandable without exposing sensitive details; destructive actions require intentional user action. | Manual test |

### 6.1 Frontend example payloads

Use harmless proof strings in local testing. Confirm that they remain visible as text and do not execute:

```html
<script>alert('test')</script>
```

```html
<img src=x onerror=alert('test')>
```

The expected result is no script execution, no event-handler execution and no unexpected DOM injection. Do not rely only on an alert dialog; inspect the rendered DOM and test that the payload is not interpreted as executable markup.

### 6.2 Browser security review

When the application is available through a browser, inspect:

- Cookies and their `HttpOnly`, `Secure`, `SameSite`, `Path` and lifetime attributes.
- Whether any authentication token or password appears in web storage, URLs, console output or network logs.
- Whether private React Query/cache state survives logout or account switching.
- Whether error messages include backend internals.
- Whether external navigation destinations are allow-listed.
- Whether HTTPS is used in staging and production configurations.

---

## 7. Backend security test plan

Backend tests should call the API directly, bypassing frontend restrictions. Prefer integration tests with real application middleware and an isolated MongoDB replica set for authorization, transaction and business-logic checks.

### 7.1 Authentication and session management

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-AUTH-01 | High | Register with invalid email or malformed values. | Validation rejects the request; no account is created. |
| BE-AUTH-02 | High | Register with a password below the configured security length. | Registration is rejected. |
| BE-AUTH-03 | High | Include extra fields such as `role`, `isAdmin`, `passwordHash` or session fields. | Strict validation rejects the request or server ignores protected fields; privilege cannot be assigned. |
| BE-AUTH-04 | High | Sign in with incorrect credentials. | Authentication fails without revealing whether a specific account exists beyond the intended policy. |
| BE-AUTH-05 | High | Reuse a revoked or expired session. | Protected endpoint returns unauthorized. |
| BE-AUTH-06 | High | Sign out and reuse the former session cookie. | Session is no longer accepted. |
| BE-AUTH-07 | High | Change password and reuse another previously active session. | Other sessions are revoked according to current account policy. |
| BE-AUTH-08 | High | Request a password reset for a nonexistent and existing account. | Responses do not disclose account existence. |
| BE-AUTH-09 | High | Reuse an expired or consumed reset token. | Reset is rejected and password is unchanged. |
| BE-AUTH-10 | High | Submit malformed reset tokens repeatedly. | Requests are validated and subject to appropriate rate limits. |
| BE-AUTH-11 | Medium | Inspect stored password and session records. | Passwords are hashed with the configured scrypt process; raw session tokens/secrets are not stored or exposed unnecessarily. |
| BE-AUTH-12 | Medium | Inspect login and reset error responses. | No password, hash, token, stack trace or internal configuration is disclosed. |

### 7.2 Authorization, ownership and IDOR/BOLA

This is a top-priority test group. Use Customer A, Customer B and an administrator fixture. Send requests directly to the API; do not rely on React route guards.

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-AUTHZ-01 | Critical | Customer A requests Customer B's order history. | Access denied; no B data returned. |
| BE-AUTHZ-02 | Critical | Customer A attempts to access or mutate B's order by changing an order identifier. | Access denied or not found; no data changes. |
| BE-AUTHZ-03 | Critical | Customer A changes a customer ID in a request body/path to B's ID. | Server derives ownership from the authenticated session; the request cannot act as B. |
| BE-AUTHZ-04 | High | Customer A attempts to read or change B's saved cart. | Access denied; B's cart remains unchanged. |
| BE-AUTHZ-05 | High | Customer A attempts to read or change B's wishlist. | Access denied; B's wishlist remains unchanged. |
| BE-AUTHZ-06 | Critical | Customer requests administrator-only endpoints. | Request returns unauthorized/forbidden; no privileged operation occurs. |
| BE-AUTHZ-07 | Critical | Guest requests a private customer or admin endpoint. | Request is rejected. |
| BE-AUTHZ-08 | Critical | Customer submits `role: "admin"`, `isAdmin: true` or equivalent privileged field. | No privilege escalation; request is rejected or protected fields are ignored. |
| BE-AUTHZ-09 | High | Admin A attempts to access an endpoint with an invalid/revoked admin session. | Request is rejected. |
| BE-AUTHZ-10 | High | A customer attempts to change another user's profile or delivery address. | Request is rejected; other user's record remains unchanged. |
| BE-AUTHZ-11 | High | An authenticated user accesses an order using a valid-looking but unowned order number. | No private order details are returned. |
| BE-AUTHZ-12 | High | A user attempts to mark a COD order paid or change payment state directly. | Request is rejected unless the authorized server-side business flow permits it. |

**Pass rule:** No test should be considered passed merely because the frontend hides a link. The API response and database state must prove that access was denied.

### 7.3 Input validation, NoSQL injection and mass assignment

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-INJ-01 | High | Submit MongoDB operator-like objects (for example, `{ "$gt": "" }`) where a string or ID is expected. | Request is rejected by schema validation; untrusted object is not used as a query operator. |
| BE-INJ-02 | High | Supply an object/array where a scalar string or number is expected. | Request is rejected. |
| BE-INJ-03 | Medium | Supply invalid or malformed ObjectIds. | Safe validation error; no unhandled exception. |
| BE-INJ-04 | High | Add unknown fields to strict Zod request schemas. | Request is rejected or ignored only where explicitly documented. |
| BE-INJ-05 | Critical | Attempt mass assignment of price, stock, payment status, role, ownership or order totals. | Protected values are calculated or assigned only by trusted backend logic. |
| BE-INJ-06 | Medium | Submit excessively long strings or arrays. | Input limits are enforced; service remains responsive. |
| BE-INJ-07 | Medium | Submit invalid pagination, sorting, price-range or filter values. | Request is rejected with a controlled client error. |
| BE-INJ-08 | High | Submit invalid URL schemes in product image/link data. | Unsafe schemes are rejected by validation or safe URL policy. |
| BE-INJ-09 | Medium | Send unsupported content types or malformed JSON. | Controlled 4xx response; no stack trace. |
| BE-INJ-10 | Medium | Send invalid enum values and duplicate IDs. | Schema rejects the request without partial writes. |

### 7.4 Ecommerce business logic, cart, order and inventory

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-ORD-01 | Critical | Submit a cart quote with client-supplied prices or totals. | Server recalculates from active database variants; client totals are not trusted. |
| BE-ORD-02 | High | Submit duplicate variant IDs, zero/negative quantities or quantities over the configured limit. | Validation rejects invalid cart lines. |
| BE-ORD-03 | High | Quote an inactive, missing or unavailable product variant. | Variant is rejected or excluded according to the API contract. |
| BE-ORD-04 | Critical | Submit an order with altered product price or delivery fee. | Server calculates authoritative product and delivery charges. |
| BE-ORD-05 | High | Submit an order for a variant with insufficient stock. | Order is rejected; stock and order records remain unchanged. |
| BE-ORD-06 | Critical | Submit two concurrent checkouts for the final unit. | At most one order consumes the stock; no negative stock. |
| BE-ORD-07 | High | Repeat an equivalent checkout with the same idempotency key. | Original result is replayed; duplicate order/stock decrement is not created. |
| BE-ORD-08 | High | Reuse an idempotency key with a changed payload. | Conflict response (currently expected HTTP 409); no second order. |
| BE-ORD-09 | High | Attempt invalid order status transitions. | Only permitted forward transitions succeed. |
| BE-ORD-10 | High | Cancel an ineligible, paid or fulfilled order. | Cancellation is rejected; stock is not restored. |
| BE-ORD-11 | Critical | Force an error during cancellation after stock restoration begins. | Order change, stock restoration and audit event roll back together. |
| BE-ORD-12 | High | Retry cancellation of an already-cancelled order. | Stock is not restored twice. |
| BE-ORD-13 | High | Attempt to mark COD cash collected before delivery or on an already-paid order. | Request is rejected. |
| BE-ORD-14 | Medium | Submit a request with extra customer/contact fields or malformed Sri Lankan mobile/address values. | Strict validation and normalization rules are enforced. |
| BE-ORD-15 | High | Verify order history and tracking response fields. | Only the authorized customer or verified tracking requester receives the intended limited data. |

### 7.5 PayHere payment security — sandbox only

All payment-security tests must use the PayHere sandbox or deterministic test fixtures. Do not send forged notifications to live payment endpoints.

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-PAY-01 | Critical | Submit a notification with an invalid signature/hash. | Notification is rejected; order/payment state is unchanged. |
| BE-PAY-02 | Critical | Submit an incorrect merchant ID. | Notification is rejected. |
| BE-PAY-03 | Critical | Submit an amount that differs from the stored order amount. | Notification is rejected; order remains unchanged. |
| BE-PAY-04 | Critical | Submit a currency that differs from the expected order currency. | Notification is rejected. |
| BE-PAY-05 | High | Submit a notification for an unknown order/reference. | Notification is rejected; no unrelated order is changed. |
| BE-PAY-06 | Critical | Replay a successful notification. | Handling is idempotent; no duplicate transition or fulfilment side effect. |
| BE-PAY-07 | Critical | Attempt to set payment status through a customer-controlled endpoint or request field. | Customer cannot mark an order as paid. |
| BE-PAY-08 | High | Send non-terminal/failed notification statuses. | Unpaid order remains unpaid according to the current status mapping. |
| BE-PAY-09 | High | Submit a valid chargeback notification for the matching order. | Only the matching order changes according to the documented state machine. |
| BE-PAY-10 | Critical | Submit a chargeback notification with an invalid signature, amount, merchant or order reference. | Rejected; existing payment state and metadata remain unchanged. |
| BE-PAY-11 | High | Submit concurrent duplicate notifications. | State transition is idempotent and preserves correct metadata. |
| BE-PAY-12 | High | Inspect logs and frontend bundle for merchant secret. | Secret is absent from frontend, API responses and logs. |

### 7.6 CSRF, CORS and browser-session protection

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-WEB-01 | Critical | Make a state-changing customer request without a CSRF token. | Request is rejected where CSRF protection is required. |
| BE-WEB-02 | Critical | Submit an invalid or mismatched CSRF token. | Request is rejected; no mutation occurs. |
| BE-WEB-03 | High | Submit a credentialed browser request from an untrusted origin. | CORS does not authorize the untrusted origin. |
| BE-WEB-04 | High | Inspect credentialed CORS response headers. | Wildcard origin is not combined with credentialed access. |
| BE-WEB-05 | High | Submit state-changing requests with unexpected origins/methods. | Same-origin/CSRF/method controls reject unauthorized operations. |
| BE-WEB-06 | High | Inspect production cookie configuration. | Cookies use the intended `Secure`, `HttpOnly`, `SameSite`, path and host-prefix rules where applicable. |
| BE-WEB-07 | High | Reuse a session after logout or revocation. | Session is rejected. |
| BE-WEB-08 | Medium | Inspect API response cache behavior for private data. | Sensitive authenticated responses are not cached in a shared/public cache. |

Do not weaken cookie or CSRF requirements in order to make automated tests easier. Configure the test origin and cookies to match the intended deployment behavior.

### 7.7 Rate limiting and abuse resistance

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-RATE-01 | High | Repeated failed administrator login attempts. | Configured limit activates; no bypass through simple repeated requests. |
| BE-RATE-02 | High | Repeated failed customer sign-ins. | Configured limit activates. |
| BE-RATE-03 | High | Repeated password-reset requests. | Requests are rate-limited and responses remain enumeration-safe. |
| BE-RATE-04 | High | Repeated order-tracking attempts. | Configured limit activates; order data is not disclosed. |
| BE-RATE-05 | High | Exceed the COD checkout limit. | Requests beyond the configured limit are rejected. The current design specifies eight attempts per 15 minutes per IP; verify implementation and tests against the current configuration. |
| BE-RATE-06 | High | Send requests to separate API instances sharing Redis. | Limits are shared consistently across instances. |
| BE-RATE-07 | High | Submit spoofed `X-Forwarded-For` values in a local test. | Client cannot bypass limits because proxy trust is configured only for the actual trusted topology. |
| BE-RATE-08 | Medium | Stop Redis or simulate Redis errors. | API follows a documented safe failure policy; sensitive routes do not silently lose protection without an explicit decision. |

Use a small, bounded request count in local tests. This is functional verification of configured rate limits, not a denial-of-service test.

### 7.8 Catalog importer security and integrity

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-CAT-01 | High | Import a valid catalog on a transaction-capable test replica set. | Categories, collections, products and variants are committed together. |
| BE-CAT-02 | Critical | Inject a failure during a later variant write. | All writes from that import transaction are rolled back. |
| BE-CAT-03 | High | Import a SKU already owned by a different product. | Import is rejected; existing product/SKU ownership remains unchanged. |
| BE-CAT-04 | High | Run dry-run mode with MongoDB disconnected. | Validation completes without connecting, starting a session or writing records. |
| BE-CAT-05 | High | Run apply against a deployment without transaction support. | Operation fails safely; no sequential fallback or partial import. |
| BE-CAT-06 | Medium | Submit duplicate slugs, SKUs, invalid parent references or cyclic category hierarchy. | Input validation rejects the file before database mutation. |
| BE-CAT-07 | Medium | Cause a transient transaction retry in a controlled test if feasible. | Counts and temporary ID maps are recreated per callback execution; no duplicated result counts. |
| BE-CAT-08 | High | Verify transaction uses one session for SKU reads and all writes. | No catalog operation escapes the intended session. |

Existing development verification recorded on 11 December 2026 includes four catalog importer integration tests: successful apply, rollback after injected later variant failure, SKU ownership conflict and dry-run behavior. These tests should remain in the suite and be expanded as the importer changes.

### 7.9 Database, Redis, secrets and logging

| ID | Priority | Test scenario | Expected result |
|---|---|---|---|
| BE-OPS-01 | Critical | Inspect repository history and tracked files for secrets. | No active credentials, tokens, private keys or `.env` files are committed. |
| BE-OPS-02 | High | Inspect API and frontend logs after authentication/payment failures. | Passwords, cookies, session tokens, CSRF secrets and merchant secrets are not logged. |
| BE-OPS-03 | High | Inspect API error responses. | No stack traces, database URIs, collection names or filesystem paths are unnecessarily exposed. |
| BE-OPS-04 | Critical | Review MongoDB network and authentication settings before staging/production. | Database is not publicly exposed without appropriate authentication/network controls. |
| BE-OPS-05 | High | Review MongoDB application user privileges. | Runtime user has only required privileges. |
| BE-OPS-06 | Critical | Review Redis binding, network access and authentication. | Redis is not exposed to untrusted networks; deployment uses appropriate access controls/TLS. |
| BE-OPS-07 | High | Inspect unique indexes and index deployment procedure. | Required uniqueness protections are present and verified before launch. |
| BE-OPS-08 | High | Verify backup archive handling and restore drill. | Backups are encrypted, access-controlled and restorable. |
| BE-OPS-09 | High | Inspect production readiness validation. | Production requires configured database, HTTPS URLs, TLS-enabled Redis and other required configuration. |
| BE-OPS-10 | Medium | Review retention and deletion behavior for customer/order data. | Retention rules are explicit, documented and approved before automated deletion is implemented. |

Never place sensitive values in test output. Use environment-variable names and redacted diagnostics rather than displaying secret values.

---

## 8. Test tools and methods

Use tools in proportion to the project's development stage.

| Tool | Intended use | When to use |
|---|---|---|
| Vitest | Frontend unit/component security regression tests | During feature development and CI |
| React Testing Library | Verify rendered UI, input handling, account state and error behavior | During feature development and CI |
| Node.js test runner (`node:test`, invoked through `tsx`) | Backend unit and integration tests | During feature development and CI |
| MongoMemoryReplSet / `mongodb-memory-server` | MongoDB replica-set integration tests requiring transactions | Local/CI integration tests |
| Redis test service/container | Rate-limit behavior and cross-instance tests | Local/CI integration tests |
| `npm audit --audit-level=moderate` | Dependency vulnerability detection | CI and dependency updates |
| GitHub secret scanning / a dedicated secret scanner | Detect accidentally committed credentials | Repository and CI maintenance |
| Playwright | Real-browser tests for cookies, account switching, frontend/API interactions | Add when browser-level coverage is useful |
| OWASP ZAP | Passive/active dynamic web application scanning | Dedicated staging only, with authorization |
| Manual code review | Authorization, trust boundaries, business logic and configuration | Every sensitive feature and before launch |

### 8.1 Recommended testing layers

1. **Unit tests:** validation, utility functions, state transitions, encoding and policy helpers.
2. **Component tests:** frontend rendering, input handling, error states and local state cleanup.
3. **API integration tests:** authentication, authorization, CSRF, validation and response behavior.
4. **Database integration tests:** ownership, transactions, rollback, uniqueness and concurrent operations.
5. **Browser tests:** cookies, browser storage, navigation and real end-to-end flows.
6. **Staging assessment:** headers, TLS, CORS, dynamic scans and manual penetration testing.

A test should be implemented at the lowest layer that can prove the security property, with integration or browser coverage added when the behavior depends on middleware, persistence or browser behavior.

---

## 9. Automation and CI requirements

The existing GitHub Actions workflow runs backend and frontend jobs. Keep security checks part of the normal CI process so a security regression is discovered during development.

### 9.1 Required development commands

Run from the repository root:

```powershell
npm ci

# Frontend
npm run test --workspace=@fashion-store/web
npm run typecheck --workspace=@fashion-store/web
npm run build --workspace=@fashion-store/web

# Backend application and scripts
npm run typecheck --workspace=@fashion-store/api
npm run typecheck:scripts --workspace=@fashion-store/api
npm run test --workspace=@fashion-store/api
npm run test:integration --workspace=@fashion-store/api
npm run build --workspace=@fashion-store/api

# Dependency audit
npm audit --audit-level=moderate
```

If a command fails, record the exit code and full relevant error. Do not treat a partially completed command sequence as a complete pass.

### 9.2 CI expectations

The backend job should run:

1. Checkout and setup the supported Node.js version.
2. `npm ci` using the committed lockfile.
3. API typecheck.
4. API scripts typecheck (`typecheck:scripts`).
5. Backend unit tests.
6. Backend integration tests with a Redis service and the test MongoDB replica-set mechanism required by the suite.
7. Backend build.
8. `npm audit --audit-level=moderate`.

The frontend job should run:

1. Checkout and setup the supported Node.js version.
2. `npm ci`.
3. Frontend tests.
4. Frontend typecheck.
5. Frontend production build.

Future improvements may add a secret scanner, static analysis and browser security regression tests. Add them after their configuration has been reviewed to avoid noisy or misleading CI failures.

### 9.3 CI safety requirements

- Do not expose production secrets to pull-request builds.
- Do not run tests that connect to Atlas or live PayHere.
- Pin or review third-party GitHub Actions and limit workflow permissions to the minimum required.
- Use the lockfile and `npm ci` for repeatable dependency installation.
- Do not suppress critical/high vulnerability findings without a documented risk decision.
- Keep test fixtures synthetic and deterministic.

---

## 10. Execution schedule for a system under development

Security testing should progress with the application's maturity. The schedule below is an ordering, not a promise that every phase must be completed before ordinary development can continue.

### Phase 1 — Baseline during active development

**Start immediately and repeat when affected code changes.**

- Authentication, session and logout regression tests.
- Customer-to-customer authorization/IDOR tests.
- Administrator access control tests.
- Input validation and mass-assignment tests.
- Price, delivery-fee and stock tampering tests.
- CSRF and CORS tests.
- PayHere signature/order/amount tests in sandbox or fixtures.
- Rate-limit tests with bounded request counts.
- Dependency audit and secret hygiene.

### Phase 2 — Broaden automated regression coverage

**Add as feature areas stabilize.**

- Dedicated frontend security test files.
- Dedicated backend authorization and injection test files.
- Coverage for all private customer/admin endpoint groups.
- Account switching and cache isolation in browser tests.
- Concurrency/idempotency tests for order and payment transitions.
- Script typechecking and security-related CI checks.

### Phase 3 — Staging security assessment

**Run after a stable staging deployment exists.**

- Verify HTTPS, cookies, security headers, CORS and proxy trust.
- Run OWASP ZAP passive scanning first.
- Perform authorized active scanning only after confirming the target and test data are isolated.
- Manually test authentication, IDOR, CSRF, business logic and payment sandbox behavior.
- Review MongoDB/Redis network access, credentials and backups.
- Fix and retest high-risk findings.

### Phase 4 — Pre-production review

**Required before enabling live payments or accepting real customer data.**

- Complete the agreed security checklist for all in-scope features.
- Resolve critical and high-severity findings, or obtain an explicit documented risk acceptance from the project owner (a risk acceptance is not a technical fix).
- Conduct a focused independent security review/penetration test if feasible.
- Confirm production secrets, TLS, cookie policy, CORS, proxy trust and database/Redis access controls.
- Verify backup encryption and restoration.
- Verify security logging and incident response procedures.
- Verify PayHere live configuration separately and only with explicit business authorization.

---

## 11. Severity, triage and remediation

### 11.1 Severity definitions

| Severity | Examples | Handling |
|---|---|---|
| Critical | Authentication bypass, customer data exposure across accounts, administrator takeover, forged payment acceptance, remote code execution | Stop the affected release/feature. Investigate and fix immediately. Retest before merging/releasing. |
| High | Privilege escalation, exploitable injection, CSRF enabling sensitive account changes, session compromise, significant inventory/payment manipulation | Fix before production. Block the affected change until resolved or formally risk-accepted. |
| Medium | Limited information disclosure, incomplete security headers, weak rate limits on a lower-risk endpoint, validation weakness with constrained impact | Create a tracked issue, assess reachability and remediate before production where practical. |
| Low | Defense-in-depth improvement or minor hardening with limited impact | Record and schedule; do not misrepresent as a vulnerability fix if it is only hardening. |
| Informational | Tool observation or recommendation without demonstrated security impact | Review, document and close with rationale if not applicable. |

Severity should consider exploitability, required access, data sensitivity, integrity impact and business impact. Do not assign severity solely from a scanner label.

### 11.2 Finding record template

Create a GitHub issue for each distinct security finding using this template:

```text
Title: [Security][SEVERITY] Short description

Environment:
Commit SHA:
Affected component / endpoint:
Test ID:
Preconditions:
Reproduction steps:
Expected secure behavior:
Actual behavior:
Impact:
Evidence (redacted; no secrets or customer data):
Suggested remediation:
Regression test to add:
Owner:
Status:
Retest result:
```

Do not include session cookies, raw tokens, passwords, merchant secrets, real customer details or unredacted database URIs in issue evidence.

### 11.3 Definition of done for a security finding

A finding is complete only when:

- The root cause has been identified.
- A code/configuration fix or documented non-applicability decision exists.
- A regression test proves the vulnerable behavior is blocked, where automation is feasible.
- Relevant unit, integration, typecheck and build commands pass.
- The fix has been reviewed.
- The original reproduction steps no longer succeed in the intended environment.
- The issue records the commit and retest result.

---

## 12. Development and release acceptance criteria

### 12.1 Normal development / pull request gate

A change affecting security-sensitive behavior should not be merged unless:

- Relevant tests pass.
- The backend enforces authorization independently of frontend controls.
- Request validation and protected-field handling are covered.
- No secrets or real customer/payment data are introduced.
- Existing tests for the affected behavior continue to pass.
- CI checks relevant to the change pass.

A feature that has not yet been developed should be recorded as **Not applicable yet** rather than marked Passed.

### 12.2 Pre-production gate

Before production use:

- No unresolved critical or high security findings remain in the approved scope.
- All customer/admin private endpoint families have authorization coverage.
- Session, CSRF, CORS and cookie settings have been verified in production-like HTTPS staging.
- Pricing, stock, idempotency, order cancellation and payment transitions have appropriate negative and concurrency tests.
- PayHere sandbox verification is complete and live-mode activation is separately authorized.
- MongoDB and Redis exposure/access controls are reviewed.
- Secrets are stored in approved deployment configuration and are not present in repository history.
- Dependency audit and secret scanning are passing or have documented, approved exceptions.
- Backups and restore procedures are verified.
- Monitoring and incident-response contacts/processes are documented.
- A final authorized security assessment has been reviewed.

### 12.3 Security status vocabulary

Use these statuses in the test tracker:

- **Not started** — no implementation or execution yet.
- **Planned** — test design exists but no automated/manual test has been completed.
- **In progress** — work or testing is underway.
- **Implemented** — test code or control exists; execution may still be pending.
- **Passed** — test was executed in a named environment and passed.
- **Failed** — test reproduced an issue or did not meet expected behavior.
- **Blocked** — test cannot proceed because a dependency/environment is unavailable.
- **Not applicable yet** — feature is not implemented or not in the current scope.
- **Accepted risk** — a named owner has explicitly accepted a documented residual risk; this is not equivalent to Passed.

---

## 13. Current known verification baseline

The following results were reported during project development on **11 December 2026**. They are a historical local baseline, not a substitute for checking the latest commit or CI run.

| Check | Reported result | What it proves / does not prove |
|---|---|---|
| Backend unit tests | 53 passed, 0 failed | Existing backend unit suite passed at that point; not comprehensive penetration testing. |
| Backend integration tests | 15 passed, 0 failed | Existing integration suite passed, including four catalog importer integration tests. |
| Catalog importer success | Passed | Import persists taxonomy, products and variants in the test replica set. |
| Catalog importer rollback | Passed | Injected later variant write failure rolled back earlier transaction writes in the test. |
| Catalog importer SKU ownership | Passed | Conflicting SKU ownership was rejected without changing existing data. |
| Catalog importer dry run | Passed | Dry run did not connect to MongoDB or start a transaction in the test. |
| API script typecheck | Passed | `tsconfig.scripts.json` check completed without errors. |
| Backend typecheck/build | Passed | Reported local commands completed successfully. |
| Frontend tests | 9 passed in the earlier frontend test implementation | Existing frontend functional tests passed at that earlier checkpoint; these are not a complete frontend security suite. |
| Dependency audit | 0 vulnerabilities was reported after the earlier Vitest upgrade | Audit result is time-dependent; rerun against the current lockfile and commit. |

**Important:** Re-run the commands in Section 9 on the current branch and verify the latest GitHub Actions run before using these results in a release decision. Do not copy these historical counts into a new report as if they were freshly executed.

---

## 14. Project security test tracker

Use this checklist to plan and track work. Check an item only after the test has been implemented or executed as described; do not mark a test Passed merely because a plan exists.

### Frontend

- [ ] FE-01 to FE-03: XSS and unsafe HTML handling
- [ ] FE-04 to FE-05: Customer/admin protected UI behavior
- [ ] FE-06 to FE-08: Browser storage, logout and account switching
- [ ] FE-09 to FE-10: Cart and price tampering behavior
- [ ] FE-11 to FE-16: Errors, redirects, URLs, API data validation, caching and UX

### Backend authentication and authorization

- [ ] BE-AUTH-01 to BE-AUTH-12: Registration, sign-in, sessions and password reset
- [ ] BE-AUTHZ-01 to BE-AUTHZ-12: Customer isolation and administrator boundaries

### Backend validation and business logic

- [ ] BE-INJ-01 to BE-INJ-10: NoSQL injection, strict validation and mass assignment
- [ ] BE-ORD-01 to BE-ORD-15: Quote, order, stock, idempotency, cancellation and tracking
- [ ] BE-PAY-01 to BE-PAY-12: PayHere sandbox notification and payment-state validation

### Platform and operational controls

- [ ] BE-WEB-01 to BE-WEB-08: CSRF, CORS, cookies and cache policy
- [ ] BE-RATE-01 to BE-RATE-08: Rate limiting and abuse resistance
- [ ] BE-CAT-01 to BE-CAT-08: Transactional catalog import security
- [ ] BE-OPS-01 to BE-OPS-10: Secrets, logs, MongoDB, Redis, indexes and backups

### Staging / pre-production

- [ ] HTTPS and cookie settings reviewed in staging
- [ ] Security headers reviewed
- [ ] CORS and trusted proxy configuration reviewed
- [ ] OWASP ZAP passive scan reviewed
- [ ] Authorized manual security assessment completed
- [ ] Critical/high findings fixed and retested
- [ ] Backup restoration verified
- [ ] PayHere sandbox verification complete
- [ ] Production secrets and deployment settings reviewed
- [ ] Release approval recorded

---

## 15. References and standards

Use the stable/versioned publications where possible. Recheck the official project pages when starting a new assessment because standards and guidance may change.

1. [OWASP Top 10:2025](https://owasp.org/Top10/2025/) — awareness of major web application security risks.
2. [OWASP API Security Top 10](https://owasp.org/www-project-api-security/) — API-specific security risks, including broken object-level authorization and unrestricted resource consumption.
3. [OWASP Application Security Verification Standard (ASVS) 5.0.0](https://asvs.owasp.org/) — structured application security verification requirements.
4. [OWASP Web Security Testing Guide (WSTG) v4.2](https://owasp.org/www-project-web-security-testing-guide/) — practical web security testing methodology; use the versioned stable guide for repeatable references.
5. [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) — implementation guidance for authentication, session management, CSRF, input validation, XSS prevention, logging and related controls.
6. [Node.js Test Runner](https://nodejs.org/api/test.html) — backend test runner reference.
7. [Vitest Documentation](https://vitest.dev/) — frontend test runner reference.
8. [Playwright Documentation](https://playwright.dev/docs/intro) — browser automation reference.
9. [OWASP ZAP Documentation](https://www.zaproxy.org/docs/) — dynamic application security testing reference.
10. [GitHub Secret Scanning](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning) and [Dependabot](https://docs.github.com/en/code-security/dependabot) — repository secret and dependency risk controls.

This document uses OWASP references as guidance, not as a claim of formal compliance or certification.

---

## 16. Change history

| Version | Date | Description |
|---|---|---|
| 1.0 | 11 December 2026 | Initial development-stage frontend and backend security test plan for The Fashion Store. |

---

**Document owner:** The Fashion Store project owner(Mahera Keshan).  
**Review frequency:** Review when authentication, authorization, payment, checkout, customer data, infrastructure or deployment architecture changes, and before production release.
