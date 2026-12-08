# Introduction to Application Security

Why security is part of every developer's job, the vocabulary you need (CIA triad, assets, threats, vulnerabilities, risk), where real breaches come from, the secure development lifecycle, and how this section uses the Claims platform as a running example.

## 1. Why Developers Own Security

Application security is the practice of designing, building and running software so that it keeps working correctly **even when someone is actively trying to misuse it**. Firewalls and network teams protect the perimeter, but most modern attacks arrive through perfectly valid HTTPS requests to your own endpoints. Only the code can decide whether `GET /api/claims/1002` should return data to the caller who asked.

**Shift left**

"Shift left" means moving security activities earlier in the lifecycle (to the left on a timeline that runs from design to production):

| Stage | Security activity | Cost to fix a flaw found here |
| --- | --- | --- |
| Requirements | Identify sensitive data, regulations, abuse cases | Very low: change a sentence |
| Design | Threat modelling, choose auth model | Low: change a diagram |
| Code | Secure coding, code review, SAST in the IDE | Low to medium: change a few lines |
| Test | DAST (ZAP), security unit tests | Medium: rework, retest |
| Production | Pen tests, bug bounty, incident response | High: hotfix, breach notification, lost trust, fines |

The exact multipliers quoted in old studies vary and are debated, but the direction is not: a missing authorization check found in a pull request costs minutes; the same check found after patient data has leaked costs a breach response, regulatory reporting and reputation.

**What this means day to day**

- Every pull request is a security decision: new endpoint, new query, new dependency, new config flag.
- "Security will review it later" does not scale. A security team cannot read every line; developers can.
- Secure defaults in frameworks (ASP.NET Core, Angular, React, EF Core) do most of the work **if you do not switch them off**.

## 2. The CIA Triad and Friends

The classic model of what "secure" means for information:

| Property | Meaning | Claims platform example | Typical controls |
| --- | --- | --- | --- |
| **Confidentiality** | Only authorised people can read the data | A Viewer at City Care must not see Lifeline's claims or any patient's diagnosis | Authentication, authorization, encryption, data minimisation |
| **Integrity** | Data is not changed in unauthorised or undetected ways | Nobody can change claim 1002's `Amount` from 120000 to 12000000 or flip `Status` to `Approved` without permission | Authorization, validation, signatures, hashing, audit logs, DB constraints |
| **Availability** | The system is usable when needed | Hospitals can submit claims during a busy month-end | Rate limiting, resource limits, redundancy, backups, DDoS protection |

Two more properties are commonly added:

| Property | Meaning | Example |
| --- | --- | --- |
| **Authenticity** | You can trust who (or what) sent something | The JWT on a request was really issued by our identity provider; the uploaded document really came from the logged-in officer |
| **Non-repudiation** | Someone cannot credibly deny an action they took | An audit record shows officer `kabir` approved claim 1007 at 10:42 UTC from a signed-in session, stored in an append-only log |

Many security bugs are easiest to reason about by asking "which letter does this break?". SQL injection usually breaks all three; a missing rate limit mostly breaks availability; an IDOR breaks confidentiality (and integrity, if it allows writes).

## 3. Core Vocabulary

| Term | Definition | Claims example |
| --- | --- | --- |
| **Asset** | Something of value you need to protect | Patient records, claim amounts, JWT signing key, the approval workflow, the company's reputation |
| **Threat** | Something that could cause harm to an asset | A curious officer browsing other hospitals' claims; a criminal group seeking health data to sell |
| **Threat actor** | Who might carry out the threat | External attacker, malicious insider, compromised partner, automated bot |
| **Vulnerability** | A weakness that a threat can use | `GET /api/claims/{id}` does not check `hospital_id` |
| **Exploit** | A technique that uses a vulnerability | Changing the ID in the URL from 1007 to 1002 |
| **Attack surface** | All the places input enters or data leaves | Every endpoint, header, uploaded file, queue message, admin page, CI pipeline |
| **Risk** | Likelihood of a threat exploiting a vulnerability x impact if it does | High likelihood (trivial to try) x high impact (PHI exposure) = critical |
| **Control / mitigation** | Something that reduces likelihood or impact | Resource-based authorization; query filtered by `hospital_id`; audit alert on unusual access |
| **Residual risk** | Risk remaining after controls | Insider with legitimate access misusing it; reduced by auditing, not eliminated |

