# How to Build Projects

Reading notes teaches you the words; building projects teaches you the language. This page explains how to choose a project, how to work through it from an empty folder to a deployed app, how to present it, and lists all 15 project ideas in this section with a suggested order.

## 1. Why Build Projects

**Learning.** Every topic on this site makes more sense the second time you meet it inside a real problem. You will forget the exact syntax of `GroupBy` after reading the LINQ page; you will not forget it after using it to build a monthly expense summary at 11 pm because the numbers did not add up.

- Projects force you to **connect topics**: a single API endpoint touches routing, validation, EF Core, DTOs, error handling and logging at once.
- You hit **real problems** that tutorials skip: nullable data, time zones, duplicate records, a migration that fails, a test that passes locally but not in CI.
- You learn to **make decisions** (which collection, which status code, which index) instead of copying the one shown.

**Portfolio.** A GitHub profile with three finished, well-documented projects says more than a list of keywords on a CV. Recruiters and interviewers skim the README, look at the folder structure and open one or two files. Clean, finished work beats ambitious, half-built work every time.

**Interviews.** "Tell me about something you built" is asked in almost every developer interview. A project you designed gives you concrete answers to follow-up questions:

| Interview question | Where your project answers it |
| --- | --- |
| "Why did you choose X over Y?" | Your design decisions (records vs classes, SQL Server vs SQLite, controllers vs minimal APIs) |
| "What was the hardest bug?" | Your commit history and notes |
| "How did you test it?" | Your test project |
| "How would you scale it?" | Your stretch goals |
| "How did you secure it?" | Your auth, validation and rate limiting |

## 2. Picking a Project for Your Level

Pick a project that is **one step beyond** what you can comfortably do. Too easy and you learn nothing; too hard and you abandon it.

| You can... | Start with | Avoid for now |
| --- | --- | --- |
| Write loops, methods and simple classes | Beginner console apps (projects 1–3) | Anything with auth or a database server |
| Write classes, LINQ and basic SQL queries | Project 4 (SQL reports), then project 5 | Microservices, SignalR |
| Build a CRUD API with EF Core | Intermediate APIs (projects 5–10) | Distributed systems |
| Build an API with auth, tests and pagination | Advanced projects (11–15) | Nothing: go for it |

Rules of thumb:

- **Scope ruthlessly.** Finish the "Must have" list before touching any "Nice to have". A finished small project beats an unfinished big one.
- **Prefer a domain you understand.** You cannot design a good data model for a business you know nothing about. If insurance confuses you, build the expense tracker or library app first.
- **Vary the domains.** Three projects about claims look like one project. The ideas in this section deliberately use different domains.
- **Timebox it.** Each project lists a time estimate. If you are at double that estimate, cut scope, finish, and move on.

## 3. The Workflow

Use the same five steps for every project, whether it is a 200-line console app or a set of microservices.

```mermaid
flowchart LR
    A[Plan features] --> B[Design data model]
    B --> C[Build vertical slices]
    C --> D[Write tests]
    D --> E[Deploy & document]
    C -->|next feature| C
```

**1. Plan features.** Write the "Must have" and "Nice to have" lists in the README before writing code. Each must-have should be one sentence a user would understand: "I can mark a book as returned and see any fine."

**2. Design the data model.** Sketch the entities and relationships (a Mermaid `erDiagram` in the README is perfect). Decide keys, required fields and what happens on delete. Changing the model later is the most expensive kind of change.

**3. Build vertical slices.** Build one feature end to end (data, logic, endpoint or menu command, test) before starting the next. Do not build "all the entities", then "all the services", then "all the controllers": you will discover design mistakes only at the end.

```text
Horizontal (avoid)              Vertical (prefer)
-------------------             ------------------
All entities                    Slice 1: add expense  (model + logic + command + test)
All repositories                Slice 2: list expenses
All services                    Slice 3: monthly summary
All controllers                 Slice 4: save/load JSON
Nothing works until the end     Something works after day one
```

