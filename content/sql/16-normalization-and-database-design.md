# Normalization & Database Design

How to split data into tables so each fact is stored once: the anomalies that normalization prevents, functional dependencies, 1NF to BCNF (with a note on 4NF/5NF), relationships, how the sample database is designed, when to denormalize, and naming conventions.

## 1. Why Normalize: The Flat Spreadsheet Problem

Imagine the claims team keeps everything in one spreadsheet (or one wide table). This is the same data as the **Sample Database** page, flattened:

| ClaimId | PatientName | PatientCity | PolicyNo | SumInsured | HospitalName | HospitalCity | ClaimDate | Amount | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1001 | Ravi Kumar | Pune | POL-1001 | 500000 | City Care | Pune | 2025-05-10 | 45000 | Settled |
| 1002 | Ravi Kumar | Pune | POL-1001 | 500000 | Lifeline | Mumbai | 2025-09-02 | 120000 | Pending |
| 1003 | Sunita Shah | Mumbai | POL-1002 | 300000 | Lifeline | Mumbai | 2025-07-15 | 30000 | Approved |
| 1004 | Sunita Shah | Mumbai | POL-1002 | 300000 | City Care | Pune | 2025-12-01 | 85000 | Rejected |
| 1005 | Arjun Mehta | Delhi | POL-1003 | 1000000 | Apollo Plus | Delhi | 2024-03-20 | 250000 | Settled |
| 1006 | Arjun Mehta | Delhi | POL-1003 | 1000000 | Apollo Plus | Delhi | 2024-08-11 | 60000 | Settled |
| 1007 | Kavya Nair | Pune | POL-1004 | 200000 | City Care | Pune | 2025-11-05 | 15000 | Pending |

It looks convenient, but the same facts are repeated: "City Care is in Pune" appears 3 times, "POL-1001 belongs to Ravi Kumar and insures 500000" appears twice. Repetition causes three kinds of **anomalies**.

| Anomaly | What goes wrong in the flat table |
| --- | --- |
| **Insert anomaly** | You cannot record the hospital `Sunrise` (Pune) or the patient `Imran Khan` until they have a claim, because every row needs a ClaimId. |
| **Update anomaly** | If City Care moves to Mumbai you must update 3 rows. Miss one and the data contradicts itself. |
| **Delete anomaly** | Delete claim 1007 (the only Kavya Nair row) and you also lose the fact that Kavya has policy POL-1004 with sum insured 200000. |

Normalization fixes this by splitting the table so that **each fact lives in exactly one place**. The result is the six tables of the sample database.

**Goals of normalization**

- Remove redundancy (less storage, one place to update).
- Prevent insert, update and delete anomalies.
- Let constraints (PK, FK, UNIQUE, CHECK) protect integrity.
- Keep tables narrow, which suits OLTP workloads with many small reads and writes.

## 2. Keys and Functional Dependencies

Normal forms are defined using keys and **functional dependencies** (FDs).

**Keys**

| Term | Meaning | Example |
| --- | --- | --- |
| Super key | Any set of columns that uniquely identifies a row | `{ClaimId, Status}` |
| Candidate key | A minimal super key (remove any column and it stops being unique) | `ClaimId`; in Policies both `PolicyId` and `PolicyNo` |
| Primary key | The candidate key you choose as the main identifier | `Policies.PolicyId` |
| Alternate key | A candidate key not chosen as PK (enforce with UNIQUE) | `Policies.PolicyNo` |
| Composite key | A key with more than one column | `(ClaimId, LineNo)` |
| Natural key | A key with business meaning | `PolicyNo` |
| Surrogate key | A meaningless generated key (IDENTITY, SEQUENCE, GUID) | `PolicyId` |
| Foreign key | Column(s) that reference a key in another table | `Claims.PolicyId` |

**Functional dependency:** `A -> B` means "if two rows have the same A, they must have the same B". A **determines** B.

FDs in the flat claims table:

```text
ClaimId      -> PolicyNo, HospitalName, ClaimDate, Amount, Status
PolicyNo     -> PatientName, PatientCity, SumInsured
HospitalName -> HospitalCity
```

Types of dependency you will hear in interviews:

- **Full dependency:** B depends on the whole key, not part of it.
- **Partial dependency:** B depends on only part of a composite key (breaks 2NF).
- **Transitive dependency:** `Key -> X -> B` where X is not a key, e.g. `ClaimId -> PolicyNo -> SumInsured` (breaks 3NF).
- **Multi-valued dependency:** one key value determines a *set* of values independent of other columns (relevant to 4NF).