A useful sentence: *a **threat actor** uses an **exploit** against a **vulnerability** to harm an **asset**; **risk** is how likely and how bad that is; **controls** reduce it.*

## 4. Security vs Compliance

| | Security | Compliance |
| --- | --- | --- |
| Goal | Actually prevent and detect harm | Demonstrate you meet a standard or law |
| Driven by | Threats to your system | Regulators, auditors, customers |
| Examples | Parameterised queries, MFA, least privilege | GDPR, HIPAA, India's DPDP Act, PCI DSS, ISO 27001, SOC 2 |
| Failure mode | Breach | Fine, failed audit, lost contract |

Compliance is a **floor**, not a ceiling. A system can pass an audit and still have an injectable endpoint; equally, good security engineering usually makes compliance much easier because the evidence (access controls, logs, encryption, reviews) already exists. For the Claims platform, health data almost certainly falls under one or more privacy laws depending on where you operate; check with your legal or compliance team rather than guessing which ones apply.

## 5. Where Breaches Come From

Industry breach reports (for example the annual Verizon Data Breach Investigations Report) change their numbers every year, so treat any specific percentage with caution. The **recurring themes**, however, are stable:

| Source | What happens | Where this section covers it |
| --- | --- | --- |
| **Stolen or weak credentials** | Reused passwords, phishing, leaked API keys, no MFA | Password Storage & Hashing, Authentication Done Right, Secrets Management |
| **Misconfiguration** | Public storage bucket, debug pages in production, permissive CORS, default passwords | Security Misconfiguration, Cloud & Container Security Basics |
| **Vulnerable dependencies** | An old NuGet/npm package with a known CVE; a compromised package | Dependency & Supply Chain Security |
| **Injection and input handling** | SQL injection, XSS, command injection, unsafe deserialization | Injection: SQL, NoSQL & Command Injection; Cross-Site Scripting (XSS) |
| **Broken access control** | IDOR, missing role checks, privilege escalation | Broken Access Control & IDOR, Authorization Models |
| **Human and process** | Insider misuse, social engineering, lost laptops | Logging, Monitoring & Incident Response; Protecting Sensitive Data |

Two observations that matter for developers:

1. **Most breaches do not need clever exploits.** They use a valid password, a forgotten endpoint or a public bucket. Boring controls (MFA, least privilege, inventory, patching) stop a lot.
2. **Detection is often slow.** Breaches are frequently discovered weeks or months later, often by a third party. Logging and monitoring are part of security, not an afterthought.

## 6. Attacker Mindset vs Defender Mindset

| Defender (builder) thinks | Attacker thinks |
| --- | --- |
| "The Angular form only allows numbers in the amount field." | "The API accepts whatever JSON I send. What if the amount is `-1`, `1e30`, or a string?" |
| "Users reach claim details by clicking a row in their list." | "The URL contains `/claims/1007`. What does `/claims/1002` return?" |
| "Only admins see the Approve button." | "The button is hidden, but is `POST /approve` actually protected?" |
| "The file upload is for PDFs." | "What if I upload an `.html` or a 2 GB file named `../../web.config`?" |
| "We have to get everything right." | "I only need one thing to be wrong." |

You do not need to be a penetration tester to think this way. For every feature, ask:

- What input do I trust, and why? (Anything from the client can be changed.)
- What happens if this is called **out of order**, **many times**, by the **wrong user**, with **huge** or **malformed** input?
- If this component were compromised, what else could it reach?

