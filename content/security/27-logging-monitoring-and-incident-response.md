# Logging, Monitoring & Incident Response

You cannot stop every attack, but you can notice one quickly and respond well. This page covers what to log (and never log) in the Claims platform, structured logging with Serilog and OpenTelemetry, protecting logs, audit trails as data, alerting rules, SIEM basics, and an incident response lifecycle with playbooks for a leaked JWT signing key and a suspected data breach, plus a post-incident review template.

Product names and regulatory deadlines change; check current Microsoft docs and your legal/compliance team for the rules that apply to you.

## 1. Why Security Logging Matters

OWASP's Top 10 lists "Security Logging and Monitoring Failures" (2021; the 2025 edition keeps a logging/alerting category, check current naming). Breaches are often discovered months later, by someone outside the organisation, because nobody was watching.

| Purpose | Question it answers | Example in the Claims platform |
| --- | --- | --- |
| **Detection** | Is something bad happening now? | 400 failed logins for `officer@citycare` in 5 minutes |
| **Investigation / forensics** | What happened, when, how, what data? | Which claims did the stolen token read? |
| **Audit / accountability** | Who did what, provably? | Who approved claim 1007 for 15,000 and when |
| **Compliance** | Can we show controls work? | Access logs for PHI retained per policy |

Logs, metrics and traces (observability) serve operations too; security adds specific events, integrity and retention requirements.

## 2. What to Log

| Event | Level | Key fields |
| --- | --- | --- |
| Login success | Information | user id, method (password/MFA/SSO), source IP, user agent |
| Login failure | Warning | attempted username (or hash of it), reason category, IP |
| Lockout, MFA reset, password change | Warning | user id, actor |
| Token refresh, refresh-token reuse detected | Information / **Error** | user id, token family id (not the token) |
| Authorization denial (403) | Warning | user id, endpoint, resource id, policy |
| Object out of scope (BOLA attempt -> 404) | Warning | user id, requested id, user's hospital |
| Admin actions | Information + audit | actor, action, target (role grants, employee changes) |
| Claim submit / approve / reject | Audit | claim id, actor, old/new status, amount |
| Input validation failures | Information | endpoint, field names (not values) |
| Rate-limit rejections (429) | Warning | partition key, endpoint |
| File upload rejected | Warning | claim id, reason (type, size, malware) |
| Configuration / secret access changes | Audit | actor, setting name |
| Application errors | Error | exception (server side only), trace id |

**Never log:**

- passwords (even failed ones, which are often a typo of the real one), password hashes;
- access tokens, refresh tokens, API keys, session cookies, signing keys, connection strings;
- full PHI/PII: patient names, DOB, diagnoses, full documents; log the `ClaimId` / `PatientId` instead;
- full request/response bodies on PHI endpoints;
- card numbers, government IDs.

If you need correlation without identity, log a keyed hash (HMAC) of the value. See "Protecting Sensitive Data (PII & PHI)".

## 3. Structured Logging with Serilog and Correlation IDs

Structured logs keep fields as fields, so you can query `UserId = "u-17" and EventId = 4031` rather than grepping text.

```csharp
// Program.cs (Serilog.AspNetCore)
builder.Host.UseSerilog((ctx, services, cfg) => cfg
    .ReadFrom.Configuration(ctx.Configuration)
    .Enrich.FromLogContext()
    .Enrich.WithProperty("App", "ClaimsApi")
    .Destructure.ByTransforming<LoginRequest>(r => new { r.Email })   // never the password
    .WriteTo.Console(new Serilog.Formatting.Compact.RenderedCompactJsonFormatter()));

app.UseSerilogRequestLogging(o =>
{
    o.EnrichDiagnosticContext = (diag, http) =>
    {
        diag.Set("UserId", http.User.FindFirst("sub")?.Value ?? "anonymous");
        diag.Set("ClientIp", http.Connection.RemoteIpAddress?.ToString());
        // no query string values, no bodies, no Authorization header
    };
});
```

Source-generated, strongly typed security events make field names consistent:

