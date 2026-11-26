# Sample Database

Every SQL page on this site uses the same small database, so you can run this script once in SQL Server Management Studio (SSMS) or Azure Data Studio and try every example yourself. The results shown in code comments on other pages come from exactly this data.

## 1. What the Database Contains

Two small areas that cover almost every SQL feature:

- **HR:** `Departments` and `Employees` (with a manager hierarchy for self-joins and recursive CTEs).
- **Health insurance:** `Patients` buy `Policies`, and `Claims` are raised against a policy at a `Hospital`.

```mermaid
erDiagram
    Departments ||--o{ Employees : has
    Employees ||--o{ Employees : manages
    Patients ||--o{ Policies : buys
    Policies ||--o{ Claims : raises
    Hospitals ||--o{ Claims : treats
    Departments {
        int DeptId PK
        varchar Name
        varchar City
    }
    Employees {
        int EmpId PK
        varchar Name
        int DeptId FK
        int ManagerId FK
        decimal Salary
        date HireDate
        varchar Email
    }
    Patients {
        int PatientId PK
        varchar Name
        char Gender
        date DOB
        varchar City
    }
    Policies {
        int PolicyId PK
        int PatientId FK
        varchar PolicyNo
        decimal SumInsured
        date StartDate
        date EndDate
    }
    Hospitals {
        int HospitalId PK
        varchar Name
        varchar City
    }
    Claims {
        int ClaimId PK
        int PolicyId FK
        int HospitalId FK
        date ClaimDate
        decimal Amount
        decimal ApprovedAmount
        varchar Status
    }
```

**Edge cases built into the data (useful for joins and NULL handling)**

- `Legal` department has **no employees**.
- `Sahil` has **no department** (`DeptId` is NULL) and **no email**.
- `Anita` has **no manager** (top of the hierarchy).
- `Neha` and `Pooja` have the **same salary** (82,000), handy for `RANK` vs `DENSE_RANK`.
- Patient `Imran Khan` has **no policy**.
- Hospital `Sunrise` has **no claims**.
- Pending claims have `ApprovedAmount = NULL`; the rejected claim has `ApprovedAmount = 0`.

## 2. Create Script

```sql
CREATE DATABASE TechNotesDb;
GO
USE TechNotesDb;
GO

CREATE TABLE Departments (
    DeptId INT          NOT NULL PRIMARY KEY,
    Name   VARCHAR(50)  NOT NULL UNIQUE,
    City   VARCHAR(50)  NOT NULL
);

CREATE TABLE Employees (
    EmpId     INT           NOT NULL PRIMARY KEY,
    Name      VARCHAR(50)   NOT NULL,
    DeptId    INT           NULL REFERENCES Departments(DeptId),
    ManagerId INT           NULL REFERENCES Employees(EmpId),
    Salary    DECIMAL(10,2) NOT NULL CHECK (Salary > 0),
    HireDate  DATE          NOT NULL,
    Email     VARCHAR(100)  NULL
);

CREATE TABLE Patients (
    PatientId INT          NOT NULL PRIMARY KEY,
    Name      VARCHAR(50)  NOT NULL,
    Gender    CHAR(1)      NOT NULL CHECK (Gender IN ('M', 'F')),
    DOB       DATE         NOT NULL,
    City      VARCHAR(50)  NOT NULL
);

CREATE TABLE Policies (
    PolicyId   INT           NOT NULL PRIMARY KEY,
    PatientId  INT           NOT NULL REFERENCES Patients(PatientId),
    PolicyNo   VARCHAR(20)   NOT NULL UNIQUE,
    SumInsured DECIMAL(12,2) NOT NULL,
    StartDate  DATE          NOT NULL,
    EndDate    DATE          NOT NULL,
    CONSTRAINT CK_Policies_Dates CHECK (EndDate > StartDate)
);

CREATE TABLE Hospitals (
    HospitalId INT         NOT NULL PRIMARY KEY,
    Name       VARCHAR(50) NOT NULL,
    City       VARCHAR(50) NOT NULL
);

CREATE TABLE Claims (
    ClaimId        INT           NOT NULL PRIMARY KEY,
    PolicyId       INT           NOT NULL REFERENCES Policies(PolicyId),
    HospitalId     INT           NOT NULL REFERENCES Hospitals(HospitalId),
    ClaimDate      DATE          NOT NULL,
    Amount         DECIMAL(12,2) NOT NULL,
    ApprovedAmount DECIMAL(12,2) NULL,
    Status         VARCHAR(10)   NOT NULL
        CHECK (Status IN ('Pending', 'Approved', 'Rejected', 'Settled'))
);
```

## 3. Seed Data

