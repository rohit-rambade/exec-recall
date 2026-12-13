# Portfolio Projects & Next Steps

How to turn what you learned in this section into a portfolio that gets interviews as a .NET developer moving into AI engineering: what a good AI project repository looks like, eight project ideas from easy to hard, resume and LinkedIn tips, certifications, communities, a sustainable way to keep up, and a 90-day plan.

**What you'll learn**

- What employers look for in an AI portfolio, and how to show it in a GitHub README
- Eight projects (easy to hard) with features, stack, stretch goals and what each one proves
- How to describe AI work on a resume and LinkedIn without hype
- Certifications and communities worth your time
- A small weekly routine for keeping up without burning out
- A concrete 90-day plan

**Prerequisites:** "Capstone: Claims Assistant End to End" (or most of it). "Evaluating AI Apps", "Cost, Latency & Performance" and "AI Safety & Security" are referenced throughout.

## 1. What Employers Actually Look For

A hiring manager for an AI engineer role with a .NET stack is rarely impressed by "I called a chat API". Almost anyone can do that in an afternoon. What separates candidates is **engineering judgement around the model**:

| Signal | What it looks like in a project |
| --- | --- |
| You can ship | Deployed demo or easy `docker compose up`, CI pipeline, tests |
| You measure quality | An eval set, a score, and a note on what changed it |
| You handle failure | "I don't know" answers, validation, retries, timeouts |
| You care about safety and data | Injection defences, PII masking, least-privilege tools |
| You think about cost and latency | Token counts, caching, model choice with numbers |
| You communicate | A clear README with a diagram, decisions and limitations |
| You know .NET well | Clean DI, async, minimal APIs, `IChatClient`, idiomatic tests |

Your existing .NET experience is an advantage: many AI demos online are notebooks that never reach production. A well-engineered ASP.NET Core project with evals and observability stands out.

## 2. Anatomy of a Strong AI Project README

Your README is often the only thing a reviewer reads. Aim for something they can skim in two minutes.

```text
# Policy Q&A Assistant

One-line summary: answers questions about insurance policy PDFs with page citations.

## Demo
- 60-second video or GIF: <link>
- Live demo (rate limited): <link>  | or: docker compose up, then open http://localhost:8080

## Architecture
(mermaid diagram: UI -> API -> IChatClient -> model; API -> vector store; ingestion job)

## Features
- Citations to file and page; answers "I don't know" when the documents do not cover a question
- Streaming responses, provider switch (Ollama / Azure OpenAI / Claude) by configuration

## Evaluation
| Version | Golden set | Pass rate | Notes |
| v1 naive chunking | 40 questions | 68% | many missed tables |
| v2 page-aware chunks + threshold | 40 | 85% | fewer hallucinations |
| v3 hybrid search | 40 | 90% | slower by ~150 ms |

## Cost and latency (illustrative, measured on my test set)
- ~3.2k input / 250 output tokens per question; p95 latency 2.1 s on <model>
- Estimated cost per 1,000 questions: <amount> at the provider's list price on <date>

## Safety and privacy
- Retrieved text is delimited and treated as data; injection test cases in the eval set
- Sample data is synthetic; no real personal data

## Limitations (honest)
- Scanned PDFs need OCR, not yet supported
- Evaluated on 40 questions written by me; not a large benchmark

## Run it
prerequisites, commands, configuration, user-secrets

## What I learned
3-5 bullets
```

**Tips**

- A **mermaid diagram** renders directly on GitHub. Keep it to 6 to 10 boxes.
- A **short video** (Loom, YouTube unlisted, or a GIF) beats a live demo that is down or expensive. If you host a live demo, protect it with rate limits and a spending cap.
- **Eval results** with versions show you iterate scientifically. This is the most underrated section.
- **Cost notes** show business sense. Always mark them as measured or estimated, with a date.
- **Honest limitations** build trust. Reviewers know every AI system has them; hiding them looks naive.
- Never commit keys. Use `dotnet user-secrets` and a `.env.example`. Check your git history too.
- Pin a few repositories on your GitHub profile; three polished projects beat fifteen half-finished ones.

## 3. Project Ideas, Easy to Hard

Each project lists what it proves. Pick two or three that build on each other rather than all eight.