```csharp
public static partial class SecurityLog
{
    [LoggerMessage(EventId = 4001, Level = LogLevel.Warning,
        Message = "Login failed for {UserNameHash} from {ClientIp}: {Reason}")]
    public static partial void LoginFailed(this ILogger logger, string userNameHash, string? clientIp, string reason);

    [LoggerMessage(EventId = 4031, Level = LogLevel.Warning,
        Message = "Access denied: user {UserId} to {Resource} {ResourceId} by policy {Policy}")]
    public static partial void AccessDenied(this ILogger logger, string userId, string resource, int resourceId, string policy);

    [LoggerMessage(EventId = 4291, Level = LogLevel.Warning,
        Message = "Rate limit hit by {PartitionKey} on {Path}")]
    public static partial void RateLimited(this ILogger logger, string partitionKey, string path);
}

logger.AccessDenied(userId, "Claim", 1002, "SameHospital");
```

**Correlation IDs.** ASP.NET Core creates a W3C trace context (`traceparent`) for each request; `Activity.Current.TraceId` flows across `HttpClient` calls and into logs when you enable it. Return the same id as `traceId` in ProblemDetails so a user's error report can be matched to server logs.

```csharp
builder.Logging.Configure(o => o.ActivityTrackingOptions =
    ActivityTrackingOptions.TraceId | ActivityTrackingOptions.SpanId);
```

**OpenTelemetry** exports logs, traces and metrics in a vendor-neutral way (to Azure Monitor, Grafana, etc.):

```csharp
builder.Services.AddOpenTelemetry()
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation())
    .WithMetrics(m => m.AddAspNetCoreInstrumentation())
    .UseAzureMonitor();                // or .UseOtlpExporter()
builder.Logging.AddOpenTelemetry(o => o.IncludeScopes = true);
```

Make sure instrumentation does not capture what you excluded from logs: SQL statement text with parameter values, query strings with tokens, request bodies.

**Log injection.** User input written into log lines can forge entries or break parsers. Structured logging with message templates (`{UserName}`) keeps input as data; never concatenate input into the template, and strip newlines from any value written to plain-text sinks.

## 4. Protecting Logs

Logs contain identifiers, IPs and sometimes mistakes (a token that slipped in). They are also evidence, so attackers want to read and erase them.

| Property | Control |
| --- | --- |
| Confidentiality | RBAC on the log workspace; separate "security reader" role; no PHI in logs |
| Integrity | Ship logs off the host immediately (central workspace); append-only / immutable storage (WORM blob policies) for audit and security logs |
| Availability | Alert when a source stops sending; buffer locally if the sink is down |
| Retention | Per policy and regulation (e.g. hot 90 days, archive 1+ years); delete when no longer needed |
| Separation | Admins of the app should not be able to delete its security logs |
| Time | All servers on synchronised UTC time; store timestamps in UTC with offset |

## 5. Audit Trails as Data

Operational logs are sampled, rotated and noisy. **Audit trails** for business-critical actions should be first-class data: complete, queryable, tamper-evident and written in the same transaction as the change.