```sql
INSERT INTO Departments (DeptId, Name, City) VALUES
(1, 'IT',      'Pune'),
(2, 'HR',      'Mumbai'),
(3, 'Finance', 'Pune'),
(4, 'Claims',  'Mumbai'),
(5, 'Legal',   'Delhi');

INSERT INTO Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate, Email) VALUES
(1, 'Anita', 1,    NULL, 150000, '2015-06-01', 'anita@example.com'),
(2, 'Rohit', 1,    1,     90000, '2019-04-15', 'rohit@example.com'),
(3, 'Amit',  1,    2,     75000, '2021-01-10', 'amit@example.com'),
(4, 'Priya', 2,    1,     60000, '2020-07-01', 'priya@example.com'),
(5, 'Neha',  3,    1,     82000, '2019-11-20', 'neha@example.com'),
(6, 'Kabir', 4,    1,     55000, '2022-03-05', 'kabir@example.com'),
(7, 'Meera', 4,    6,     48000, '2023-08-14', 'meera@example.com'),
(8, 'Sahil', NULL, 1,     40000, '2024-02-01', NULL),
(9, 'Pooja', 3,    5,     82000, '2021-09-30', 'pooja@example.com');

INSERT INTO Patients (PatientId, Name, Gender, DOB, City) VALUES
(101, 'Ravi Kumar',  'M', '1985-03-12', 'Pune'),
(102, 'Sunita Shah', 'F', '1990-07-25', 'Mumbai'),
(103, 'Arjun Mehta', 'M', '1978-11-02', 'Delhi'),
(104, 'Kavya Nair',  'F', '2001-01-18', 'Pune'),
(105, 'Imran Khan',  'M', '1995-05-30', 'Mumbai');

INSERT INTO Policies (PolicyId, PatientId, PolicyNo, SumInsured, StartDate, EndDate) VALUES
(1, 101, 'POL-1001',  500000, '2025-04-01', '2026-03-31'),
(2, 102, 'POL-1002',  300000, '2025-06-01', '2026-05-31'),
(3, 103, 'POL-1003', 1000000, '2024-01-01', '2024-12-31'),
(4, 104, 'POL-1004',  200000, '2025-10-01', '2026-09-30');

INSERT INTO Hospitals (HospitalId, Name, City) VALUES
(1, 'City Care',   'Pune'),
(2, 'Lifeline',    'Mumbai'),
(3, 'Apollo Plus', 'Delhi'),
(4, 'Sunrise',     'Pune');

INSERT INTO Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status) VALUES
(1001, 1, 1, '2025-05-10',  45000,  40000, 'Settled'),
(1002, 1, 2, '2025-09-02', 120000,   NULL, 'Pending'),
(1003, 2, 2, '2025-07-15',  30000,  30000, 'Approved'),
(1004, 2, 1, '2025-12-01',  85000,      0, 'Rejected'),
(1005, 3, 3, '2024-03-20', 250000, 230000, 'Settled'),
(1006, 3, 3, '2024-08-11',  60000,  60000, 'Settled'),
(1007, 4, 1, '2025-11-05',  15000,   NULL, 'Pending');
```

## 4. The Data at a Glance

**Employees**

| EmpId | Name | DeptId | ManagerId | Salary | HireDate | Email |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Anita | 1 (IT) | NULL | 150000 | 2015-06-01 | anita@example.com |
| 2 | Rohit | 1 (IT) | 1 | 90000 | 2019-04-15 | rohit@example.com |
| 3 | Amit | 1 (IT) | 2 | 75000 | 2021-01-10 | amit@example.com |
| 4 | Priya | 2 (HR) | 1 | 60000 | 2020-07-01 | priya@example.com |
| 5 | Neha | 3 (Finance) | 1 | 82000 | 2019-11-20 | neha@example.com |
| 6 | Kabir | 4 (Claims) | 1 | 55000 | 2022-03-05 | kabir@example.com |
| 7 | Meera | 4 (Claims) | 6 | 48000 | 2023-08-14 | meera@example.com |
| 8 | Sahil | NULL | 1 | 40000 | 2024-02-01 | NULL |
| 9 | Pooja | 3 (Finance) | 5 | 82000 | 2021-09-30 | pooja@example.com |

**Manager hierarchy**

```text
Anita (1)
├─ Rohit (2)
│  └─ Amit (3)
├─ Priya (4)
├─ Neha (5)
│  └─ Pooja (9)
├─ Kabir (6)
│  └─ Meera (7)
└─ Sahil (8)
```

**Claims**

| ClaimId | Policy (Patient) | Hospital | ClaimDate | Amount | ApprovedAmount | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1001 | POL-1001 (Ravi Kumar) | City Care | 2025-05-10 | 45000 | 40000 | Settled |
| 1002 | POL-1001 (Ravi Kumar) | Lifeline | 2025-09-02 | 120000 | NULL | Pending |
| 1003 | POL-1002 (Sunita Shah) | Lifeline | 2025-07-15 | 30000 | 30000 | Approved |
| 1004 | POL-1002 (Sunita Shah) | City Care | 2025-12-01 | 85000 | 0 | Rejected |
| 1005 | POL-1003 (Arjun Mehta) | Apollo Plus | 2024-03-20 | 250000 | 230000 | Settled |
| 1006 | POL-1003 (Arjun Mehta) | Apollo Plus | 2024-08-11 | 60000 | 60000 | Settled |
| 1007 | POL-1004 (Kavya Nair) | City Care | 2025-11-05 | 15000 | NULL | Pending |

**Handy totals for checking your answers**

| Fact | Value |
| --- | --- |
| Employees / total salary | 9 / 682,000 |
| Average salary | 75,777.78 |
| Claims / total claimed | 7 / 605,000 |
| Total approved (NULLs ignored) | 360,000 |

## 5. Reset the Data

Run this to start over at any time (child tables first, because of the foreign keys), then rerun the seed script.

```sql
DELETE FROM Claims;
DELETE FROM Policies;
DELETE FROM Hospitals;
DELETE FROM Patients;
DELETE FROM Employees;
DELETE FROM Departments;
```

Or drop everything:

```sql
USE master;
DROP DATABASE IF EXISTS TechNotesDb;   -- SQL Server 2016+
```

## 6. Checklist

- [ ] Create `TechNotesDb` and run the create script
- [ ] Run the seed script and check `SELECT COUNT(*) FROM Employees` returns 9
- [ ] Spot the edge cases: Legal, Sahil, Imran Khan, Sunrise, the pending and rejected claims