Defenders have one advantage: you know the system. Threat modelling (next pages) turns that knowledge into a structured list of what could go wrong.

## 7. The Secure Software Development Lifecycle

A secure SDLC adds security activities to each phase you already have, rather than a separate "security phase" at the end. Microsoft's SDL, OWASP SAMM and NIST's SSDF (SP 800-218) are well-known frameworks; check their current versions for detail.

```mermaid
graph LR
    A["Requirements<br/>data classification,<br/>abuse cases"] --> B["Design<br/>threat model,<br/>security principles"]
    B --> C["Implement<br/>secure coding,<br/>code review, SAST"]
    C --> D["Verify<br/>security tests,<br/>DAST, dependency scan"]
    D --> E["Release<br/>hardened config,<br/>secrets, sign-off"]
    E --> F["Operate<br/>monitoring, patching,<br/>incident response"]
    F -->|"lessons learned"| A
```

| Phase | Developer activities | Pages |
| --- | --- | --- |
| Requirements | Classify data (PHI, PII, public); write abuse cases ("as a malicious officer I want to approve my own claim") | Protecting Sensitive Data (PII & PHI) |
| Design | Threat model; pick auth and authorization model; plan secrets | Threat Modelling, Security Principles, Authorization Models |
| Implement | Parameterised queries, output encoding, DTOs, validation; peer review | Injection, XSS, Secure Coding in ASP.NET Core |
| Verify | Unit tests for access rules; ZAP baseline scan against a local build; SAST; dependency audit | Security Testing: SAST, DAST & Code Review |
| Release | Security headers, no debug pages, secrets from a vault, least-privilege identities | Security Misconfiguration, DevSecOps & CI/CD Security |
| Operate | Alerts on suspicious behaviour, patch cadence, incident runbooks | Logging, Monitoring & Incident Response |

## 8. The Claims Platform and Why Its Data Is Sensitive

Every page in this section uses the same system so the examples connect.

```mermaid
graph LR
    U["Hospital staff /<br/>claims officers"] --> R["React / Angular<br/>Claims Portal"]
    R -->|"HTTPS + JWT"| API["Claims API<br/>ASP.NET Core 10"]
    API --> DB[("SQL Server<br/>TechNotesDb")]
    API --> FS[("Document storage")]
    API --> IDP["Identity provider<br/>(issues JWTs)"]
```

**Components**

- **Claims API** (ASP.NET Core 10, EF Core, SQL Server `TechNotesDb` with `Patients`, `Policies`, `Hospitals`, `Claims`, `Employees`).
- **Endpoints:** `GET /api/claims`, `GET /api/claims/{id}`, `POST /api/claims`, `POST /api/claims/{id}/approve`, `POST /api/claims/{id}/documents`, `POST /api/auth/login`, `POST /api/auth/refresh`.
- **Roles:** `Admin`, `ClaimsOfficer`, `Viewer`; officers carry a `hospital_id` claim that scopes them to one hospital.
- **Front ends:** React and Angular Claims Portals, plus some plain JavaScript.

**Sample data you will see in examples**

| ClaimId | Patient | Hospital | Amount | Status |
| --- | --- | --- | --- | --- |
| 1001 | Ravi Kumar | City Care | 45000 | Settled |
| 1002 | Ravi Kumar | Lifeline | 120000 | Pending |
| 1003 | Sunita Shah | Lifeline | 30000 | Approved |
| 1007 | Kavya Nair | City Care | 15000 | Pending |

**Why this data is high value**

- **PII:** names, dates of birth, cities. Enough to support identity fraud.
- **PHI:** diagnoses, treatments and hospital visits. Health data cannot be "changed" like a password once leaked, and it is often treated as a special category by privacy law.
- **Financial:** claim amounts and approval decisions. Tampering means fraud; an attacker who can call `/approve` can move money.
- **Trust:** hospitals and patients stop using a platform they believe leaks.