A short way to remember 1NF to 3NF: every non-key column must depend on **the key (1NF), the whole key (2NF), and nothing but the key (3NF)**.

## 3. First Normal Form (1NF)

A table is in 1NF when:

- Every column holds a single (atomic) value: no lists, no comma-separated strings.
- There are no repeating groups of columns (`Claim1`, `Claim2`, `Claim3`).
- Each row is unique (there is a key).

**Not 1NF: one row per policy with claims packed into a cell**

| PolicyNo | PatientName | Claims |
| --- | --- | --- |
| POL-1001 | Ravi Kumar | 1001 City Care 45000; 1002 Lifeline 120000 |
| POL-1002 | Sunita Shah | 1003 Lifeline 30000; 1004 City Care 85000 |

Problems: you cannot index or `SUM` the amounts, cannot put a FK on the hospital, and "find all Lifeline claims" needs string parsing.

**Also not 1NF: repeating columns**

```sql
-- Bad: what if a policy gets a 4th claim? Add a column? Every query must check 3 columns.
CREATE TABLE PolicyClaimsBad (
    PolicyNo     VARCHAR(20) PRIMARY KEY,
    Claim1Amount DECIMAL(12,2),
    Claim2Amount DECIMAL(12,2),
    Claim3Amount DECIMAL(12,2)
);
```

**1NF fix:** one row per claim, one value per cell. That gives the flat table from section 1, with `ClaimId` as the key. It is in 1NF but still full of redundancy, so we keep going.

> Storing a comma-separated list in a column and splitting it with `STRING_SPLIT` (SQL Server 2016+) is a common 1NF violation in real systems. It works for display, but you lose indexes, FKs and easy joins.

## 4. Second Normal Form (2NF)

A table is in 2NF when it is in 1NF and **no non-key column depends on only part of a composite key**. A table with a single-column key that is in 1NF is automatically in 2NF.

Example: a hospital bill has several line items. Someone stores them like this, with key `(ClaimId, LineNo)`:

| ClaimId | LineNo | ClaimDate | HospitalName | Item | ItemAmount |
| --- | --- | --- | --- | --- | --- |
| 1001 | 1 | 2025-05-10 | City Care | Room charges | 20000 |
| 1001 | 2 | 2025-05-10 | City Care | Surgery | 25000 |
| 1003 | 1 | 2025-07-15 | Lifeline | Consultation | 30000 |

`ClaimDate` and `HospitalName` depend on `ClaimId` alone, not on `(ClaimId, LineNo)`. That is a **partial dependency**: the claim date is repeated on every line, and changing it means updating many rows.

**2NF fix:** move the claim-level columns to a table keyed by `ClaimId`.

```sql
-- Claim-level facts (this is the Claims table we already have)
-- Claims(ClaimId PK, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status)

-- Line-level facts depend on the whole key
CREATE TABLE ClaimLines (
    ClaimId    INT           NOT NULL REFERENCES Claims(ClaimId),
    LineNo     INT           NOT NULL,
    Item       VARCHAR(100)  NOT NULL,
    ItemAmount DECIMAL(12,2) NOT NULL,
    CONSTRAINT PK_ClaimLines PRIMARY KEY (ClaimId, LineNo)
);
```

## 5. Third Normal Form (3NF)

A table is in 3NF when it is in 2NF and **no non-key column depends on another non-key column** (no transitive dependencies).

The flat claims table (key `ClaimId`) has two transitive chains:

```text
ClaimId -> PolicyNo     -> PatientName, PatientCity, SumInsured
ClaimId -> HospitalName -> HospitalCity
```

**3NF fix:** every determinant that is not a key becomes the key of its own table, and the original table keeps only a foreign key.

```mermaid
flowchart LR
    A["Flat claims sheet<br/>(one wide table)"] --> B["1NF<br/>one row per claim,<br/>atomic values"]
    B --> C["2NF<br/>no partial dependencies<br/>(ClaimLines split out)"]
    C --> D["3NF<br/>no transitive dependencies"]
    D --> E["Patients"]
    D --> F["Policies"]
    D --> G["Hospitals"]
    D --> H["Claims"]
```

Result:

| Table | Key | Holds |
| --- | --- | --- |
| Patients | PatientId | Name, Gender, DOB, City |
| Policies | PolicyId (PolicyNo unique) | PatientId (FK), SumInsured, StartDate, EndDate |
| Hospitals | HospitalId | Name, City |
| Claims | ClaimId | PolicyId (FK), HospitalId (FK), ClaimDate, Amount, ApprovedAmount, Status |

Now the anomalies are gone:

- **Insert:** `Sunrise` exists in Hospitals with no claims; `Imran Khan` exists in Patients with no policy.
- **Update:** City Care's city is stored once (`Hospitals.HospitalId = 1`).
- **Delete:** deleting claim 1007 leaves policy POL-1004 and patient Kavya Nair untouched.

You rebuild the flat view with joins whenever you need it:

```sql
SELECT c.ClaimId, pt.Name AS PatientName, p.PolicyNo, h.Name AS HospitalName,
       c.ClaimDate, c.Amount, c.Status
FROM Claims c
JOIN Policies  p  ON p.PolicyId   = c.PolicyId
JOIN Patients  pt ON pt.PatientId = p.PatientId
JOIN Hospitals h  ON h.HospitalId = c.HospitalId
ORDER BY c.ClaimId;
-- 7 rows, identical to the flat sheet in section 1
```

**Derived values are a 3NF smell too.** Storing `Age` next to `DOB`, or `TotalClaimed` on Policies, creates a value that can disagree with its source. Calculate it in the query, or use a computed column.

## 6. BCNF, 4NF and 5NF

**Boyce-Codd Normal Form (BCNF)** is a stricter 3NF: for every functional dependency `X -> Y`, X must be a super key. 3NF allows an exception when Y is part of a candidate key; BCNF does not. Most 3NF tables are already in BCNF; the difference shows up only with overlapping composite candidate keys.

Example: patients see doctors by specialty. Rules: a patient sees one doctor per specialty, and each doctor practises exactly one specialty.

| PatientId | Specialty | Doctor |
| --- | --- | --- |
| 101 | Cardiology | Dr. Rao |
| 102 | Cardiology | Dr. Rao |
| 101 | Orthopaedics | Dr. Iyer |

- Candidate key: `(PatientId, Specialty)`. Also `(PatientId, Doctor)`.
- FD `Doctor -> Specialty`, but `Doctor` is not a super key.
- The table is in 3NF (Specialty is part of a candidate key) but **not BCNF**: "Dr. Rao is a cardiologist" is repeated.

**BCNF fix:** `Doctors(Doctor PK, Specialty)` and `PatientDoctors(PatientId, Doctor)`.

**4NF (brief):** no independent multi-valued facts in one table. If an employee has several skills and, independently, several languages, storing `(EmpId, Skill, Language)` forces every skill-language combination. Split into `EmployeeSkills` and `EmployeeLanguages`.

**5NF (brief):** a table should not be decomposable into smaller tables that join back without loss, unless that decomposition is implied by the keys. It deals with join dependencies between three or more entities and is rare in practice.

| Normal form | Rule in one line |
| --- | --- |
| 1NF | Atomic values, no repeating groups, has a key |
| 2NF | 1NF + no partial dependency on part of a composite key |
| 3NF | 2NF + no transitive dependency (non-key depends on non-key) |
| BCNF | Every determinant is a super key |
| 4NF | BCNF + no independent multi-valued dependencies |
| 5NF | 4NF + no join dependencies not implied by keys |

In practice, **design to 3NF/BCNF** for OLTP systems and denormalize deliberately only where you can measure the benefit.

## 7. Relationships: 1:1, 1:N, M:N

**One-to-many (1:N)**: the most common. The FK goes on the "many" side.

```sql
-- One policy has many claims; each claim belongs to one policy
-- Claims.PolicyId INT NOT NULL REFERENCES Policies(PolicyId)
SELECT PolicyId, COUNT(*) AS ClaimCount
FROM Claims
GROUP BY PolicyId;
-- PolicyId  ClaimCount
-- 1         2
-- 2         2
-- 3         2
-- 4         1
```

Other 1:N pairs in the sample: Departments to Employees, Patients to Policies, Hospitals to Claims, and the self-referencing Employees (manager) to Employees.

**One-to-one (1:1)**: each row matches at most one row in the other table. Used to split rarely-read or sensitive columns, or optional data. Make the child's PK also its FK.

```sql
CREATE TABLE EmployeeBankDetails (
    EmpId         INT          NOT NULL PRIMARY KEY      -- PK ...
                  REFERENCES Employees(EmpId),            -- ... and FK: at most one row per employee
    AccountHolder VARCHAR(100) NOT NULL,
    IFSC          CHAR(11)     NOT NULL
);
```