```sql
CREATE TABLE ClaimAudit (
    AuditId        BIGINT IDENTITY PRIMARY KEY,
    ClaimId        INT            NOT NULL,
    Action         NVARCHAR(30)   NOT NULL,   -- Submitted, Approved, Rejected, Viewed, DocumentAdded
    ActorUserId    NVARCHAR(64)   NOT NULL,
    ActorRole      NVARCHAR(30)   NOT NULL,
    OldStatus      NVARCHAR(20)   NULL,
    NewStatus      NVARCHAR(20)   NULL,
    Amount         DECIMAL(12,2)  NULL,
    TraceId        VARCHAR(32)    NOT NULL,
    OccurredAtUtc  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    PrevHash       VARBINARY(32)  NULL,       -- optional hash chain for tamper evidence
    RowHash        VARBINARY(32)  NOT NULL
);
-- The API's DB login gets INSERT and SELECT only: no UPDATE, no DELETE.
```

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);
claim.Status = ClaimStatus.Approved;
db.ClaimAudit.Add(new ClaimAudit
{
    ClaimId = claim.ClaimId, Action = "Approved", ActorUserId = userId, ActorRole = role,
    OldStatus = "Pending", NewStatus = "Approved", Amount = claim.Amount,
    TraceId = Activity.Current?.TraceId.ToString() ?? ""
});
await db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);
```

**Who approved claim 1007 and when?**

```sql
SELECT a.ActorUserId, a.ActorRole, a.OccurredAtUtc, a.Amount, a.TraceId
FROM ClaimAudit a
WHERE a.ClaimId = 1007 AND a.Action = 'Approved';
```

Alternatives: SQL Server temporal tables (history of every row version), SQL Server Audit / ledger tables (tamper-evident; check current SQL Server/Azure SQL docs), or an append-only event store.

## 6. Alerting Rules

Logs nobody reads don't detect anything. Start with a few high-signal alerts and tune them.

| Alert | Signal | Typical threshold (tune!) | Response |
| --- | --- | --- | --- |
| Brute force / password spraying | Login failures (EventId 4001) per user or per IP | > 20 per user in 10 min, or one IP failing across > 10 users | Check source; confirm lockout/rate limit working; block IP at gateway |
| Credential stuffing success | Success after many failures from same IP | Any | Force password reset, review session activity |
| Impossible travel | Same user logs in from two distant locations in too short a time | Identity provider risk detection | Revoke sessions, contact user |
| Spike in 403s / BOLA attempts | EventId 4031 / out-of-scope 404s per user | > 30 in 5 min | Possible enumeration with a valid token; investigate user |
| Refresh token reuse | Reuse detection event | Any | Revoke token family, investigate |
| Approval anomaly | Approvals per officer vs their baseline | > 3x daily average or high-value self-approval attempt | Hold approvals, review |
| Data export volume | Records read per user per hour | Far above role baseline | Possible scraping or insider |
| 5xx / 429 spikes | Error and rate-limit counters | Baseline deviation | Attack or outage |
| Logging gap | No logs from a source | 15 min | Could be outage or tampering |
| Privilege changes | Role granted to Admin | Any | Confirm it was approved |

Example query in KQL (Azure Monitor / Log Analytics; table and column names depend on your setup):

```text
AppTraces
| where TimeGenerated > ago(10m)
| where Properties.EventId == "4001"
| summarize Failures = count(), Users = dcount(tostring(Properties.UserNameHash)) by ClientIp = tostring(Properties.ClientIp)
| where Failures > 50 or Users > 10
```

Every alert needs an **owner** and a short runbook. Too many noisy alerts train people to ignore all of them.

## 7. SIEM Basics

A **SIEM** (Security Information and Event Management) collects logs from many sources, correlates them, runs detection rules and supports investigation. Microsoft Sentinel is Azure's cloud SIEM (check current Microsoft docs for its features and pricing); Splunk, Elastic Security and others are alternatives.

```mermaid
graph LR
    A["Claims API logs"] --> S["SIEM workspace"]
    B["Identity provider sign-ins"] --> S
    C["API gateway / WAF"] --> S
    D["Azure activity and Key Vault logs"] --> S
    E["SQL audit"] --> S
    S --> R["Detection rules"]
    R --> I["Incidents for the on-call team"]
    I --> P["Playbooks (automated containment)"]
```

| Concept | Meaning |
| --- | --- |
| Data connectors | Feed sources in (sign-in logs, Key Vault, app logs) |
| Analytics rules | Scheduled queries that raise alerts |
| Incidents | Grouped related alerts to investigate |
| Playbooks / SOAR | Automated actions (disable user, block IP, notify) |
| Threat intelligence | Known bad IPs/domains to match against |
| Workbooks | Dashboards |

Developers' job: emit consistent, well-named security events (section 3) so the security team can write rules against them.

## 8. Incident Response Lifecycle

Based on the NIST incident handling lifecycle (NIST SP 800-61; the current revision reorganises it around the NIST CSF functions, so check the latest version) and the commonly taught six phases:

```mermaid
graph LR
    P["1 Prepare"] --> D["2 Detect and analyse"]
    D --> C["3 Contain"]
    C --> E["4 Eradicate"]
    E --> R["5 Recover"]
    R --> L["6 Lessons learned"]
    L --> P