**4. Write tests.** At minimum, unit-test the business rules (fine calculation, GPA, stock reservation, status transitions). For APIs, add a few integration tests with `WebApplicationFactory` (see the Testing Web APIs page).

**5. Deploy and document.** Console apps: publish a single-file executable and add a demo GIF. APIs: deploy to Azure App Service or a container host (see the Deployment page), or at least run them with `docker compose up`. Then polish the README.

## 4. Setting Up

| Tool | What to install | Notes |
| --- | --- | --- |
| .NET SDK | **.NET 10 SDK** (LTS) | Check with `dotnet --version`. C# 14 ships with it. |
| Editor | **VS Code** + C# Dev Kit, **Visual Studio 2026** Community, or **JetBrains Rider** | All three are fine. Visual Studio and Rider have stronger debuggers and refactoring. |
| Database | **SQL Server 2022 Developer** edition, **LocalDB** (installed with Visual Studio), or SQL Server in **Docker** | Docker works on any OS. SQLite is fine for beginner projects. |
| DB client | SSMS, the VS Code `mssql` extension, or Rider's database tools | Azure Data Studio is retired; use one of these instead. |
| Source control | **Git** + a **GitHub** account | Configure your name and email once. |
| API testing | `.http` files (Visual Studio, Rider, VS Code REST Client), Scalar UI, or Postman | `.http` files live in the repo, so reviewers can run them. |

SQL Server in Docker:

```bash
docker run -e "ACCEPT_EULA=Y" -e "MSSQL_SA_PASSWORD=Your_strong_Passw0rd" \
  -p 1433:1433 --name sql2022 -d mcr.microsoft.com/mssql/server:2022-latest
```

Check everything works:

```bash
dotnet --version            # 10.0.x
dotnet new list             # templates: console, webapi, xunit, classlib...
git --version
```

## 5. Repository Structure and Git Habits

A predictable layout makes your repo easy to review. For a typical API project:

```text
task-manager-api/
├─ src/
│  ├─ TaskManager.Api/           (ASP.NET Core project)
│  └─ TaskManager.Core/          (optional: domain + services, no web dependencies)
├─ tests/
│  ├─ TaskManager.UnitTests/
│  └─ TaskManager.IntegrationTests/
├─ docs/
│  ├─ screenshots/
│  └─ erd.md
├─ .github/workflows/ci.yml
├─ .gitignore                    (dotnet new gitignore)
├─ .editorconfig
├─ TaskManager.slnx
├─ docker-compose.yml            (if you use SQL Server in Docker)
└─ README.md
```

Create it from the command line:

```bash
mkdir task-manager-api && cd task-manager-api
git init
dotnet new gitignore
dotnet new sln -n TaskManager
dotnet new webapi -n TaskManager.Api -o src/TaskManager.Api
dotnet new xunit  -n TaskManager.UnitTests -o tests/TaskManager.UnitTests
dotnet sln add src/TaskManager.Api tests/TaskManager.UnitTests
dotnet add tests/TaskManager.UnitTests reference src/TaskManager.Api
```

> .NET 10 creates the new XML solution format (`.slnx`) by default. Older tooling may expect `.sln`; pass `--format sln` if you need it.

**Branch and commit habits**

- Commit **small and often**: one logical change per commit. Your history is part of your portfolio.
- Write commit messages in the imperative: `Add monthly summary command`, `Fix fine calculation for same-day returns`.
- Use a branch per feature (`feature/reservations`) and merge with a pull request, even when working alone. It shows you know the workflow and gives CI a place to run.
- Never commit secrets. Keep connection strings and JWT keys in **User Secrets** (`dotnet user-secrets`) or environment variables; commit only `appsettings.json` with placeholders.
- Tag releases (`v1.0.0`) when you finish the must-haves.

## 6. Writing a Great README

The README is the first, and often only, thing a reviewer reads. Aim for: what it is, how to run it in under five minutes, and why it is built the way it is.

