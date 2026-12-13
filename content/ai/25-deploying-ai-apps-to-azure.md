# Deploying AI Apps to Azure

How to take the Claims Assistant from your laptop to a secure, observable, cost-controlled Azure deployment: the target architecture, Azure AI Foundry concepts, model deployments, keyless auth, private networking, quotas and 429s, content filters, regional fallback, per-stage configuration and a production readiness checklist.

**What you'll learn**

- The target Azure architecture for an AI-enabled ASP.NET Core API and what each piece is for
- Azure AI Foundry vocabulary: resources, hubs, projects, model deployments and deployment types
- Deploying a model with the Azure CLI and Bicep
- Calling models with **no API keys** using managed identity and `DefaultAzureCredential`
- Private endpoints, quotas (tokens per minute), handling HTTP 429, content filters and fallback regions
- Per-environment configuration, cost controls and a go-live checklist

**Prerequisites:** "Adding AI to an ASP.NET Core API", "Retrieval-Augmented Generation (RAG)", "Cost, Latency & Performance" and "Observability for AI Apps" in this section. From the Azure section: "Azure AI Services for .NET Developers", "Azure Container Apps" and "Managed Identities & Azure RBAC".

> Azure AI product names, CLI commands, SKU names, role names and regional model availability change often. Everything here is a snapshot at the time of writing: check Microsoft Learn before you deploy.

## 1. The Target Architecture

Before any commands, picture the finished system. Each box is an Azure resource; arrows are network calls.

```mermaid
graph LR
    U["Claims Portal (React/Angular)"] --> API["Claims API on Container Apps"]
    API --> AOAI["Azure AI Foundry: model deployments"]
    API -.optional.-> CL["Claude via Microsoft Foundry"]
    API --> SRCH["Azure AI Search or Azure SQL vectors"]
    API --> SQL["Azure SQL: TechNotesDb"]
    ING["Ingestion job"] --> BLOB["Blob Storage: policy PDFs"]
    ING --> SRCH
    API --> KV["Key Vault"]
    API --> AI["Application Insights"]
```

| Piece | What it is (plain English) | Why the Claims Assistant needs it |
| --- | --- | --- |
| **Azure Container Apps** | Runs your Docker container without you managing servers or Kubernetes | Hosts the Claims API (chat, RAG, tools endpoints) and the ingestion job |
| **Azure AI Foundry / Azure OpenAI** | Azure's home for AI models; you create *deployments* of models and call them over HTTPS | Chat model for answers, embedding model for vectors |
| **Claude via Microsoft Foundry** (option) | Anthropic's Claude models offered through Microsoft Foundry (availability, regions and billing terms hedged: check current docs) | A second provider for hard reasoning or as a fallback, behind the same `IChatClient` |
| **Azure AI Search** or **Azure SQL vectors** | A vector store: finds the policy chunks most similar to a question | The "retrieval" in RAG |
| **Blob Storage** | Cheap file storage | Original policy PDFs and uploaded hospital bills |
| **Key Vault** | Secure store for secrets and certificates | Any remaining secrets (for example a third-party API key); ideally almost empty thanks to managed identity |
| **Application Insights** | Logs, traces and metrics | Token usage, latency, errors, which tools ran |

**Analogy:** the API is the shop counter, the model deployments are specialist staff in a back room, the vector store is the filing cabinet of policies, Blob Storage is the warehouse, Key Vault is the safe and App Insights is the CCTV plus the accounts book.

**Picking a vector store.** If you already run Azure SQL for `TechNotesDb`, SQL vectors (`VECTOR(n)` + `VECTOR_DISTANCE`, see "Vector Databases") keep the bill and the moving parts small. Azure AI Search adds hybrid keyword+vector search, semantic ranking and built-in indexers, at the cost of another always-on service. Both work with `Microsoft.Extensions.VectorData` connectors (check current package names).

## 2. Azure AI Foundry Concepts

Azure AI Foundry is the portal and set of resources for working with models. The vocabulary is the confusing part, so here it is plainly (names hedged, Microsoft has reorganised these more than once):