### 3.1 CLI Study Buddy (Easy)

**Description:** a console app that quizzes you on a topic (for example the pages of this section). It generates questions, checks your answers and explains mistakes.

**Features**

- Chat loop with streaming output and conversation history
- Modes: "quiz me", "explain simply", "give me a harder question"
- Structured output for questions: `record QuizQuestion(string Question, string[] Options, int CorrectIndex, string Explanation)`
- Saves your weak topics to a local JSON file

**Stack:** .NET 10 console, `Microsoft.Extensions.AI`, Ollama locally or GitHub Models, `System.CommandLine` or Spectre.Console.

**Stretch goals:** spaced repetition schedule; switch provider by command-line flag; count tokens per session.

**What it proves:** you understand the basics: messages and roles, streaming, structured output, and provider abstraction.

### 3.2 Document Q&A over Your Own Notes (Easy to Medium)

**Description:** ask questions over your own Markdown notes or PDFs (for example this notes site) and get answers with links to the source.

**Features**

- Ingestion of `.md` and `.pdf` with heading-aware chunking
- Vector search (in-memory first, then SQL Server 2025 / Azure SQL vectors, Qdrant or pgvector)
- Answers with citations and an "I don't know" threshold
- Minimal web UI (Blazor or React)

**Stack:** ASP.NET Core minimal API, `IEmbeddingGenerator`, `Microsoft.Extensions.VectorData` or a custom store, PdfPig.

**Stretch goals:** hybrid search; re-ranking; eval set of 30 questions with a score in the README.

**What it proves:** RAG fundamentals, chunking trade-offs and citation handling, the most common AI feature companies ask for.

### 3.3 Bill or Invoice Extractor API (Medium)

**Description:** upload a bill or invoice (PDF or image) and get validated JSON.

**Features**

- `POST /extract` accepting PDF/image, returning a typed record (vendor, date, line items, totals, tax)
- Structured output plus deterministic C# validation (sums, dates, currency)
- Confidence or "needs review" flags; a review queue endpoint
- Synthetic sample documents in the repo (generate them; never use real bills)

**Stack:** ASP.NET Core, `GetResponseAsync<T>`, PdfPig, a vision-capable model or Azure AI Document Intelligence for scans, xUnit.

**Stretch goals:** accuracy per field measured on 20 labelled samples; compare two models by accuracy and cost; batch processing with a background queue.

**What it proves:** structured output, validation, document handling and evaluation of extraction accuracy: directly useful in insurance, finance and logistics.

### 3.4 Support-Ticket Triage with Structured Output (Medium)

**Description:** classify incoming support tickets by category, priority and sentiment, suggest a team, and draft a first reply for a human.

**Features**

- `record TicketTriage(Category Category, Priority Priority, string Summary, string SuggestedTeam, string DraftReply)` with enums
- Few-shot examples in the prompt; low temperature
- Compare against a small ML.NET classifier for category ("Classic Machine Learning with ML.NET")
- Human-in-the-loop UI: accept, edit or override

**Stack:** ASP.NET Core, `Microsoft.Extensions.AI`, ML.NET, SQL Server or SQLite.

**Stretch goals:** confusion matrix in the README; route simple tickets to a small local model and hard ones to a larger model; cost per 1,000 tickets.

**What it proves:** classification with LLMs vs classic ML, prompt design with examples, human review, and cost-aware routing.

### 3.5 MCP Server for a Public API You Like (Medium)

**Description:** an MCP server exposing a public API (weather, public transport, a book catalogue, GitHub, a sports API) as tools for Claude Desktop, VS Code or other MCP clients.

**Features**

- 3 to 5 well-described tools with typed parameters
- Stdio transport for local use; optional HTTP transport with `ModelContextProtocol.AspNetCore`
- Rate limiting and caching of the upstream API, clear error messages
- Published as a `dotnet tool` or container with install instructions

**Stack:** `ModelContextProtocol` C# SDK, `HttpClient` with resilience, MCP Inspector for testing.

**Stretch goals:** resources and prompts (not just tools); authentication for the HTTP transport; tests that call tools directly.

**What it proves:** you understand MCP, tool design (names, descriptions, parameters) and packaging something other developers can use.

