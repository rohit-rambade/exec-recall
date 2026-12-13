# Setting Up: Keys, Models & Local AI

Everything you need before writing real AI code: choosing a provider to learn with, creating API keys, storing them safely, installing Ollama to run models on your own machine, testing each provider with curl, and a C# console project with a `ChatClientFactory` that picks the provider from configuration.

**What you'll learn**

- How the main providers compare for learning (cost, setup, privacy)
- How to create keys for Claude, OpenAI and GitHub Models
- How to store secrets with `dotnet user-secrets` and environment variables, and never commit them
- How to install Ollama and pull a chat model and an embedding model
- How to test each provider with curl before writing C#
- How to set up a console project and a provider-switching `ChatClientFactory`
- Rate limits, free-tier etiquette and a troubleshooting table

**Prerequisites:** How LLMs Work (Developer's View) (page 03). The .NET 10 SDK installed.

## 1. Choosing a Provider for Learning

A **provider** is the company or tool that runs the model and gives you an API: a URL you send prompts to. You can learn with any of them, because from page 05 onwards all code goes through `IChatClient`.

| Provider | Cost for learning (illustrative) | Setup effort | Privacy | Best for |
| --- | --- | --- | --- | --- |
| **GitHub Models** | Free tier with rate limits at the time of writing | Low: GitHub account + token | Prompts go to the hosted service; read GitHub's terms | Trying several hosted models for free |
| **OpenAI** | Pay per token (prepaid credits); small learning projects cost little | Low: account, billing, key | Data goes to OpenAI; API data terms apply | Wide model choice, lots of samples |
| **Azure OpenAI / Microsoft Foundry** | Pay per token on your Azure subscription; free credits may apply to new accounts | Medium: subscription, resource, model deployment, roles | Azure data-handling terms, regional options, private networking | Company projects, Entra auth, production on Azure |
| **Anthropic Claude** (Claude Console) | Pay per token (prepaid credits) | Low: account, billing, key | Data goes to Anthropic; commercial API terms apply | Strong reasoning, long documents, agents. Also available in Microsoft Foundry |
| **Ollama (local)** | Free; uses your hardware | Low to medium: install, download models (GBs) | Data never leaves your machine | Offline learning, privacy, no-cost experiments, embeddings |

**Recommendation for this section:**

1. Install **Ollama** for free, private, offline experiments (if your machine has 8 GB+ RAM).
2. Get **one** hosted provider for better quality: GitHub Models if you want free, or Claude/OpenAI/Azure if you are happy to spend a few dollars. Set a spending limit.
3. Use **fake data only** while learning. Never paste real patient or claim data into a learning account.

Prices, free tiers, rate limits and model lists change frequently. Treat everything here as a snapshot and check the provider's pricing and models pages.

## 2. Creating Keys

An **API key** is a long secret string that identifies you and your billing account to the provider. Anyone who has it can spend your money, so treat it like a password. Portal screens change often; the steps below describe the general flow.

**Anthropic Claude (Claude Console)**

1. Sign in to the Claude Console (console.anthropic.com at the time of writing).
2. Set up billing and buy a small amount of credit; set a monthly spend limit if offered.
3. Go to the API keys area, create a key, name it (e.g. `claims-learning`), and copy it once. You usually cannot view it again.
4. The official C# SDK reads it from the `ANTHROPIC_API_KEY` environment variable by default.

**OpenAI (OpenAI platform)**

1. Sign in to the OpenAI platform site (not the consumer chat app; they are billed separately).
2. Add billing/credits and set usage limits.
3. Create a project API key and copy it once. Use it as `OPENAI_API_KEY`.

**GitHub Models**

1. Sign in to GitHub and open the Models marketplace/playground to see which models are available.
2. Create a **personal access token** (fine-grained) with the permission GitHub documents for Models access (at the time of writing, a "models: read" style permission). No billing needed for the free tier.
3. Use the token as the API key against GitHub's OpenAI-compatible inference endpoint (check GitHub's docs for the current URL).

**Azure OpenAI / Microsoft Foundry**

You usually do not need a key: create a resource and a **model deployment**, give your account the `Cognitive Services OpenAI User` role, and authenticate with `DefaultAzureCredential` (your `az login` locally, a managed identity in Azure). See "Azure AI Services for .NET Developers" in the Azure section for the CLI steps.