```markdown
# Task Manager API

A REST API for personal and team task lists, built with ASP.NET Core 10,
EF Core and SQL Server. Supports projects, tags, due dates, filtering and paging.

![Scalar UI screenshot](docs/screenshots/scalar.png)

## Features
- Create, update and complete tasks with due dates and priorities
- Filter by status, tag and due date; sort and paginate
- JWT authentication; users only see their own tasks

## Tech Stack
C# 14, .NET 10, ASP.NET Core minimal APIs, EF Core 10, SQL Server 2022, xUnit, Docker

## Getting Started
    git clone https://github.com/<you>/task-manager-api
    cd task-manager-api
    docker compose up -d          # starts SQL Server
    dotnet ef database update --project src/TaskManager.Api
    dotnet run --project src/TaskManager.Api

Open https://localhost:5001/scalar to try the API.

## Architecture
Short paragraph + diagram: layers, main entities (ER diagram), key decisions.

## Design Decisions
- Minimal APIs grouped with MapGroup instead of controllers: less ceremony for a small API.
- Soft delete for tasks so they can be restored.

## Testing
    dotnet test

## What I Learned / Next Steps
- ...
```

Tips:

- Put a **screenshot or GIF** near the top. Console apps can use a terminal recording (e.g. `asciinema` or a screen-to-GIF tool).
- Make the **run instructions copy-pasteable** and test them on a fresh clone.
- A short **Design Decisions** section is the best interview preparation you can do.

## 7. Asking for Help and Avoiding Copy-Paste Learning

Getting stuck is the point; that is where the learning happens. Use help in a way that keeps you doing the thinking.

**Before asking for help**

1. Read the full error message and stack trace. Find the first line that points to *your* code.
2. Reproduce it with the smallest possible input.
3. Revisit the relevant topic page on this site (each project lists them in "Skills & Where to Learn Them").
4. Search the exact error text. Check the official Microsoft Learn docs for the API you are calling.
5. Use the debugger: set a breakpoint and inspect the values instead of guessing.

**When you ask (a colleague, a forum or an AI assistant)**

- State what you are trying to do, what you expected, and what happened.
- Include the minimal code and the exact error.
- Say what you already tried.

**Avoid copy-paste learning**

- Never paste code you cannot explain line by line. If an AI assistant or a tutorial gives you a solution, retype it, then change something and predict the result.
- Ask for **hints or explanations** rather than complete solutions: "Why does this LINQ query run twice?" teaches more than "Write the summary method".
- After finishing a milestone, delete a tricky method and rewrite it from memory a day later.
- Keep a `NOTES.md` or a section in the README with problems you hit and how you solved them. These become interview stories.

## Project Ideas at a Glance

| # | Project | Level | Time | Key skills |
| --- | --- | --- | --- | --- |
| 1 | Console Expense Tracker | Beginner | 1 weekend | Classes & records, List/Dictionary, LINQ grouping, JSON file I/O |
| 2 | Student Grade Manager | Beginner | 1–2 weekends | Encapsulation, interfaces, generics, LINQ, xUnit tests |
| 3 | Library Management Console App | Beginner | 2 weekends | Inheritance, events & delegates, custom exceptions, pattern matching, EF Core + SQLite |
| 4 | SQL Hospital Claims Reports | Beginner | 1 weekend | Joins, GROUP BY, window functions, views, stored procedures, indexes |
| 5 | Task Manager API | Intermediate | 2 weekends | CRUD API, EF Core, DTOs, validation, filtering & pagination |
| 6 | URL Shortener API | Intermediate | 1–2 weekends | Minimal APIs, unique codes, caching, redirects, rate limiting |
| 7 | Employee Directory API | Intermediate | 2 weekends | Relationships, hierarchy queries, search, file upload, OpenAPI |
| 8 | Blog Platform API with Auth | Intermediate | 2–3 weekends | JWT auth, role/policy authorization, ownership rules, pagination |
| 9 | Inventory Management API | Intermediate | 2–3 weekends | Transactions, concurrency tokens, stock movements, background services |
| 10 | Weather Dashboard API | Intermediate | 1–2 weekends | HttpClient, resilience, caching, options pattern, health checks |
| 11 | E-commerce Order API | Advanced | 3–4 weekends | Clean Architecture, order workflow, idempotency, integration tests |
| 12 | Hospital Appointment Booking System | Advanced | 3–4 weekends | Scheduling rules, double-booking prevention, notifications, auth |
| 13 | Real-Time Chat with SignalR | Advanced | 2–3 weekends | SignalR hubs, groups, presence, authentication, message persistence |
| 14 | Claims Processing Microservices | Advanced | 4–6 weekends | .NET Aspire, messaging, gRPC, distributed tracing, resilience |
| 15 | Job Board with GraphQL Search | Advanced | 3–4 weekends | Hot Chocolate, filtering/sorting/paging, DataLoader, full-text search |