(Alternative: a separate PK plus a `UNIQUE` constraint on the FK column.)

**Many-to-many (M:N)**: needs a **junction table** (also called bridge, link or associative table) holding two FKs. Example: a policy can be used cashless at many network hospitals, and a hospital accepts many policies.

```sql
CREATE TABLE PolicyNetworkHospitals (
    PolicyId   INT  NOT NULL REFERENCES Policies(PolicyId),
    HospitalId INT  NOT NULL REFERENCES Hospitals(HospitalId),
    AddedOn    DATE NOT NULL DEFAULT (CAST(GETDATE() AS DATE)),   -- junction tables can carry attributes
    CONSTRAINT PK_PolicyNetworkHospitals PRIMARY KEY (PolicyId, HospitalId)
);
```

Note that `Claims` itself links Policies and Hospitals many-to-many (a policy claims at many hospitals, a hospital has claims from many policies), with its own attributes (date, amount, status) and its own surrogate key, because the same policy can claim at the same hospital more than once.

```mermaid
erDiagram
    Policies ||--o{ PolicyNetworkHospitals : "covered at"
    Hospitals ||--o{ PolicyNetworkHospitals : "accepts"
    Employees ||--o| EmployeeBankDetails : "has"
```

**Cardinality and optionality**

| Question | How it is enforced |
| --- | --- |
| Must a claim have a policy? | `PolicyId NOT NULL` + FK |
| Can an employee have no department? | `DeptId NULL` (Sahil) |
| At most one bank record per employee? | PK or UNIQUE on the FK column |
| No duplicate policy-hospital pairs? | Composite PK on the junction table |
| What happens to children when a parent is deleted? | FK `ON DELETE NO ACTION` (default), `CASCADE`, `SET NULL`, `SET DEFAULT` |

## 8. How the Sample Database Is Normalized

Walk through TechNotesDb with the normal forms in mind:

- **Every table has a single-column PK** and stores facts about one thing: a department, employee, patient, policy, hospital or claim.
- **Claims stores `PolicyId`, not patient name or PolicyNo.** The patient is reached through the policy (`Claims -> Policies -> Patients`). Adding `PatientId` to Claims would create a transitive dependency (`ClaimId -> PolicyId -> PatientId`) and the risk of a claim pointing to one patient while its policy belongs to another.
- **Hospital name and city are stored once**, in Hospitals.
- **`PolicyNo` is an alternate key** with a `UNIQUE` constraint, while `PolicyId` is the surrogate PK used by FKs.
- **`Employees.ManagerId`** is a self-referencing FK: the hierarchy is stored without a separate "Managers" table.
- **Optional relationships are NULLable FKs** (`Employees.DeptId`, `Employees.ManagerId`).
- **CHECK constraints** keep values valid (`Gender IN ('M','F')`, `EndDate > StartDate`, the claim `Status` list).
- **No derived columns:** no Age, no TotalClaimed, no ClaimCount. Those are calculated with queries.

**A design choice worth discussing:** `Claims.Status` is a `VARCHAR(10)` with a CHECK constraint instead of a FK to a `ClaimStatuses` lookup table.

| Option | Pros | Cons |
| --- | --- | --- |
| CHECK constraint (sample DB) | Simple, readable data, no join | Changing the list needs a schema change; no place for extra attributes |
| Lookup table + FK | Values managed as data; can add `DisplayName`, `IsFinal`, sort order | One more table and join |

Both are valid. Lookup tables win when the list changes often or carries attributes.

## 9. Denormalization: When and Why

**Denormalization** is deliberately adding redundancy to make reads faster or simpler. It trades write cost and integrity risk for read speed. Normalize first, then denormalize only where a measured problem exists.

**Common techniques**

| Technique | Example | Kept in sync by |
| --- | --- | --- |
| Persisted computed column | `Shortfall AS (Amount - ISNULL(ApprovedAmount, 0)) PERSISTED` | SQL Server, automatically |
| Indexed (materialized) view | Total claimed per policy | SQL Server, automatically |
| Redundant column | Copy `PatientId` onto Claims to skip a join | Application code or trigger |
| Summary / reporting table | `DailyClaimTotals` rebuilt nightly | ETL job |
| JSON or pre-built document column | Cached claim summary for an API | Application code |