| Term | Plain meaning |
| --- | --- |
| **Foundry resource / Azure AI services resource** | The Azure resource that owns an endpoint, quota and model deployments. Older guides call it an "Azure OpenAI resource" (kind `OpenAI`); newer ones use an AI services / Foundry resource (kind `AIServices`) that covers more models. |
| **Hub** (older model) | A parent resource that shared settings (networking, storage, Key Vault) across several projects |
| **Project** | A workspace for one app or team: deployments, evaluations, agents, connections. Newer Foundry projects sit directly under the Foundry resource |
| **Model catalog** | The list of models you can deploy: OpenAI, Microsoft Phi, Meta Llama, Mistral, Claude (via Microsoft Foundry) and others |
| **Model deployment** | A named instance of a specific model + version with a quota. Your code calls the **deployment name**, not the model name |
| **Connection** | A stored link from a project to another resource (for example Azure AI Search) |

**Deployment types (hedged; check current names and availability):**

| Type | What it means | When to use |
| --- | --- | --- |
| **Standard** (regional) | Pay per token; processing stays in the chosen region | Data residency needs |
| **Global Standard** | Pay per token; Azure may route the request to any region with capacity | Highest default quota, best availability, when residency rules allow |
| **Data Zone Standard** | Routed within a geography (for example EU) | Middle ground for residency |
| **Provisioned (PTU)** | You reserve throughput capacity per hour/month | Steady, high, predictable load; predictable latency |
| **Batch** | Submit a file of requests; results within a window (for example 24 hours) at a discount | Bulk re-embedding, nightly summaries |

For claims data containing PHI, talk to your compliance team about which processing locations are allowed **before** you pick Global.

## 3. Deploying a Model with the CLI and Bicep

### Azure CLI (quick, good for learning)

```bash
# Illustrative: resource kinds, model names, versions and SKU names change.
# List what is available in a region first:
#   az cognitiveservices account list-models -g rg-claims-dev -n ai-claims-dev -o table

az group create -n rg-claims-dev -l <region>

az cognitiveservices account create \
  -g rg-claims-dev -n ai-claims-dev \
  --kind AIServices --sku S0 --location <region-with-the-model> \
  --custom-domain ai-claims-dev

# Chat model deployment (model is e.g. an OpenAI GPT mini model; check current models)
az cognitiveservices account deployment create \
  -g rg-claims-dev -n ai-claims-dev \
  --deployment-name claims-chat \
  --model-name <chat-model-name> --model-version "<version>" --model-format OpenAI \
  --sku-name GlobalStandard --sku-capacity 50

# Embedding model deployment
az cognitiveservices account deployment create \
  -g rg-claims-dev -n ai-claims-dev \
  --deployment-name claims-embed \
  --model-name <embedding-model-name> --model-version "<version>" --model-format OpenAI \
  --sku-name Standard --sku-capacity 50
```

`--sku-capacity` is in units of 1,000 tokens per minute for standard deployments at the time of writing (so `50` ≈ 50K TPM); verify this for your deployment type.

### Bicep (repeatable, what you use for real)

Infrastructure as code means the same template creates dev, test and prod identically. See "Infrastructure as Code with Bicep" in the Azure section for the basics.

```bicep
// ai.bicep (illustrative; check current API versions and property names)
param location string = resourceGroup().location
param name string
param chatModel string        // e.g. an OpenAI chat model name; check current models
param chatModelVersion string
param chatCapacity int = 50
param apiPrincipalId string   // managed identity of the Container App

resource ai 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: name
  location: location
  kind: 'AIServices'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: name
    disableLocalAuth: true            // no API keys: Entra ID only
    publicNetworkAccess: 'Disabled'   // reach it through a private endpoint
  }
}

resource chat 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {
  parent: ai
  name: 'claims-chat'
  sku: { name: 'GlobalStandard', capacity: chatCapacity }
  properties: {
    model: { format: 'OpenAI', name: chatModel, version: chatModelVersion }
  }
}

// Cognitive Services OpenAI User (built-in role). Look up the current role definition ID.
var openAiUserRoleId = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'

resource apiCanCallModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(ai.id, apiPrincipalId, openAiUserRoleId)
  scope: ai
  properties: {
    principalId: apiPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', openAiUserRoleId)
  }
}

output endpoint string = ai.properties.endpoint
```

Two settings deserve attention: `disableLocalAuth: true` turns off API keys completely, and `publicNetworkAccess: 'Disabled'` means only private network traffic gets in. Both are covered next.

## 4. Keyless Auth: Managed Identity and DefaultAzureCredential