```

| Phase | What happens | Claims platform preparation |
| --- | --- | --- |
| **Prepare** | Roles, contacts, tooling, playbooks, practice | On-call rota, IR channel, access to logs and Key Vault, tested key-rotation and session-revocation procedures, contact list (legal, privacy officer, hospitals) |
| **Detect and analyse** | Confirm it's real, scope it, set severity | Alerts from section 6; timeline started immediately |
| **Contain** | Stop the damage quickly, preserve evidence | Revoke tokens, disable accounts, block IPs, take a snapshot before changing systems |
| **Eradicate** | Remove the cause | Patch the vulnerability, remove malicious package, rotate secrets |
| **Recover** | Restore normal service safely, watch closely | Redeploy from clean builds, heightened monitoring |
| **Lessons learned** | Blameless review, improvements tracked | Post-incident review (section 11) |

Rules during an incident: keep a timestamped log of actions; preserve evidence (don't wipe a server before imaging it); communicate on a separate channel if the main one may be compromised; involve legal/privacy early when personal data may be involved, because notification deadlines can be short (for example GDPR's 72 hours to the regulator; check the regulations that apply to you).

## 9. Playbook: Leaked JWT Signing Key

**Scenario:** the symmetric `Jwt:SigningKey` was found in a public Git commit. Anyone with it can mint tokens as any user, including `Admin`.

```text
SEVERITY: Critical (full authentication bypass)

DETECT / ANALYSE
[ ] Confirm the key is the production key (compare key id / fingerprint, never paste the key in chat)
[ ] Determine exposure window: commit time -> now; was the repo public?
[ ] Open incident channel, assign incident lead and scribe

CONTAIN (minutes, not hours)
[ ] Generate a new signing key in Key Vault (new version / new kid)
[ ] Deploy config so the API validates ONLY the new key (remove the old key from valid keys)
[ ] Accept that all current sessions break: users re-authenticate
[ ] Revoke all refresh tokens (invalidate token families in the DB)
[ ] Remove the secret from the repository history and invalidate caches/forks where possible
    (rotation is the real fix; history rewriting does not un-leak it)

INVESTIGATE
[ ] Search logs for tokens validated during the window with anomalies:
    unknown sub values, roles not matching the user store, iat outside login events,
    tokens with no matching login/refresh event, unusual IPs
[ ] List claims read/approved by suspicious tokens (ClaimAudit + request logs)
[ ] Check for persistence: new Admin users, role grants, changed settings

ERADICATE
[ ] Move to asymmetric signing (private key never leaves the issuer / Key Vault) or managed IdP
[ ] Add secret scanning + push protection; pre-commit hooks
[ ] Ensure the key is read from Key Vault via managed identity, not config files

RECOVER
[ ] Verify login/refresh works with the new key; monitor 401 rates
[ ] Heightened alerting on admin actions and approvals for 30 days

NOTIFY
[ ] Privacy/legal decide on notification if PHI may have been accessed
[ ] Post-incident review within 5 working days
```

Prevention lives in "Secrets Management" and "JWT Security": keys in a vault, rotation with `kid`, short token lifetimes, and server-side checks that roles in a token still match the user store for sensitive actions.

## 10. Playbook: Suspected Data Breach

**Scenario:** an alert shows officer account `u-231` (City Care) read 18,000 claims across all hospitals overnight, from an unfamiliar IP.

```text
SEVERITY: High until scoped (PHI involved)

DETECT / ANALYSE
[ ] Validate the alert: query request logs and ClaimAudit for u-231 in the window
[ ] How were other hospitals' claims returned? (BOLA bug? admin role granted? API v1?)
[ ] Start a timeline: first suspicious event, data touched, current activity

CONTAIN
[ ] Disable u-231 and revoke its sessions/refresh tokens at the identity provider and API
[ ] Block the source IP at the gateway/WAF (temporary)
[ ] If a code flaw is the cause: hotfix or disable the affected endpoint/version
[ ] Preserve evidence: export relevant logs to immutable storage; snapshot affected resources

SCOPE
[ ] Exact records accessed: claim ids -> patients -> data fields (names, DOB, diagnoses, amounts)
[ ] Was data only read via API, or exported/downloaded (documents endpoint)?
[ ] Other accounts showing the same pattern?

