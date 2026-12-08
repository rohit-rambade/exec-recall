# OWASP Top 10 Overview

What OWASP is, the OWASP Top 10 (2021) and the 2025 update, the OWASP API Security Top 10 (2023), the ASVS and Cheat Sheet Series, and how to use these lists sensibly, all mapped to the pages in this section and to the Claims platform.

## 1. What OWASP Is

The **Open Worldwide Application Security Project (OWASP)** is a non-profit foundation that produces free, open application security resources. It is community-driven and vendor-neutral. (It was previously called the Open *Web* Application Security Project; the name changed in 2023.)

**Flagship resources developers use most**

| Resource | What it is | Use it for |
| --- | --- | --- |
| **OWASP Top 10** | Awareness document: the ten most critical web application security risk categories | Shared vocabulary, training, prioritising |
| **API Security Top 10** | Same idea for APIs | Reviewing REST/GraphQL APIs like the Claims API |
| **ASVS** (Application Security Verification Standard) | Detailed, testable security requirements in levels | Requirements, design reviews, test plans |
| **Cheat Sheet Series** | Short, practical guides per topic (e.g. SQL injection prevention, password storage) | How to implement a specific control |
| **ZAP** | Open-source DAST scanner, long known as "OWASP ZAP"; it began as an OWASP project and is now maintained outside OWASP (check current governance at zaproxy.org) | Scanning your own local or test builds |
| **Dependency-Check, CycloneDX** | Dependency scanning and SBOM standard | Supply chain |
| **SAMM** | Software Assurance Maturity Model | Assessing and improving a team's security programme |
| **Juice Shop** | Deliberately vulnerable app for training | Practising safely on a target you run locally |

Apart from ZAP, these live under `owasp.org`. Projects move, rename and change governance over time; check the site for the current state.

## 2. The OWASP Top 10 (2021)

The 2021 edition is the most widely referenced version in courses, tools and interviews. It is based on contributed vulnerability data plus a community survey, and it groups many specific weaknesses (CWEs) into categories.

| # | Category | One-line explanation | Main page(s) here |
| --- | --- | --- | --- |
| A01:2021 | **Broken Access Control** | Users can act outside their intended permissions: IDOR, missing role checks, CORS mistakes, forced browsing | Broken Access Control & IDOR; Authorization Models; Cross-Site Request Forgery (CSRF) & CORS |
| A02:2021 | **Cryptographic Failures** | Sensitive data exposed through missing or weak crypto: no TLS, weak hashing, hard-coded keys | Cryptography for Developers; Encryption in Transit & at Rest; Password Storage & Hashing |
| A03:2021 | **Injection** | Untrusted data interpreted as code or commands: SQL, NoSQL, OS command, LDAP; **XSS is included here** in 2021 | Injection: SQL, NoSQL & Command Injection; Cross-Site Scripting (XSS) |
| A04:2021 | **Insecure Design** | Flaws in the design itself (missing controls, no threat model), which perfect code cannot fix | Threat Modelling; Security Principles |
| A05:2021 | **Security Misconfiguration** | Unsafe defaults, debug features, verbose errors, missing headers, open storage; XXE is included here | Security Misconfiguration; Content Security Policy & Security Headers |
| A06:2021 | **Vulnerable and Outdated Components** | Using libraries, frameworks or runtimes with known vulnerabilities | Dependency & Supply Chain Security |
| A07:2021 | **Identification and Authentication Failures** | Weak login, credential stuffing, poor session handling, missing MFA | Authentication Done Right; JWT Security; OAuth 2.0 & OpenID Connect |
| A08:2021 | **Software and Data Integrity Failures** | Trusting code or data without verifying integrity: unsigned updates, insecure deserialization, compromised CI/CD | Insecure Deserialization & Mass Assignment; DevSecOps & CI/CD Security |
| A09:2021 | **Security Logging and Monitoring Failures** | Attacks are not logged, detected or responded to in time | Logging, Monitoring & Incident Response |
| A10:2021 | **Server-Side Request Forgery (SSRF)** | The server fetches a user-supplied URL and reaches internal systems | Server-Side Request Forgery (SSRF) |

**Notes on the 2021 list**

- Categories are **risk categories**, not single bugs. "Injection" covers dozens of CWEs.
- A04 Insecure Design was new in 2021 and pushes teams towards threat modelling and secure design patterns.
- Earlier editions (2013, 2017) had separate XSS and "Sensitive Data Exposure" categories; older material may use those names.

## 3. The 2025 Update

OWASP released a new edition of the Top 10 in late 2025. Treat the details below as a summary to verify, not a quote: **check owasp.org for the final category names, order and descriptions.**

Changes reported for the 2025 edition include, broadly:

