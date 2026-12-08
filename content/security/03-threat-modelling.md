# Threat Modelling

A structured way to find what can go wrong with a design before you build it: the four questions, a data flow diagram of the Claims platform with trust boundaries, STRIDE, rating risks, mapping mitigations, attack trees, tools and a lightweight version you can run in sprint planning.

## 1. What Threat Modelling Is and When to Do It

Threat modelling is a team exercise where you look at **a model of your system** (usually a diagram) and systematically ask **how it could be attacked or misused**, then decide what to do about each threat. It finds design flaws that no scanner can see, such as "the approve endpoint trusts the `hospital_id` in the request body".

**When**

| Trigger | Example on the Claims platform |
| --- | --- |
| New system or service | Building the Claims API for the first time |
| New feature touching sensitive data or trust | Document upload; refresh tokens; an export-to-CSV feature |
| New integration or trust boundary | Calling an external hospital directory API; adding a mobile app |
| Architecture change | Moving from VM to containers; adding a message queue |
| After an incident | A leaked token showed refresh tokens never expired |

**Who:** developers, an architect or tech lead, a tester, ideally someone from security; the product owner for business impact. 60 to 90 minutes is enough for a feature.

**Output:** a diagram, a list of threats with a risk rating, a decision per threat (mitigate, accept, transfer, avoid), and backlog items for the mitigations.

## 2. The Four Questions

The widely used framing (from Adam Shostack and the Threat Modeling Manifesto):

| # | Question | What you produce |
| --- | --- | --- |
| 1 | **What are we building?** | Data flow diagram (DFD) with trust boundaries, assets, entry points |
| 2 | **What can go wrong?** | Threats, found with STRIDE, attack trees or brainstorming |
| 3 | **What are we going to do about it?** | Mitigations, owners, tickets; or an explicit risk acceptance |
| 4 | **Did we do a good enough job?** | Review: were tests written, mitigations implemented, model updated? |

Keep it proportional: a small feature needs a 30-minute conversation and a few tickets, not a 40-page document.

## 3. Question 1: Data Flow Diagram with Trust Boundaries

A **DFD** has four element types plus trust boundaries:

| Element | Shape (convention) | Claims examples |
| --- | --- | --- |
| External entity | Rectangle | Hospital officer, Admin, external hospital directory |
| Process | Circle / rounded box | Claims API, Identity provider, Angular/React portal (in browser) |
| Data store | Parallel lines / cylinder | SQL Server `TechNotesDb`, document storage, logs |
| Data flow | Arrow | HTTPS request with JWT, SQL query, file write |
| **Trust boundary** | Dashed box | Where data crosses between different levels of trust |

```mermaid
graph LR
    subgraph Internet["Trust boundary: Internet (untrusted)"]
        U["Officer / Viewer / Admin<br/>browser"]
    end
    subgraph Browser["Trust boundary: user's browser"]
        P["Claims Portal<br/>(React / Angular)"]
    end
    subgraph Azure["Trust boundary: our cloud environment"]
        API["Claims API<br/>ASP.NET Core 10"]
        IDP["Identity provider<br/>(JWT issuer)"]
        subgraph Data["Trust boundary: data tier"]
            DB[("SQL Server<br/>TechNotesDb")]
            FS[("Document storage")]
            LOG[("Audit logs")]
        end
    end
    EXT["External hospital<br/>directory API"]

    U -->|"1. uses"| P
    P -->|"2. login (username, password)"| IDP
    IDP -->|"3. JWT + refresh token"| P
    P -->|"4. HTTPS + JWT"| API
    API -->|"5. SQL (parameterised)"| DB
    API -->|"6. upload / download"| FS
    API -->|"7. audit events"| LOG
    API -->|"8. HTTPS lookup"| EXT
```

**Trust boundaries** are where most threats live, because data crosses from a less trusted zone into a more trusted one. Here:

- Internet to browser: the user controls the browser completely (dev tools, proxies).
- Browser to API: every request field, header and token must be validated server-side.
- API to data tier: the API's identity and queries determine what the database exposes.
- API to external directory: the response is untrusted input coming *into* our system.