An **API key** is a long password; anyone who copies it can spend your money. A **managed identity** is an identity Azure gives your app automatically, with no password you ever see (see "Managed Identities & Azure RBAC"). You then grant that identity a **role** on the AI resource.

**Which role?** For calling deployed models (data plane), the usual built-in role is **Cognitive Services OpenAI User** (hedged: newer Foundry resources may also use roles such as "Azure AI User"; check current docs). Do **not** give the API "Contributor": that lets it create and delete deployments.

| Who | Role (hedged) | Allows |
| --- | --- | --- |
| Claims API managed identity | Cognitive Services OpenAI User | Call chat and embedding deployments |
| Ingestion job identity | Cognitive Services OpenAI User + Storage Blob Data Reader + Search Index Data Contributor | Embed and index policy PDFs |
| Developers (dev subscription) | Cognitive Services OpenAI User (or Contributor in dev only) | Run the app locally with `az login` |
| CI/CD pipeline identity | Contributor on the resource group | Deploy infrastructure |

**The C# side does not change between laptop and Azure.** `DefaultAzureCredential` tries several credential sources in order: environment variables, managed identity, Visual Studio, Azure CLI and others. Locally it finds your `az login`; in Container Apps it finds the managed identity.

```bash
dotnet add package Azure.AI.OpenAI
dotnet add package Azure.Identity
dotnet add package Microsoft.Extensions.AI.OpenAI
```

```csharp
// Program.cs
using Azure.AI.OpenAI;
using Azure.Identity;
using Microsoft.Extensions.AI;

var builder = WebApplication.CreateBuilder(args);

// In Azure, set AZURE_CLIENT_ID if you use a user-assigned identity.
var credential = new DefaultAzureCredential();

builder.Services.AddSingleton(_ => new AzureOpenAIClient(
    new Uri(builder.Configuration["AI:Endpoint"]!), credential));

builder.Services.AddChatClient(sp =>
        sp.GetRequiredService<AzureOpenAIClient>()
          .GetChatClient(builder.Configuration["AI:ChatDeployment"]!)
          .AsIChatClient())
    .UseFunctionInvocation()
    .UseOpenTelemetry()
    .UseLogging();

builder.Services.AddEmbeddingGenerator(sp =>
    sp.GetRequiredService<AzureOpenAIClient>()
      .GetEmbeddingClient(builder.Configuration["AI:EmbeddingDeployment"]!)
      .AsIEmbeddingGenerator());

var app = builder.Build();
app.Run();
```

**Tip:** in production, `DefaultAzureCredential` probing several sources adds startup latency and can pick an unexpected identity. Many teams use `ManagedIdentityCredential` in Azure and `AzureCliCredential` locally, chosen by environment. Check the current Azure.Identity guidance.

**Claude through Microsoft Foundry.** If you add Claude as a second provider, the `Anthropic.Foundry` package targets the Foundry-hosted endpoint (hedged: check its README for the current client type, auth options and whether Entra ID auth is supported). The goal is the same: wrap it as an `IChatClient` so the rest of the app doesn't care which provider answers. If the integration needs an API key, keep it in Key Vault and load it via managed identity, never in `appsettings.json`.

## 5. Private Endpoints and Network Isolation

By default an AI resource has a public endpoint: anyone on the internet can *reach* it (they still need auth). For health data you usually want the model reachable **only from your own virtual network**.

- **Virtual network (VNet):** your private network in Azure.
- **Private endpoint:** a private IP inside your VNet that maps to an Azure service. Traffic never leaves Microsoft's backbone.
- **Private DNS zone:** makes `ai-claims-prod.openai.azure.com` (or the services endpoint) resolve to the private IP inside the VNet.

```mermaid
graph LR
    subgraph VNet["Claims VNet"]
        CA["Container Apps environment"]
        PE1["Private endpoint: AI"]
        PE2["Private endpoint: Search"]
        PE3["Private endpoint: SQL, Blob, Key Vault"]
    end
    CA --> PE1 --> AOAI["AI Foundry resource"]
    CA --> PE2 --> S["AI Search"]
    CA --> PE3
```

**Steps (outline):**

