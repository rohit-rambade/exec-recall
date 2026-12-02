# Design a Health Insurance Claims Platform

A platform that hospitals, patients, third-party administrators (TPAs) and insurers use to raise, review, approve and settle health insurance claims, both cashless and reimbursement. This is the domain used across this site (patients, policies, hospitals and claims), designed here at national scale.

## 1. Requirements

**Actors**

| Actor | What they do |
| --- | --- |
| Patient / policyholder | Files reimbursement claims, uploads bills, tracks status, receives payment |
| Hospital (network provider) | Requests cashless pre-authorisation at admission, submits final bill at discharge, receives settlement |
| TPA claims officer | Reviews claims, raises queries, approves within their authority limit |
| Medical reviewer / doctor panel | Reviews clinical necessity for high-value or unusual claims |
| Insurer | Owns policies and money; sets rules and limits; may run its own review; receives reports |
| Finance / settlement team | Releases payments, handles bank failures and reconciliation |
| Auditor / regulator | Reads the audit trail and regulatory reports |

**Functional requirements**

- **Cashless flow:** hospital requests pre-authorisation at admission, gets an approved amount (possibly enhanced later), submits the final bill at discharge, gets settled directly.
- **Reimbursement flow:** patient pays the hospital, then submits a claim with bills and reports, and is reimbursed to their bank account.
- Policy and eligibility check: active policy, waiting periods, sub-limits, room-rent caps, co-pay, remaining sum insured.
- Document upload (bills, discharge summary, prescriptions, lab reports, ID), with virus scanning and OCR.
- Status tracking for patients and hospitals; queries ("please upload the ICU chart") and responses.
- Approvals with **authority limits** (an officer can approve up to a set amount; above that it escalates).
- Settlement payments to hospitals and patients; deductions explained line by line.
- Hospital network integration via APIs and EDI / standard formats (and national health claims exchanges where they exist).
- Notifications (SMS, email, WhatsApp, app push) at each step.
- Complete audit trail; reports for insurers and regulators.

**Non-functional requirements**

