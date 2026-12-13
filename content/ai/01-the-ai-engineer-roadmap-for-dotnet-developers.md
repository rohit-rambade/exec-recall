# The AI Engineer Roadmap for .NET Developers

This page lays out the path from "I write C# APIs" to "I build AI features people can trust". It covers what an AI engineer actually does, why your .NET skills already cover most of the job, the phases of this section, a week-by-week study plan, a free setup, and the Claims Assistant you will build along the way.

**What you'll learn**

- How the AI engineer role differs from data scientist and ML engineer roles
- Which of your existing .NET skills carry straight over
- The full roadmap (phases 0–5 plus practice) and which page covers what
- A realistic week-by-week plan and what to skip at first
- A free learning setup and how to use each page
- Milestones and a "job-ready" checklist
- What the Claims Assistant is and how it grows page by page

**Prerequisites:** C# and basic ASP.NET Core (controllers or minimal APIs, dependency injection, `appsettings.json`). No maths, Python or machine learning background needed.

## 1. What Is an AI Engineer?

An **AI engineer** is a software engineer who builds applications on top of existing AI models. You do not invent or train the model; you connect it to your data, your business rules and your users, and you make the result reliable, safe, fast and affordable.

**Analogy:** a database engineer does not write SQL Server. They design schemas, write queries, tune indexes and keep data safe. An AI engineer does not write GPT or Claude. They design prompts, feed in the right data, give the model tools, measure quality and keep costs and risks under control.

A typical week for an AI engineer looks like:

- Writing a prompt that turns a hospital bill into clean JSON, then testing it against 30 sample bills.
- Building an endpoint that answers policy questions from PDFs and cites the paragraph it used.
- Letting a model call `GetClaimStatus(claimId)` safely, with permission checks.
- Adding logging, token tracking and evaluation so you notice when quality drops.
- Explaining to the product owner why the AI must suggest, not decide.

### AI engineer vs data scientist vs ML engineer

These three roles get mixed up in job adverts. The table shows the usual split (companies vary).

| | Data scientist | ML engineer | AI engineer |
| --- | --- | --- | --- |
| Main question | "What does the data tell us?" | "How do we train and serve this model at scale?" | "How do we build a useful, safe product with this model?" |
| Typical work | Analysis, statistics, experiments, dashboards, predictive models | Training pipelines, feature stores, GPU clusters, model serving, MLOps | Prompts, RAG, tool calling, agents, APIs, evaluation, guardrails, cost control |
| Builds models? | Often trains smaller models | Yes, trains and fine-tunes | Rarely; uses hosted or open models |
| Main languages | Python, R, SQL | Python, C++, some Go/Java | Whatever the product uses: C#, TypeScript, Python |
| Maths needed | High (statistics) | High (linear algebra, optimisation) | Low to moderate (intuition is enough) |
| Output | Insights, reports, models | Trained models and infrastructure | Features in real applications |
| Closest .NET analogy | A BI/reporting developer | A platform/infra engineer | A backend/full-stack developer |

The AI engineer role grew quickly once large language models became available through simple HTTP APIs. Most of the work is software engineering, which is good news for you.

## 2. Why .NET Developers Are Well Placed

You already have most of the skills that separate a demo from a product.

| You already know | How it maps to AI engineering |
| --- | --- |
| Calling HTTP APIs, `HttpClient`, JSON | Every model is called over HTTP with JSON |
| Interfaces and dependency injection | `IChatClient` and `IEmbeddingGenerator` are just interfaces you register in DI |
| `async`/`await`, `IAsyncEnumerable<T>` | Streaming model output token by token |
| Records and `System.Text.Json` | Structured output: the model fills a C# record |
| EF Core and SQL Server | Storing documents, chunks and vectors (SQL Server 2025 has a `VECTOR` type) |
| Middleware pipelines | `ChatClientBuilder` middleware for logging, caching, telemetry |
| Unit tests with fakes | Fake `IChatClient` for tests; evaluation suites for prompts |
| Configuration and secrets | API keys in user secrets and Key Vault |
| Auth, roles, audit logs | Guardrails: the model never gets more power than the user |