**Also list**

- **Assets:** patient PII/PHI, claim amounts and status, JWT signing key, refresh tokens, documents, audit logs.
- **Entry points:** the seven endpoints, the identity provider's login page, file uploads, the external API response, admin tooling, the CI/CD pipeline.
- **Roles:** Admin, ClaimsOfficer (with `hospital_id`), Viewer, anonymous.

## 4. Question 2: STRIDE

STRIDE (from Microsoft) is a mnemonic for six threat categories, each the opposite of a security property:

| Threat | Violates | Question to ask | Claims example |
| --- | --- | --- | --- |
| **S**poofing | Authenticity | Can someone pretend to be another user or system? | Forged JWT signed with a weak or leaked key; stolen refresh token |
| **T**ampering | Integrity | Can someone change data or code they shouldn't? | Changing `amount` or `status` in a request; editing a document after upload |
| **R**epudiation | Non-repudiation | Can someone deny doing something? | Officer approves a fraudulent claim; no audit record of who approved |
| **I**nformation disclosure | Confidentiality | Can someone see data they shouldn't? | IDOR on `GET /api/claims/{id}`; stack traces with SQL; PHI in logs |
| **D**enial of service | Availability | Can someone stop the system working? | Huge uploads, unbounded `pageSize`, login brute force locking accounts |
| **E**levation of privilege | Authorization | Can someone gain more rights? | Viewer calls `/approve`; mass assignment sets `role=Admin` |

**STRIDE per element:** not every category applies to every element type. A common guide:

| Element | S | T | R | I | D | E |
| --- | --- | --- | --- | --- | --- | --- |
| External entity | Yes | | Yes | | | |
| Process | Yes | Yes | Yes | Yes | Yes | Yes |
| Data store | | Yes | (logs: Yes) | Yes | Yes | |
| Data flow | | Yes | | Yes | Yes | |

Walk each element and data flow in the DFD and ask the applicable questions.

## 5. Threats Table for the Claims API

| ID | Element / flow | STRIDE | Threat | Risk | Mitigation | Page |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | Flow 4 (Portal to API) | S | Attacker forges or replays a JWT | High | Validate signature, issuer, audience, lifetime; strong keys; short expiry | JWT Security |
| T2 | `POST /api/auth/login` | S, D | Credential stuffing / brute force | High | Rate limiting, MFA, breached-password checks, generic errors | Authentication Done Right |
| T3 | `GET /api/claims/{id}` | I | Officer reads another hospital's claim (IDOR) | Critical | Resource-based authorization by `hospital_id`; global query filter | Broken Access Control & IDOR |
| T4 | `POST /api/claims/{id}/approve` | E | Viewer or claim creator approves | Critical | Role policy; maker-checker; re-check status | Authorization Models |
| T5 | `POST /api/claims` | T, E | Client sets `status` or `approvedAmount` (mass assignment) | High | Request DTOs without server-owned fields | Insecure Deserialization & Mass Assignment |
| T6 | Flow 5 (API to DB) | T, I | SQL injection via search or sort parameters | High | LINQ / parameters; allow-listed sort; least-privilege login | Injection: SQL, NoSQL & Command Injection |
| T7 | Portal rendering patient names | T, I | Stored XSS steals tokens from officers | High | Framework encoding; no `innerHTML`; CSP | Cross-Site Scripting (XSS) |
| T8 | `POST /api/claims/{id}/documents` | T, D, E | Malicious or huge file; path traversal | High | Size limits, type checks, generated names, storage outside web root, scanning | File Upload Security |
| T9 | Flow 8 (external directory) | T, I | SSRF if URL is user-controlled; untrusted response | Medium | Allow-listed hosts, validate response, timeouts | Server-Side Request Forgery (SSRF) |
| T10 | Approvals | R | Officer denies approving a claim | Medium | Append-only audit log with user, time, before/after | Logging, Monitoring & Incident Response |
| T11 | Logs store | I | PHI or tokens written to logs | Medium | Log IDs not names; redaction | Protecting Sensitive Data (PII & PHI) |
| T12 | `GET /api/claims` | D | `pageSize=1000000` exhausts DB | Medium | Clamp page size; rate limits; timeouts | API Security |
| T13 | Config / secrets | I, E | Signing key or connection string committed to Git | High | Key Vault, managed identity, secret scanning | Secrets Management |
| T14 | `POST /api/auth/refresh` | S | Stolen refresh token used indefinitely | High | Rotation with reuse detection, expiry, revocation | JWT Security |