### 3.6 Meeting-Notes Summariser with Action Items (Medium)

**Description:** paste or upload a transcript and get a summary, decisions and action items with owners and dates.

**Features**

- Long-transcript handling: chunk, summarise per chunk, then combine (map-reduce)
- `record ActionItem(string Owner, string Task, DateOnly? Due, string SourceQuote)`; every item must quote its source line
- Export to Markdown; optional speech-to-text from audio ("Multimodal AI")
- PII masking option before sending to the model

**Stack:** ASP.NET Core or Blazor, `Microsoft.Extensions.AI`, a speech-to-text service for audio.

**Stretch goals:** eval: did it miss action items in 10 hand-labelled transcripts; local model mode for confidential meetings.

**What it proves:** long-context strategies, grounding with quotes, privacy awareness, and a product people instantly understand.

### 3.7 Multi-Tool Research Agent with Evals (Hard)

**Description:** an agent that answers research questions by planning, calling tools (web search API, a docs search, a calculator, your own RAG index) and writing a cited report.

**Features**

- Tool calling with `UseFunctionInvocation()` or the Microsoft Agent Framework / Semantic Kernel
- Step limits, timeouts, cost budget per run, and a trace of every step
- Evals: task success on 20 questions, citation correctness, average cost and latency
- OpenTelemetry traces in the Aspire dashboard (screenshot in README)

**Stack:** .NET 10, `Microsoft.Extensions.AI`, Agent Framework (check preview status), `Microsoft.Extensions.AI.Evaluation`, Aspire.

**Stretch goals:** compare a single agent vs planner plus workers ("Multi-Agent Workflows & Orchestration"); injection tests via poisoned web pages.

**What it proves:** agent design with guardrails, evaluation of non-deterministic systems, and observability: senior-level signals.

### 3.8 Full Claims Assistant Clone in Another Domain (Hard)

**Description:** rebuild "Capstone: Claims Assistant End to End" for a different domain, for example an **HR policy assistant** (leave, benefits, expenses), a university course regulations assistant, or a building-code assistant.

**Features**

- All capstone milestones: provider switch, ingestion, RAG with citations, streaming UI, tools with authorization (for example `GetLeaveBalance(employeeId)` restricted to the signed-in employee), document extraction (expense receipts), MCP server, draft-only agent with human approval, evals in CI, telemetry, Azure deployment with managed identity
- A cost estimate and a "what I would do for production" section

**Stack:** everything in this section.

**Stretch goals:** Bicep/azd one-command deploy; multi-tenant data isolation; accessibility review of the UI.

**What it proves:** you can design and deliver a complete, safe, measurable AI system end to end: the closest thing to real work.

### Summary table

| # | Project | Difficulty | Key skills | Time (part-time, rough) |
| --- | --- | --- | --- | --- |
| 1 | CLI study buddy | Easy | Chat, streaming, structured output | 1 weekend |
| 2 | Document Q&A | Easy-Medium | RAG, citations | 1-2 weeks |
| 3 | Bill extractor API | Medium | Structured output, validation, documents | 1-2 weeks |
| 4 | Ticket triage | Medium | Classification, few-shot, ML.NET comparison | 1-2 weeks |
| 5 | MCP server | Medium | MCP, tool design, packaging | 1 week |
| 6 | Meeting summariser | Medium | Long context, grounding, privacy | 1-2 weeks |
| 7 | Research agent + evals | Hard | Agents, evals, observability | 3-4 weeks |
| 8 | Claims Assistant clone | Hard | Everything | 4-8 weeks |

## 4. Resume and LinkedIn Tips

**Describe outcomes and engineering, not buzzwords.**

```text
Weak:
- Worked on AI/GenAI/LLM chatbot using cutting-edge models.

Strong:
- Built a policy Q&A API in ASP.NET Core 10 with RAG over 120 PDF pages (Azure SQL vectors),
  page-level citations and an "I don't know" threshold; raised eval pass rate from 68% to 90%
  on a 40-question golden set.
- Added prompt-injection tests and PII masking; deployed to Azure Container Apps with managed
  identity and OpenTelemetry tracing; cut estimated cost per 1,000 questions by ~40% via caching
  and smaller chunks.
```