| Theme | What changed (as reported; verify) |
| --- | --- |
| Broken Access Control | Still at the top; SSRF is reported to be folded into this category rather than standing alone |
| Security Misconfiguration | Reported to move up the list |
| Supply chain | "Vulnerable and Outdated Components" broadened into a **software supply chain failures** category covering dependencies, build systems and distribution |
| Cryptographic Failures, Injection, Insecure Design | Still present, at different positions |
| Authentication; Software or Data Integrity; Logging | Still present, with some renaming (e.g. logging and **alerting**) |
| New category | A category about **mishandling exceptional conditions** (improper error handling, failing open, unchecked errors) is reported as new |

**What this means for you:** the underlying defences barely change. Access control, configuration, supply chain, crypto, injection and error handling were all important before and remain so. Pages in this section are organised by vulnerability and control, not by list number, so they apply to both editions. When an interviewer says "OWASP Top 10", ask (or state) which edition; 2021 is still the safest common reference.

## 4. OWASP API Security Top 10 (2023)

APIs have specific risk patterns (object IDs in URLs, rich JSON bodies, machine clients), so OWASP maintains a separate list. The Web API section's "API Security Essentials" page gives a Claims example for each; here is the mapping to this section.

| # | Risk | One-line explanation | Page(s) here |
| --- | --- | --- | --- |
| API1:2023 | Broken Object Level Authorization (BOLA) | Accessing another user's object by changing its ID | Broken Access Control & IDOR |
| API2:2023 | Broken Authentication | Weak token validation, credential stuffing, no lockout | Authentication Done Right; JWT Security |
| API3:2023 | Broken Object Property Level Authorization | Exposing or allowing writes to properties the user shouldn't see or set (data exposure + mass assignment) | Insecure Deserialization & Mass Assignment; Protecting Sensitive Data (PII & PHI) |
| API4:2023 | Unrestricted Resource Consumption | No limits on size, rate, page size, cost | API Security; File Upload Security |
| API5:2023 | Broken Function Level Authorization (BFLA) | Calling admin or privileged functions without the right role | Authorization Models; Broken Access Control & IDOR |
| API6:2023 | Unrestricted Access to Sensitive Business Flows | Automated abuse of a legitimate flow (mass claim submission, scripted approvals) | API Security |
| API7:2023 | Server Side Request Forgery | Server fetches attacker-controlled URLs | Server-Side Request Forgery (SSRF) |
| API8:2023 | Security Misconfiguration | Verbose errors, permissive CORS, exposed docs, missing headers | Security Misconfiguration; Cross-Site Request Forgery (CSRF) & CORS |
| API9:2023 | Improper Inventory Management | Forgotten old versions, undocumented endpoints, shadow environments | API Security; Cloud & Container Security Basics |
| API10:2023 | Unsafe Consumption of APIs | Trusting third-party API responses too much | API Security; Server-Side Request Forgery (SSRF) |

Check owasp.org for any newer API Top 10 edition.

## 5. ASVS and the Cheat Sheet Series

**ASVS (Application Security Verification Standard)**

- A catalogue of specific, testable requirements, e.g. "Verify that the application uses parameterised queries" or "Verify that sensitive data is not logged".
- Organised by chapters (architecture, authentication, session management, access control, validation, cryptography, errors and logging, data protection, communications, configuration and more).
- **Levels**: Level 1 (basic, largely testable from outside), Level 2 (most applications handling sensitive data), Level 3 (high-assurance systems). The Claims platform, handling PHI and money, should aim for **Level 2** at least for its sensitive parts.
- Version 5.0 was released in 2025 and restructured requirements; requirement IDs differ between versions, so always cite the version (e.g. "ASVS 5.0 V1.2.3"). Check the current release.

How to use it: pick the relevant chapters, turn requirements into acceptance criteria or a review checklist, and track which are met.

**Cheat Sheet Series**

Short, practical guides. Ones referenced throughout this section:

| Cheat sheet | Used on page |
| --- | --- |
| SQL Injection Prevention; Query Parameterization | Injection: SQL, NoSQL & Command Injection |
| Cross Site Scripting Prevention; DOM based XSS Prevention | Cross-Site Scripting (XSS) |
| Content Security Policy; HTTP Headers | Content Security Policy & Security Headers |
| Cross-Site Request Forgery Prevention | Cross-Site Request Forgery (CSRF) & CORS |
| Authorization; Insecure Direct Object Reference Prevention | Broken Access Control & IDOR |
| Password Storage; Authentication; Multifactor Authentication | Password Storage & Hashing; Authentication Done Right |
| JSON Web Token (for Java, but concepts apply); OAuth 2.0 | JWT Security; OAuth 2.0 & OpenID Connect |
| File Upload; Deserialization; Mass Assignment | File Upload Security; Insecure Deserialization & Mass Assignment |
| Secrets Management; Logging; Threat Modeling | Secrets Management; Logging, Monitoring & Incident Response; Threat Modelling |
| .NET Security | Secure Coding in ASP.NET Core |