This table *is* the main deliverable. Each row becomes a backlog item, a test, or an explicit acceptance.

## 6. Rating Risks

You cannot fix everything at once. Rate each threat so the team works on what matters.

**Likelihood x impact matrix**

| Likelihood \ Impact | Low | Medium | High |
| --- | --- | --- | --- |
| **High** (easy, no special access) | Medium | High | Critical |
| **Medium** (needs an account or some skill) | Low | Medium | High |
| **Low** (needs insider access or rare conditions) | Low | Low | Medium |

Questions that set likelihood: Is it reachable from the Internet? Does it need authentication? Is it trivial (change an ID) or specialised? Is it already being attacked industry-wide?

Questions that set impact: How many records? PHI or public data? Money moved? Regulatory reporting? Can we detect and reverse it?

**T3 (IDOR):** likelihood High (any officer can change a number in a URL), impact High (PHI of other hospitals) = **Critical**.

**DREAD (briefly):** an older scoring model (Damage, Reproducibility, Exploitability, Affected users, Discoverability), each scored and averaged. Microsoft stopped using it internally because scores were subjective and inconsistent. You may see it in interviews; a simple matrix, or CVSS for known vulnerabilities, is more common today.

**Risk decisions**

| Decision | Meaning | Example |
| --- | --- | --- |
| Mitigate | Add controls to reduce likelihood or impact | Add `hospital_id` checks for T3 |
| Accept | Business knowingly lives with it (documented, with an owner) | Accept that Admins can see all hospitals; audit instead |
| Transfer | Shift impact to someone else | Cyber insurance; using a managed identity provider |
| Avoid | Remove the feature or data | Don't store diagnoses at all if the claim flow doesn't need them |

## 7. Question 3: Mitigations Mapped to Pages

| STRIDE | Typical mitigations | Where in this section |
| --- | --- | --- |
| Spoofing | Strong authentication, MFA, token validation, mTLS for services | Authentication Done Right; JWT Security; OAuth 2.0 & OpenID Connect |
| Tampering | Authorization, validation, parameterised queries, signatures, integrity checks | Injection; Insecure Deserialization & Mass Assignment; Cryptography for Developers |
| Repudiation | Audit logging, synchronised clocks, tamper-evident storage | Logging, Monitoring & Incident Response |
| Information disclosure | Access control, encryption, minimisation, safe errors, headers | Broken Access Control & IDOR; Encryption in Transit & at Rest; Protecting Sensitive Data (PII & PHI) |
| Denial of service | Rate limiting, size limits, timeouts, quotas, autoscaling | API Security; File Upload Security |
| Elevation of privilege | Least privilege, policies, DTOs, sandboxing | Authorization Models; Security Principles |

Write mitigations as **testable** tickets: "`GET /api/claims/{id}` returns 404 when the claim's hospital differs from the caller's `hospital_id` (integration test)" is better than "fix authorization".

## 8. Attack Trees (Briefly)

An attack tree puts an attacker goal at the root and breaks it into ways to achieve it. Children are OR (any one works) unless marked AND (all needed). Useful for one high-value goal.