1. Create the Container Apps environment in a VNet (workload profiles environment).
2. Add private endpoints for the AI resource, AI Search, Azure SQL, Blob Storage and Key Vault.
3. Link the matching private DNS zones (for example `privatelink.openai.azure.com`, `privatelink.cognitiveservices.azure.com`; check names) to the VNet.
4. Set `publicNetworkAccess` to `Disabled` on each resource.
5. If AI Search must pull from Blob or call the model itself (integrated vectorisation), configure **shared private links** or trusted-service access for those service-to-service calls.

**Gotcha:** once public access is off, your laptop can't reach prod resources either. That is the point. Use a dev environment with public access (and keyless auth) for local development, or a VPN/jump box for troubleshooting. See "Networking Basics for Developers" in the Azure section.

## 6. Quotas, Tokens per Minute and Handling 429

**Quota** is how much a deployment may process, usually expressed as **tokens per minute (TPM)** and **requests per minute (RPM)**. Exceed it and Azure returns **HTTP 429 Too Many Requests**, often with a `Retry-After` header saying how long to wait.

**Analogy:** a toll road that lets 50,000 cars through per minute. Car 50,001 is told to wait.

Quota is per subscription, per region, per model, and you split it between deployments. A dev deployment eating 200K TPM may leave prod short.

**What to do about 429s, in order:**

1. **Send fewer tokens:** trim prompts, send the top 4 RAG chunks not 20, cap output tokens (see "Cost, Latency & Performance").
2. **Retry with backoff:** the Azure SDK already retries 429s with exponential backoff and honours `Retry-After`. Configure it rather than writing your own loop on top.
3. **Queue non-urgent work:** bill extraction for 500 uploads can go through Service Bus and a worker at a steady rate.
4. **Cache** repeated questions (`UseDistributedCache()`).
5. **Fallback** to another deployment or region (section 8).
6. **Ask for more quota** or buy provisioned throughput.

```csharp
using Azure.AI.OpenAI;
using Azure.Core;
using Azure.Identity;

var options = new AzureOpenAIClientOptions();
// The OpenAI-based client uses System.ClientModel retry settings; property names hedged:
options.RetryPolicy = new System.ClientModel.Primitives.ClientRetryPolicy(maxRetries: 3);
options.NetworkTimeout = TimeSpan.FromSeconds(60);

var client = new AzureOpenAIClient(new Uri(endpoint), new DefaultAzureCredential(), options);
```

When retries are exhausted, return a friendly error to the user instead of a 500:

```csharp
app.MapPost("/api/assistant/chat", async (ChatRequest req, IChatClient chat, CancellationToken ct) =>
{
    try
    {
        var response = await chat.GetResponseAsync(req.ToMessages(), cancellationToken: ct);
        return Results.Ok(new { answer = response.Text });
    }
    catch (System.ClientModel.ClientResultException ex) when (ex.Status == 429)
    {
        return Results.Problem(
            title: "The assistant is busy",
            detail: "Too many requests right now. Please try again in a few seconds.",
            statusCode: StatusCodes.Status429TooManyRequests);
    }
});
```

**Also rate-limit your own users** with ASP.NET Core's rate limiter so one busy officer (or a buggy script) can't consume the whole quota:

```csharp
using System.Threading.RateLimiting;

builder.Services.AddRateLimiter(o =>
{
    o.AddPolicy("ai", ctx => RateLimitPartition.GetTokenBucketLimiter(
        ctx.User.Identity?.Name ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = 20, TokensPerPeriod = 20,
            ReplenishmentPeriod = TimeSpan.FromMinutes(1), QueueLimit = 0
        }));
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
});
// app.UseRateLimiter(); then .RequireRateLimiting("ai") on AI endpoints
```

## 7. Content Filters

Azure OpenAI deployments run a **content filter** (a safety classifier) on prompts and completions by default. It checks categories such as hate, sexual, violence and self-harm at severity levels, and can include prompt-shield (jailbreak / indirect prompt-injection) detection and protected-material checks (feature names hedged).

- When the **prompt** is blocked, you typically get HTTP 400 with an error code like `content_filter`.
- When the **output** is filtered, the response finishes with a finish reason indicating content filtering and may be truncated.

**Claims-specific gotcha:** medical text mentions injuries, surgery, self-harm and violence legitimately ("patient admitted after road accident with fractures"). Default thresholds can occasionally block legitimate claim notes. Options:

1. Test with realistic (masked) claim notes in dev and record what gets blocked.
2. Create a **custom content filter configuration** in Foundry with adjusted thresholds and attach it to the deployment. Lowering filtering below defaults may require an approval process from Microsoft (hedged).
3. Handle the filter error gracefully: "This document could not be processed automatically; please review manually."

```csharp
catch (System.ClientModel.ClientResultException ex)
    when (ex.Status == 400 && ex.Message.Contains("content_filter", StringComparison.OrdinalIgnoreCase))
{
    logger.LogWarning("Content filter blocked request for claim {ClaimId}", claimId);
    return Results.UnprocessableEntity(new { message = "Needs manual review: automatic processing was blocked." });
}
```

Content filters are one layer. Keep your own defences from "AI Safety & Security": input validation, prompt-injection handling for documents, output checks and a human decision.

## 8. Multiple Regions and Fallback Deployments

A single deployment is a single point of failure: regional outages, quota exhaustion, or a model version retirement can all take it down.

**Patterns:**

| Pattern | How | Trade-off |
| --- | --- | --- |
| Global Standard deployment | Azure routes across regions for you | Easiest; check residency rules |
| Primary + secondary deployment | Same model in two regions; code falls back on 429/5xx | You manage two quotas |
| API Management in front | APIM load-balances across backends, handles retries, tracks tokens per consumer (AI gateway features, hedged) | One more component; great for many apps |
| Different model as fallback | e.g. a smaller model or Claude via Foundry | Answers may differ; evaluate both |

**A small fallback `IChatClient`** using the delegating pattern from Microsoft.Extensions.AI:

```csharp
using System.ClientModel;
using Microsoft.Extensions.AI;

public sealed class FallbackChatClient(IChatClient primary, IChatClient secondary, ILogger<FallbackChatClient> log)
    : DelegatingChatClient(primary)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken ct = default)
    {
        var list = messages.ToList();   // may enumerate twice
        try
        {
            return await base.GetResponseAsync(list, options, ct);
        }
        catch (ClientResultException ex) when (ex.Status is 429 or >= 500)
        {
            log.LogWarning("Primary model failed with {Status}; using secondary", ex.Status);
            return await secondary.GetResponseAsync(list, options, ct);
        }
    }
    // Streaming fallback is harder: you can only switch before the first chunk is sent.
}
```

Register it so the rest of the app just asks for `IChatClient`. Record which deployment answered in telemetry, and include **both** models in your evaluation runs (see "Evaluating AI Apps"), because a fallback that produces worse answers is a silent quality drop.

**Model retirement:** model versions are retired on published dates. Track them, set deployments to auto-upgrade only if your evals tolerate it, and re-run evals before switching versions.

## 9. Environment Configuration per Stage

Each stage (dev, test, prod) gets its own AI resource, deployments and quotas. Configuration tells the app which to use; **no secrets** live in config.

`appsettings.json` (shared defaults):

```json
{
  "AI": {
    "ChatDeployment": "claims-chat",
    "EmbeddingDeployment": "claims-embed",
    "MaxOutputTokens": 800,
    "RagTopK": 4
  }
}
```

`appsettings.Production.json`:

```json
{
  "AI": {
    "Endpoint": "https://ai-claims-prod.cognitiveservices.azure.com/",
    "FallbackEndpoint": "https://ai-claims-prod-sec.cognitiveservices.azure.com/"
  },
  "Search": { "Endpoint": "https://srch-claims-prod.search.windows.net", "Index": "policies-v3" }
}
```

```csharp
public sealed class AiOptions
{
    public required string Endpoint { get; init; }
    public string? FallbackEndpoint { get; init; }
    public required string ChatDeployment { get; init; }
    public required string EmbeddingDeployment { get; init; }
    public int MaxOutputTokens { get; init; } = 800;
    public int RagTopK { get; init; } = 4;
}

builder.Services.AddOptions<AiOptions>()
    .Bind(builder.Configuration.GetSection("AI"))
    .ValidateDataAnnotations()
    .ValidateOnStart();   // fail fast if Endpoint is missing in an environment
```

| Setting | Dev | Prod |
| --- | --- | --- |
| Network | Public + Entra auth | Private endpoints only |
| Deployment type | Global Standard, small quota | Regional/Data Zone or PTU per compliance |
| Content filter | Default | Custom config, tested |
| Data | Synthetic / masked claims | Real claims, minimised before sending |
| Logging of prompts | Allowed with synthetic data | Off or redacted (PHI) |
| Prompts and system messages | Versioned in repo | Same files, same version as tested |