So the Claims platform needs strong confidentiality (scoped access), strong integrity (approvals are authorised and audited) and reasonable availability.

## 9. How This Section Is Organised

| Group | Pages |
| --- | --- |
| Foundations | Introduction to Application Security, Security Principles, Threat Modelling, OWASP Top 10 Overview |
| Input and output vulnerabilities | Injection: SQL, NoSQL & Command Injection; Cross-Site Scripting (XSS); Content Security Policy & Security Headers; Cross-Site Request Forgery (CSRF) & CORS; Server-Side Request Forgery (SSRF); Insecure Deserialization & Mass Assignment; File Upload Security |
| Access and configuration | Broken Access Control & IDOR; Security Misconfiguration; Authorization Models |
| Identity | Password Storage & Hashing; Authentication Done Right; JWT Security; OAuth 2.0 & OpenID Connect |
| Data protection | Cryptography for Developers; Encryption in Transit & at Rest; Secrets Management; Protecting Sensitive Data (PII & PHI) |
| Platform-specific | Secure Coding in ASP.NET Core; Front-End Security (Angular & React); API Security |
| Process and operations | Dependency & Supply Chain Security; Logging, Monitoring & Incident Response; Security Testing: SAST, DAST & Code Review; DevSecOps & CI/CD Security; Cloud & Container Security Basics |
| Wrap-up | Capstone: Securing the Claims Platform; Security Interview Questions & Practice |

Vulnerability pages follow the same pattern: **How it works, Vulnerable code, Fixed code, How to test your app, Checklist**. The Web API section's "API Security Essentials" page is a shorter summary; this section goes deeper.

## 10. Ethics and Authorisation

Security knowledge is dual-use. The rules for using it are simple and non-negotiable:

- **Test only what you own or are explicitly authorised to test.** For this section that means your own local build of the Claims platform (`https://localhost:5001`) or an environment your organisation has given you written permission to test.
- Running scanners such as ZAP, or trying payloads like `' OR 1=1 --`, against someone else's site without permission is likely illegal in most countries (for example under computer misuse laws), regardless of intent.
- Authorised testing has a **scope** (which hosts, which techniques, which dates) and **rules of engagement**. Stay inside them.
- If you find a vulnerability in someone else's product, use their **responsible disclosure** process (a `security.txt` file, a bug bounty programme, or a security contact). Do not access more data than needed to demonstrate the issue, and do not publish details before it is fixed.
- Handle real data in tests carefully: use synthetic data (like the sample patients here) rather than copies of production PHI.

The payloads in this section are deliberately minimal and illustrative. They show **why** a defence is needed, not how to attack real systems.

## 11. Practice

1. **Classify the impact.** For each issue say which CIA property is mainly broken: (a) a Viewer can call `POST /api/claims/1002/approve`; (b) the claims list endpoint has no page-size limit and a client requests 10 million rows; (c) error responses include patient DOB.
   *Answer:* (a) integrity (and authorization); (b) availability; (c) confidentiality.
2. **Vocabulary.** In "an officer changes the ID in `/api/claims/1007` to `1002` and sees another hospital's claim", name the asset, vulnerability, exploit and a control.
   *Answer:* Asset: claim 1002 and patient data. Vulnerability: no per-object authorization. Exploit: ID tampering. Control: check `hospital_id` on every claim lookup and filter queries by it.
3. **Shift left.** Pick one feature (document upload) and list one security activity for requirements, design, code and test.
   *Answer (example):* Requirements: documents may contain PHI, max 10 MB, PDF/JPEG only. Design: store outside web root, malware scan, threat model the upload flow. Code: validate size and magic bytes, generate server-side file names. Test: unit test rejecting `.html` and oversize files; ZAP scan of the local endpoint.