**Key hygiene**

- One key per project and environment, so you can revoke one without breaking others.
- Rotate keys periodically and immediately if one might have leaked.
- Never put keys in code, `appsettings.json`, screenshots, chat messages or issue trackers.
- If you commit a key by accident, **revoke it first**, then clean the history. Removing the commit is not enough; bots scan public repos within minutes.

## 3. Storing Secrets Safely

**Secret Manager (`dotnet user-secrets`)** stores secrets in a JSON file in your user profile, **outside** the project folder, so they cannot be committed. It is for local development only; production uses Azure Key Vault or managed identity (see "Azure Key Vault").

```bash
dotnet new console -n ClaimsAi
cd ClaimsAi
dotnet user-secrets init                                   # adds a UserSecretsId to the .csproj

dotnet user-secrets set "AI:Claude:ApiKey"  "<your-claude-key>"
dotnet user-secrets set "AI:OpenAI:ApiKey"  "<your-openai-key>"
dotnet user-secrets set "AI:GitHub:Token"   "<your-github-token>"
dotnet user-secrets list                                   # check (prints values, so not on a shared screen)
```

Where the file lives (for your information; do not edit it by hand normally):

- Windows: `%APPDATA%\Microsoft\UserSecrets\<UserSecretsId>\secrets.json`
- macOS/Linux: `~/.microsoft/usersecrets/<UserSecretsId>/secrets.json`

**Environment variables** are the other common option, and what the Anthropic and OpenAI SDKs read by default.

```bash
# bash / zsh (current session only)
export ANTHROPIC_API_KEY="<your-claude-key>"
export OPENAI_API_KEY="<your-openai-key>"
```

```powershell
# PowerShell: current session
$env:ANTHROPIC_API_KEY = "<your-claude-key>"
# PowerShell: persist for your user (new terminals)
[Environment]::SetEnvironmentVariable("ANTHROPIC_API_KEY", "<your-claude-key>", "User")
```

In .NET configuration, the environment variable `AI__Claude__ApiKey` (double underscore) maps to the key `AI:Claude:ApiKey`.

**.gitignore** must exclude local secret files. The standard `dotnet new gitignore` template covers build output; add any extras you create:

```bash
dotnet new gitignore
```

```text
# extra lines in .gitignore
.env
*.local.json
appsettings.Development.local.json
```

**What goes where**

| Setting | Where |
| --- | --- |
| Provider name, model IDs, endpoints | `appsettings.json` (safe to commit) |
| API keys and tokens (local) | `dotnet user-secrets` or environment variables |
| API keys (Azure) | Key Vault, or better, no key at all: managed identity |

## 4. Installing Ollama and Pulling Models

**Ollama** is a free tool that downloads open-weight models and runs them on your machine, exposing a local HTTP API at `http://localhost:11434`. No key, no internet needed after download, and your data stays on your computer.

1. Download and install Ollama from ollama.com (Windows, macOS, Linux). On Linux the site gives a one-line install script; read it before running it.
2. Check it is running: `ollama --version`. On Windows and macOS it runs in the background (tray/menu bar icon).
3. Pull a small **chat model** and an **embedding model** (an embedding model turns text into numbers for semantic search; page 09).

```bash
ollama pull llama3.2            # small chat model, roughly 2 GB (names and sizes at the time of writing)
ollama pull phi4-mini           # alternative small chat model from Microsoft
ollama pull nomic-embed-text    # embedding model (all-minilm is a smaller alternative)

ollama list                     # what you have downloaded
ollama run llama3.2             # interactive chat in the terminal; type /bye to exit
ollama ps                       # models currently loaded in memory
ollama rm phi4-mini             # free disk space
```

```text
>>> What is a cashless claim in health insurance? Answer in one sentence.
A cashless claim is when the insurer settles the hospital bill directly with a network hospital,
so the patient doesn't pay upfront for covered treatment.
>>> /bye
```

**Hardware tips (illustrative):** 1B–4B parameter models run on most laptops with 8 GB RAM; 7B–8B models want 16 GB; a GPU makes everything much faster but is not required. Small local models are weaker than large hosted ones, so expect simpler answers. Model names and tags (`llama3.2`, `llama3.2:1b`, `qwen2.5`...) change; check the Ollama model library.