- Use numbers you actually measured, and be ready to explain how.
- Label personal projects as personal projects. Do not imply production scale you did not have.
- If you used AI at work, describe your role and constraints (for example "draft-only, human approval") without sharing confidential details.
- **Skills line:** C#, .NET 10, ASP.NET Core, Microsoft.Extensions.AI, Azure OpenAI / Claude / Ollama, RAG, vector search (Azure SQL, Azure AI Search), MCP, evals, OpenTelemetry, Azure Container Apps.
- **LinkedIn:** a headline like ".NET developer building production AI features (RAG, agents, evals)"; a featured section with your two best repos and demo videos; short posts about what you learned ("3 things that improved my RAG eval score") are more credible than reposting news.
- **GitHub profile README:** two lines about you, pinned projects, and how to contact you.

## 5. Certifications

Certifications are optional. They help with recruiters and structured learning; they do not replace a portfolio.

- **Microsoft Azure AI Engineer Associate (AI-102)** has been the main Azure AI certification, covering Azure AI services, Azure OpenAI, search and responsible AI. Microsoft updates and retires exams regularly and has been introducing newer AI-focused credentials and applied skills assessments. **Check Microsoft Learn** for the current exam list, skills outline and retirement dates before you start.
- **Azure AI Fundamentals (AI-900)** is an easier introduction if you want a first step (also check whether it is still current).
- **Microsoft Learn Applied Skills** credentials are shorter, hands-on assessments; some cover AI scenarios.
- Free learning paths on Microsoft Learn, and courses from model providers (Anthropic, OpenAI, others) on prompting, tool use and evals, are worth doing even without an exam.

## 6. Communities