In Container Apps, set environment variables such as `AI__Endpoint` (double underscore = nested key) per revision, or use App Configuration (see "Configuration: App Configuration & Feature Flags"). A **feature flag** for the assistant lets you switch it off instantly without a redeploy.

## 10. CI/CD

Deploying an AI app uses the same pipelines as any container app; see "CI/CD with GitHub Actions & Azure DevOps" and "Azure Developer CLI (azd) & .NET Aspire on Azure" in the Azure section. AI-specific additions:

- **Run evaluations in the pipeline** against the test environment's deployment; fail the build if groundedness or accuracy drops below a threshold (see "Evaluating AI Apps").
- **Version prompts** alongside code so a deployment pins code + prompt + model version together.
- **Re-index** the vector store when the embedding model or chunking changes (build a new index, switch an alias, delete the old one).
- Use **OIDC / workload identity federation** for the pipeline login, not a stored client secret.

```yaml
# Fragment of a GitHub Actions job (illustrative)
- name: Run AI evals against test
  run: dotnet test tests/Claims.Assistant.Evals --filter Category=Eval
  env:
    AI__Endpoint: ${{ vars.TEST_AI_ENDPOINT }}
    AI__ChatDeployment: claims-chat
```

## 11. Cost Controls

AI cost grows with usage in ways that surprise teams. Controls to put in place on day one (prices illustrative; check the pricing page):

- **Budgets and alerts** on the AI resource group in Cost Management (see "Cost Management & Avoiding Surprise Bills").
- **Quota as a hard ceiling:** a deployment's TPM caps how fast it can spend.
- **Per-user rate limits** (section 6) and per-feature token budgets.
- **Smallest model that passes evals;** route only hard questions to the big model.
- **Cap `MaxOutputTokens`;** cache common answers; trim RAG context.
- **Batch deployment** for bulk work (re-embedding, nightly summaries).
- **Watch always-on services:** AI Search tiers and PTU bill even when idle. Scale dev down or delete it at night.
- **Dashboard tokens by feature and user** from OpenTelemetry metrics (see "Observability for AI Apps").

## 12. Practice

1. **Easy: draw your stages.** Write a table of dev/test/prod listing the AI resource name, deployments, deployment type and network setting for each.
   *Hints:* follow the naming pattern `ai-claims-<stage>`. *Solution sketch:* three rows; prod uses private endpoints and a residency-friendly deployment type; dev uses public + Entra auth.
2. **Easy: keyless locally.** Run the Claims API locally against the dev deployment with no key in config.
   *Hints:* `az login`, assign yourself Cognitive Services OpenAI User, use `DefaultAzureCredential`. *Solution sketch:* the call succeeds; a 401/403 means the role is missing or still propagating (can take minutes).
3. **Medium: Bicep for two deployments.** Extend `ai.bicep` with an embedding deployment and output both deployment names.
   *Hints:* deployments on the same resource may need `dependsOn` to create one at a time. *Solution sketch:* second `deployments` resource with `dependsOn: [chat]`.
4. **Medium: friendly 429.** Simulate a 429 with a fake `IChatClient` that throws, and check that the endpoint returns a ProblemDetails with status 429.
   *Hints:* `WebApplicationFactory` + replace `IChatClient` in DI. *Solution sketch:* test asserts status code and title "The assistant is busy".
5. **Hard: fallback with telemetry.** Implement `FallbackChatClient`, add an `Activity` tag `ai.deployment.used`, and verify in App Insights that fallbacks appear.
   *Hints:* `Activity.Current?.SetTag(...)`. *Solution sketch:* tag set in both branches; KQL query on `dependencies` filtered by the tag.
6. **Hard: private-only prod.** Write the list of private endpoints and DNS zones prod needs, and explain how AI Search reaches Blob Storage for indexing.
   *Hints:* shared private links. *Solution sketch:* five endpoints (AI, Search, SQL, Blob, Key Vault), matching DNS zones, shared private link from Search to Blob and to the AI resource if using integrated vectorisation.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Code calls a **deployment name**, not a model name; each stage has its own resource and deployments.
