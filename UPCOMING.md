# Upcoming Topics (planning list)

Private backlog for Rohit and Claude. This file is NOT part of the website: only `public/` is deployed, and build.js reads only `content/`. Pick an item, add it, then tick it here.

**How to add an item:** new section → `content/<name>/` with `_meta.json` + numbered `.md` pages (same style as the existing sections), credit Claude in `_meta.json` if Claude writes it, run `node build.js`, check in the browser, commit and push (Vercel deploys).

## Suggested order

1. ~~Design Patterns in C#~~ (done)
2. Git & GitHub
3. ~~System Design~~ (done)
4. Quizzes + Flashcards
5. ~~Azure for .NET Developers~~ (done)

## New learning sections

- [ ] 1. **Git & GitHub**: branching, rebase vs merge, conflicts, pull requests, GitHub Actions basics (32-topic list drafted 2026-12-09, not started)
- [x] 2. **Design Patterns in C#** (done 2026-11-30, 36 topics): SOLID, creational / structural / behavioural patterns with real examples
- [x] 3. **Entity Framework Core** (done 2026-12-01, 33 topics: EF Core 10 modelling, relationships, migrations, LINQ, change tracking, transactions, concurrency, filters, interceptors, performance, Dapper comparison, testing, capstone)
- [x] 4. **Azure for .NET Developers** (done 2026-12-09, 32 topics: Entra ID, managed identities, Key Vault, App Service, Functions, Container Apps, AKS, Azure SQL, Cosmos DB, Storage, Redis, Service Bus, Event Grid/Hubs, APIM, Static Web Apps, networking, App Insights, App Configuration, Bicep, CI/CD, azd/Aspire, reliability, security, AI services, Logic Apps, claims platform capstone, AZ-204 questions)
- [ ] 5. **Docker & Kubernetes**: images, compose, volumes, then Kubernetes basics for .NET apps
- [x] 6. **System Design** (done 2026-12-02, 40 topics: fundamentals, building blocks, distributed patterns, 10 case studies incl. a claims platform, interview practice)
- [x] 7. **Data Structures & Algorithms in C#** (done 2026-12-02, 37 topics: Big-O to graphs and DP, practice problems on every page, patterns cheat sheet, mini collections library capstone)
- [x] 8c. **JavaScript** (done 2026-12-08, 39 topics: ES2025 fundamentals to the event loop, DOM, Node.js, tooling, testing, coding challenges and output puzzles)
- [x] 8a. **React with Redux** (done 2026-11-30, 34 topics: React 19 + TypeScript + Vite, hooks, Router 7, RHF + Zod, Redux Toolkit, RTK Query, testing, Next.js, Claims Portal capstone)
- [x] 8b. **Angular** (done 2026-12-08, 35 topics: Angular 20/21 standalone, signals, control flow, routing, HttpClient, forms incl. Signal Forms, NgRx SignalStore, SSR, testing, migration, Claims Portal capstone, Angular vs React)
- [ ] 9. **Blazor**: full-stack C# without JavaScript
- [ ] 10. **Unit Testing & TDD (standalone)**: xUnit, mocking, test design, coverage, TDD katas
- [ ] 11. **Microservices & Messaging (deep dive)**: RabbitMQ, Kafka, sagas, event sourcing
- [x] 12. **Security for Developers** (done 2026-12-08, 32 topics: OWASP Top 10, injection, XSS, CSRF/CORS, access control, SSRF, auth, JWT, OAuth/OIDC, crypto, secrets, PII/PHI, secure ASP.NET Core, supply chain, testing, DevSecOps, claims platform capstone)
- [ ] 13. **LINQ & SQL Practice Problems**: a large exercise bank with solutions
- [x] 14. **AI Engineering for .NET Developers** (done 2026-12-10, 34 topics: beginner roadmap, how LLMs work, Microsoft.Extensions.AI, prompting, structured output, embeddings, vector databases, RAG, documents, tools, MCP, agents, memory, evaluation, safety, responsible AI, cost, observability, Azure deployment, front end, local models, ML.NET, fine-tuning, multimodal, coding assistants, Claims Assistant capstone, interview questions)

## Interview preparation

