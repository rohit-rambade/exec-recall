# Protecting Sensitive Data (PII & PHI)

The Claims platform handles patient names, dates of birth, diagnoses and claim documents: personal and health data. This page covers classifying that data, collecting and returning less of it, masking, keeping it out of logs, retention and deletion, pseudonymisation, audit trails, data residency, breach basics, how regulations such as India's DPDP Act, GDPR and HIPAA shape the work, and tests that prove responses don't leak extra fields.

> This page is engineering guidance, not legal advice. Laws, rules and their interpretations change; check current official sources and involve your legal/privacy team.

## 1. What PII and PHI Are

**PII (personally identifiable information)** is any information that identifies a person directly or in combination. Laws use their own terms ("personal data" in GDPR and India's DPDP Act). **PHI (protected health information)** is a HIPAA term for individually identifiable health information held by covered entities and their business associates; many other laws treat health data as a specially protected category.

| Data in the Claims platform | Category | Why it's sensitive |
| --- | --- | --- |
| Patient name (Ravi Kumar, Sunita Shah) | PII (direct identifier) | Identifies the person |
| Date of birth, gender, city | PII (quasi-identifiers) | Combined, they can re-identify people in "anonymous" data |
| Phone, email, address | PII (contact) | Enables contact, phishing, stalking |
| National ID / policy number | PII (unique identifier) | Fraud, identity theft, linking across systems |
| Diagnosis, treatment, hospital visited | Health data / PHI | Discrimination, embarrassment, high regulatory impact |
| Claim amount (45000, 120000) linked to a patient | Financial + health | Reveals medical events and finances |
| Claim documents (discharge summaries, bills, scans) | Health data / PHI, often bulk | Contain everything above in unstructured form |
| Employee user ids, IPs in logs | PII (about staff) | Still personal data |

Combining data raises sensitivity: "Claim 1002, Lifeline, 120000, Pending" is operational data; add "Ravi Kumar, DOB 1985-03-14, diagnosis: cardiac surgery" and it is highly sensitive health data.

## 2. Data Classification

Label data so engineers know the rules without a legal debate every sprint.

| Level | Examples | Rules |
| --- | --- | --- |
| **Public** | Hospital names, public docs | No restrictions |
| **Internal** | Claim counts, aggregate dashboards | Staff only |
| **Confidential** | Patient names, contact details, claim amounts, staff records | Need-to-know access, encryption in transit and at rest, no logging of values |
| **Restricted** | Diagnoses, claim documents, DOB + national ID, credentials | Strongest controls: column encryption, access logging on every read, masking by default, no export to dev/test |

Put the classification **in code** so tooling can use it:

```csharp
public sealed class Patient
{
    public int PatientId { get; set; }

    [Confidential] public string Name { get; set; } = "";
    [Restricted]   public DateOnly DateOfBirth { get; set; }
    [Restricted]   public string? NationalId { get; set; }
    [Confidential] public string City { get; set; } = "";
}
```

The attributes can drive log redaction (section 5), API response tests (section 13), and documentation. .NET 8+ also offers `Microsoft.Extensions.Compliance.Classification` for this purpose (section 5).

## 3. Data Minimisation: Collect Less, Return Less

Data you don't have can't leak. Minimisation is both a security control and a legal principle in GDPR and the DPDP Act.

**Collect less**

- Do you need the full national ID, or only to verify it once? Store a verification flag or last 4 characters.
- Do you need full DOB, or only age band / year for eligibility?
- Don't accept free-text "notes" fields that attract diagnoses when a coded field would do.

**Return less**: the most common real-world leak is an API returning whole entities.

```csharp
// VULNERABLE: returns the entity; JSON includes dateOfBirth, nationalId, nested policies
[HttpGet]
public async Task<IEnumerable<Claim>> List() =>
    await db.Claims.Include(c => c.Policy).ThenInclude(p => p.Patient).ToListAsync();
```

```csharp
// FIXED: a list DTO with only what the claims grid shows
public sealed record ClaimListItemDto(
    int ClaimId, string PatientDisplayName, string HospitalName,
    decimal Amount, string Status, DateOnly ClaimDate);

[HttpGet]
public async Task<IEnumerable<ClaimListItemDto>> List(CancellationToken ct) =>
    await VisibleClaims(User)                                   // hospital-scoped (Authorization Models)
        .Select(c => new ClaimListItemDto(
            c.ClaimId,
            c.Policy.Patient.Name,
            c.Hospital.Name,
            c.Amount,
            c.Status.ToString(),
            c.ClaimDate))
        .ToListAsync(ct);
```

| Screen / consumer | Needs | Does not need |
| --- | --- | --- |
| Claims grid | Claim id, patient display name, hospital, amount, status | DOB, national ID, diagnosis, documents |
| Claim detail (officer, in scope) | Diagnosis code, documents list | National ID in full |
| Reporting / analytics | Aggregates, hospital, month, amount bands | Names; use pseudonymous ids |
| Front-end state / local storage | Ids and display fields | Restricted data (never cache it in `localStorage`) |

Also apply minimisation to **search endpoints** (don't allow `?dob=` search by Viewers), **exports** (CSV of all patients is a breach waiting to happen), and **error messages** (no record contents in ProblemDetails).

## 4. Masking in UI and APIs

Masking shows enough to be useful without exposing the full value.

| Value | Masked |
| --- | --- |
| National ID `1234-5678-9012` | `XXXX-XXXX-9012` |
| Phone `+91 98765 43210` | `+91 XXXXX X3210` |
| Name `Kavya Nair` (low-privilege view) | `Kavya N.` |
| DOB `1990-04-12` | `1990` or age band `30-39` |
| Email `ravi.kumar@example.com` | `r***@example.com` |

**Mask on the server.** Masking in the front end (CSS, Angular pipes, React formatting) is cosmetic; the full value is still in the JSON response and dev tools.

```csharp
public static class Mask
{
    public static string Last4(string? value) =>
        string.IsNullOrEmpty(value) || value.Length <= 4
            ? "****"
            : new string('X', value.Length - 4) + value[^4..];
}

// DTO built per caller's permission
var dto = new PatientDto(
    p.PatientId,
    p.Name,
    NationalId: User.HasPermission("patients:read-full-id") ? p.NationalId : Mask.Last4(p.NationalId));
```

Provide "reveal" as a separate, authorised, audited endpoint (`POST /api/patients/{id}/reveal-national-id` with a reason) rather than always sending the full value.

## 5. Redaction in Logs

Logs are copied to many systems, kept for a long time, and read by many people. Treat them as a data store with weaker controls.

**Never log:** passwords, tokens (access, refresh, reset), API keys, connection strings, full request/response bodies for patient endpoints, claim document contents, full national IDs, diagnoses.

**Log instead:** ids and outcomes: `ClaimId`, `UserId`, `HospitalId`, status codes, durations, correlation ids.

```csharp
// VULNERABLE
logger.LogInformation("Login {@Request}", loginRequest);                 // includes Password
logger.LogInformation("Claim created {@Claim}", claim);                  // entity graph with patient
logger.LogDebug("Auth header {Header}", Request.Headers.Authorization);  // bearer token

// FIXED
logger.LogInformation("Login attempt for {UserName}", loginRequest.UserName);
logger.LogInformation("Claim {ClaimId} created for hospital {HospitalId}", claim.ClaimId, claim.HospitalId);
```

**Serilog destructuring policies** stop accidental `{@Object}` leaks centrally:

```csharp
builder.Host.UseSerilog((ctx, cfg) => cfg
    .ReadFrom.Configuration(ctx.Configuration)
    .Destructure.ByTransforming<LoginRequest>(r => new { r.UserName })          // drop Password
    .Destructure.ByTransforming<Patient>(p => new { p.PatientId })              // ids only
    .Destructure.ByTransforming<Claim>(c => new { c.ClaimId, c.HospitalId, c.Status })
    .Destructure.ToMaximumDepth(3)
    .Destructure.ToMaximumStringLength(500));
```

The `Destructurama.Attributed` package lets you mark properties with `[NotLogged]` or `[LogMasked]` instead.

**.NET redaction (8+):** `Microsoft.Extensions.Compliance.Redaction` with data classification attributes and `builder.Logging.EnableRedaction()` redacts classified values in source-generated log methods. Check current docs for setup; the APIs have evolved.

**Also check:** request logging middleware (`UseHttpLogging` with request/response bodies), exception messages that include values, EF Core `EnableSensitiveDataLogging()` (development only; it logs parameter values), APM/telemetry tools capturing query strings and bodies, and front-end error trackers capturing form fields.

## 6. Retention and Deletion

Keep data only as long as there is a purpose and a legal basis; insurance and health records often have **minimum** retention periods set by regulators, so the policy is "as long as required, then delete".

| Data | Example retention rule (illustrative; set by your legal team) |
| --- | --- |
| Claims and claim documents | N years after claim closure, per insurance regulation |
| Application logs with user ids | 30-90 days |
| Audit logs of PHI access | Longer; often years |
| Rejected applications, abandoned drafts | Short; delete after weeks |
| Backups | Rolling window; deleted data ages out of backups |

Implementation:

- Store a `RetainUntil` or `ClosedAt` date; a background job (see Background Services in Web API) hard-deletes or anonymises expired rows and their blobs.
- Use blob storage lifecycle management policies for documents.
- Soft delete (`IsDeleted` + global query filter) hides data from users but **is not deletion**; plan the hard delete.
- Handle data principal / data subject deletion requests where the law gives that right, balanced against mandatory retention.
- Document where copies live: replicas, caches, search indexes, analytics exports, logs, backups.

## 7. Pseudonymisation and Tokenisation

| Technique | What it does | Reversible? | Still personal data? |
| --- | --- | --- | --- |
| **Pseudonymisation** | Replace identifiers with a pseudonym (e.g. keyed HMAC of patient id) | Only with the key/mapping | Yes, under GDPR (generally treated as personal data) |
| **Tokenisation** | Replace a value with a random token; the real value sits in a secured vault/table | Yes, via the token service | Yes for whoever can detokenise |
| **Anonymisation** | Irreversibly remove the ability to identify (aggregation, generalisation, noise) | No | Not personal data if done properly, which is hard |
| Encryption | Ciphertext, reversible with key | Yes | Yes |

```csharp
// Pseudonymous id for analytics: stable per patient, not reversible without the key
public static string PatientPseudonym(int patientId, byte[] key) =>
    Convert.ToHexString(HMACSHA256.HashData(key, BitConverter.GetBytes(patientId)))[..16];
```

Use a **keyed** HMAC (key in Key Vault), not a plain hash: patient ids and phone numbers are small value spaces that can be brute-forced. Beware quasi-identifiers: DOB + pincode + gender can re-identify "anonymous" rows. Use synthetic or properly masked data in dev/test, never copies of production.

## 8. Access Logging and Audit Trails for PHI

Who looked at which patient's record, and why, must be answerable. Health regulations commonly require it, and it is your main tool to detect insider snooping.

```csharp
public sealed record PhiAccessEvent(
    DateTimeOffset At, string UserId, string Action,        // "ViewClaim", "DownloadDocument", "RevealNationalId"
    string ResourceType, string ResourceId, int? HospitalId,
    string? Reason, string CorrelationId, string SourceIp);

// In the claim detail endpoint, after authorization succeeds
await audit.RecordAsync(new PhiAccessEvent(
    timeProvider.GetUtcNow(), userId, "ViewClaim", "Claim", id.ToString(),
    claim.HospitalId, Reason: null, HttpContext.TraceIdentifier,
    HttpContext.Connection.RemoteIpAddress?.ToString() ?? ""));
```

- Audit records contain **ids, not the PHI itself**.
- Store them append-only (separate table with insert-only permissions, or an immutable log store) so admins can't erase their tracks.
- Log denied attempts too; alert on anomalies (one user viewing hundreds of patients, access outside hours, access to colleagues' or VIP records).
- Make audit data available to patients/compliance where the law requires access reports.

See Logging, Monitoring & Incident Response.

## 9. Encryption Pointers

| Layer | Control | Page |
| --- | --- | --- |
| Transit | TLS 1.2+, HSTS, encrypted SQL connections | Encryption in Transit & at Rest |
| Rest (baseline) | Storage encryption, TDE, encrypted backups | Encryption in Transit & at Rest |
| Rest (restricted columns) | Always Encrypted / app-level AES-GCM for DOB, national ID, diagnosis | Encryption in Transit & at Rest, Cryptography for Developers |
| Round-tripped values | Data Protection API | Cryptography for Developers |
| Keys and secrets | Key Vault, managed identity | Secrets Management |

Encryption does not replace minimisation, authorization and logging hygiene: the app decrypts data for anyone it authorises.

## 10. Data Residency

Some laws, contracts and sector regulators restrict **where** personal or health data is stored or processed (for example, keeping Indian patient data in Indian regions, or limits on transfers to certain countries). Practical steps:

- Choose cloud regions deliberately (database, storage, backups, geo-replicas, logs, AI/analytics services all count).
- Check where third-party processors (email/SMS, error tracking, APM, LLM APIs) store and process data.
- Keep a data inventory: what data, where, which processor, which legal basis.
- Check current rules: cross-border transfer rules under the DPDP Act and GDPR are specific and evolving.

## 11. Breach Notification Basics

If personal/health data is (or may have been) accessed without authorisation, laws may require notifying a regulator and affected people within strict deadlines. Engineering must be able to answer quickly: **what data, whose, when, how, and is it contained?**

| Regulation (examples) | Notify whom | Timing (check current law and rules) |
| --- | --- | --- |
| India DPDP Act 2023 | Data Protection Board of India and each affected Data Principal | Prescribed by the DPDP Rules (notified in 2025 with phased commencement) |
| GDPR | Supervisory authority; affected people when high risk | Authority within 72 hours of becoming aware, where feasible |
| HIPAA (US) | Affected individuals, HHS, sometimes media | Without unreasonable delay, no later than 60 days for individuals |

What helps you meet these: audit logs good enough to scope who was affected, data inventory, an incident runbook, and minimised data (fewer records affected).

## 12. Regulations as Examples

These summaries are simplified examples for developers; they are not complete or authoritative. Obligations depend on your role, jurisdiction and contracts.

| | India: DPDP Act 2023 | EU: GDPR | US: HIPAA |
| --- | --- | --- | --- |
| Protects | Digital personal data of individuals (Data Principals) | Personal data; health data is a "special category" | PHI held by covered entities (providers, health plans, clearinghouses) and business associates |
| Key roles | Data Fiduciary, Data Processor, Consent Manager | Controller, Processor | Covered entity, Business associate |
| Developer-relevant themes | Notice and consent, purpose limitation, reasonable security safeguards, breach notification, rights to access/correct/erase, grievance redressal | Lawful basis, minimisation, privacy by design and default, DPIAs, data subject rights, transfer rules | Privacy Rule ("minimum necessary"), Security Rule (administrative, physical, technical safeguards incl. access control, audit, integrity, transmission security), Breach Notification Rule |

If the Claims platform serves an Indian insurer, the DPDP Act and sector regulators (for example, IRDAI for insurance) are the most relevant; GDPR may apply to EU residents' data, and HIPAA to US healthcare entities and their vendors. Always confirm with legal counsel.

## 13. Testing That Responses Don't Leak Extra Fields

Automate the check that sensitive fields never appear where they shouldn't.

```csharp
public class ClaimsListPrivacyTests(ClaimsApiFactory factory) : IClassFixture<ClaimsApiFactory>
{
    private static readonly string[] Forbidden =
        ["dateOfBirth", "nationalId", "diagnosis", "passwordHash", "phone"];

    [Theory]
    [InlineData("Viewer")]
    [InlineData("ClaimsOfficer")]
    public async Task Claims_list_does_not_expose_restricted_fields(string role)
    {
        var client = factory.CreateClientWithRole(role);
        var json = await client.GetStringAsync("/api/claims");

        using var doc = JsonDocument.Parse(json);
        var names = AllPropertyNames(doc.RootElement).ToHashSet(StringComparer.OrdinalIgnoreCase);

        foreach (var field in Forbidden)
            Assert.DoesNotContain(field, names);
    }

    private static IEnumerable<string> AllPropertyNames(JsonElement e) => e.ValueKind switch
    {
        JsonValueKind.Object => e.EnumerateObject().SelectMany(p => AllPropertyNames(p.Value).Prepend(p.Name)),
        JsonValueKind.Array  => e.EnumerateArray().SelectMany(AllPropertyNames),
        _ => []
    };
}
```

More tests and checks:

- **Snapshot/contract tests:** compare the OpenAPI schema of each response DTO against an approved list; fail when a new property appears.
- **Masking tests:** a Viewer's patient response contains `XXXX-XXXX-9012`, not the full id.
- **Log tests:** capture logs in a test sink (Serilog `InMemorySink` or a fake `ILogger`), run a login and a claim creation, assert no password, token or patient name appears.
- **Reflection test:** every DTO property backed by a `[Restricted]` entity property must be explicitly allow-listed.
- **Error tests:** force a failure and check ProblemDetails contains no record data.
- **DAST:** run ZAP against your local or test environment (only systems you own or are authorised to test) and review responses for PII patterns.

## 14. Privacy by Design Checklist

- [ ] Every new field has a classification and a reason to exist
- [ ] Each endpoint returns a purpose-built DTO; no entities in responses
- [ ] Restricted values masked by default; full reveal is a separate audited action
- [ ] Logs, traces and error trackers contain ids, not PII/PHI, tokens or passwords
- [ ] Hospital-scoped authorization on every patient/claim read (see Authorization Models)
- [ ] PHI reads and reveals written to an append-only audit trail
- [ ] Retention period defined and automated deletion implemented, including blobs and replicas
- [ ] Dev/test use synthetic or masked data
- [ ] Regions and third-party processors documented for residency
- [ ] Breach runbook exists and audit logs can scope an incident
- [ ] Privacy review (DPIA where required) before launching features that touch restricted data

## 15. Practice

1. **Spot the leak.** `return Ok(await db.Patients.FindAsync(id));` behind `[Authorize(Roles = "Viewer")]`. **Answer:** Returns DOB, national ID and every entity field to Viewers. Project to a DTO with only needed and masked fields, and check hospital scope.
2. **Spot the leak.** `logger.LogInformation("Upload for {Patient}: {FileName}", patient.Name, file.FileName);` where file names look like `KavyaNair_HIV_test.pdf`. **Answer:** Patient name and, via the file name, a diagnosis end up in logs. Log claim id and a generated document id; store original file names only in the protected database.
3. **Choose the technique.** Analysts need per-patient claim counts without names. **Answer:** Keyed HMAC pseudonyms (or aggregated output), not a plain SHA-256 of the patient id.
4. **Masking.** The Angular portal masks national IDs with a pipe. Is the data protected? **Answer:** No; the full value is in the API response. Mask on the server.
5. **Write a test** that fails if `GET /api/claims/1007` returns `dateOfBirth` to a Viewer.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- PII identifies people; PHI/health data is a higher-risk category. Combinations raise sensitivity.
- Classify data (Public/Internal/Confidential/Restricted) and encode classifications in code.
- Minimise: collect less, return less, export less. DTOs, never entities.
- Mask on the server; reveal full values only via authorised, audited actions.
- Logs must contain ids, not PII/PHI, tokens or passwords; enforce with destructuring policies and redaction.
- Define retention and automate deletion; soft delete is not deletion.
- Pseudonymise with keyed HMAC; true anonymisation is hard.
- Audit every PHI read in an append-only trail, and monitor it.
- Encryption, residency and breach readiness complete the picture.
- DPDP Act, GDPR and HIPAA are examples; this is not legal advice; check current rules.

**Cheat sheet**

```csharp
public sealed record ClaimListItemDto(int ClaimId, string PatientDisplayName, string HospitalName,
                                      decimal Amount, string Status, DateOnly ClaimDate);   // no DOB
Mask.Last4("1234-5678-9012");                     // "XXXXXXXXXX9012": mask on the server
logger.LogInformation("Claim {ClaimId} viewed", id);          // ids, not names
.Destructure.ByTransforming<LoginRequest>(r => new { r.UserName })   // Serilog: drop secrets
// options.EnableSensitiveDataLogging() -> Development only
HMACSHA256.HashData(key, BitConverter.GetBytes(patientId));   // pseudonym (keyed)
await audit.RecordAsync(new PhiAccessEvent(...));             // who viewed what, when
Assert.DoesNotContain("dateOfBirth", propertyNames);          // response leak test
```

**Checklist**

- [ ] Data inventory with classifications for every patient/claim field
- [ ] List and detail DTOs reviewed for minimal fields per role
- [ ] Server-side masking for national ID, phone, DOB where full values aren't needed
- [ ] Serilog/redaction configured; no `{@Entity}` logging of patients or requests with secrets
- [ ] `EnableSensitiveDataLogging` and body logging disabled outside Development
- [ ] PHI access audit trail, append-only, with alerting on anomalies
- [ ] Retention jobs and blob lifecycle policies in place
- [ ] Synthetic or masked data in non-production
- [ ] Automated tests for response fields, masking and log contents

**Interview questions (short answers)**

1. **What is PII?** Information that identifies a person directly or in combination, such as name, DOB, phone or ID numbers.
2. **What is PHI?** Under HIPAA, individually identifiable health information held by covered entities or business associates; more broadly, health data linked to a person.
3. **What are quasi-identifiers?** Fields like DOB, gender and postcode that can re-identify people when combined.
4. **What is data minimisation?** Collecting, storing, returning and keeping only the personal data needed for a purpose.
5. **Why use DTOs for privacy?** Entities expose every field; DTOs return only what the consumer needs.
6. **Why mask on the server instead of the UI?** UI masking still sends the full value in the response, visible in dev tools.
7. **How do you keep PII out of logs?** Log ids not values, use destructuring policies/redaction, avoid body logging and sensitive data logging in production.
8. **Pseudonymisation vs anonymisation?** Pseudonymised data can be re-linked with a key and remains personal data; anonymised data cannot be re-identified.
9. **Why use a keyed HMAC for pseudonyms?** Plain hashes of small value spaces can be brute-forced; a secret key prevents that.
10. **Is soft delete enough for deletion requests?** No; the data still exists. Hard delete or anonymise, including copies.
11. **What should a PHI audit record contain?** Who, what action, which resource id, when, from where, and why if required, not the PHI itself.
12. **What is data residency?** Requirements on the geographic location where data is stored or processed.
13. **What is GDPR's breach notification deadline to the authority?** Within 72 hours of becoming aware, where feasible.
14. **Name India's data protection law.** The Digital Personal Data Protection (DPDP) Act, 2023, with implementing rules; check current status.
15. **How do you test for excessive data exposure?** Integration tests that parse responses per role and assert forbidden fields are absent, plus schema/contract checks.