4. **Attacker mindset.** List three questions an attacker would ask about `POST /api/auth/login`.
   *Answer:* Is there rate limiting or lockout? Do error messages reveal whether a username exists? Is the response or token different for admin accounts, and can I influence it?

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Most attacks come through your application's legitimate interfaces; only code can enforce business rules like "officers see only their hospital's claims".
- Fixing security flaws early (design, code review) is far cheaper than after release.
- CIA: confidentiality, integrity, availability; plus authenticity and non-repudiation.
- Risk = likelihood x impact; controls reduce one or both; some residual risk always remains.
- Compliance is a minimum; security is about real threats.
- Common breach sources: credentials, misconfiguration, vulnerable dependencies, injection, broken access control. Specific statistics change yearly.
- Think like an attacker: every client-side check can be bypassed; ask "what if this is called by the wrong user, out of order, many times, with malformed input?".
- Security belongs in every SDLC phase.
- Only test systems you own or are authorised to test; use responsible disclosure.

**Cheat sheet**

```text
CIA            Confidentiality | Integrity | Availability  (+ Authenticity, Non-repudiation)
Risk           Likelihood x Impact
Chain          Threat actor -> exploit -> vulnerability -> asset harmed
Controls       Prevent (authz, validation) | Detect (logs, alerts) | Respond (runbooks, revoke keys)
Shift left     Requirements -> Design (threat model) -> Code (review, SAST) -> Test (DAST) -> Operate (monitor)
Breach themes  Credentials | Misconfiguration | Vulnerable deps | Injection | Broken access control
Ethics         Own it or have written permission. Stay in scope. Disclose responsibly.
Claims data    PII (name, DOB) + PHI (diagnosis) + financial (amounts, approvals) = high value
```

**Checklist**

- [ ] Explain shift left and why late fixes cost more
- [ ] Define the CIA triad with a Claims example for each, plus authenticity and non-repudiation
- [ ] Distinguish asset, threat, vulnerability, exploit, risk and control
- [ ] Explain the difference between security and compliance
- [ ] Name the most common sources of breaches without quoting made-up statistics
- [ ] Describe the attacker mindset and apply it to one endpoint
- [ ] List a security activity for each SDLC phase
- [ ] Explain why claims data is sensitive (PII, PHI, financial)
- [ ] State the rules for authorised testing and responsible disclosure

**Interview questions (short answers)**

1. **What is application security?** Designing, building and operating software so it behaves correctly and protects its data even when someone tries to misuse it.
2. **What does "shift left" mean?** Doing security activities earlier in the lifecycle (requirements, design, coding) where flaws are cheaper to fix.
3. **What is the CIA triad?** Confidentiality, integrity and availability: the core properties of secure information.
4. **What is non-repudiation?** Being able to prove that a specific party performed an action, so they cannot credibly deny it; usually via authentication plus tamper-evident audit logs or signatures.
5. **Threat vs vulnerability vs risk?** A threat is a potential cause of harm; a vulnerability is a weakness it can use; risk is the likelihood and impact of that happening.
6. **Is a compliant system secure?** Not necessarily. Compliance shows you meet a standard; you can still have exploitable bugs.
7. **What are common root causes of breaches?** Stolen or weak credentials, misconfiguration, unpatched or vulnerable dependencies, injection and broken access control.
8. **Why can't you rely on front-end validation?** Attackers call the API directly and can send any request; the server must enforce every rule.
9. **What is a secure SDLC?** A development lifecycle with security activities built into each phase: threat modelling, secure coding, review, testing, hardened release and monitoring.
10. **What is attack surface?** All points where input enters or data leaves the system; reducing it reduces opportunities for attack.
11. **What is residual risk?** The risk that remains after controls are applied, which the business must accept, transfer or further reduce.
12. **What should you do if you find a vulnerability in another company's site?** Stop, do not access more data, and report it via their disclosure process or security contact.
13. **Why is health data especially sensitive?** It is personal, cannot be changed once leaked, can enable discrimination or fraud, and is usually specially protected by law.
