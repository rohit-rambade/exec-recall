# Security in System Design

Security is a design property, not a feature bolted on at the end. This page covers threat modelling with STRIDE, authentication at scale (OAuth 2.0, OpenID Connect, tokens vs sessions, SSO), authorization models, service-to-service auth, encryption, key and secrets management, OWASP risks at the architecture level, DDoS and WAF, multi-tenancy isolation, audit logging, handling health data (PII/PHI) and zero-trust principles.

## 1. Threat Modelling Basics (STRIDE)

Threat modelling asks four questions: **What are we building? What can go wrong? What are we going to do about it? Did we do a good job?** Draw a data-flow diagram, mark **trust boundaries** (internet to gateway, gateway to services, services to database, your system to third parties), then walk each element through STRIDE.

| Letter | Threat | Property violated | Example | Typical mitigation |
| --- | --- | --- | --- | --- |
| **S** | Spoofing | Authentication | Attacker replays a stolen token | Strong auth, short-lived tokens, MFA, mTLS |
| **T** | Tampering | Integrity | Claim amount modified in transit or in a queue message | TLS, signatures, hashes, DB permissions |
| **R** | Repudiation | Non-repudiation | User denies approving a claim | Tamper-evident audit logs with user identity |
| **I** | Information disclosure | Confidentiality | Patient records exposed via an over-broad API | Authorization checks, encryption, data minimisation |
| **D** | Denial of service | Availability | Flood of requests on login endpoint | Rate limiting, WAF, autoscaling, DDoS protection |
| **E** | Elevation of privilege | Authorization | Hospital user calls an admin endpoint | Least privilege, server-side role checks |

```mermaid
graph LR
    User["Browser / mobile"] -->|"trust boundary: internet"| GW["API gateway + WAF"]
    GW --> Claims["Claims service"]
    Claims --> DB[("Claims DB")]
    Claims -->|"trust boundary: third party"| Pay["Payment provider"]
    Claims --> Bus["Message bus"]
```

Every arrow crossing a boundary needs: who is calling (authN), are they allowed (authZ), is the channel protected (TLS), is the input validated, and is it logged.

## 2. Authentication at Scale

### 2.1 OAuth 2.0 and OpenID Connect

- **OAuth 2.0** is an **authorization delegation** framework: a client gets an **access token** to call an API on behalf of a user (or itself).
- **OpenID Connect (OIDC)** sits on top of OAuth 2.0 and adds **authentication**: an **ID token** (a JWT) that tells the client who the user is.
- The **identity provider (IdP)** / authorization server issues tokens: Microsoft Entra ID (formerly Azure AD), Entra External ID / Azure AD B2C for customers, Auth0, Okta, Keycloak, Amazon Cognito.

| Flow | Use for |
| --- | --- |
| **Authorization Code + PKCE** | Web apps, SPAs, mobile apps (the default for anything with a user) |
| **Client Credentials** | Service-to-service, daemons, no user |
| **Device Code** | TVs, CLIs without a browser |
| **On-Behalf-Of / Token Exchange** | API calling a downstream API while preserving the user identity |
| Implicit, Resource Owner Password | Legacy; avoid |

```mermaid
sequenceDiagram
    participant U as User browser
    participant App as Web app (client)
    participant IdP as Identity provider
    participant API as Claims API
    U->>App: Open app
    App->>U: Redirect to IdP with code_challenge
    U->>IdP: Login + MFA
    IdP->>U: Redirect back with authorization code
    U->>App: Deliver code
    App->>IdP: Exchange code + code_verifier
    IdP->>App: ID token + access token + refresh token
    App->>API: GET /claims with Bearer access token
    API->>API: Validate signature, issuer, audience, expiry, scopes
    API->>App: 200 OK
```