## 6. How to Use These Lists (and How Not To)

| Do | Don't |
| --- | --- |
| Use the Top 10 as a **shared vocabulary** and training baseline | Treat "we passed the Top 10" as "we are secure" |
| Use it to **prioritise** what to learn and test first | Use it as a complete checklist; it is an awareness document |
| Use the **ASVS** when you need actual requirements to verify | Copy all ASVS requirements into every project regardless of risk |
| Map each category to **your** system: where could this happen here? | Assume a category doesn't apply because "we use a framework" |
| Combine with **threat modelling** for business-logic risks the list cannot know about | Ignore logic flaws like "an officer can approve their own claim" because they're not a numbered item |
| Re-check when a **new edition** is released | Fight about which number a bug belongs to; fix the bug |

The Top 10 tells you **where attackers commonly succeed**. Your threat model tells you **where your system is weak**. Use both.

## 7. Mapping to the Claims Platform

| OWASP category (2021) | How it could appear in the Claims platform | Key control |
| --- | --- | --- |
| A01 Broken Access Control | Officer at City Care reads claim 1002 (Lifeline) by ID; Viewer calls `/approve` | Resource-based authorization by `hospital_id`; role policies; fallback policy |
| A02 Cryptographic Failures | Patient DOB stored unencrypted on a backup; JWT signed with a short shared secret | TLS everywhere, TDE/backup encryption, strong keys in Key Vault |
| A03 Injection | `?search=Ravi' OR 1=1 --` concatenated into SQL; patient name with `<img onerror>` rendered via `innerHTML` | Parameterised queries / LINQ; framework output encoding |
| A04 Insecure Design | No maker-checker on approvals; refresh tokens that never expire | Threat modelling; separation of duties; designed token lifetimes |
| A05 Security Misconfiguration | Developer exception page in production; OpenAPI UI public; `AllowAnyOrigin` with credentials | Environment-specific config; headers; hardened defaults |
| A06 Vulnerable Components | An old JSON or image library with a known CVE used by document upload | `dotnet list package --vulnerable`, `npm audit`, Dependabot |
| A07 Authentication Failures | `POST /api/auth/login` with no rate limit; no MFA for Admins | Rate limiting, MFA, strong password hashing |
| A08 Integrity Failures | Polymorphic deserialization of uploaded JSON; CI pipeline pulling an unpinned action | Safe serializers, pinned dependencies and actions, signed artefacts |
| A09 Logging & Monitoring | No audit of who approved claim 1007; no alert when one user reads 500 claims | Audit logs, alerts, incident runbook |
| A10 SSRF | Endpoint fetches a "document URL" and can be pointed at `http://169.254.169.254/` | Prefer uploads; allow-list hosts; block private ranges |

## 8. Testing Your Own App Against the Top 10

Only against systems you own or are authorised to test, such as your local Claims API:

| Activity | Catches (mostly) |
| --- | --- |
| Code review with an OWASP-based checklist | A01, A03, A04, A08 |
| SAST (e.g. Roslyn analysers, Semgrep, CodeQL) | A02, A03, some A05 |
| Dependency scanning (`dotnet list package --vulnerable`, `npm audit`, Dependabot) | A06 |
| DAST: ZAP baseline/API scan against `https://localhost:5001` | A03, A05, some A01 and A07 |
| Integration tests for authorization rules (per role, per hospital) | A01 |
| Configuration review / IaC scanning | A05 |
| Log review and alert tests | A09 |

```bash
# ZAP API scan against your own local build (Docker), using the OpenAPI document
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-api-scan.py \
  -t http://host.docker.internal:5000/openapi/v1.json -f openapi -r zap-report.html
```

Image names and script options change; check the ZAP documentation. Scanners find some categories well (misconfiguration, reflected injection) and others poorly (access control, business logic), which is why tests and review matter.

## 9. Practice

1. **Classify (2021).** (a) `Html.Raw(patient.Name)` in a Razor view. (b) An old Newtonsoft.Json version with a known CVE. (c) Error responses include stack traces in production. (d) Officers can approve their own claims.
   *Answer:* (a) A03 Injection (XSS); (b) A06 Vulnerable and Outdated Components; (c) A05 Security Misconfiguration; (d) A04 Insecure Design (and A01 if a check exists but is missing on one path).