- Turn off API keys (`disableLocalAuth`) and use **managed identity + `DefaultAzureCredential`** with a least-privilege data-plane role (e.g. Cognitive Services OpenAI User, hedged).
- For PHI, use **private endpoints** and pick a deployment type whose processing location satisfies compliance.
- Quota is **TPM/RPM**; exceeding it gives **429**. Trim tokens, let the SDK retry, queue bulk work, cache, fall back, then ask for more quota.
- **Content filters** can block legitimate medical text; test with masked real-world notes and handle the error gracefully.
- Plan for **fallback** (Global deployment, second region, APIM, or another provider via `IChatClient`) and evaluate the fallback model too.
- Track **model retirement** dates; re-run evals before upgrading.
- Budgets, per-user rate limits, small models and output caps keep cost in check.

**Cheat sheet**

```text
az cognitiveservices account create -g RG -n NAME --kind AIServices --sku S0 -l REGION --custom-domain NAME
az cognitiveservices account deployment create -g RG -n NAME --deployment-name claims-chat \
   --model-name <model> --model-version <ver> --model-format OpenAI --sku-name GlobalStandard --sku-capacity 50
az role assignment create --assignee-object-id <mi-id> --assignee-principal-type ServicePrincipal \
   --role "Cognitive Services OpenAI User" --scope <ai-resource-id>

Bicep: disableLocalAuth: true, publicNetworkAccess: 'Disabled'
C#:    new AzureOpenAIClient(new Uri(endpoint), new DefaultAzureCredential())
         .GetChatClient("claims-chat").AsIChatClient()
Config: AI__Endpoint, AI__ChatDeployment, AI__EmbeddingDeployment (env vars in Container Apps)
429:   SDK retry + Retry-After, rate limiter per user, queue, cache, fallback
Filter: HTTP 400 content_filter (prompt) / finish reason content_filter (output)
```

**Checklist**

- [ ] Separate AI resource, deployments and quota per stage
- [ ] API keys disabled; managed identity with the least-privilege role
- [ ] Private endpoints + DNS zones in prod; public access disabled
- [ ] Deployment type agreed with compliance (data residency)
- [ ] 429 handling: SDK retries, friendly error, per-user rate limiting
- [ ] Content filter tested with realistic masked claim text; custom config if needed
- [ ] Fallback deployment or provider, included in evals
- [ ] Budgets and alerts; token dashboards per feature
- [ ] Evals run in CI/CD before each release; prompts versioned
- [ ] Feature flag to switch the assistant off instantly

**Interview questions (short answers)**

1. **What is a model deployment in Azure AI Foundry?** A named instance of a specific model and version with its own quota; your code calls the deployment name.
2. **Standard vs Global Standard vs Provisioned?** Regional pay-per-token, pay-per-token routed across regions for capacity, and reserved throughput billed by time (names hedged).
3. **How do you call Azure OpenAI without API keys?** Managed identity + `DefaultAzureCredential`, with a data-plane role such as Cognitive Services OpenAI User, and local auth disabled.
4. **Why not give the app Contributor?** It allows managing the resource (deleting deployments); calling models only needs a data-plane user role.
5. **What is TPM?** Tokens per minute: the throughput quota of a deployment.
6. **What causes a 429 and how do you handle it?** Exceeding TPM/RPM; reduce tokens, retry with backoff honouring Retry-After, queue, cache, fall back, request more quota.
7. **What is a private endpoint?** A private IP in your VNet for an Azure service so traffic stays private; combine with private DNS and disabled public access.
8. **Why might content filters block legitimate claims text?** Medical notes mention injuries or self-harm; test with realistic data and use a custom filter configuration if approved.
9. **How do you add regional resilience?** Global deployments, a secondary deployment with code or APIM fallback, or a second provider behind `IChatClient`.
10. **What changes between dev and prod?** Endpoint, network isolation, deployment type, quotas, filter config, logging of prompts and data used.
11. **How do you deploy AI infrastructure repeatably?** Bicep (or Terraform) templates per stage, run from CI/CD with OIDC login.
12. **What AI-specific step goes in CI/CD?** Automated evaluations against a test deployment with pass thresholds.
13. **How do you keep AI costs under control?** Budgets/alerts, quota ceilings, per-user limits, smaller models, output caps, caching, batch for bulk work.
14. **What happens when a model version is retired?** The deployment must move to a newer version; plan upgrades and re-run evals first.