**Microsoft has invested heavily in .NET for AI.** `Microsoft.Extensions.AI` gives one abstraction for many providers, and there are official or Microsoft-supported SDKs for OpenAI, Azure OpenAI, Anthropic Claude, Ollama and the Model Context Protocol. You do not need to switch to Python to do serious AI engineering. Python is still where most research and training happens, so you will read Python examples sometimes, but you can build the product in C#.

## 3. The Roadmap at a Glance

The section has 34 pages in six phases plus practice. Each phase builds on the previous one.

```mermaid
graph TD
  P0["Phase 0: Foundations (pages 01-04)"] --> P1["Phase 1: Build with LLMs (05-08)"]
  P1 --> P2["Phase 2: Your data and RAG (09-13)"]
  P2 --> P3["Phase 3: Tools, MCP and agents (14-19)"]
  P3 --> P4["Phase 4: Production quality (20-25)"]
  P4 --> P5["Phase 5: Broaden your skills (26-31)"]
  P5 --> PR["Practice: capstone, portfolio, interviews (32-34)"]
```

| Phase | Pages | You will be able to... |
| --- | --- | --- |
| **0. Foundations** | 01 Roadmap · 02 AI, ML, Deep Learning & LLMs Explained Simply · 03 How LLMs Work (Developer's View) · 04 Setting Up: Keys, Models & Local AI | Explain what an LLM is, what tokens are, and call a model from your machine |
| **1. Build with LLMs** | 05 Your First Chat App with Microsoft.Extensions.AI · 06 Prompt Engineering Fundamentals · 07 Structured Output · 08 Adding AI to an ASP.NET Core API | Build a chatbot, write good prompts, get JSON into C# records, expose AI through an API |
| **2. Your data and RAG** | 09 Embeddings & Semantic Search · 10 Vector Databases · 11 Retrieval-Augmented Generation (RAG) · 12 Better RAG · 13 Working with Documents | Answer questions from your own PDFs with citations |
| **3. Tools, MCP and agents** | 14 Function Calling (Tools) · 15 Model Context Protocol (MCP) · 16 AI Agents Explained · 17 Building Agents in .NET · 18 Multi-Agent Workflows & Orchestration · 19 Memory & Conversation State | Let models call your C# methods safely and run multi-step tasks |
| **4. Production quality** | 20 Evaluating AI Apps · 21 AI Safety & Security · 22 Responsible AI & Privacy · 23 Cost, Latency & Performance · 24 Observability for AI Apps · 25 Deploying AI Apps to Azure | Measure quality, defend against prompt injection, protect PHI, control cost, deploy |
| **5. Broaden** | 26 Building an AI Front End · 27 Running Models Locally & Small Models · 28 Classic Machine Learning with ML.NET · 29 Fine-Tuning vs RAG vs Prompting · 30 Multimodal AI · 31 AI Coding Assistants for .NET Developers | Round out your skills and make good architecture choices |
| **Practice** | 32 Capstone: Claims Assistant End to End · 33 Portfolio Projects & Next Steps · 34 AI Engineer Interview Questions | Ship one complete project, build a portfolio, prepare for interviews |

**The minimum viable path.** If you only have a month, do pages 02–07, 09, 11, 14 and 21. That gives you chat, prompting, structured output, RAG, tools and basic safety: the core of most AI engineering jobs.

## 4. A Week-by-Week Plan

This plan assumes about **6 hours a week** (say, three 2-hour sessions) for **14 weeks**. It is illustrative; go faster or slower as needed. Weeks with heavier pages have fewer of them.

| Week | Pages | Hands-on goal |
| --- | --- | --- |
| 1 | 01, 02 | Read and sketch the AI/ML/LLM diagram from memory |
| 2 | 03, 04 | Install Ollama, get a key for one cloud provider, call both with curl |
| 3 | 05 | Console chatbot with history and streaming |
| 4 | 06, 07 | Prompt test set of 10 claims notes; extract a `HospitalBill` record |
| 5 | 08 | `POST /claims/{id}/summary` endpoint with a fake `IChatClient` in tests |
| 6 | 09, 10 | Embed 50 policy paragraphs and search them by meaning |
| 7 | 11, 12 | Policy Q&A with citations; add hybrid search and re-ranking |
| 8 | 13, 14 | Chunk a real PDF; add `GetClaimStatus` as a tool |
| 9 | 15, 16 | Expose claims tools as an MCP server; draw an agent loop |
| 10 | 17, 18, 19 | Build the review agent that drafts a note for a human |
| 11 | 20, 21 | Evaluation suite of 20 questions; prompt injection tests |
| 12 | 22, 23, 24 | PII masking, token budgets, OpenTelemetry traces |
| 13 | 25, 26, 27–31 (skim) | Deploy to Azure; skim the broadening pages |
| 14 | 32, 33, 34 | Finish the capstone, write the README, rehearse interview answers |

**Tips for sticking to it**

- Keep one Git repository for the whole journey (`claims-assistant`) and commit at the end of every session.
- Write a short "what I learned" note in the README each week. It becomes your portfolio story.
- If a week slips, skip the Practice "Hard" exercise rather than skipping the page.

## 5. What to Skip at First

Beginners often lose months on things an AI engineer rarely needs on day one.

| Skip for now | Why | When to come back |
| --- | --- | --- |
| **Heavy maths** (linear algebra, calculus, probability proofs) | You use models, you do not derive them. Intuition ("vectors close together mean similar meaning") is enough | If you move towards ML engineering or research |
| **Training models from scratch** | Needs huge data, GPUs and money; foundation models already exist | Page 29 explains when fine-tuning is worth it |
| **Python-first frameworks** (LangChain, LlamaIndex, PyTorch) | Good tools, but you can do the same work in C# with `Microsoft.Extensions.AI`, Semantic Kernel and the Agent Framework | When a job needs them; concepts transfer directly |
| **Every new model release** | Models change monthly; the engineering patterns stay the same | Check a model list when you need to choose one |
| **Building your own vector database** | Use SQL Server, Azure AI Search, Qdrant or an in-memory store | Never, unless that is your job |
| **Complex multi-agent systems** | Most problems need one prompt or one tool call, not five agents | Pages 16–18, after RAG and tools are solid |

**Rule of thumb:** start with the simplest thing that could work (one prompt), measure it, and only add complexity (RAG, tools, agents) when measurement shows you need it.

## 6. A Free Learning Setup

You can learn almost everything in this section for free or very cheaply. Prices and free tiers change; treat this as illustrative and check each provider's pricing page.

| Tool | What it is | Cost (illustrative) |
| --- | --- | --- |
| **.NET 10 SDK** | Compiler and runtime | Free |
| **VS Code** with the C# Dev Kit, or **Visual Studio 2022/2026 Community** | Editor/IDE | Free for individuals and learning |
| **Ollama** | Runs small open models on your own laptop (no key, no internet once downloaded) | Free; needs RAM (8 GB minimum, 16 GB comfortable) |
| **GitHub Models** | Try hosted models with a GitHub token, OpenAI-compatible endpoint | Free tier with rate limits at the time of writing |
| **Claude Console / OpenAI platform / Azure AI Foundry** | Paid cloud models with better quality | Pay per token; small learning projects usually cost very little, but set a spending limit |
| **SQL Server 2025 Developer edition or Azure SQL free offer** | Vector storage later on | Free for development (check current terms) |
| **Docker Desktop** | Run Qdrant or other services locally | Free for personal use (check licence terms for companies) |

```bash
# Check your tools
dotnet --version          # should print 10.x
ollama --version          # after installing Ollama from ollama.com
ollama pull llama3.2      # a small chat model (name at the time of writing)
```

**Laptop too small for local models?** Use GitHub Models for chat and skip Ollama. Every example in this section is written against `IChatClient`, so switching provider is a one-line change.

## 7. How to Use This Section

Each page follows the same rhythm. Use it on purpose:

```mermaid
graph LR
  R["Read the concept"] --> U["Run the example"]
  U --> P["Do the Practice exercises"]
  P --> B["Build it into the Claims Assistant"]
  B --> R
```

1. **Read.** Each new term is defined in plain English. Do not skim the definitions; they come back in interviews.
2. **Run.** Copy the C# examples into your repo and run them. Change one thing (the prompt, the temperature, the model) and see what happens. AI behaviour is learned by experiment, not by reading.
3. **Practice.** Each page has Easy/Medium/Hard exercises. Do at least the Easy and Medium ones.
4. **Build.** Add the page's feature to your Claims Assistant. By page 32 you will have a real project, not 30 disconnected demos.

**Use the final section for revision.** The "Important Points, Cheat Sheet, Checklist and Interview Questions" section at the end of each page is designed for a quick review the night before an interview.

**Use AI to learn AI, carefully.** Ask an assistant to explain a confusing line or quiz you on a page. Then check its answer against the page or official docs; models can be confidently wrong about fast-changing SDK details.

## 8. The Claims Assistant You Will Build

The running example is the claims platform used across this site: an ASP.NET Core 10 Claims API with EF Core and SQL Server (`TechNotesDb`: Patients, Policies, Hospitals, Claims, Employees) and a React/Angular Claims Portal. You will add an AI **Claims Assistant** to it in stages.

| Capability | What it does | Built on pages |
| --- | --- | --- |
| **Chat and summaries** | Summarises a claim's notes for a claims officer | 05, 06, 08 |
| **Bill extraction** | Turns a hospital bill (text, PDF or scan) into a `HospitalBill` record: hospital, patient, line items, total | 07, 13, 30 |
| **Policy Q&A (RAG)** | Answers "Is cataract surgery covered under the Gold policy?" from policy PDFs, with citations | 09–12 |
| **Tools** | Model can call `GetClaimStatus(claimId)`, `GetPolicyLimits(policyId)`, `ListPendingClaims(hospitalId)` | 14, 15 |
| **Review agent** | Gathers facts about a claim and **drafts** a review note | 16–19 |
| **Production layer** | Evaluation, prompt injection defences, PII masking, cost tracking, tracing, Azure deployment | 20–25 |
| **Front end** | Streaming chat panel in the Claims Portal | 26 |

```mermaid
graph LR
  O["Claims officer"] --> UI["Claims Portal chat panel"]
  UI --> API["Claims API (ASP.NET Core 10)"]
  API --> G["Guardrails: auth, PII masking, injection checks"]
  G --> AI["IChatClient (Claude, OpenAI, Azure or Ollama)"]
  AI --> T["Read-only tools: GetClaimStatus, GetPolicyLimits, ListPendingClaims"]
  T --> DB[("TechNotesDb")]
  AI --> V["Vector store: policy chunks"]
  AI --> D["Draft review note"]
  D --> O
  O --> DEC["Human decision: approve or reject"]
```

**Sample data you will meet again and again**

| Claim | Patient | Hospital | Amount | Status |
| --- | --- | --- | --- | --- |
| 1001 | Ravi Kumar | City Care | 45000 | Settled (40000 paid) |
| 1002 | Ravi Kumar | Lifeline | 120000 | Pending |
| 1007 | Kavya Nair | City Care | 15000 | Pending |

**Two rules that apply to every page**

1. **The AI never approves or rejects a claim.** It summarises, extracts, retrieves and drafts. A human claims officer decides, and the code makes it impossible for model output to change a claim's status.
2. **Claims data is sensitive** (personal and health information, often called PII and PHI). Send the model only what it needs, mask names and IDs where you can, and check the provider's data-processing terms before using real data. Use fake data while learning.

## 9. Milestones and "You're Job-Ready When..."

Milestones give you a sense of progress. Tick them off in your README.

| Milestone | Proof |
| --- | --- |
| **M1: First call** | A console app that calls a cloud model and a local model through `IChatClient` |
| **M2: Useful prompt** | A prompt with a 10-case test set that passes at least 9 cases |
| **M3: Structured data** | Hospital bill text in, validated `HospitalBill` record out |
| **M4: RAG** | Policy Q&A answering with citations and saying "I don't know" when the answer is not in the documents |
| **M5: Tools** | A model calling your read-only claims methods, with the user's permissions enforced |
| **M6: Agent** | Review agent drafting a note for claim 1002, with every step logged |
| **M7: Production** | Evaluation in CI, token/cost dashboard, PII masking, deployed to Azure |
| **M8: Portfolio** | Public repo with README, architecture diagram, screenshots and a short demo video |

**You're job-ready when you can...**

- [ ] Explain tokens, context windows, temperature and hallucinations to a non-technical manager
- [ ] Build a chat endpoint in ASP.NET Core with streaming, history and error handling
- [ ] Write and test prompts, and get validated structured output into C# types
- [ ] Build RAG end to end: chunk, embed, store, retrieve, ground, cite
- [ ] Add tool calling with safe, read-only tools and permission checks
- [ ] Explain when an agent is (and is not) the right design
- [ ] Measure quality with an evaluation set and catch regressions
- [ ] Defend against prompt injection and protect sensitive data
- [ ] Estimate and reduce token cost and latency
- [ ] Deploy securely to Azure with managed identity and no keys in code
- [ ] Walk an interviewer through your Claims Assistant architecture and trade-offs

## 10. Practice

1. **Easy: Role map.** Write three sentences describing what a data scientist, an ML engineer and an AI engineer would each do for the claims platform.
   *Hint:* think "analyse claim trends", "train a fraud model", "build the policy Q&A feature".
   *Solution sketch:* data scientist finds which hospitals have unusual claim amounts; ML engineer trains and serves a fraud-scoring model; AI engineer builds the Claims Assistant using an existing LLM.
2. **Easy: Set up your tools.** Install the .NET 10 SDK and Ollama, then run `dotnet --version` and `ollama --version`.
   *Hint:* if `ollama` is not found, restart your terminal so the PATH updates.
   *Solution sketch:* both commands print a version number.
3. **Medium: Personal plan.** Copy the week-by-week table into your repo's README and adjust it to the hours you actually have.
   *Hint:* be honest; 3 hours a week means about 28 weeks, which is fine.
   *Solution sketch:* a dated table with one goal per week and a "done" column.
4. **Medium: Skill gap list.** Go through the "job-ready" checklist and mark each item Green (can do), Amber (have read about) or Red (new). List the pages that cover your Red items.
   *Solution sketch:* most .NET developers start Green on APIs and DI, Red on RAG, evaluation and prompt injection.
5. **Hard: Architecture first draft.** Before reading further, draw your own Claims Assistant diagram. Save it and compare it with your diagram after page 32.
   *Hint:* include where data could leak and where a human must be involved.
   *Solution sketch:* boxes for portal, API, model, vector store, database; a human decision step; a note on masking PII before the model call.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- An AI engineer builds products on top of existing models; data scientists analyse data and ML engineers train and serve models.
- Most AI engineering is software engineering: APIs, DI, async, JSON, testing, security, cost and monitoring.
- .NET has first-class AI support: `Microsoft.Extensions.AI`, official provider SDKs, Semantic Kernel, the Agent Framework and an MCP SDK.
- Learn in phases: foundations, build with LLMs, RAG, tools and agents, production quality, then broaden.
- Skip heavy maths, training from scratch and chasing every model release at first.
- Start simple (one prompt), measure, then add RAG, tools or agents only when needed.
- Read, run, practise and build each page into one project: the Claims Assistant.
- The AI drafts and suggests; a human decides. Sensitive data is minimised and masked.

**Cheat sheet**

```text
ROADMAP AT A GLANCE
Phase 0 Foundations ........ 01 Roadmap, 02 AI/ML/LLMs, 03 How LLMs work, 04 Setup
Phase 1 Build with LLMs .... 05 IChatClient, 06 Prompting, 07 Structured output, 08 ASP.NET Core
Phase 2 Your data .......... 09 Embeddings, 10 Vector DBs, 11 RAG, 12 Better RAG, 13 Documents
Phase 3 Tools & agents ..... 14 Function calling, 15 MCP, 16-18 Agents, 19 Memory
Phase 4 Production ......... 20 Evals, 21 Safety, 22 Privacy, 23 Cost, 24 Observability, 25 Azure
Phase 5 Broaden ............ 26 Front end, 27 Local models, 28 ML.NET, 29 Fine-tuning, 30 Multimodal, 31 Coding assistants
Practice ................... 32 Capstone, 33 Portfolio, 34 Interview questions

Minimum path: 02-07, 09, 11, 14, 21
Free setup:   .NET 10 SDK + VS Code/Visual Studio + Ollama + GitHub Models
Loop:         read -> run -> practise -> build
Rules:        AI suggests, human decides; minimise and mask PII/PHI; never commit keys
```

**Checklist**

- [ ] Explain the difference between AI engineer, ML engineer and data scientist
- [ ] List five .NET skills that transfer directly to AI engineering
- [ ] Name the six phases and roughly which pages they contain
- [ ] Have a written week-by-week plan in your repo
- [ ] Install the .NET 10 SDK and either Ollama or a GitHub Models token
- [ ] Describe the Claims Assistant's four main capabilities
- [ ] State the two rules: human decides, sensitive data is minimised
- [ ] Know what to skip at first and why

**Interview questions (short answers)**

1. **What does an AI engineer do?** Builds applications on top of existing AI models: prompts, retrieval over company data, tool calling, agents, evaluation, safety, cost control and deployment.
2. **How is that different from an ML engineer?** An ML engineer trains, fine-tunes and serves models and runs ML infrastructure; an AI engineer mostly consumes models and builds product features around them.
3. **And from a data scientist?** A data scientist analyses data and builds statistical or predictive models to answer business questions; an AI engineer ships software features.
4. **Do you need deep maths to be an AI engineer?** No. You need intuition (what tokens, embeddings and similarity mean) and strong software engineering; maths matters more for training models.
5. **Why build AI apps in .NET rather than Python?** If the product is .NET, you keep one stack, one deployment and one team; `Microsoft.Extensions.AI` and official SDKs make .NET a first-class option. Python remains strong for research and training.
6. **What is the simplest useful AI feature you would build first?** A single well-tested prompt, such as summarising claim notes, before adding RAG, tools or agents.
7. **How do you know an AI feature is working?** An evaluation set of realistic inputs with expected outcomes, run on every change, plus production monitoring of quality, cost and latency.
8. **What must an AI never do in a claims system?** Approve or reject a claim. It assists; a human decides, and the code enforces that the model cannot change claim status.
9. **How do you handle sensitive data with AI?** Minimise what is sent, mask identifiers, check the provider's data-processing terms, avoid logging raw prompts with PHI, and use private networking and managed identity in production.
10. **How do you keep up with a field that changes monthly?** Code against abstractions like `IChatClient`, keep model names in configuration, rely on evaluations rather than hype, and check official docs before relying on new features.