## 8. Suggested Learning Path

Do the projects alongside the three notes sections, not after them. Each stage lists what to read first and which project consolidates it.

| Stage | Revise these sections | Then build |
| --- | --- | --- |
| 1. C# fundamentals | "Basics & Control Flow", "OOP, Classes & Objects", "Collection Interfaces, Custom Collections & Variance", "LINQ", "File I/O & Serialization" | 1 Console Expense Tracker |
| 2. OOP in depth | "Inheritance", "Abstraction & Interfaces", "Generics", unit testing basics | 2 Student Grade Manager |
| 3. Events and persistence | "Delegates, Events & Lambdas", "Exception Handling", "Pattern Matching, Immutability & Records" | 3 Library Management Console App |
| 4. SQL Server | "Sample Database", "Joins", "Aggregates, GROUP BY & HAVING", "Window Functions", "Indexes", "Stored Procedures" | 4 SQL Hospital Claims Reports |
| 5. First APIs | "Building a CRUD API", "Minimal APIs", "Entity Framework Core with SQL Server", "DTOs & Mapping", "Validation" | 5 Task Manager API, then 6 URL Shortener API |
| 6. Real-world API concerns | "Filtering, Sorting & Pagination", "Error Handling", "Logging", "API Documentation (OpenAPI)" | 7 Employee Directory API |
| 7. Security | "Authentication with JWT", "Authorization", "Rate Limiting" | 8 Blog Platform API with Auth |
| 8. Data integrity and integration | "Transactions & ACID", "EF Core in Depth", "Background Services", "Calling Other APIs", "Caching" | 9 Inventory Management API, 10 Weather Dashboard API |
| 9. Architecture | "Clean Architecture & Project Design", "Testing Web APIs", "Capstone: Building the Complete Claims API" | 11 E-commerce Order API, 12 Hospital Appointment Booking System |
| 10. Specialist topics | "Real-Time & Files", "gRPC Services", "Microservices with .NET Aspire", "GraphQL with Hot Chocolate", "Health Checks & Observability", "Deployment" | 13 Real-Time Chat, 14 Claims Processing Microservices, 15 Job Board with GraphQL Search |

Suggested portfolio of three: if you only have time for three projects, pick **one console app** (3), **one solid API with auth and tests** (8 or 11), and **one specialist project** (13, 14 or 15). Together they show fundamentals, production habits and depth.

## Checklist

- [ ] Install the .NET 10 SDK, an editor, SQL Server (Developer, LocalDB or Docker) and Git
- [ ] Create a GitHub account and configure Git with your name and email
- [ ] Pick a first project one step beyond your comfort zone
- [ ] Write the Must have / Nice to have lists in the README before coding
- [ ] Sketch the data model as a Mermaid ER diagram
- [ ] Build features as vertical slices, committing small and often
- [ ] Keep secrets out of the repo (User Secrets or environment variables)
- [ ] Unit-test the business rules; integration-test the API
- [ ] Deploy or package the app and test the run instructions on a fresh clone
- [ ] Write a README with a screenshot, run steps and design decisions
- [ ] Prepare 3–5 interview talking points per project
- [ ] Follow the learning path and finish at least three projects across levels