**What the API validates on every request:** signature (using the IdP's published keys from the JWKS endpoint, cached), `iss`, `aud`, `exp`/`nbf`, and the required scope or role. Validation is local and stateless, which is why JWTs scale.

**PKCE** (Proof Key for Code Exchange) binds the code to the client that started the flow, so a stolen authorization code is useless without the verifier.

### 2.2 Tokens vs Sessions

| Aspect | Server-side session (cookie with session id) | Self-contained token (JWT) |
| --- | --- | --- |
| State | Stored in a session store (Redis, DB) | In the token itself |
| Validation | Lookup per request | Signature check, no lookup |
| Revocation | Delete the session: instant | Hard; wait for expiry, or keep a deny-list |
| Scaling | Needs a shared store across instances | Any instance can validate |
| Size | Small cookie | Larger header (claims) |
| Best for | Browser apps on your own domain | APIs, mobile, service-to-service |

Common pattern: **short-lived access tokens (5–60 minutes) + refresh tokens** (rotated, revocable). For SPAs, the **Backend-for-Frontend (BFF)** pattern keeps tokens on the server and gives the browser an `HttpOnly`, `Secure`, `SameSite` cookie, which avoids storing tokens in `localStorage` where XSS can read them.

### 2.3 Single Sign-On (SSO)

SSO lets a user log in once at the IdP and get into many apps. The IdP keeps its own session cookie; each app still does its own OIDC (or SAML for older enterprise apps) flow, but the user is not prompted again. Federation lets the IdP trust another IdP (for example, a hospital's corporate Entra ID tenant logging into your provider portal). Sign-out needs care: front-channel or back-channel logout to clear all app sessions.

## 3. Authorization Models

Authentication answers "who are you"; authorization answers "what may you do on this resource". Always enforce authorization **on the server, per request, per resource**.

| Model | How it decides | Strengths | Weaknesses | Example |
| --- | --- | --- | --- | --- |
| **RBAC** (role-based) | User has roles, roles have permissions | Simple, auditable | Role explosion when rules depend on data | `ClaimsAdjuster` can approve claims |
| **ABAC** (attribute-based) | Policy over attributes of user, resource, action, environment | Fine-grained, context-aware | Harder to reason about and test | Adjuster may approve if `claim.amount < user.approvalLimit` and `claim.region == user.region` |
| **ReBAC** (relationship-based) | Graph of relationships (owner, member, parent) | Natural for sharing, hierarchies | Needs a graph store and check service | User can view a claim if they are a member of the hospital that filed it |

- RBAC for coarse checks, ABAC or ReBAC for resource-level checks is a common mix.
- ReBAC at scale: Google Zanzibar style systems (OpenFGA, SpiceDB, Authzed). Policy engines for ABAC: Open Policy Agent (OPA), Cedar, ASP.NET Core policy-based authorization.
- **Broken object-level authorization (BOLA/IDOR)** is the top API risk: `GET /claims/1007` must check that the caller can see claim 1007, not just that they are logged in.
- Put the tenant id and resource ownership into every query (`WHERE tenant_id = @tenant AND claim_id = @id`).

## 4. Service-to-Service Authentication

Internal traffic is not automatically trusted (see zero trust). Options:

| Option | How | Notes |
| --- | --- | --- |
| **mTLS** | Both sides present certificates; identity = certificate subject | Usually automated by a service mesh (Istio, Linkerd) with short-lived certs (SPIFFE IDs) |
| **OAuth client credentials** | Service gets a token from the IdP for an audience | Works across networks and clouds; app-level scopes |
| **Managed identities** (Azure) / IAM roles (AWS) / workload identity (GCP, Kubernetes) | Platform issues tokens to the workload; no secret to store | Best option when available |
| API keys / shared secrets | Static secret in a header | Easy but leaks, hard to rotate; last resort |

```csharp
// .NET: no connection-string secret; the managed identity gets a token for Key Vault / SQL / Storage
var credential = new DefaultAzureCredential();   // managed identity in Azure, developer login locally
var secrets = new SecretClient(new Uri("https://claims-kv.vault.azure.net/"), credential);
var blobs   = new BlobServiceClient(new Uri("https://claimsdocs.blob.core.windows.net/"), credential);
```

## 5. Encryption in Transit and at Rest

**In transit**
- TLS 1.2+ (prefer 1.3) everywhere, including internal hops and database connections. HSTS on public sites.
- TLS terminates at the edge (Front Door, Application Gateway, ALB); re-encrypt to the backend when data is sensitive.
- Certificates managed and auto-renewed (Key Vault certificates, cert-manager, ACM).

**At rest**
- Platform encryption of disks, databases and blobs is on by default in major clouds (service-managed keys).
- **Customer-managed keys (CMK)** when compliance needs you to control and revoke the key.
- **Transparent Data Encryption (TDE)** encrypts database files; it does not protect against someone who can query the DB.
- **Column / field-level encryption** (Always Encrypted in SQL Server/Azure SQL, client-side encryption) for the most sensitive fields so even DBAs cannot read plaintext.
- **Envelope encryption**: data encrypted with a data encryption key (DEK); the DEK is encrypted with a key encryption key (KEK) that never leaves the KMS/HSM. Rotating the KEK only re-wraps DEKs, not all data.

```mermaid
graph LR
    Data["Plaintext record"] -->|"encrypt with DEK"| Cipher["Ciphertext"]
    DEK["Data key (DEK)"] -->|"wrap with KEK in KMS"| WDEK["Wrapped DEK stored with data"]
    KMS["Key Vault / KMS / HSM holds KEK"] --> WDEK
```

## 6. Key Management and Secrets Handling

**Key management services:** Azure Key Vault (and Managed HSM), AWS KMS, Google Cloud KMS, HashiCorp Vault.
- Keys are generated and used inside the service; apps call `encrypt`/`decrypt`/`sign`/`wrap` rather than holding raw keys.
- Rotate keys on a schedule; keep old versions to decrypt old data.
- Separate keys per environment and, for high isolation, per tenant.
- Access via identity (RBAC on the vault), logged.

**Secrets (connection strings, API keys, certificates):**
- Never in source control, container images or plain environment variables in manifests. Scan repos (GitHub secret scanning, gitleaks).
- Prefer **no secret at all** (managed identity, workload identity federation).
- Otherwise fetch from Key Vault / Secrets Manager at startup or via a CSI driver in Kubernetes; cache and refresh.
- Short-lived, rotated credentials (dynamic DB credentials in Vault).
- Least privilege per secret; alert on unusual access.

## 7. Input Validation and OWASP Risks at the Architecture Level

OWASP publishes the Top 10 (web) and API Security Top 10; categories shift between editions, so check the current list. Architecture-level responses:

| Risk | Architecture response |
| --- | --- |
| Broken access control / BOLA | Central authorization policies; object-level checks in every handler; tenant filters in data access layer |
| Injection (SQL, command, LDAP) | Parameterised queries / ORMs; never build queries from strings; validate at the boundary |
| Cryptographic failures | TLS everywhere, managed keys, no home-made crypto, no sensitive data in URLs or logs |
| Security misconfiguration | Infrastructure as code, policy (Azure Policy, OPA Gatekeeper), hardened defaults, no public storage |
| Vulnerable components | Dependency scanning (Dependabot), SBOM, base image patching |
| Authentication failures | Delegate to an IdP, MFA, lockout, rate-limit login |
| SSRF | Egress allow-lists, block metadata endpoints, validate outbound URLs |
| Unrestricted resource consumption | Rate limits, request size limits, pagination caps, timeouts |
| Mass assignment / excessive data exposure | Explicit DTOs in and out; never bind entities directly |
| Insufficient logging | Structured security events into a SIEM |

**Validation rules:** validate on the server at every trust boundary (schema, type, length, range, allow-lists), encode on output, treat file uploads as hostile (size limits, type checks, malware scanning, store in blob storage not the web root, serve from a separate domain).

## 8. DDoS Protection and WAF

```mermaid
graph LR
    Client["Clients"] --> Edge["Edge: CDN + DDoS protection"]
    Edge --> WAF["WAF rules + bot protection"]
    WAF --> RL["Gateway rate limiting"]
    RL --> App["App services"]
```

- **Volumetric (L3/L4) attacks**: absorbed by the cloud provider's network (Azure DDoS Protection, AWS Shield, Cloudflare). Anycast edges spread the load.
- **Application (L7) attacks**: HTTP floods, credential stuffing, scraping. Mitigate with a **WAF** (Azure Front Door / Application Gateway WAF, AWS WAF, Cloudflare) using managed OWASP rule sets, custom rules, geo filtering and bot management.
- **Rate limiting** per IP, user and API key at the gateway (see Rate Limiting & Throttling and Design a Rate Limiter).
- **Design for it**: cache aggressively at the CDN, make expensive endpoints require auth, use queues to absorb bursts, autoscale with a cost ceiling, and keep origin IPs private (only accept traffic from the edge).

## 9. Multi-Tenancy Isolation

SaaS systems serve many customers (tenants) from shared infrastructure. The key question: how strong must the walls between tenants be?

| Level | Shared DB, tenant column | Schema per tenant | Database per tenant |
| --- | --- | --- | --- |
| Isolation | Logical only (a bug can leak data) | Better; per-schema permissions | Strong; separate DB and backups |
| Cost per tenant | Lowest | Medium | Highest |
| Number of tenants supported | Very high | Hundreds to thousands | Tens to thousands (with elastic pools) |
| Per-tenant restore / export | Hard | Medium | Easy |
| Noisy neighbour | High risk | Medium | Low |
| Schema migrations | One migration | One per schema | One per DB (needs tooling) |
| Per-tenant encryption keys | Hard | Possible | Easy (CMK per DB) |
| Typical fit | Many small tenants, self-service SaaS | Mid-size B2B | Regulated or large enterprise tenants |

- **Shared DB safeguards**: tenant id on every table and in every index; enforce with **row-level security** (SQL Server/Azure SQL, PostgreSQL RLS) or EF Core global query filters; tenant id comes from the token, never from the request body.
- **Hybrid**: pool small tenants, give large or regulated tenants a dedicated database (or a dedicated deployment stamp).
- Isolation also applies to caches (prefix keys with tenant), queues, blob containers, search indexes and logs.

```sql
-- PostgreSQL row-level security
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claims
    USING (tenant_id = current_setting('app.tenant_id')::uuid);
```

## 10. Audit Logging

Audit logs answer "who did what, to which resource, when, from where, and was it allowed".

- Record: actor (user or service id), tenant, action, resource id, timestamp (UTC), source IP / client, outcome, correlation id. For sensitive changes, before/after values (masked).
- **Separate from application logs**: different retention, stricter access, append-only or immutable storage (immutable Blob Storage policies, S3 Object Lock, write-once tables).
- Make it tamper-evident (hash chaining or signed batches) when non-repudiation matters.
- Write asynchronously via a queue so audit does not slow requests, but use the outbox pattern so audit events are not lost.
- Log reads of sensitive data too (who viewed this patient's record), not only writes.
- Never log secrets, tokens or full PII in plain text.

## 11. PII and PHI: Health Data Considerations

Health insurance claims contain **PII** (name, phone, address, government ids) and **PHI** (diagnoses, treatments, hospital records). Regulations vary by country and change over time; examples include **India's Digital Personal Data Protection (DPDP) Act, 2023** and the **US HIPAA** rules. Get legal and compliance input; the points below are engineering practices, not legal advice.

- **Data minimisation**: collect only what the use case needs; do not copy PHI into analytics, logs or caches by default.
- **Purpose limitation and consent**: record why data was collected and the consent given; honour withdrawal and erasure requests where the law requires it.
- **Masking and tokenisation**: show `XXXX-XXXX-1234`; replace identifiers with tokens in downstream systems; pseudonymise for analytics.
- **Classification**: tag columns and blobs (public, internal, confidential, PHI) and drive controls from the tags (Microsoft Purview, Macie).
- **Field-level encryption** for the most sensitive fields; strict access to decryption keys.
- **Retention and deletion**: defined retention per data type; deletion must reach replicas, backups (by expiry) and search indexes.
- **Data residency**: keep data in required regions; watch cross-border replication and third-party processors.
- **Breach readiness**: know where PHI lives, detect anomalies, have a notification process (timelines are set by regulation).
- **Least privilege + access reviews** for staff; break-glass access logged and reviewed.

## 12. Zero-Trust Principles

"Never trust, always verify." The network location (inside the VNet) is not proof of trust.

1. **Verify explicitly**: authenticate and authorize every request using identity, device and context.
2. **Least privilege**: just-in-time and just-enough access; scoped tokens; short lifetimes.
3. **Assume breach**: segment networks, encrypt internally, limit blast radius, monitor continuously.

In practice: private endpoints for PaaS databases and storage, no public management ports, mTLS or token auth between services, conditional access and MFA for admins, workload identities instead of secrets, and continuous logging into a SIEM (Microsoft Sentinel, Splunk).

```mermaid
graph TD
    Req["Every request"] --> Id["Identity verified (user + workload)"]
    Id --> Ctx["Context checked (device, location, risk)"]
    Ctx --> Pol["Policy decision (least privilege)"]
    Pol --> Res["Resource access, encrypted and logged"]
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- Threat model early with STRIDE across trust boundaries; revisit when the design changes.
- OAuth 2.0 is delegation; OIDC adds identity. Use Authorization Code + PKCE for users and client credentials or managed identities for services.
- JWTs scale because validation is local; pay for it with harder revocation, so keep them short-lived.
- Authorization is per resource, on the server, every time; BOLA is the most common API flaw.
- Prefer identity-based access (managed identities) over secrets; when secrets exist, keep them in a vault and rotate.
- Encrypt in transit everywhere and at rest by default; add field-level encryption and CMK for regulated data.
- Choose a tenancy isolation level per tenant tier; enforce tenant filters in the data layer, not in each query by hand.
- Audit logs are separate, immutable, and include reads of sensitive data.
- For health data: minimise, mask, classify, encrypt, restrict, and know your retention and residency obligations.

**Cheat sheet**
```text
STRIDE: Spoofing, Tampering, Repudiation, Info disclosure, DoS, Elevation of privilege
User login        -> OIDC Authorization Code + PKCE, MFA, IdP (Entra ID, Auth0, Keycloak)
Service to service-> managed identity / workload identity > client credentials > mTLS mesh > API keys
Tokens            -> access 5-60 min, refresh rotated, validate iss/aud/exp/signature/scope
SPA               -> BFF + HttpOnly Secure SameSite cookie, no tokens in localStorage
AuthZ             -> RBAC coarse, ABAC/ReBAC fine-grained, check object ownership every time
Encryption        -> TLS 1.2+ everywhere, at-rest default, envelope encryption, CMK if required
Secrets           -> Key Vault / Secrets Manager, never in git or images, rotate, prefer none
Edge              -> DDoS protection + WAF + rate limiting + private origin
Tenancy           -> shared+RLS (cheap) | schema per tenant | DB per tenant (strong)
Audit             -> who/what/when/where/outcome, immutable store, include sensitive reads
PHI               -> minimise, mask, tokenise, classify, residency, retention, breach plan
Zero trust        -> verify explicitly, least privilege, assume breach
```

**Checklist**
- [ ] Draw a data-flow diagram with trust boundaries and apply STRIDE
- [ ] Explain the Authorization Code + PKCE flow step by step
- [ ] Compare sessions and JWTs, including revocation
- [ ] Choose between RBAC, ABAC and ReBAC for a given rule
- [ ] Describe service-to-service auth without stored secrets
- [ ] Explain envelope encryption and key rotation
- [ ] Pick a multi-tenancy isolation level and justify it
- [ ] List what an audit log entry must contain and where it is stored
- [ ] Describe controls for PII/PHI in a claims system
- [ ] State the three zero-trust principles

**Interview questions (short answers)**

1. **OAuth 2.0 vs OpenID Connect?** OAuth 2.0 delegates authorization via access tokens; OIDC adds an ID token and user info so the client knows who logged in.
2. **Why PKCE?** It binds the authorization code to the client that started the flow, so an intercepted code cannot be exchanged by an attacker. Recommended for all clients, required for public ones.
3. **How do you revoke a JWT?** You mostly cannot; keep access tokens short-lived, revoke the refresh token, and for urgent cases keep a deny-list of token ids checked at the gateway.
4. **Where should a SPA keep tokens?** Ideally not in the browser: use a BFF that holds tokens server-side and issues an HttpOnly cookie.
5. **RBAC vs ABAC?** RBAC grants permissions by role and is simple; ABAC evaluates attributes of user, resource and context for fine-grained rules like approval limits.
6. **What is BOLA/IDOR?** Accessing another user's object by changing an id in the request because the server only checked authentication. Fix with object-level authorization checks.
7. **How do services authenticate to each other?** Managed/workload identities issuing tokens, OAuth client credentials, or mTLS via a service mesh; avoid static API keys.
8. **What is envelope encryption?** Data is encrypted with a data key, and the data key is encrypted by a master key held in a KMS/HSM; rotation re-wraps data keys only.
9. **TDE vs Always Encrypted?** TDE encrypts files at rest but anyone with query access sees plaintext; Always Encrypted keeps columns encrypted end to end with keys the DB engine never sees.
10. **How do you protect against DDoS?** Provider DDoS protection at the edge, WAF for L7, rate limiting, caching at the CDN, autoscaling, and hiding the origin.
11. **Shared database vs database per tenant?** Shared is cheapest and scales to many tenants but has weaker isolation; per-tenant databases give strong isolation, easy restore and per-tenant keys at higher cost.
12. **How do you enforce tenant isolation in a shared database?** Tenant id from the token, row-level security or global query filters, tenant-prefixed cache keys, and tests that try cross-tenant access.
13. **What goes in an audit log?** Actor, tenant, action, resource, time, source, outcome and correlation id, stored immutably and separately from app logs.
14. **What extra care does health data need?** Minimisation, masking, field-level encryption, strict access with reviews, retention and residency rules, and compliance with laws such as DPDP or HIPAA.
15. **What is zero trust?** A model where no request is trusted by network location: verify identity and context every time, grant least privilege, and assume breach.