```sql
-- Safe denormalization: the engine maintains it
ALTER TABLE Claims
ADD Shortfall AS (Amount - ISNULL(ApprovedAmount, 0)) PERSISTED;

SELECT ClaimId, Amount, ApprovedAmount, Shortfall FROM Claims;
-- 1001   45000   40000    5000
-- 1002  120000    NULL  120000
-- 1003   30000   30000       0
-- 1004   85000       0   85000
-- 1005  250000  230000   20000
-- 1006   60000   60000       0
-- 1007   15000    NULL   15000

ALTER TABLE Claims DROP COLUMN Shortfall;   -- remove it again so other pages match the sample data
```

**OLTP vs OLAP**

| | OLTP (transactional) | OLAP (analytical / reporting) |
| --- | --- | --- |
| Workload | Many small inserts, updates, point reads | Few large scans and aggregations |
| Design | Normalized (3NF) | Denormalized (star / snowflake) |
| Example | Raise a claim, approve a claim | Total claims by city by month for 5 years |
| Indexes | B-tree on keys and lookups | Columnstore, fewer but wider |
| Data freshness | Real time | Loaded periodically (ETL/ELT) |

**Star schema (brief):** a central **fact table** of measurable events, surrounded by **dimension tables** describing them. Dimensions are wide and denormalized (Hospital name and city in one row, Patient attributes in one row). Snowflake schema normalizes the dimensions further.

```mermaid
erDiagram
    FactClaims }o--|| DimDate : "ClaimDateKey"
    FactClaims }o--|| DimPatient : "PatientKey"
    FactClaims }o--|| DimPolicy : "PolicyKey"
    FactClaims }o--|| DimHospital : "HospitalKey"
    FactClaims {
        int ClaimId
        int DateKey
        int PatientKey
        int PolicyKey
        int HospitalKey
        decimal Amount
        decimal ApprovedAmount
    }
```

Note that FactClaims carries `PatientKey` directly, which the OLTP design deliberately avoids: in a read-only warehouse the redundancy is fine because ETL writes it once.

## 10. Naming Conventions

There is no single standard. Pick one, write it down, and be consistent. A common SQL Server style (used by this site):

| Object | Convention | Example |
| --- | --- | --- |
| Tables | PascalCase, plural (or singular, but consistent) | `Claims`, `Policies` |
| Columns | PascalCase, no table prefix except for the key | `ClaimDate`, `ClaimId` |
| Primary key column | `<Entity>Id` | `PolicyId` |
| FK column | Same name as the referenced PK | `Claims.PolicyId` |
| Primary key constraint | `PK_<Table>` | `PK_Claims` |
| Foreign key | `FK_<Child>_<Parent>` | `FK_Claims_Policies` |
| Unique constraint | `UQ_<Table>_<Columns>` | `UQ_Policies_PolicyNo` |
| Check constraint | `CK_<Table>_<Rule>` | `CK_Policies_Dates` |
| Default constraint | `DF_<Table>_<Column>` | `DF_Claims_Status` |
| Index | `IX_<Table>_<Columns>` | `IX_Claims_PolicyId` |
| View | `vw_` prefix or none | `vw_ClaimDetails` |
| Stored procedure | `usp_` or verb-noun; **never `sp_`** | `usp_GetClaimsByStatus` |
| Function | `fn_` or `ufn_` | `fn_PatientAge` |
| Trigger | `trg_<Table>_<Action>` | `trg_Claims_StatusAudit` |

**Rules that matter more than the style**

- Name constraints explicitly. Auto-generated names like `PK__Claims__EF2E139B...` differ between environments and break deployment scripts.
- Avoid the `sp_` prefix for procedures: SQL Server looks in `master` first, which costs a lookup and can pick up a system procedure with the same name.
- Avoid spaces, special characters and reserved words (`Order`, `User`, `Date`), which force `[brackets]` everywhere.
- Use the `dbo.` (or other) schema prefix in code; it avoids name-resolution overhead and ambiguity.
- Use the same name for the same thing everywhere (`PolicyId`, not `PolicyId` in one table and `PolId` in another).
- Use schemas to group areas, e.g. `hr.Employees`, `claims.Claims`.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Normalization removes redundancy and prevents insert, update and delete anomalies.
- 1NF: atomic values, no repeating groups. 2NF: no partial dependencies. 3NF: no transitive dependencies. BCNF: every determinant is a super key.
- "The key, the whole key, and nothing but the key."
- 2NF only matters for tables with composite keys.
- M:N relationships need a junction table with a composite PK (or a surrogate PK plus a UNIQUE constraint).
- 1:1 is usually implemented with the child's PK also being the FK.
- Do not store derived values (age, totals) unless you accept keeping them in sync; prefer computed columns or indexed views.
- OLTP: normalize. OLAP / reporting: denormalize into star schemas.
- Name constraints explicitly and never prefix procedures with `sp_`.