| Requirement | Target |
| --- | --- |
| Availability | Pre-authorisation must work 24x7: admissions happen at 3 a.m. Target 99.95%+ for hospital-facing APIs |
| Turnaround | Pre-auth decisions within hours and discharge approvals faster; regulators set maximum times (check your regulator's current circulars) |
| Security | Protected health information (PHI): encryption in transit and at rest, least privilege, field-level protection for diagnoses |
| Compliance | Data protection law (e.g. India's DPDP Act, HIPAA in the US, GDPR in the EU), insurance regulator rules, data residency |
| Auditability | Every view and change of a claim is attributable to a person or system, immutable, queryable |
| Retention | Claims and documents kept for many years (often 7 to 10+, per regulation and contract); then deleted provably |
| Correctness | No claim paid twice, no payment above the approved amount, consistent sum-insured balance |
| Multi-tenancy | One platform serves several insurers with strict data isolation |

**Clarifying questions**

- Are we an insurer's in-house system or a TPA platform serving multiple insurers? Assume a **TPA platform with multiple insurer tenants**.
- Are payments made by us or by the insurer's bank? Assume we initiate payouts via a bank/payment API from the insurer's funded account.
- Do hospitals have modern APIs? Mixed: large chains have APIs, small hospitals use a web portal, some send files.
- Group (corporate) and retail policies both? Yes.

## 2. Capacity Estimation

```text
Volume
  Active policies                     5 M  (covering more lives with family floaters)
  Claims per day                      20 K
  Average rate                        20 K / 86,400 s ~ 0.23 claims/s
  Business-hours skew                 assume 80% arrive in 10 hours
                                      16 K / 36,000 s ~ 0.44 claims/s
  Peak (3x business-hours rate)       ~1.3 claims/s

API traffic around claims
  ~50 calls per claim lifetime (status polls, queries, uploads, reviews)
  20 K x 50 = 1 M calls/day -> ~11.6/s average -> ~35/s at peak (3x)
  Plus policy lookups, portal logins, reports: still well under ~500 req/s

Documents
  Per claim                           5 documents x 1.5 MB = 7.5 MB
  Per day                             20 K x 7.5 MB = 150,000 MB = 150 GB/day
  Documents per day                   20 K x 5 = 100 K
  Per year (one copy)                 150 GB x 365 = 54,750 GB ~ 54.75 TB/year
  With 3 local copies (e.g. LRS)      54.75 TB x 3 = 164.25 TB/year raw
  With geo-redundancy (6 copies)      54.75 TB x 6 = 328.5 TB/year raw
  10-year retention, one copy         54.75 TB x 10 = 547.5 TB logical

  Upload bandwidth at peak            80% of 150 GB in 10 h = 120 GB / 36,000 s ~ 3.3 MB/s
                                      x 3 peak ~ 10 MB/s (~80 Mbps)

Database
  Claims rows                         20 K x 365 = 7.3 M/year x ~2 KB ~ 14.6 GB/year
  Claim events (~15 per claim)        300 K/day -> 109.5 M/year x ~500 B ~ 55 GB/year
  Line items (~20 per claim)          400 K/day -> 146 M/year x ~200 B ~ 29 GB/year
  OCR text into search (~20 KB/doc)   100 K x 20 KB = 2 GB/day ~ 730 GB/year
```

**What this tells you:** the transaction rate is **tiny** by internet standards (a single well-indexed relational database handles it comfortably for years). The real challenges are **document storage and processing**, **workflow correctness**, **24x7 availability for hospitals**, **security and audit**, and **integration** with hundreds of hospital systems. Do not over-shard; say so explicitly in the interview.

## 3. API Design

**Hospital-facing (cashless)**

```http
POST /api/v1/preauths
Authorization: Bearer <hospital client-credentials token>
Idempotency-Key: HOSP-0042-ADM-889123

{
  "policyNo": "POL-1001",
  "memberId": "M-1001-02",
  "hospitalId": "HSP-0042",
  "admissionDate": "2026-12-02",
  "diagnosis": { "icd10": "K35.80", "text": "Acute appendicitis" },
  "plannedProcedure": "Laparoscopic appendectomy",
  "estimatedAmount": 145000.00,
  "roomCategory": "single-private"
}
```

```http
HTTP/1.1 202 Accepted
Location: /api/v1/preauths/PA-2026-0091723
{ "preauthId": "PA-2026-0091723", "status": "submitted", "slaDueAt": "2026-12-02T05:30:00Z" }
```

```http
GET  /api/v1/preauths/PA-2026-0091723
200 OK
{ "status": "approved", "approvedAmount": 120000.00,
  "deductions": [ { "reason": "Room rent above eligible limit", "amount": 15000.00 },
                  { "reason": "Non-medical consumables", "amount": 10000.00 } ] }

POST /api/v1/preauths/PA-2026-0091723/enhancements     -> request a higher amount mid-stay
POST /api/v1/preauths/PA-2026-0091723/final-bill       -> discharge, converts to a claim
```

**Patient-facing (reimbursement)**

```http
POST /api/v1/claims
Idempotency-Key: 0c6f...
{ "policyNo": "POL-1001", "memberId": "M-1001-02", "type": "reimbursement",
  "hospitalName": "City Care Hospital", "admissionDate": "2026-11-20",
  "dischargeDate": "2026-11-23", "claimedAmount": 86500.00,
  "bankAccountRef": "ba_tok_88" }

201 Created  { "claimId": "CLM-2026-0410077", "status": "documents_pending" }
```

```http
POST /api/v1/claims/CLM-2026-0410077/documents
{ "type": "final_bill", "fileName": "bill.pdf", "contentType": "application/pdf", "size": 1572864 }

201 Created
{ "documentId": "DOC-77812", "uploadUrl": "https://docs.example.com/...?sig=...&exp=...",
  "status": "awaiting_upload" }
```

**Internal / reviewer**

```http
GET  /api/v1/review-queue?team=general&limit=20               -> claims assigned to me
POST /api/v1/claims/CLM-2026-0410077/decisions
If-Match: "v7"
{ "decision": "approve", "approvedAmount": 79200.00,
  "lineDecisions": [ ... ], "remarks": "Room rent proportionate deduction applied" }
POST /api/v1/claims/CLM-2026-0410077/queries   { "message": "Please upload ICU chart" }
GET  /api/v1/claims/CLM-2026-0410077/history                  -> event timeline (audit)
```

`If-Match` with the claim's version prevents two reviewers deciding on the same claim at once (412 Precondition Failed for the loser). Webhooks notify hospital systems of status changes (`claim.approved`, `claim.query_raised`, `settlement.paid`), signed and retried.

## 4. Data Model

The core is **relational**: claims, policies and payments have strong relationships, need transactions and constraints, and auditors ask SQL-shaped questions. This is the same shape as the Sample Database in the SQL section, extended for scale and multiple insurers.

```sql
CREATE TABLE policies (
    tenant_id        INT NOT NULL,                -- insurer
    policy_id        BIGINT NOT NULL,
    policy_no        VARCHAR(30) NOT NULL,
    product_code     VARCHAR(20) NOT NULL,
    sum_insured      DECIMAL(12,2) NOT NULL,
    start_date       DATE NOT NULL,
    end_date         DATE NOT NULL,
    status           VARCHAR(12) NOT NULL,
    PRIMARY KEY (tenant_id, policy_id),
    UNIQUE (tenant_id, policy_no)
);

CREATE TABLE members (                            -- people covered by a policy
    tenant_id        INT NOT NULL,
    member_id        BIGINT NOT NULL,
    policy_id        BIGINT NOT NULL,
    relation         VARCHAR(10) NOT NULL,
    dob              DATE NOT NULL,
    sum_insured_used DECIMAL(12,2) NOT NULL DEFAULT 0,
    version          INT NOT NULL,
    PRIMARY KEY (tenant_id, member_id)
);

CREATE TABLE claims (
    tenant_id        INT NOT NULL,
    claim_id         BIGINT NOT NULL,
    claim_no         VARCHAR(30) NOT NULL,
    type             VARCHAR(15) NOT NULL,        -- cashless / reimbursement
    member_id        BIGINT NOT NULL,
    hospital_id      BIGINT NULL,
    status           VARCHAR(25) NOT NULL,
    claimed_amount   DECIMAL(12,2) NOT NULL,
    approved_amount  DECIMAL(12,2) NULL,
    assigned_to      BIGINT NULL,
    sla_due_at       DATETIME2 NULL,
    fraud_score      DECIMAL(5,2) NULL,
    version          INT NOT NULL,
    created_at       DATETIME2 NOT NULL,
    PRIMARY KEY (tenant_id, claim_id),
    UNIQUE (tenant_id, claim_no)
);

CREATE TABLE claim_events (                       -- append-only history, never updated
    tenant_id        INT NOT NULL,
    claim_id         BIGINT NOT NULL,
    seq              INT NOT NULL,
    event_type       VARCHAR(40) NOT NULL,        -- Submitted, QueryRaised, Approved...
    from_status      VARCHAR(25) NULL,
    to_status        VARCHAR(25) NULL,
    actor_type       VARCHAR(15) NOT NULL,        -- user / hospital / system / rule
    actor_id         VARCHAR(50) NOT NULL,
    payload_json     NVARCHAR(MAX) NULL,
    created_at       DATETIME2 NOT NULL,
    PRIMARY KEY (tenant_id, claim_id, seq)
);

CREATE TABLE claim_line_items (
    tenant_id        INT NOT NULL,
    claim_id         BIGINT NOT NULL,
    line_no          INT NOT NULL,
    category         VARCHAR(30) NOT NULL,        -- room, pharmacy, OT, consultation...
    billed_amount    DECIMAL(12,2) NOT NULL,
    payable_amount   DECIMAL(12,2) NULL,
    deduction_reason NVARCHAR(200) NULL,
    PRIMARY KEY (tenant_id, claim_id, line_no)
);

CREATE TABLE documents (
    tenant_id        INT NOT NULL,
    document_id      BIGINT NOT NULL,
    claim_id         BIGINT NOT NULL,
    doc_type         VARCHAR(30) NOT NULL,
    blob_key         VARCHAR(300) NOT NULL,
    sha256           BINARY(32) NULL,
    status           VARCHAR(20) NOT NULL,        -- awaiting_upload / scanning / clean / infected / ocr_done
    uploaded_at      DATETIME2 NULL,
    PRIMARY KEY (tenant_id, document_id)
);

CREATE TABLE payments (
    tenant_id        INT NOT NULL,
    payment_id       BIGINT NOT NULL,
    claim_id         BIGINT NOT NULL,
    payee_type       VARCHAR(10) NOT NULL,        -- hospital / member
    amount           DECIMAL(12,2) NOT NULL,
    status           VARCHAR(15) NOT NULL,        -- pending / sent / paid / failed / returned
    bank_ref         VARCHAR(50) NULL,
    idempotency_key  VARCHAR(64) NOT NULL,
    PRIMARY KEY (tenant_id, payment_id),
    UNIQUE (tenant_id, idempotency_key),
    UNIQUE (tenant_id, claim_id, payee_type)      -- one settlement per payee per claim
);

CREATE INDEX ix_claims_queue ON claims (tenant_id, status, sla_due_at) INCLUDE (assigned_to);
```

Other stores: **blob storage** for documents, a **search index** (Azure AI Search / Elasticsearch / OpenSearch) for claim search and OCR text, a **message broker** (Azure Service Bus / RabbitMQ / Kafka) for events, a **cache** (Azure Cache for Redis) for policy and hospital reference data, and a **warehouse** for analytics.

## 5. High-Level Design

```mermaid
graph LR
    H["Hospital HIS / portal"] --> GW["API gateway + WAF"]
    P["Patient app"] --> GW
    R["Reviewer portal"] --> GW
    GW --> CS["Claims service"]
    GW --> PS["Policy service"]
    GW --> DS["Document service"]
    CS --> WF["Workflow orchestrator"]
    WF --> RE["Rules + fraud engine"]
    WF --> SET["Settlement service"]
    SET --> BANK["Bank / payout API"]
    DS --> BLOB[("Blob storage")]
    DS --> SCAN["Virus scan + OCR"]
    CS --> DB[("Claims DB - SQL")]
    PS --> DB
    CS --> BUS["Service Bus / Kafka"]
    BUS --> NS["Notification service"]
    BUS --> SRCH["Search indexer"]
    DB -- "CDC" --> DW[("Warehouse / lake")]
    EDI["EDI / exchange adapter"] --> GW
```

**Component responsibilities**

- **API gateway + WAF:** authentication (OAuth2 client credentials for hospitals, OIDC for patients and staff), tenant resolution, rate limiting per hospital, request size limits. Azure API Management + Front Door / Application Gateway, or Kong / NGINX / AWS API Gateway.
- **Policy service:** eligibility, coverage rules, sub-limits, remaining sum insured. Reference data cached.
- **Claims service:** owns the claim aggregate and its state machine; writes `claims` + `claim_events` + outbox in one transaction.
- **Document service:** presigned uploads, virus scanning, OCR and classification, links documents to claims.
- **Rules + fraud engine:** auto-adjudication rules, deductions, fraud scores.
- **Workflow orchestrator:** long-running process from submission to settlement: waits for documents, reviews, timers, escalations (Temporal, Azure Durable Functions, MassTransit/NServiceBus sagas, Camunda).
- **Settlement service:** payment instructions to the bank, idempotent, reconciled.
- **Notification service:** SMS, email, WhatsApp, push, hospital webhooks (see Design a Notification System).
- **Search indexer:** projects claims and OCR text into a search index for reviewers and call-centre agents.
- **Reporting:** change data capture (Debezium, SQL Server CDC, Azure Data Factory / Fabric mirroring) into a warehouse; dashboards and regulator reports never query the transactional database.

**Cashless walkthrough**

1. At admission the hospital's system calls `POST /preauths` with an idempotency key built from its own admission number.
2. The claims service validates the member and policy (policy service), creates the pre-auth in `Submitted`, starts a workflow, and publishes an event.
3. The rules engine checks coverage, waiting periods and room-rent limits and computes an eligible amount. Simple, low-value cases are auto-approved; others go to a review queue with an SLA timer.
4. A claims officer (or a medical reviewer above a limit) decides. The decision is written with `If-Match`, recorded as an event, and the hospital is notified by webhook and SMS.
5. At discharge the hospital submits the final bill and documents; the same review cycle runs on the final amount.
6. On approval the workflow reserves the amount against the member's sum insured and instructs settlement. The bank confirms payment; the claim moves to `Settled`.

## 6. Deep Dives

### 6.1 Claim state machine and event history

```mermaid
stateDiagram-v2
    [*] --> Submitted
    Submitted --> DocumentsPending : documents missing
    DocumentsPending --> Submitted : documents uploaded
    Submitted --> AutoAdjudication
    AutoAdjudication --> Approved : rules pass, low risk
    AutoAdjudication --> ManualReview : rule hit or high risk
    ManualReview --> QueryRaised : need more info
    QueryRaised --> ManualReview : hospital or patient responds
    QueryRaised --> Closed : no response by deadline
    ManualReview --> Escalated : above authority limit
    Escalated --> Approved
    Escalated --> Rejected
    ManualReview --> Approved
    ManualReview --> PartiallyApproved
    ManualReview --> Rejected
    PartiallyApproved --> SettlementPending
    Approved --> SettlementPending
    SettlementPending --> Settled : bank confirms
    SettlementPending --> PaymentFailed : bank returns
    PaymentFailed --> SettlementPending : details corrected
    Rejected --> Appealed : grievance raised
    Appealed --> ManualReview
    Settled --> [*]
    Closed --> [*]
```

**Implementation rules**

- The allowed transitions live in one place (a table or a state machine class). Any other transition is rejected with `409`.
- Each transition is a conditional update `WHERE claim_id = @id AND status = @from AND version = @v`, plus an insert into `claim_events`, plus an outbox row, **in one transaction**.
- `claim_events` is the **audit trail and timeline**: who did what, when, from which IP/system, with what reason. It is append-only (deny `UPDATE`/`DELETE` permissions; consider ledger tables or immutable storage for tamper evidence).
- This is not full event sourcing: the `claims` row is the current state for fast queries, and the events are the history. That hybrid is usually the pragmatic choice (see Event-Driven Architecture, CQRS & Event Sourcing).

```csharp
public async Task ApproveAsync(long claimId, int expectedVersion, decimal amount, Reviewer reviewer, CancellationToken ct)
{
    if (amount > reviewer.AuthorityLimit)
        throw new AuthorityLimitExceededException(reviewer.Id, amount);   // escalate instead

    await using var tx = await _db.Database.BeginTransactionAsync(ct);
    var claim = await _db.Claims.SingleAsync(c => c.ClaimId == claimId, ct);
    claim.Approve(amount, reviewer.Id, expectedVersion);   // checks allowed transition + version
    _db.ClaimEvents.Add(ClaimEvent.Approved(claim, reviewer.Id, amount));
    _db.Outbox.Add(OutboxMessage.From(new ClaimApproved(claim.TenantId, claim.ClaimId, amount)));
    await _db.SaveChangesAsync(ct);   // concurrency token on Version -> DbUpdateConcurrencyException
    await tx.CommitAsync(ct);
}
```

**Approvals with limits (authority matrix):** each role has a maximum it may approve, per tenant and product; for example an officer up to 1,00,000, a senior officer up to 5,00,000, a medical panel above that. The rule is enforced in the service, not just hidden in the UI, and the matrix is configuration with its own audit history.

### 6.2 Auto-adjudication rules vs manual review queues

Most claims are routine. Auto-adjudication handles them in seconds and saves reviewers for the hard ones.

| Stage | Examples |
| --- | --- |
| Hard validation (reject or query) | Policy inactive on admission date, member not covered, waiting period not completed, duplicate bill number |
| Coverage computation | Sub-limits (cataract, maternity), room-rent cap with proportionate deduction, co-pay, non-payable items list, remaining sum insured |
| Straight-through approval criteria | Claimed under a threshold, network hospital with package rate, standard procedure code, all documents present and OCR-consistent, low fraud score |
| Route to manual | Anything else: high value, unusual diagnosis/procedure combination, fraud signals, OCR mismatch |

**Manual review queues**

- Queues by tenant, skill (cardiac, maternity, orthopaedic), language and amount band; priority by SLA due time (cashless discharge first, then pre-auth, then reimbursement).
- Assignment by pull ("next claim") with a lease, so two reviewers never work the same claim; the lease expires if the reviewer goes idle.
- SLA timers in the workflow escalate overdue claims and alert supervisors.

**Rules engine design:** rules versioned and effective-dated per product (a claim is evaluated with the rules valid on its admission date), authored by business users in a decision table (DMN, or a simple JSON rules table), unit-tested with golden claims, and every evaluation result stored with the claim for explainability.

### 6.3 Fraud detection signals

| Signal | Example |
| --- | --- |
| Policy timing | Claim soon after policy start or after a sum-insured increase |
| Frequency | Same member or family claiming repeatedly; many claims at one hospital for one diagnosis |
| Provider patterns | Hospital whose average bill for a procedure is far above peers; spikes at month end |
| Document anomalies | Edited PDFs (metadata, fonts), duplicate bill numbers across claims, same image hash reused |
| Clinical inconsistency | Diagnosis does not match procedure, length of stay unusually long |
| Identity | Same bank account or phone across unrelated members; admission while the member was elsewhere |
| Network | Graph links between patients, doctors, agents and hospitals (shared addresses, accounts) |

Combine rules (explainable, quick to add) with a model score (gradient-boosted trees on historical outcomes) and a graph analysis batch job. The score routes claims (investigate, manual review, fast track) but **never auto-rejects** on its own: a human decides, and the reason is recorded. Feedback from investigation outcomes retrains the model.

### 6.4 Idempotent hospital integrations

Hospital systems retry aggressively over unreliable links, and EDI files get re-sent. Every integration must be idempotent.

- **Natural idempotency keys:** `hospital_id + admission_no` for pre-auth, `hospital_id + bill_no` for final bills. Enforce with unique constraints so even a missing header cannot create duplicates.
- **Store request + response** for each key; replay the original response on repeat (same `preauthId`).
- **Different body with the same key** returns `422` and alerts the integration team.
- **Outbound webhooks** to hospitals are signed (HMAC), carry an event id, are retried with exponential backoff, and are also available via a polling endpoint (`GET /events?since=`) for hospitals that cannot receive webhooks.
- **EDI / file adapters:** an adapter service translates batch files and standard messages (for example FHIR-based claim bundles used by national health claims exchanges, or X12 837/835 in the US; check what your market mandates) into the same internal API calls, with per-file and per-record dedupe.
- **Per-hospital rate limits and quotas** at the gateway so one misbehaving system cannot starve others.

```mermaid
sequenceDiagram
    participant H as Hospital HIS
    participant G as Gateway
    participant C as Claims service
    participant DB as Claims DB
    H->>G: POST /preauths (key HOSP-0042-ADM-889123)
    G->>C: forward
    C->>DB: insert idempotency record + preauth (unique key)
    DB-->>C: ok
    C-->>H: 202 PA-2026-0091723
    Note over H,G: response lost, hospital retries
    H->>G: POST /preauths (same key)
    G->>C: forward
    C->>DB: key exists, same body hash
    C-->>H: 202 PA-2026-0091723 (stored response)
```

### 6.5 Consistency of payments (outbox and settlement)

The settlement step moves real money, so it gets the strictest treatment (see Distributed Transactions: Saga & Outbox and Design an E-commerce Checkout & Payment System).

1. In one database transaction: claim `Approved -> SettlementPending`, `members.sum_insured_used += amount` (conditional on version so two claims cannot overspend the balance), insert a `payments` row with a unique idempotency key (`claim_no + payee`), and insert an outbox message.
2. The outbox relay publishes `SettlementRequested` to Service Bus / Kafka.
3. The settlement service calls the bank/payout API with the payment's idempotency key. A timeout is **not** a failure: query the bank for the status before any retry.
4. Bank callbacks or status files move payments to `paid` or `failed/returned`; the claim follows.
5. Daily reconciliation matches bank statements to `payments`; mismatches go to finance's exceptions queue.

Safeguards against paying twice: unique `(tenant_id, claim_id, payee_type)`, forward-only payment states, idempotency key at the bank, and maker-checker approval for manual payments above a threshold.

### 6.6 Document pipeline

```mermaid
graph LR
    U["Upload via presigned URL"] --> Q["Quarantine container"]
    Q --> AV["Virus / malware scan"]
    AV -- "infected" --> X["Reject + notify"]
    AV -- "clean" --> CL["Clean container"]
    CL --> OCR["OCR + classify"]
    OCR --> EX["Extract fields: bill no, amounts, dates"]
    EX --> IDX["Search index"]
    EX --> CHK["Cross-check with claim data"]
    CL --> LC["Lifecycle: hot to cool to archive"]
```

- Uploads go straight to blob storage (Azure Blob SAS / S3 presigned URL) into a **quarantine** container; the API never streams files.
- Blob-created events trigger scanning (Microsoft Defender for Storage malware scanning, ClamAV workers, or similar). Only clean files move to the clean container; infected files are deleted and the uploader is told.
- Validate type by content (magic bytes), not file extension; limit size; convert images to PDF for a consistent viewer.
- **OCR and extraction** (Azure AI Document Intelligence, AWS Textract, Tesseract) pulls bill numbers, line items, totals and dates. Extracted values are compared with the claim form; mismatches lower the straight-through score.
- Store a SHA-256 per document: detects duplicates and reused images across claims (a fraud signal).
- **Security:** documents encrypted at rest (customer-managed keys per insurer if required), viewed via short-lived read URLs after an authorisation check, every view logged. Watermark downloads with the viewer's id.
- **Retention:** lifecycle rules move documents to cool after ~90 days and archive after ~1 to 2 years; immutable (WORM) storage policies for the regulatory retention period; legal holds for disputed claims; deletion jobs after retention ends.

### 6.7 Multi-tenancy for multiple insurers

| Model | Isolation | Cost | When |
| --- | --- | --- | --- |
| Shared database, `tenant_id` on every row | Logical (row-level security + query filters) | Lowest | Many small insurers |
| Database per tenant (shared app) | Strong; per-tenant backup, keys, residency | Medium | Large insurers, contractual isolation |
| Full stack per tenant | Strongest | Highest | Regulatory or very large customers |

A common hybrid: shared app tier, database per large insurer, pooled database for small ones. Enforce isolation in depth:

- Tenant resolved at the gateway from the token, never from a request field the client controls.
- EF Core global query filters on `TenantId` (see Global Query Filters, Soft Delete & Multi-Tenancy in the EF Core section) **plus** database row-level security as a backstop.
- Tenant id in every cache key, blob path (`/tenant-7/claims/...`), search index filter and message.
- Per-tenant encryption keys in Key Vault / KMS; per-tenant rate limits and configuration (rules, authority matrix, templates).
- Tests that try to read across tenants and must fail.

## 7. Scaling & Bottlenecks

- **Database:** a single primary (Azure SQL / SQL Server / PostgreSQL) with read replicas easily handles this load; partition `claim_events` and documents metadata by month for maintenance; database-per-tenant gives natural horizontal scale. Sharding is unnecessary at 20 K claims/day; say so.
- **Reads:** cache policy and hospital reference data; reviewer search goes to the search index, not `LIKE` queries; reports go to the warehouse.
- **Month-end and seasonal peaks** (monsoon, epidemics): queues absorb document processing spikes; autoscale OCR and scan workers on queue depth (KEDA on AKS / Container Apps).
- **Human bottleneck:** reviewers, not servers, are the real capacity limit. Raise straight-through processing rates and prioritise queues by SLA.
- **Integration bottleneck:** slow hospital endpoints for webhooks; use per-hospital outbound queues so one slow hospital does not delay others.

**Disaster recovery**

| Concern | Approach |
| --- | --- |
| Targets | e.g. RPO under 5 minutes, RTO under 1 hour for hospital-facing APIs (agree with the business) |
| Database | Zone-redundant primary; geo-replica / failover group in a paired region (Azure SQL auto-failover groups, PostgreSQL cross-region replicas) |
| Documents | Geo-redundant storage (GRS/RA-GRS or cross-region replication); immutability policies apply in both regions |
| Messaging | Geo-disaster recovery for the broker namespace; the outbox can republish after failover |
| App tier | Stateless containers deployed to both regions; Front Door / Traffic Manager routes traffic |
| Practice | Regular failover drills; backups restored and verified; runbooks |

Degraded mode for hospitals: if the rules engine is down, pre-auths are accepted and queued for manual review with an extended SLA rather than rejected.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Choose |
| --- | --- | --- | --- |
| Core store | Relational (SQL) | Document NoSQL | Relational: transactions, constraints, audit queries; documents for flexible form payloads only |
| History | State + event history table | Full event sourcing | Hybrid; full event sourcing adds replay complexity for little gain here |
| Workflow | Hand-written status checks + cron | Workflow engine (Temporal / Durable Functions) | Engine: durable timers, SLAs, retries, visibility |
| Decisioning | Rules in code | Rules engine / decision tables | Decision tables for business-owned rules; code for core invariants |
| Fraud | Rules only | Rules + ML + graph | Start with rules; add ML once outcomes are labelled |
| Architecture | Modular monolith | Microservices | Modular monolith first at this load; split documents and notifications out early (different scaling) |
| Tenancy | Shared DB | DB per tenant | Hybrid by insurer size |
| Hospital integration | API only | API + portal + EDI adapters | All three: the long tail of hospitals needs a portal and files |
| Status updates | Polling | Webhooks + polling fallback | Both |
| Reporting | Query the OLTP DB | CDC to warehouse | CDC: never let analytics load hurt 24x7 APIs |

**How this ties to the rest of the site**

- The **Sample Database** page in the SQL section models a tiny version of this domain (`Patients`, `Policies`, `Hospitals`, `Claims`); the SQL section's indexing and transactions pages apply directly to the claims tables here.
- **Capstone: Building the Complete Claims API** in the Web API section builds the claims endpoints, validation, JWT security, caching and observability for one service of this design.
- **Capstone: Claims Data Layer with EF Core** shows the EF Core mapping, concurrency tokens, auditing interceptors and tenant query filters used by the claims service.
- **Microservices with .NET Aspire** (Web API section) and the **Claims Processing Microservices** project show how to split claims, documents and notifications into services with a broker, which is the starting point for the architecture above.

## 9. How to Present This in an Interview

| Time | What to do |
| --- | --- |
| 0 to 6 min | Actors and both flows (cashless, reimbursement); non-functionals: 24x7 hospitals, PHI, audit, retention, multi-tenant |
| 6 to 10 min | Estimation: ~1.3 claims/s peak, 150 GB/day documents, ~55 TB/year. Conclusion: small OLTP, big documents, correctness and security dominate |
| 10 to 15 min | APIs: pre-auth with idempotency key, documents via presigned URL, decisions with If-Match |
| 15 to 20 min | Data model: policies, members, claims, claim_events, documents, payments |
| 20 to 27 min | Architecture diagram and the cashless walkthrough |
| 27 to 40 min | Deep dives: state machine + history, auto-adjudication vs queues, payments with outbox, document pipeline (pick 2 to 3 the interviewer cares about) |
| 40 to 43 min | Multi-tenancy, DR, scaling reviewers not servers |
| 43 to 45 min | Trade-offs and next steps: ML fraud, national exchange integration, analytics |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The load is small; the hard parts are workflow correctness, security, audit, integration and documents.
- Model the claim as an explicit state machine with conditional transitions and an append-only event history.
- Auto-adjudicate routine claims with versioned, explainable rules; send the rest to SLA-ordered review queues.
- Enforce approval authority limits in the service and record who approved what.
- Make every hospital integration idempotent with natural keys and unique constraints.
- Settle payments through outbox + idempotent bank calls + reconciliation; never pay a claim twice.
- Documents: presigned upload, quarantine, scan, OCR, cross-check, tier, retain immutably.
- Isolate tenants at every layer: token, query filters, row-level security, keys, caches, blobs.
- Feed reporting through CDC to a warehouse, not from the OLTP database.

**Cheat sheet**

```text
Scale       : 20 K claims/day ~ 0.23/s avg, ~1.3/s peak -> one SQL primary + replicas is enough
Documents   : 20 K x 5 x 1.5 MB = 150 GB/day; ~54.75 TB/year one copy; x3 or x6 with redundancy
State       : Submitted -> AutoAdjudication -> (Approved | ManualReview -> Query/Escalate) -> SettlementPending -> Settled
Transition  : UPDATE ... WHERE status=@from AND version=@v  + claim_events + outbox  (one txn)
Authority   : role limit per tenant/product; above limit -> escalate
Hospital API: idempotency = hospital_id + admission_no / bill_no; unique constraint; replay response
Payments    : unique (claim, payee); idem key at bank; timeout -> query status; daily reconciliation
Docs        : SAS upload -> quarantine -> AV scan -> clean -> OCR -> extract -> index; WORM retention
Fraud       : rules + model + graph -> route, never auto-reject
Tenancy     : tenant from token; EF Core query filters + RLS; per-tenant keys; tenant in every key/path
Reporting   : CDC -> warehouse; search via index; never report on OLTP
DR          : failover groups, GRS storage, broker geo-DR, drills
```

**Checklist**

- [ ] I can list the actors and explain cashless vs reimbursement flows.
- [ ] I can estimate claims per second and document storage per day and per year with redundancy.
- [ ] I can draw the architecture with gateway, claims, policy, documents, rules, workflow, settlement, notifications, search and CDC.
- [ ] I can draw the claim state machine and explain how transitions are made safe.
- [ ] I can explain auto-adjudication, review queues and authority limits.
- [ ] I can make hospital integrations idempotent.
- [ ] I can explain how settlement avoids double payment.
- [ ] I can describe the document pipeline including scanning, OCR and retention.
- [ ] I can compare multi-tenancy models and list isolation controls.

**Interview questions (short answers)**

1. **Why not microservices and sharding from day one?** The load is around 1 claim/s; a modular monolith on one SQL primary is simpler and more reliable. Split out services with different scaling needs (documents, notifications) first.
2. **How do you guarantee a full audit trail?** Every transition writes an append-only `claim_events` row in the same transaction; document views and data access are logged separately; permissions deny updates to history.
3. **Two reviewers open the same claim. What happens?** Queue leases avoid it, and `If-Match` / version checks make the second decision fail with 412.
4. **A hospital sends the same pre-auth three times. What happens?** The natural key (hospital + admission number) maps to one pre-auth; repeats get the stored response.
5. **How do you stop a member's sum insured being overspent by two concurrent claims?** Conditional update on the member's balance with a version check inside the approval transaction.
6. **The bank call times out. Do you retry?** First query the bank by idempotency key; retry only if the bank has no record. Reconciliation catches the rest.
7. **How do you keep the system available for hospitals at night?** Multi-zone and multi-region deployment, degraded mode that queues pre-auths for manual review, on-call with SLA alerts.
8. **How do you handle a virus in an uploaded file?** Uploads land in quarantine; only scanned-clean files move on; infected files are deleted and the uploader is told.
9. **How do you protect PHI?** Encryption at rest and in transit, least-privilege roles, field-level masking of diagnoses for non-clinical staff, short-lived document URLs, access logging, data residency.
10. **How do rules change without breaking old claims?** Rules are versioned and effective-dated; a claim is evaluated with the rules in force on its admission date; results are stored with the claim.
11. **How would you detect fraud?** Rules for known patterns, an ML score trained on investigated outcomes, and graph analysis of shared identities; all only route claims for human review.
12. **How do you isolate insurers?** Tenant from the token, query filters plus row-level security, per-tenant keys and storage paths, database per tenant for large insurers, cross-tenant tests.
13. **How do reports avoid hurting the transactional database?** CDC streams changes into a warehouse; dashboards and regulator reports run there.
14. **How long do you keep documents and how?** For the regulatory period (often many years), on lifecycle tiers with immutable retention policies and legal holds, then provably deleted.
15. **How do you integrate hospitals that have no API?** A web portal for manual entry and an EDI/file adapter that converts batch files into the same internal API calls.