- **.NET:** the .NET blog and .NET AI documentation on Microsoft Learn, .NET Conf and community standups, the `dotnet/ai-samples` and `dotnet/extensions` repositories on GitHub, local .NET user groups.
- **AI engineering:** provider docs and cookbooks, the Model Context Protocol GitHub organisation (including the C# SDK), OpenTelemetry generative AI semantic conventions discussions.
- **Contribute:** fix a doc typo or add a sample to an open-source .NET AI library; it is a strong portfolio signal and a good way to learn.
- **Meetups and talks:** give a 10-minute lightning talk about one of your projects at a local user group. Teaching forces clarity.

Prefer primary sources (official docs, release notes, papers you actually read) over hype threads.

## 7. Keeping Up Without Burning Out

The field moves weekly. You do not need to follow everything; you need a steady routine and good fundamentals, which change slowly.

**A small weekly routine (about 3 to 4 hours)**

| When | What | Time |
| --- | --- | --- |
| Monday | Skim release notes: `Microsoft.Extensions.AI`, your provider's changelog, the .NET blog | 20 min |
| Wednesday | Read one article or doc page deeply, write 5 lines in your notes | 40 min |
| Weekend | Build: one small improvement to a portfolio project, measured with your eval | 2 hours |
| Sunday | Write a "what changed, what I learned" note; decide next week's one thing | 15 min |

**Rules that prevent burnout**

- One new thing per week. Ignore the rest without guilt.
- Wait for a new model or framework to be stable before rewriting your projects around it. Your `IChatClient` abstraction makes swapping cheap anyway.
- Fundamentals first: HTTP, async, SQL, testing, security, and evaluation never go out of date.
- Mute sources that make you anxious rather than informed.

## 8. A 90-Day Plan After This Section

```mermaid
graph LR
  A["Days 1-30: Foundations project"] --> B["Days 31-60: Depth project"]
  B --> C["Days 61-90: Capstone clone + job prep"]
```

**Days 1 to 30: consolidate**

- Week 1: build the CLI study buddy (project 1). Publish it with a README.
- Weeks 2 to 3: build Document Q&A (project 2) with 30 eval questions.
- Week 4: improve it with one technique from "Better RAG"; record the eval change in the README.

**Days 31 to 60: go deeper**

- Weeks 5 to 6: bill extractor (project 3) or ticket triage (project 4), with field-level accuracy numbers.
- Week 7: MCP server (project 5) for an API you enjoy; publish as a dotnet tool.
- Week 8: add OpenTelemetry and a cost section to all projects. Write one blog or LinkedIn post.

**Days 61 to 90: show you can deliver a system**

- Weeks 9 to 11: Claims Assistant clone in another domain (project 8), deployed to Azure on a small budget with a spending alert.
- Week 12: interview preparation with "AI Engineer Interview Questions", mock system design practice, polish READMEs, update resume and LinkedIn, apply.

Keep a simple log: date, hours, what you built, what you learned. It doubles as interview material.

## 9. Practice

1. **Easy: README audit.** Take one existing repo of yours and add the sections from section 2 (diagram, limitations, run instructions). *Solution sketch:* compare against the template; the limitations section is usually missing.
2. **Easy: Resume bullets.** Rewrite two of your current resume bullets with outcomes and numbers. *Hints:* action, what, how, measurable result. *Solution sketch:* see the strong example in section 4.
3. **Medium: Eval table.** For project 2, create a 20-question golden set and report the pass rate for two chunk sizes. *Solution sketch:* the same xUnit eval pattern as the capstone, run twice with different settings.
4. **Medium: Cost note.** Measure token usage for 50 requests from telemetry and write an illustrative cost per 1,000 requests with the date and price source. *Solution sketch:* `ChatResponse.Usage` or OpenTelemetry token metrics, multiplied by list prices.
5. **Hard: Domain clone plan.** Write a one-page design for project 8 in your chosen domain: tools, authorization rules, data sensitivity, evals and what the AI must never do. *Solution sketch:* mirror the capstone milestones table and replace domain-specific pieces.

## 10. Important Points, Checklist and Interview Questions

**Important points**

- Employers look for engineering judgement: evals, safety, cost, failure handling and clear communication, not just API calls.
- A strong README has a demo, architecture diagram, eval results, cost notes, safety notes and honest limitations.
- Choose two or three projects that build on each other; polish beats quantity.
- The eight ideas go from chat basics (study buddy) to a full system (Claims Assistant clone); each proves a specific skill.
- Resume bullets should state what you built, how, and a measured result; never overstate scale.
- Certifications (such as AI-102 or newer Microsoft AI credentials) are optional extras; check Microsoft Learn for current exams.
- Keep up with a small weekly routine and one new thing per week; fundamentals change slowly.
- Follow a 90-day plan: consolidate, go deeper, then deliver a full system and prepare for interviews.

**Checklist**

- [ ] Pick two or three portfolio projects and write their one-line summaries
- [ ] Add architecture diagrams (mermaid) to each README
- [ ] Include an eval table with at least two versions
- [ ] Add cost and latency notes marked as measured or estimated
- [ ] Write an honest limitations section
- [ ] Record a 60-second demo video
- [ ] Rewrite resume bullets with measured outcomes
- [ ] Set up the weekly routine and the 90-day plan in your calendar

**Interview questions on talking about your projects (short answers)**

1. **Walk me through your project's architecture.** Start with the user problem, then the flow (UI, API, model, retrieval, tools), then one key design decision and why.
2. **How did you know your AI feature worked?** A golden eval set with a pass rate, plus manual review of failures; I changed one thing at a time and recorded the score.
3. **What was the hardest bug or failure?** Pick a real one (for example retrieval missing tables), how you diagnosed it with traces or evals, and the measured fix.
4. **How did you handle hallucinations?** Grounding with retrieved text, citations validated in code, an "I don't know" threshold, and evals that include unanswerable questions.
5. **What would you change for production?** Authentication, rate limits, monitoring and alerts, larger eval set from real users, data-processing agreements, cost budgets.
6. **How much does it cost to run?** Give measured tokens per request and an illustrative cost per 1,000 requests, plus the levers you would pull.
7. **How did you keep data safe?** Synthetic data, secrets in user secrets/Key Vault, PII masking, least-privilege tools, no sensitive data in logs.
8. **Why did you choose that model or provider?** Quality on my eval set versus cost and latency, data terms, and the ability to switch via `IChatClient`.
9. **What are the limitations of your project?** State them plainly (small eval set, no OCR, single tenant) and how you would address each.
10. **What did you learn that you would not have learned from tutorials?** A specific lesson, such as how much chunking and thresholds matter compared with the choice of model.