**Cheat sheet**

```sql
-- 1:N  (FK on the many side)
CREATE TABLE Claims (
    ClaimId  INT NOT NULL CONSTRAINT PK_Claims PRIMARY KEY,
    PolicyId INT NOT NULL CONSTRAINT FK_Claims_Policies REFERENCES Policies(PolicyId)
    -- ...
);

-- 1:1  (PK is also FK)
CREATE TABLE EmployeeBankDetails (
    EmpId INT NOT NULL CONSTRAINT PK_EmployeeBankDetails PRIMARY KEY
          CONSTRAINT FK_EmployeeBankDetails_Employees REFERENCES Employees(EmpId)
);

-- M:N  (junction table, composite PK)
CREATE TABLE PolicyNetworkHospitals (
    PolicyId   INT NOT NULL REFERENCES Policies(PolicyId),
    HospitalId INT NOT NULL REFERENCES Hospitals(HospitalId),
    CONSTRAINT PK_PolicyNetworkHospitals PRIMARY KEY (PolicyId, HospitalId)
);

-- Alternate key
ALTER TABLE Policies ADD CONSTRAINT UQ_Policies_PolicyNo UNIQUE (PolicyNo);

-- Safe denormalization
ALTER TABLE Claims ADD Shortfall AS (Amount - ISNULL(ApprovedAmount, 0)) PERSISTED;
```

**Checklist**

- [ ] Explain insert, update and delete anomalies using the flat claims sheet
- [ ] Write down the functional dependencies of a wide table
- [ ] Take a table from 1NF to 3NF and name the dependency removed at each step
- [ ] Give a table that is in 3NF but not BCNF
- [ ] Model 1:1, 1:N and M:N relationships with the right keys
- [ ] Explain why Claims has `PolicyId` but no `PatientId`
- [ ] List three denormalization techniques and how each is kept in sync
- [ ] Contrast OLTP and OLAP design and sketch a star schema
- [ ] Apply consistent names to tables, keys, constraints and indexes

**Interview questions (short answers)**

1. **What is normalization?** Organizing tables so each fact is stored once, removing redundancy and insert/update/delete anomalies.
2. **What is an update anomaly?** The same fact is stored in several rows, so updating only some of them leaves the data inconsistent.
3. **What is 1NF?** Every column holds atomic values, there are no repeating groups, and rows are uniquely identified.
4. **What is 2NF?** 1NF plus every non-key column depends on the whole primary key, not part of a composite key.
5. **What is 3NF?** 2NF plus no non-key column depends on another non-key column (no transitive dependencies).
6. **Difference between 3NF and BCNF?** BCNF requires every determinant to be a super key; 3NF allows an exception when the dependent column is part of a candidate key.
7. **What is a functional dependency?** A -> B means that a value of A always determines a single value of B.
8. **How do you implement a many-to-many relationship?** With a junction table holding FKs to both tables, usually with a composite PK on the two FKs.
9. **How do you implement a one-to-one relationship?** Make the child table's PK also a FK to the parent, or add a UNIQUE constraint on the FK column.
10. **What is denormalization and when is it acceptable?** Adding controlled redundancy to speed up reads; acceptable for reporting/OLAP or measured hot paths, ideally maintained by the engine (computed columns, indexed views) or ETL.
11. **Surrogate vs natural key?** A surrogate key is generated and meaningless (IDENTITY); a natural key has business meaning (PolicyNo). Surrogates are stable and narrow; keep natural keys unique with a UNIQUE constraint.
12. **What is a star schema?** A central fact table of measures linked to denormalized dimension tables; used in data warehouses.
13. **Can over-normalization hurt?** Yes: too many joins for common queries and harder code. Aim for 3NF/BCNF and stop there unless there is a reason.
14. **Why avoid the `sp_` prefix for stored procedures?** SQL Server checks the master database first for `sp_` procedures, which adds overhead and risks name clashes with system procedures.
15. **Is storing a comma-separated list in a column a problem?** Yes, it violates 1NF: you cannot index, constrain or join the individual values easily.