## 5. Testing Each Provider with curl

Test with curl before writing C#. If curl fails, your C# code will too, and curl errors are easier to read. (On Windows use Git Bash or WSL for these, or `curl.exe` in PowerShell with adjusted quoting.)

**Ollama (local)**

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "llama3.2",
  "messages": [{ "role": "user", "content": "Say hello in five words." }],
  "stream": false
}'

# Embeddings
curl http://localhost:11434/api/embed -d '{ "model": "nomic-embed-text", "input": "cataract surgery" }'
```

```json
{ "model": "llama3.2", "message": { "role": "assistant", "content": "Hello there, nice to meet!" }, "done": true }
```

**Anthropic Claude**

```bash
curl https://api.anthropic.com/v1/messages \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d '{
    "model": "claude-haiku-5-5",
    "max_tokens": 100,
    "messages": [{ "role": "user", "content": "Say hello in five words." }]
  }'
```

Model IDs at the time of writing: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`; check the models list. The `anthropic-version` header value is documented by Anthropic.

**OpenAI**

```bash
curl https://api.openai.com/v1/chat/completions \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "<a current model, e.g. a mini model; check the models list>",
    "messages": [{ "role": "user", "content": "Say hello in five words." }]
  }'
```

**GitHub Models** (OpenAI-compatible; URL and model ID format hedged, check GitHub's docs)

```bash
curl https://models.github.ai/inference/chat/completions \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "<publisher/model from the GitHub Models catalog, e.g. openai/gpt-4o-mini>",
    "messages": [{ "role": "user", "content": "Say hello in five words." }]
  }'
```

**Azure OpenAI** uses your endpoint and deployment name, and a bearer token from Entra:

```bash
TOKEN=$(az account get-access-token --resource https://cognitiveservices.azure.com --query accessToken -o tsv)
curl "https://<your-resource>.openai.azure.com/openai/deployments/<deployment>/chat/completions?api-version=<api-version>" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "messages": [{ "role": "user", "content": "Say hello in five words." }] }'
```

## 6. The C# Console Project

Add the core abstraction plus the packages for the providers you will use. You do not need all of them.

```bash
cd ClaimsAi

# Core abstraction (IChatClient) - always
dotnet add package Microsoft.Extensions.AI

# Configuration: appsettings.json + user secrets + environment variables
dotnet add package Microsoft.Extensions.Configuration.Json
dotnet add package Microsoft.Extensions.Configuration.UserSecrets
dotnet add package Microsoft.Extensions.Configuration.EnvironmentVariables

# Ollama (local)
dotnet add package OllamaSharp

# OpenAI and GitHub Models (OpenAI-compatible)
dotnet add package OpenAI
dotnet add package Microsoft.Extensions.AI.OpenAI

# Azure OpenAI / Foundry with Entra auth
dotnet add package Azure.AI.OpenAI
dotnet add package Azure.Identity

# Anthropic Claude (official SDK)
dotnet add package Anthropic
```

Some of these packages may be in preview at times; if `dotnet add package` cannot find a stable version, check NuGet and add `--prerelease` if appropriate.

**appsettings.json** (safe to commit: no secrets). Set "Copy to Output Directory" so it is found at run time.

```json
{
  "AI": {
    "Provider": "Ollama",
    "Ollama":  { "Endpoint": "http://localhost:11434", "Model": "llama3.2" },
    "OpenAI":  { "Model": "<e.g. a current mini model>" },
    "GitHub":  { "Endpoint": "https://models.github.ai/inference", "Model": "<e.g. openai/gpt-4o-mini>" },
    "Azure":   { "Endpoint": "https://<your-resource>.openai.azure.com/", "Deployment": "claims-chat" },
    "Claude":  { "Model": "claude-sonnet-5-5" }
  }
}
```

```xml
<!-- ClaimsAi.csproj: copy appsettings.json next to the .exe -->
<ItemGroup>
  <None Update="appsettings.json" CopyToOutputDirectory="PreserveNewest" />
</ItemGroup>
```

## 7. A `ChatClientFactory` That Picks the Provider

The factory reads `AI:Provider` and returns an `IChatClient`. The rest of your code never knows which provider it is talking to.

```csharp
// ChatClientFactory.cs
using System.ClientModel;
using Anthropic;
using Azure.AI.OpenAI;
using Azure.Identity;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using OllamaSharp;
using OpenAI;

public static class ChatClientFactory
{
    public static IChatClient Create(IConfiguration config)
    {
        string provider = config["AI:Provider"] ?? "Ollama";

        return provider switch
        {
            "Ollama" => new OllamaApiClient(
                new Uri(config["AI:Ollama:Endpoint"] ?? "http://localhost:11434"),
                config["AI:Ollama:Model"] ?? "llama3.2"),

            "OpenAI" => new OpenAIClient(Required(config, "AI:OpenAI:ApiKey"))
                .GetChatClient(Required(config, "AI:OpenAI:Model"))
                .AsIChatClient(),

            // GitHub Models: OpenAI-compatible endpoint, GitHub token as the key
            "GitHub" => new OpenAIClient(
                    new ApiKeyCredential(Required(config, "AI:GitHub:Token")),
                    new OpenAIClientOptions { Endpoint = new Uri(Required(config, "AI:GitHub:Endpoint")) })
                .GetChatClient(Required(config, "AI:GitHub:Model"))
                .AsIChatClient(),

            // Azure OpenAI: no key, Entra ID via az login / managed identity
            "Azure" => new AzureOpenAIClient(
                    new Uri(Required(config, "AI:Azure:Endpoint")), new DefaultAzureCredential())
                .GetChatClient(Required(config, "AI:Azure:Deployment"))
                .AsIChatClient(),

            "Claude" => CreateClaude(config),

            _ => throw new InvalidOperationException($"Unknown AI provider '{provider}'.")
        };
    }

    private static IChatClient CreateClaude(IConfiguration config)
    {
        // With no arguments the client reads ANTHROPIC_API_KEY. Setting the key explicitly is shown in the
        // SDK README (property name at the time of writing: ApiKey; check the README).
        string? key = config["AI:Claude:ApiKey"];
        AnthropicClient client = key is null ? new() : new() { ApiKey = key };

        // The Anthropic SDK provides an IChatClient adapter. Check the SDK README for the exact method;
        // at the time of writing it is an extension along the lines of:
        return client.AsIChatClient(config["AI:Claude:Model"] ?? "claude-sonnet-5-5");
    }

    private static string Required(IConfiguration config, string key) =>
        config[key] ?? throw new InvalidOperationException(
            $"Missing configuration '{key}'. Set it with: dotnet user-secrets set \"{key}\" \"<value>\"");
}
```

```csharp
// Program.cs
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;

IConfiguration config = new ConfigurationBuilder()
    .AddJsonFile("appsettings.json", optional: false)
    .AddUserSecrets<Program>()          // needs UserSecretsId (dotnet user-secrets init)
    .AddEnvironmentVariables()          // AI__Provider=Claude overrides appsettings
    .Build();

IChatClient chat = ChatClientFactory.Create(config);

ChatResponse response = await chat.GetResponseAsync("In one sentence, what is a cashless health insurance claim?");
Console.WriteLine($"[{config["AI:Provider"]}] {response.Text}");
Console.WriteLine($"Tokens in={response.Usage?.InputTokenCount} out={response.Usage?.OutputTokenCount}");
```

```bash
dotnet run                                   # uses AI:Provider from appsettings.json (Ollama)
AI__Provider=Claude dotnet run               # bash: switch provider for one run
$env:AI__Provider="GitHub"; dotnet run       # PowerShell
```

**Expected output (wording varies):**

```text
[Ollama] A cashless claim is when the insurer pays the network hospital directly, so the patient doesn't pay upfront.
Tokens in=24 out=27
```

`Program` is a top-level-statements class in a console app; `AddUserSecrets<Program>()` uses it to find the assembly's `UserSecretsId`. In ASP.NET Core (page 08), user secrets are loaded automatically in Development and you register the client with `builder.Services.AddChatClient(...)`.

## 8. Rate Limits and Free-Tier Etiquette

A **rate limit** caps how much you can use an API in a time window, for example requests per minute (RPM), tokens per minute (TPM) or requests per day. Exceeding it returns **HTTP 429 Too Many Requests**, often with a `retry-after` header. Limits depend on provider, model, account tier and spend history; check your dashboard.

**Good habits**

- **Cap output:** set `MaxOutputTokens` on every call.
- **Back off on 429:** wait (respect `retry-after`) and retry with increasing delays. The OpenAI and Azure SDKs retry some failures automatically; do not stack aggressive retries on top.
- **Use small models while developing** and switch to the bigger one for final tests.
- **Use Ollama for loops and bulk experiments** (embedding 500 chunks, running 100 test prompts).
- **Cache** repeated calls during development (page 05 shows a caching middleware).
- **Set spend limits and alerts** on paid accounts.
- **Respect free tiers:** they are for experimenting, not for production traffic or scraping. Read the terms.
- **Do not share keys** with teammates; each person gets their own.

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| **401 Unauthorized** / "invalid x-api-key" / "invalid_api_key" | Wrong, revoked or missing key; key not loaded into the process | `dotnet user-secrets list`; check env var spelling; restart the terminal after setting variables; check the right config key name |
| **401/403 on Azure** | Missing `Cognitive Services OpenAI User` role, role not yet propagated, or wrong tenant | Assign the role, wait a few minutes, `az login --tenant <id>` |
| **403 Forbidden** on GitHub Models | Token lacks the models permission | Create a fine-grained token with the documented Models permission |
| **404 Not Found / model not found** | Model ID typo, model retired, no access, or (Azure) wrong deployment name or endpoint | Check the provider's models list; on Azure use the **deployment** name; for Ollama run `ollama list` and `ollama pull <model>` |
| **400 Bad Request** | Invalid parameter for that model (e.g. unsupported temperature on a reasoning model), context too long, malformed messages | Read the error body; remove optional settings; shorten the input |
| **429 Too Many Requests** | Rate limit or quota exceeded, or no credits left | Wait and retry with backoff; reduce tokens; check billing and limits |
| **Timeout / TaskCanceledException** | Slow model, long output, cold start of a local model, network issues | Increase timeout, stream the response, use a smaller model, cap output tokens |
| **Connection refused on localhost:11434** | Ollama is not running | Start the Ollama app (or `ollama serve`); check `curl http://localhost:11434` returns "Ollama is running" |
| **Ollama very slow** | Model too big for RAM, running on CPU | Use a smaller model (`llama3.2:1b`), close other apps, check `ollama ps` |
| **"Missing configuration"** from the factory | Secret not set, or user secrets not loaded | Run `dotnet user-secrets init` and `set`; ensure `AddUserSecrets<Program>()` is called |
| **`appsettings.json` not found** | File not copied to output | Set `CopyToOutputDirectory` in the `.csproj` |
| **Package method not found** (e.g. `AsIChatClient`) | Package version mismatch; APIs renamed between previews | Update all `Microsoft.Extensions.AI*` packages to matching versions; check release notes |

## 10. Practice

1. **Easy: Local hello.** Install Ollama, pull `llama3.2`, and get a reply with `ollama run` and with curl.
   *Solution sketch:* `ollama pull llama3.2`, then the `/api/chat` curl from section 5 returns JSON with `message.content`.
2. **Easy: Secrets check.** Create the `ClaimsAi` project, run `dotnet user-secrets init`, store a fake value at `AI:Claude:ApiKey`, and print whether the key exists (not its value).
   *Hint:* `Console.WriteLine(config["AI:Claude:ApiKey"] is null ? "missing" : "present");`
3. **Medium: Two providers.** Configure Ollama plus one hosted provider and run the same question through both by switching `AI__Provider`. Compare the answers and the token counts.
4. **Medium: Break it on purpose.** Use a wrong model name, then a wrong key, then stop Ollama. Record each error and match it to the troubleshooting table.
   *Solution sketch:* 404/model not found, 401, connection refused.
5. **Hard: Fallback client.** Write a method that tries the configured hosted provider and, if it throws `HttpRequestException` or a 429, falls back to Ollama, logging which one answered.
   *Hint:* catch exceptions around `GetResponseAsync`; keep both clients from the factory. Page 23 covers production-grade fallbacks.
   *Solution sketch:* `try { return await primary.GetResponseAsync(...); } catch (Exception ex) when (IsTransient(ex)) { log; return await local.GetResponseAsync(...); }`

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Learn with Ollama (free, private) plus one hosted provider; use fake data only.
- API keys are passwords for your billing account: user secrets or env vars locally, Key Vault or managed identity in Azure, never in source control.
- Azure OpenAI prefers Entra ID (`DefaultAzureCredential`) and deployment names over keys and model names.
- Test with curl first; it isolates key, model and network problems from C# problems.
- A `ChatClientFactory` returning `IChatClient` makes switching provider a configuration change.
- Respect rate limits: cap output, back off on 429, use small/local models for bulk experiments, set spend limits.
- Model names, endpoints, free tiers and package APIs change; check current docs.

**Cheat sheet**

```bash
# Secrets
dotnet user-secrets init
dotnet user-secrets set "AI:Claude:ApiKey" "<key>"
export ANTHROPIC_API_KEY="<key>"            # or env var AI__Claude__ApiKey

# Ollama
ollama pull llama3.2 && ollama pull nomic-embed-text
ollama run llama3.2 | ollama list | ollama ps
curl http://localhost:11434/api/chat -d '{"model":"llama3.2","messages":[{"role":"user","content":"hi"}],"stream":false}'

# Packages
dotnet add package Microsoft.Extensions.AI
dotnet add package OllamaSharp                                   # local
dotnet add package OpenAI && dotnet add package Microsoft.Extensions.AI.OpenAI   # OpenAI / GitHub Models
dotnet add package Azure.AI.OpenAI && dotnet add package Azure.Identity         # Azure
dotnet add package Anthropic                                     # Claude
```

```csharp
IChatClient ollama = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");
IChatClient openai = new OpenAIClient(key).GetChatClient(model).AsIChatClient();
IChatClient azure  = new AzureOpenAIClient(new Uri(endpoint), new DefaultAzureCredential()).GetChatClient(deployment).AsIChatClient();
IChatClient github = new OpenAIClient(new ApiKeyCredential(token), new OpenAIClientOptions { Endpoint = new Uri(ghEndpoint) }).GetChatClient(model).AsIChatClient();
IChatClient claude = new AnthropicClient().AsIChatClient("claude-sonnet-5-5");   // adapter name: check the SDK README
```

**Checklist**

- [ ] Compare providers by cost, setup effort and privacy
- [ ] Create a key for at least one hosted provider and set a spend limit
- [ ] Store keys with `dotnet user-secrets` and environment variables; nothing in Git
- [ ] Install Ollama and pull a chat model and an embedding model
- [ ] Test each provider with curl
- [ ] Create the console project with the right packages
- [ ] Switch providers by configuration using `ChatClientFactory`
- [ ] Explain 429s and how to back off
- [ ] Diagnose 401, 404, 429, timeouts and "Ollama not running"

**Interview questions (short answers)**

1. **How do you store API keys during local development in .NET?** With `dotnet user-secrets` (stored outside the repo) or environment variables; never in `appsettings.json` or code.
2. **How do you handle secrets in production on Azure?** Prefer managed identity with Entra ID so no key exists; otherwise store keys in Azure Key Vault and load them via configuration.
3. **What do you do if a key is committed to Git?** Revoke and rotate it immediately, then clean the history; assume it has been seen.
4. **Why use Ollama?** Free, offline, private local inference with an HTTP API; good for learning, bulk experiments, embeddings and data that must not leave the machine.
5. **What is GitHub Models?** A GitHub service offering hosted models through an OpenAI-compatible API, with a rate-limited free tier for experimentation at the time of writing.
6. **What does HTTP 429 mean and how do you respond?** Rate limit or quota exceeded; wait (honour `retry-after`), retry with exponential backoff and reduce token usage.
7. **What usually causes a 404 from Azure OpenAI?** The wrong deployment name or endpoint; your code calls the deployment name, not the model name.
8. **Why test with curl before C#?** It separates credential, model and network problems from code and package problems.
9. **How do you make provider choice configurable?** A factory or DI registration that builds an `IChatClient` from configuration, so the rest of the app depends only on the interface.
10. **How does .NET configuration map environment variables to nested keys?** Double underscores: `AI__Claude__ApiKey` becomes `AI:Claude:ApiKey`.
11. **Why should each developer have their own key?** Separate billing and limits, easy revocation, and an audit trail of who used what.
12. **What should never go into a learning AI account?** Real customer data such as patient names, claim details or health information.