- [ ] 15. **Interview Prep hub**: all sections' interview questions in one place, plus HR / behavioural questions
- [ ] 16. **Cheat Sheets section**: one printable page per technology (C#, SQL, Web API, Git, Docker)
- [ ] 17. **Coding Challenges**: small timed problems with click-to-reveal solutions
- [ ] 18. **Mock interview sets**: "30-minute C# round", "SQL round", "system design round" with model answers

## Site features

- [ ] 19. **Quizzes**: multiple-choice questions at the end of each topic with score tracking
- [ ] 20. **Flashcards**: interview questions as flip cards with spaced repetition
- [ ] 21. **Learning roadmap page**: visual path from beginner to job-ready across all sections
- [ ] 22. **Progress dashboard**: revised topics, streaks, per-section completion (browser storage)
- [ ] 23. **Bookmarks & personal notes**: star topics, private notes per page (browser storage)
- [ ] 24. **Run online buttons**: open C# snippets in an online playground
- [ ] 25. **Search upgrades**: filter by section, highlight matches on the page
- [ ] 26. **Glossary**: terms like DI, idempotent, ACID, N+1, linked from pages
- [ ] 27. **Related topics**: "Read next" links between C#, SQL and Web API pages
- [ ] 28. **Share image (og:image)**: branded 1200×630 preview card for shared links
- [ ] 29. **PWA / offline mode**: install like an app, read without internet
- [ ] 30. **Print / PDF export per topic**: clean printable version

## Community and growth

- [ ] 31. **CONTRIBUTING.md + issue templates**
- [ ] 32. **Changelog / What's new page**
- [ ] 33. **Newsletter or RSS feed**
- [ ] 34. **Comments / discussions**: GitHub Discussions via giscus on each page
- [ ] 35. **Custom domain**: e.g. `execrecall.dev` (then update `"url"` in `content/_site.json` and rebuild)

## Small fixes noticed

- [x] Header tabs: short labels added ("Web API", "Patterns") via `shortTitle` in `_meta.json` so five tabs fit
- [x] Header: below 1200px wide the search box shrinks to its icon so six tabs fit
- [ ] React: auth action names differ between pages (`loggedIn`/`loggedOut` vs `setCredentials`/`logout` on the Authentication page; a note explains it) — could unify
- [x] Header: below 1020px tabs tighten further so eight tabs fit
- [x] Header: search stays icon-only up to 1400px, site name hides below 1100px, tabs fade and keep the active tab in view if they ever overflow (nine tabs fit)
- [x] Header: compact tabs up to 1160px and icon-only search up to 1520px so eleven tabs fit (fade fallback re-checks after fonts load)
- [x] Header: section tabs that do not fit now go into a "More" menu (active section always visible), so any number of sections works
- [x] Mermaid: quoted sequence-diagram participant labels showed their quotes; unquoted them
- [ ] Overview page titles read "Projects Notes" / "ASP.NET Core Web API Notes": consider dropping "Notes" for Projects
- [ ] Job Board project (`content/projects/16-...`) has a deliberate search bug as an exercise: keep or replace with correct code

## Done

- [x] C# & .NET (35 topics)
- [x] SQL Server (28 topics)
- [x] ASP.NET Core Web API (39 topics, incl. gRPC, GraphQL, Aspire, Capstone)
- [x] Projects (how-to guide + 15 project ideas)
- [x] AI Engineering for .NET Developers (34 topics, beginner roadmap to a production Claims Assistant)
- [x] Azure for .NET Developers (32 topics, deploying the claims platform end to end)
- [x] Security for Developers (32 topics, defensive, hardening the claims platform)
- [x] Angular (35 topics, Claims Portal front end like the React section)
- [x] JavaScript (39 topics, Node.js 24 and modern browsers)
- [x] System Design (40 topics, 152 diagrams, 10 case studies)
- [x] Data Structures & Algorithms in C# (37 topics, practice problems with C# solutions)
- [x] Entity Framework Core (33 topics, mapped to the SQL section's TechNotesDb)
- [x] React with Redux (34 topics, Claims Portal front end for the Web API section)
- [x] Design Patterns in C# (36 topics: SOLID, all 23 GoF patterns, enterprise patterns, anti-patterns, interview practice)
- [x] SEO (real URLs, sitemap, meta tags), Vercel Web Analytics, credits page, GitHub links