ERADICATE / RECOVER
[ ] Fix root cause (e.g. scope queries by hospital_id; retire v1), with regression tests
[ ] Reset credentials of the affected user; check their device if the account was phished
[ ] Re-enable with monitoring

NOTIFY (led by legal/privacy, not engineering)
[ ] Regulators, hospitals and patients as required by applicable law and contracts
[ ] Record decisions and timestamps

REVIEW
[ ] Post-incident review; track actions to completion
```

## 11. Post-Incident Review Template

Blameless: focus on how the system allowed it, not on who to blame.

```text
POST-INCIDENT REVIEW: <short title>                      Incident ID: IR-2026-014
Severity: High        Status: Closed        Review date: 2026-12-15
Incident lead: <name>          Scribe: <name>

1. Summary (3-5 sentences)
   What happened, impact, how it was detected, how it was resolved.

2. Impact
   Users/patients/hospitals affected, data types, duration, service downtime.

3. Timeline (UTC)
   2026-12-08 01:12  First suspicious request (trace id ...)
   2026-12-08 06:40  Alert "data export volume" fired
   2026-12-08 06:55  On-call acknowledged
   2026-12-08 07:20  Account disabled (containment)
   ...

4. Detection
   How we found out; how long it took; what would have caught it earlier.

5. Root cause and contributing factors
   Technical cause (e.g. v1 endpoint lacked hospital scoping)
   Process factors (e.g. v1 not in API inventory; no BOLA tests for v1)

6. What went well / what was hard

7. Action items
   | Action                                   | Owner | Due        | Ticket   |
   | Add BOLA matrix tests for all versions   | ...   | 2026-12-20 | SEC-101  |
   | Retire /api/v1                           | ...   | 2027-01-31 | API-88   |
   | Alert on cross-hospital reads            | ...   | 2026-12-18 | SEC-102  |

8. Notifications made (who, when, by whom)
```

## 12. How to Test Your Logging and Response

Only in systems you own or are authorised to test.

| Test | How |
| --- | --- |
| Security events are emitted | Integration test: failed login, 403, 429; assert log entries with expected EventIds using a test logger sink |
| Secrets are not logged | Test that logs a login and greps captured output for the password and `Bearer ` |
| Audit row written | Approve claim 1007 in a test; assert a `ClaimAudit` row with actor and trace id |
| Alerts fire | Generate failed logins against a staging environment; confirm the alert reaches on-call |
| Playbooks work | Tabletop exercise: walk through the leaked-key playbook; time a real key rotation in staging |

```csharp
[Fact]
public async Task Failed_login_is_logged_without_password()
{
    var sink = new InMemoryLoggerProvider();                     // test helper capturing log entries
    var client = _factory.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(sink))).CreateClient();

    await client.PostAsJsonAsync("/api/auth/login", new { email = "officer@citycare.example", password = "Wrong-Pa55" });

    Assert.Contains(sink.Entries, e => e.EventId.Id == 4001);
    Assert.DoesNotContain(sink.Entries, e => e.Message.Contains("Wrong-Pa55"));
}
```

## 13. Practice

1. **Spot the problem.**
   ```csharp
   logger.LogInformation($"Refresh for {user.Email} with token {request.RefreshToken}");
   ```
   *Answer:* Logs a refresh token (credential) and an email (PII), and uses string interpolation instead of a template. Log a user id and a token family id through a message template.

2. **Which events would you alert on to detect an officer enumerating claims from other hospitals?** *Answer:* Out-of-scope 404/403 counts per user (EventId 4031), cross-hospital read counts, and record-volume per user against role baseline.

3. **Design question:** where should the "who approved claim 1007" record live, and why not just in application logs? *Answer:* In an audit table written in the same transaction, insert-only, retained per policy; logs are sampled, rotated and not guaranteed complete.

4. **The leaked key playbook says "rotation is the real fix; history rewriting does not un-leak it". Why?** *Answer:* Clones, forks, caches and automated scrapers may already have the key; only invalidating it protects you.

5. **List three things to do in the first 15 minutes of the suspected breach scenario.** *Answer:* Start the timeline and incident channel; disable the account and revoke sessions; preserve the relevant logs.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Security logging serves detection, investigation, audit and compliance.
- Log authentication, authorization denials, admin and claim actions, validation failures and rate-limit hits.
- Never log passwords, tokens, keys, connection strings or full PHI; log IDs.
- Use structured logging with consistent event IDs and correlation (trace) IDs.
- Ship logs off-host, restrict access, make security and audit logs immutable, set retention.
- Audit trails for business actions belong in data, written transactionally and insert-only.
- A few tuned, owned alerts beat many noisy ones; feed a SIEM with consistent events.
- Prepare playbooks and practise them; contain fast, preserve evidence, involve legal/privacy early.
- Run blameless post-incident reviews and track action items to completion.

**Cheat sheet**

```text
Log:        login ok/fail, lockout, MFA/password change, 403/out-of-scope, admin actions,
            claim submit/approve/reject, validation failures, 429, upload rejections