```mermaid
graph TD
    G["Goal: read another hospital's<br/>patient claims"] --> A["Abuse the API"]
    G --> B["Steal an authorised<br/>user's session"]
    G --> C["Access the database<br/>directly"]
    A --> A1["IDOR: change claim ID"]
    A --> A2["SQL injection in search"]
    A --> A3["Old v1 endpoint<br/>without checks"]
    B --> B1["Stored XSS in portal"]
    B --> B2["Phished password,<br/>no MFA"]
    C --> C1["Leaked connection string"]
    C --> C2["DB exposed to Internet"]
```

Each leaf should map to a mitigation (or an accepted risk). If a leaf has no defence, you have found work.

## 9. Question 4: Did We Do a Good Enough Job?

- Is every high and critical threat mitigated, accepted by a named owner, or scheduled?
- Do mitigations have tests (unit/integration tests for authorization, ZAP scans against a local build)?
- Was the model updated when the design changed (new endpoint, new data store)?
- Were any production incidents or pen-test findings missing from the model? Add a question to your checklist so they are caught next time.

Store the model next to the code (for example `docs/threat-model.md` plus the diagram source) so it is reviewed in pull requests and versioned.

## 10. Tools

| Tool | What it is | Notes |
| --- | --- | --- |
| **Whiteboard / mermaid in Markdown** | Draw the DFD, list threats in a table | Often enough; lives in the repo |
| **Microsoft Threat Modeling Tool** | Free Windows desktop tool; draw DFDs with templates; auto-generates STRIDE threats per element | Generated lists are long; triage them |
| **OWASP Threat Dragon** | Open-source, web or desktop; DFDs with STRIDE/LINDDUN/CIA threats; stores models as JSON | Good for teams on any OS; JSON can be committed |
| **Card games** (Elevation of Privilege, Cornucopia) | Gamified brainstorming of threats | Good for getting developers engaged |
| **Threat modelling-as-code** (e.g. pytm, Threagile) | Describe architecture in code, generate diagrams and threats | Fits CI; check project maintenance status |

Tool features and maintenance status change; check the project pages for current versions.

## 11. Lightweight Threat Modelling in Sprint Planning

You do not need a big workshop for every story. A 10-minute check during refinement catches most issues:

```text
For any story that touches auth, sensitive data, files, external calls or new endpoints:

1. What changes?        New endpoint / data / integration / role? Sketch the flow.
2. What's sensitive?    PHI, money, credentials, admin actions?
3. Who could misuse it? Wrong role, wrong hospital, anonymous, bot, insider?
4. STRIDE quick pass:   S T R I D E: one line each, skip what doesn't apply.
5. Acceptance criteria: Add security ACs + tests (e.g. "Viewer gets 403 on approve").
6. Big change?          Schedule a full threat model session.
```

**Example story:** "As an officer I can export my hospital's claims to CSV."

- I: export must be filtered by `hospital_id`; columns limited (no DOB).
- D: cap rows; async job for large exports; rate limit.
- T: CSV injection: cells starting with `=`, `+`, `-`, `@` can be interpreted as formulas by spreadsheet apps; prefix or escape them.
- R: audit who exported what and when.
- Security ACs: "Officer at hospital 1 exporting gets only hospital 1 rows (integration test)."

## 12. Practice