2. **API list.** A Viewer calls `DELETE /api/claims/1001` and it works. Which API Top 10 risk?
   *Answer:* API5:2023 Broken Function Level Authorization.
3. **API list.** `GET /api/patients/101` returns DOB, gender and all policies to a screen that shows only the name. Which risk?
   *Answer:* API3:2023 Broken Object Property Level Authorization (excessive data exposure).
4. **Usage.** A manager says "we've covered the OWASP Top 10, so we don't need a threat model". Respond.
   *Answer:* The Top 10 is an awareness list of common categories, not a complete set of requirements; it cannot know about our business rules (maker-checker, hospital scoping). Threat modelling plus ASVS-based requirements cover what the list does not.
5. **Editions.** Why should you say which edition you mean?
   *Answer:* Category names and order differ between 2017, 2021 and 2025 (e.g. XSS was separate in 2017, inside Injection in 2021; SSRF reportedly merged into access control in 2025).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- OWASP is a non-profit producing free, vendor-neutral security resources.
- The Top 10 (2021) is the common reference: A01 Broken Access Control to A10 SSRF.
- A 2025 edition exists; verify its names and order at owasp.org. Supply chain and exceptional-condition handling get more emphasis.
- The API Security Top 10 (2023) starts with BOLA and covers APIs' specific risks.
- ASVS gives testable requirements by level; Level 2 suits apps with sensitive data like Claims.
- Cheat sheets explain how to implement specific controls.
- Lists are awareness and prioritisation tools, not complete checklists; combine with threat modelling.
- Scanners cover some categories well and access control/business logic poorly.

**Cheat sheet**

```text
OWASP Top 10 (2021)
A01 Broken Access Control          A06 Vulnerable & Outdated Components
A02 Cryptographic Failures         A07 Identification & Authentication Failures
A03 Injection (incl. XSS)          A08 Software & Data Integrity Failures
A04 Insecure Design                A09 Security Logging & Monitoring Failures
A05 Security Misconfiguration      A10 Server-Side Request Forgery

2025 edition (verify on owasp.org): access control still #1 (SSRF folded in),
misconfiguration up, supply chain failures broadened, new "mishandling of exceptional conditions".

OWASP API Security Top 10 (2023)
API1 BOLA   API2 Broken Authentication   API3 Broken Object Property Level Authz
API4 Unrestricted Resource Consumption   API5 BFLA   API6 Sensitive Business Flows
API7 SSRF   API8 Security Misconfiguration   API9 Improper Inventory Mgmt
API10 Unsafe Consumption of APIs

ASVS levels: L1 basic | L2 most apps with sensitive data | L3 high assurance
```

**Checklist**

- [ ] Explain what OWASP is and name four of its resources
- [ ] List the 2021 Top 10 with a one-line explanation each
- [ ] Describe the main themes of the 2025 update and where to verify them
- [ ] List the API Security Top 10 (2023) and give a Claims example of BOLA and BFLA
- [ ] Explain ASVS levels and which suits the Claims platform
- [ ] Explain why the Top 10 is not a complete checklist
- [ ] Map each 2021 category to a Claims platform risk and control
- [ ] Say which testing techniques catch which categories

**Interview questions (short answers)**

1. **What is OWASP?** The Open Worldwide Application Security Project, a non-profit that publishes free application security standards, tools and guides.
2. **What is the OWASP Top 10?** An awareness document listing the ten most critical web application security risk categories, updated every few years.
3. **What is #1 in the 2021 Top 10?** A01 Broken Access Control.
4. **Where is XSS in the 2021 list?** Inside A03 Injection.
5. **What is Insecure Design?** Weaknesses caused by missing or ineffective security design, such as no maker-checker or no rate limiting by design; code fixes alone can't solve them.
6. **What changed in the 2025 edition?** Broadly: access control still first with SSRF merged in, misconfiguration higher, a broader supply chain category, and a new category on mishandling exceptional conditions; verify exact names on owasp.org.
7. **What is BOLA?** Broken Object Level Authorization: the API doesn't check that the caller may access the specific object ID requested.
8. **What is the ASVS?** The Application Security Verification Standard: a list of testable security requirements organised by chapter and level.
9. **Which ASVS level for a health claims app?** At least Level 2, because it handles sensitive personal and health data.
10. **Is the Top 10 a checklist?** No. It's an awareness and prioritisation tool; use ASVS and threat modelling for complete requirements.
11. **Which Top 10 categories are hard for scanners?** Broken access control, insecure design and business logic flaws.
12. **What is API3:2023?** Broken Object Property Level Authorization: exposing sensitive properties or allowing clients to set properties they shouldn't (combines excessive data exposure and mass assignment).
13. **What are the OWASP Cheat Sheets?** Concise, practical guides on implementing specific security controls.