Never log:  passwords, tokens, API keys, cookies, connection strings, full PHI, request bodies on PHI endpoints
Structured: logger.LogWarning("Access denied {UserId} {ClaimId}", ...)   // template, not $"..."
            [LoggerMessage(EventId = 4031, ...)]  consistent event ids
Correlation: W3C traceparent; Activity.Current.TraceId; return traceId in ProblemDetails
Protect:    central workspace, RBAC, immutable (WORM) storage, UTC time, retention policy
Audit:      ClaimAudit table, same transaction, INSERT/SELECT only, optional hash chain
Alerts:     brute force, spraying, impossible travel, 403 spikes, token reuse, approval anomalies, log gaps
IR:         Prepare -> Detect/Analyse -> Contain -> Eradicate -> Recover -> Lessons learned
Leaked key: rotate now, revoke refresh tokens, hunt for forged tokens, move to vault/asymmetric
```

**Checklist**

- [ ] Security events defined with stable event IDs and emitted from the API
- [ ] Logs verified to contain no secrets or full PHI (automated test)
- [ ] Correlation IDs flow from request to logs to ProblemDetails `traceId`
- [ ] Logs centralised with RBAC, immutability for security/audit logs, and retention
- [ ] Claim actions recorded in an insert-only audit table
- [ ] Alerts for brute force, 403 spikes, token reuse, approval anomalies and log gaps, each with an owner
- [ ] Playbooks for leaked signing key and data breach written and rehearsed
- [ ] Post-incident review template in use with tracked action items

**Interview questions (short answers)**

1. **Why is security logging important?** To detect attacks, investigate incidents, provide accountability and meet compliance.
2. **What should you log for authentication?** Successes, failures, lockouts, MFA and password changes, with user id, IP and time; never the password.
3. **What should never be logged?** Passwords, tokens, keys, session cookies, connection strings and full sensitive personal/health data.
4. **Why structured logging?** Fields stay queryable and consistent, enabling reliable alerts and investigations; templates also prevent log injection.
5. **What is a correlation ID?** An identifier (e.g. W3C trace id) attached to all logs for one request across services, also returned to the client.
6. **How do you protect logs?** Centralise them, restrict access, make them immutable, synchronise time, apply retention, and alert on gaps.
7. **Audit trail vs application log?** Audit trails are complete, durable records of business actions written with the data; application logs are operational and may be sampled or rotated.
8. **Give three useful security alerts.** Brute-force login failures, spikes in authorization denials, and refresh-token reuse.
9. **What is a SIEM?** A system that collects and correlates security logs from many sources, runs detection rules and manages incidents.
10. **What are the incident response phases?** Prepare, detect and analyse, contain, eradicate, recover, lessons learned.
11. **First steps when a JWT signing key leaks?** Rotate the key and stop accepting the old one, revoke refresh tokens, then hunt for forged-token use.
12. **Why preserve evidence before fixing?** Investigation and legal obligations need an accurate picture; rebuilding first can destroy it.
13. **What is a blameless post-incident review?** A review focused on systemic causes and improvements rather than individual fault, so people report honestly.
14. **Who decides on breach notification?** Legal and privacy officers, based on applicable laws and contracts; engineering provides the facts and scope.
15. **What is log injection?** Writing unsanitised input into logs to forge entries or break parsers; prevented by structured templates and encoding.