1. **Classify with STRIDE.** (a) An officer edits the JSON to approve a claim for 1,200,000 instead of 120,000. (b) Error pages show the SQL query and connection string. (c) Refresh tokens never expire. (d) No record exists of who rejected claim 1004.
   *Answer:* (a) Tampering (and elevation if the field shouldn't be client-set); (b) Information disclosure; (c) Spoofing; (d) Repudiation.
2. **Trust boundaries.** Where are the trust boundaries in "the API calls the external hospital directory with a hospital name typed by the user, and stores the returned address"?
   *Answer:* Browser to API (user input), API to external API (outbound request and untrusted response), API to database (storing external data). Validate the input, restrict the outbound host, validate and encode the response before storing and displaying it.
3. **Rate the risk.** Login endpoint has no rate limit; MFA is enforced for all users. Likelihood and impact?
   *Answer:* Likelihood of account takeover Medium to Low (MFA stops most), but denial of service/lockout Medium. Impact Medium. Overall Medium: add rate limiting.
4. **Write testable mitigations** for T4 (Viewer or creator approves a claim).
   *Answer:* "`POST /api/claims/1007/approve` returns 403 for a Viewer"; "returns 403 when the caller is the claim's creator"; "returns 409 if status is not Pending".
5. **Attack tree.** Add two leaves under "Steal an authorised user's session".
   *Answer:* Token stored in `localStorage` and read by injected script; refresh token leaked via logs or a referrer header.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Threat modelling finds design flaws early; do it at design time and on significant changes.
- The four questions: what are we building, what can go wrong, what are we doing about it, did we do a good enough job.
- DFDs show external entities, processes, data stores, data flows and trust boundaries; threats cluster at trust boundaries.
- STRIDE: Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege.
- Rate risks with likelihood x impact; DREAD is older and subjective.
- Decide per threat: mitigate, accept (with an owner), transfer or avoid.
- Mitigations should be testable acceptance criteria.
- Attack trees help analyse one high-value goal.
- Keep the model in the repo and update it; use a lightweight version in sprint refinement.

**Cheat sheet**

```text
4 questions   What are we building? What can go wrong? What will we do? Did we do enough?
DFD           External entity | Process | Data store | Data flow | Trust boundary
STRIDE        Spoofing->authn  Tampering->integrity  Repudiation->audit
              Info disclosure->confidentiality  DoS->availability  EoP->authz
Per element   Entity: S,R   Process: all   Store: T,I,D (+R for logs)   Flow: T,I,D
Risk          Likelihood (H/M/L) x Impact (H/M/L) -> Low / Medium / High / Critical
Decisions     Mitigate | Accept (owner) | Transfer | Avoid
Tools         Whiteboard/mermaid, Microsoft Threat Modeling Tool, OWASP Threat Dragon
Sprint check  Change? Sensitive? Misuser? STRIDE pass? Security ACs? Need full session?
```

**Checklist**

- [ ] State the four questions of threat modelling
- [ ] Draw a DFD of the Claims platform with trust boundaries
- [ ] Explain each STRIDE category with a Claims example
- [ ] Apply STRIDE per element to the Claims API
- [ ] Rate a threat using a likelihood x impact matrix
- [ ] Choose mitigate / accept / transfer / avoid with justification
- [ ] Turn a threat into a testable acceptance criterion
- [ ] Sketch an attack tree for one goal
- [ ] Run a 10-minute threat check during sprint refinement

**Interview questions (short answers)**

1. **What is threat modelling?** A structured analysis of a system's design to identify potential threats and decide on mitigations before or while building it.
2. **When should you threat model?** At design time for new systems and whenever a change adds sensitive data, new trust boundaries, integrations or auth changes.
3. **What are the four questions?** What are we building? What can go wrong? What are we going to do about it? Did we do a good enough job?
4. **What is STRIDE?** Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege.
5. **What is a trust boundary?** A point where data or control passes between components with different trust levels, such as browser to API.
6. **Which STRIDE threats apply to a data store?** Mainly tampering, information disclosure and denial of service; repudiation for audit logs.
7. **What is DREAD and why is it less used?** A scoring model (Damage, Reproducibility, Exploitability, Affected users, Discoverability); it is subjective and gave inconsistent scores.
8. **What are the options for handling a risk?** Mitigate, accept, transfer or avoid.
9. **What is an attack tree?** A tree with an attacker goal at the root and ways to achieve it as branches, used to find undefended paths.
10. **Name two threat modelling tools.** Microsoft Threat Modeling Tool and OWASP Threat Dragon.
11. **What is the output of a threat model?** A diagram, a rated threat list, decisions and owners, and backlog items or tests for mitigations.
12. **How do you keep threat modelling lightweight in agile teams?** A short STRIDE checklist during refinement for risky stories, security acceptance criteria, and full sessions only for major changes.
13. **Give a repudiation threat and mitigation for the Claims API.** An officer denies approving a claim; mitigate with an append-only audit log recording user, time and change.
