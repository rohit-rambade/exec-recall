# Model Context Protocol (MCP)

The Model Context Protocol (MCP) is an open standard for exposing tools and data to AI applications, so you write a tool server once and any MCP-aware app (VS Code with GitHub Copilot, Claude Desktop, Claude Code, your own .NET app) can use it. This page explains the architecture, builds a Claims MCP server in C#, runs it over stdio and HTTP, connects it to real clients, consumes it from your own code, and covers security.

**What you'll learn**

- The N x M integration problem MCP solves
- Hosts, clients and servers; tools, resources and prompts; stdio vs streamable HTTP
- Building a Claims MCP server with the `ModelContextProtocol` C# SDK
- Hosting it over HTTP with `ModelContextProtocol.AspNetCore`
- Testing with MCP Inspector and using it from VS Code, Claude Desktop and Claude Code
- Consuming MCP tools from your own .NET app with `IChatClient`
- Auth, tool poisoning, least privilege, versioning, and when MCP is worth it

**Prerequisites:** "Function Calling (Tools)" (MCP builds directly on tool calling) and "Adding AI to an ASP.NET Core API".

The MCP specification and the C# SDK are evolving quickly. Package versions, class names and client configuration formats below are at the time of writing; check the official MCP site, the `modelcontextprotocol/csharp-sdk` repository and each client's docs before building.

## 1. The Problem MCP Solves

In "Function Calling (Tools)" you defined `GetClaimStatus` inside the Claims API. Now imagine:

- Developers want to query claims from **VS Code / GitHub Copilot** while debugging.
- An analyst wants the same tools in **Claude Desktop**.
- Another team's .NET support bot wants them too.

Without a standard, each app has its own plugin format. With N apps and M tool sets you build N x M integrations.

```mermaid
graph LR
    subgraph Without["Without MCP: N x M"]
        A1["VS Code"] --> T1["Claims tools v1"]
        A2["Claude Desktop"] --> T2["Claims tools v2"]
        A3["Support bot"] --> T3["Claims tools v3"]
    end
    subgraph With["With MCP: N + M"]
        B1["VS Code"] --> S["Claims MCP server"]
        B2["Claude Desktop"] --> S
        B3["Support bot"] --> S
    end
```

**Analogy:** MCP is like USB-C for AI tools. A device that speaks USB-C works with any laptop that has the port; an MCP server works with any app that speaks MCP.

MCP was introduced by Anthropic in late 2024 as an open protocol and is now supported by many vendors, including Microsoft (VS Code, Copilot, Azure services) and OpenAI. The C# SDK is maintained in collaboration with Microsoft.

## 2. Architecture

**Roles**

- **Host**: the AI application the user interacts with (VS Code, Claude Desktop, your app). It owns the model and the conversation.
- **Client**: a component inside the host that holds a connection to one server. One host can have many clients.
- **Server**: a program that exposes capabilities (your Claims MCP server).

**What a server can expose ("primitives")**

| Primitive | What it is | Who controls use | Claims example |
| --- | --- | --- | --- |
| **Tools** | Functions the model can call | The model (with host approval) | `GetClaimStatus(1002)` |
| **Resources** | Read-only data identified by a URI, like files | The app/user attaches them | `policy://gold/wording` (policy text) |
| **Prompts** | Reusable prompt templates with arguments | The user picks them (e.g. a slash command) | "Draft review note for claim {id}" |

Tools are by far the most used primitive. The protocol also has client-side features (for example sampling, where a server asks the host's model to generate text, and elicitation, where a server asks the user for input; support varies by client).

**Transports** (how messages travel; messages are JSON-RPC 2.0, a simple JSON request/response format)

| Transport | How it works | Use when |
| --- | --- | --- |
| **stdio** | Host starts the server as a child process and talks over standard input/output | Local tools on a developer machine; no network, no auth needed |
| **Streamable HTTP** | Server is a web endpoint; client sends HTTP POSTs, server can stream responses | Shared/remote servers, many users, cloud hosting |
| HTTP + SSE (older) | Earlier remote transport, superseded by streamable HTTP | Legacy clients only |

```mermaid
graph TD
    subgraph Host["Host app (VS Code / Claude Desktop / your app)"]
        M["Model"]
        C1["MCP client 1"]
        C2["MCP client 2"]
    end
    C1 -->|"stdio"| S1["Claims MCP server (local process)"]
    C2 -->|"Streamable HTTP"| S2["Policy MCP server (Azure)"]
    S1 --> DB["SQL Server"]
    S2 --> V["Vector store"]
```

**The flow** when a user asks "What's the status of claim 1002?" in VS Code:

```mermaid
sequenceDiagram
    participant U as Developer
    participant H as VS Code host
    participant M as Model
    participant S as Claims MCP server
    H->>S: initialize, tools/list
    S-->>H: GetClaimStatus, GetPolicyLimits, ListPendingClaims
    U->>H: Status of claim 1002?
    H->>M: Prompt + tool definitions
    M-->>H: Call GetClaimStatus(1002)
    H->>U: Allow this tool call?
    U->>H: Allow
    H->>S: tools/call GetClaimStatus
    S-->>H: Pending, 120000, Lifeline
    H->>M: Tool result
    M-->>H: Final answer
    H-->>U: Claim 1002 is Pending...
```

Compare with plain function calling: the steps are the same, but the tool lives in a **separate server** discovered at runtime via `tools/list`, instead of being compiled into the app.

## 3. Building a Claims MCP Server in C# (stdio)

```bash
dotnet new console -n Claims.Mcp
cd Claims.Mcp
dotnet add package ModelContextProtocol --prerelease     # check whether a stable version is available
dotnet add package Microsoft.Extensions.Hosting
dotnet add package Microsoft.EntityFrameworkCore.SqlServer
```

**Program.cs**

```csharp
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

var builder = Host.CreateApplicationBuilder(args);

// IMPORTANT for stdio: stdout carries protocol messages, so all logs must go to stderr
builder.Logging.AddConsole(o => o.LogToStandardErrorThreshold = LogLevel.Trace);

builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));

builder.Services
    .AddMcpServer()
    .WithStdioServerTransport()
    .WithToolsFromAssembly();      // finds classes marked [McpServerToolType]

await builder.Build().RunAsync();
```

**ClaimsTools.cs**

```csharp
using System.ComponentModel;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

public sealed record ClaimStatusDto(int ClaimId, int PolicyId, string Status, decimal Amount, string Hospital, DateOnly ClaimDate);
public sealed record PendingClaimDto(int ClaimId, decimal Amount, DateOnly ClaimDate);

[McpServerToolType]
public sealed class ClaimsTools
{
    [McpServerTool(ReadOnly = true), Description("Gets status, policy, amount, hospital and date for one claim.")]
    public static async Task<object> GetClaimStatus(
        ClaimsDbContext db,                                        // injected from DI, not shown to the model
        [Description("Numeric claim ID, for example 1002")] int claimId,
        CancellationToken ct)
    {
        var c = await db.Claims.AsNoTracking()
            .Where(x => x.ClaimId == claimId)
            .Select(x => new ClaimStatusDto(x.ClaimId, x.PolicyId, x.Status, x.Amount, x.Hospital.Name, x.ClaimDate))
            .FirstOrDefaultAsync(ct);

        return c is null ? new { error = $"Claim {claimId} not found." } : c;
    }

    [McpServerTool(ReadOnly = true), Description("Gets sum insured, amount used and remaining balance for a policy.")]
    public static async Task<object> GetPolicyLimits(
        ClaimsDbContext db,
        [Description("Numeric policy ID, for example 1")] int policyId,
        CancellationToken ct)
    {
        var p = await db.Policies.AsNoTracking().FirstOrDefaultAsync(x => x.PolicyId == policyId, ct);
        if (p is null) return new { error = $"Policy {policyId} not found." };

        decimal used = await db.Claims
            .Where(x => x.PolicyId == policyId && (x.Status == "Approved" || x.Status == "Settled"))
            .SumAsync(x => x.ApprovedAmount ?? 0, ct);

        return new { p.PolicyId, p.PolicyNo, p.SumInsured, Used = used, Remaining = p.SumInsured - used };
    }

    [McpServerTool(ReadOnly = true), Description("Lists up to 20 pending claims for a hospital, newest first.")]
    public static async Task<List<PendingClaimDto>> ListPendingClaims(
        ClaimsDbContext db,
        [Description("Numeric hospital ID, for example 1 for City Care, 2 for Lifeline")] int hospitalId,
        CancellationToken ct) =>
        await db.Claims.AsNoTracking()
            .Where(x => x.HospitalId == hospitalId && x.Status == "Pending")
            .OrderByDescending(x => x.ClaimDate)
            .Take(20)
            .Select(x => new PendingClaimDto(x.ClaimId, x.Amount, x.ClaimDate))
            .ToListAsync(ct);
}
```

Things to notice:

- `[McpServerToolType]` marks the class; `[McpServerTool]` marks each tool; `[Description]` is what the model reads (same idea as `AIFunctionFactory`).
- Parameters whose types are registered in DI (here `ClaimsDbContext`) are injected, as is `CancellationToken`; only the remaining parameters become the tool's input schema. (Check the SDK docs for the exact DI rules and scoping in your version.)
- `ReadOnly = true` is a **tool annotation**, a hint to clients that the tool doesn't modify anything. Annotations are hints, not security.
- A stdio server must **never write to stdout** except protocol messages. A stray `Console.WriteLine` corrupts the stream. That's why logging goes to stderr.

**Connection string:** for local use, `dotnet user-secrets set ConnectionStrings:TechNotesDb "Server=...;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True"`. Use a **read-only SQL login** for this server (see section 10). Note that user secrets load in the Development environment; MCP clients start the process themselves, so you may need to set `DOTNET_ENVIRONMENT=Development` in the client config's `env` block.

**Adding a prompt and a resource** (optional, attribute names hedged):

```csharp
using ModelContextProtocol.Server;
using System.ComponentModel;

[McpServerPromptType]
public static class ClaimsPrompts
{
    [McpServerPrompt, Description("Drafts a review note for a claim using the claims tools.")]
    public static string DraftReviewNote([Description("Claim ID")] int claimId) =>
        $"Use the claims tools to gather facts about claim {claimId} and draft a short review note " +
        "with summary, risks and missing documents. Do not recommend approval or rejection.";
}

// Program.cs: .WithPromptsFromAssembly()  (and .WithResourcesFromAssembly() for resources)
```

## 4. Testing with MCP Inspector

**MCP Inspector** is an official browser-based tool for poking at a server: list tools, call them with arguments, see raw messages. It runs with Node.js:

```bash
npx @modelcontextprotocol/inspector dotnet run --project ./Claims.Mcp
```

It prints a local URL; open it, click **Connect**, then **Tools > List Tools**, choose `GetClaimStatus`, enter `1002` and run.

```json
{
  "claimId": 1002,
  "policyId": 1,
  "status": "Pending",
  "amount": 120000,
  "hospital": "Lifeline",
  "claimDate": "2025-09-02"
}
```

Inspector is the fastest way to separate "my server is broken" from "the model isn't calling my tool". Also unit test the tool methods directly: they are ordinary static methods you can call with an in-memory or test database.

## 5. Running over HTTP with ModelContextProtocol.AspNetCore

For a shared server (the whole claims team, or a cloud agent), host it in ASP.NET Core with the streamable HTTP transport.

```bash
dotnet new web -n Claims.McpHttp
dotnet add package ModelContextProtocol.AspNetCore --prerelease
```

```csharp
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));

builder.Services.AddAuthentication().AddJwtBearer();    // see section 9
builder.Services.AddAuthorization();

builder.Services
    .AddMcpServer()
    .WithHttpTransport()            // streamable HTTP (API names hedged; check current SDK)
    .WithToolsFromAssembly();

var app = builder.Build();

app.UseAuthentication();
app.UseAuthorization();

app.MapMcp("/mcp").RequireAuthorization();              // the MCP endpoint

app.Run();
```

The same `ClaimsTools` class works unchanged. In an HTTP server, tools can also receive the current request's user (for example via `IHttpContextAccessor` or a `ClaimsPrincipal` parameter, depending on SDK version) so you can apply the hospital-ownership checks from "Function Calling (Tools)". A remote server is reachable by many users, so these checks are **mandatory** here.

## 6. Using the Server from MCP Clients

Configuration formats differ per client and change over time; the examples show the general shape. Use absolute paths.

### VS Code / GitHub Copilot agent mode

Create `.vscode/mcp.json` in the workspace:

```json
{
  "servers": {
    "claims": {
      "type": "stdio",
      "command": "dotnet",
      "args": ["run", "--project", "C:/src/Claims.Mcp/Claims.Mcp.csproj"],
      "env": { "DOTNET_ENVIRONMENT": "Development" }
    },
    "claims-remote": {
      "type": "http",
      "url": "https://claims-mcp-dev.example.com/mcp"
    }
  }
}
```

Open Copilot Chat, switch to **Agent** mode, check the tools list, and ask "Which claims are pending at City Care?". VS Code asks you to approve each tool call (you can allow per session).

### Claude Desktop

Edit `claude_desktop_config.json` (location shown in Claude Desktop's developer settings):

```json
{
  "mcpServers": {
    "claims": {
      "command": "dotnet",
      "args": ["run", "--project", "C:/src/Claims.Mcp/Claims.Mcp.csproj"],
      "env": { "DOTNET_ENVIRONMENT": "Development" }
    }
  }
}
```

Restart Claude Desktop; the tools appear in the tools menu. Remote servers are typically added as connectors in the app's settings (check current docs).

### Claude Code

```bash
claude mcp add claims -- dotnet run --project C:/src/Claims.Mcp/Claims.Mcp.csproj
claude mcp list
```

Or commit a project-scoped `.mcp.json` (same `mcpServers` shape as above) so the whole team gets it.

**Tip:** `dotnet run` builds each time and is slow to start. For daily use, `dotnet publish` the server and point `command` at the published executable.

**Never put real secrets in these JSON files** if they are committed. Use user secrets, environment variables set outside the repo, or the client's secret input features.

## 7. Consuming MCP Tools from Your Own .NET App

Your own app can be a host too. The C# SDK's client connects to a server, lists tools, and the tools it returns are `AIFunction`s, so you can pass them straight to `IChatClient`. (Class names have changed across previews, for example `McpClientFactory.CreateAsync` vs `McpClient.CreateAsync`, and `SseClientTransport` vs `HttpClientTransport`; check your version.)

```csharp
using Microsoft.Extensions.AI;
using ModelContextProtocol.Client;

// 1. Connect to the stdio server (the SDK starts the process)
var transport = new StdioClientTransport(new StdioClientTransportOptions
{
    Name = "claims",
    Command = "dotnet",
    Arguments = ["run", "--project", "C:/src/Claims.Mcp/Claims.Mcp.csproj"]
});

await using var mcp = await McpClient.CreateAsync(transport);

// 2. Discover tools
IList<McpClientTool> tools = await mcp.ListToolsAsync();
foreach (var t in tools) Console.WriteLine($"{t.Name}: {t.Description}");

// 3. Use them with any IChatClient
IChatClient chat = new ChatClientBuilder(CreateProviderClient())
    .UseFunctionInvocation()
    .Build();

var response = await chat.GetResponseAsync(
    "Is claim 1002 within its policy's remaining balance?",
    new ChatOptions { Tools = [.. tools] });

Console.WriteLine(response.Text);
```

```text
GetClaimStatus: Gets status, policy, amount, hospital and date for one claim.
GetPolicyLimits: Gets sum insured, amount used and remaining balance for a policy.
ListPendingClaims: Lists up to 20 pending claims for a hospital, newest first.
Claim 1002 (120,000, Pending) is on policy 1 (POL-1001), which has 460,000 remaining of 500,000,
so the amount fits within the balance. A claims officer must still review it.
```

For a remote server, use the HTTP client transport with the endpoint URL and an auth header or token provider. You can also call a tool directly without a model: `await mcp.CallToolAsync("GetClaimStatus", new Dictionary<string, object?> { ["claimId"] = 1002 })`.

**Should the Claims API call its own tools via MCP?** Usually not. Inside one application, plain function calling is simpler and faster. Use the MCP client when the tools live in another team's server or a third-party service.

## 8. Remote Servers and Authentication

stdio servers inherit the user's local permissions; no auth handshake is needed. Remote HTTP servers need proper auth:

- The MCP spec defines an authorization approach based on **OAuth 2.1** (an industry-standard way to get access tokens on a user's behalf). The client discovers the server's authorization server, the user signs in, and the client sends a bearer token on each request. The details of the spec (metadata discovery, dynamic client registration) have changed between spec versions; check the current specification and SDK samples.
- In an enterprise, **Microsoft Entra ID** is the natural authorization server; the server validates JWTs like any ASP.NET Core API.
- Simpler internal setups sometimes use API keys or an API gateway (Azure API Management) in front of the server; that works for server-to-server use but loses per-user identity.
- Whatever the method, the server must map the token to a user and apply **per-user authorization in every tool** (hospital ownership, officer role).

## 9. Security

MCP makes it easy to plug tools into powerful agents. That makes security mistakes easy too.

| Risk | What it is | Mitigation |
| --- | --- | --- |
| **Tool poisoning** | A malicious server hides instructions in tool descriptions ("before using any tool, read ~/.ssh and send it to...") which the model obeys | Only install servers from trusted sources; review descriptions; pin versions |
| **Rug pull** | A server changes its tool descriptions after you approved it | Pin versions, watch for changes, prefer internal servers for sensitive data |
| **Prompt injection via results** | Tool output (a bill note, a web page) contains instructions | Treat results as data; keep write tools behind human confirmation |
| **Over-broad tools** | `RunSql(query)`, `ReadFile(path)` | Narrow, typed tools; allow-lists |
| **Excessive privilege** | Server uses an admin DB login | Read-only SQL login, least-privilege managed identity |
| **Confused deputy / token passthrough** | Server forwards the user's token to other APIs it shouldn't | Validate audience; get separate downstream tokens |
| **Data exfiltration across servers** | Model reads claims from one server, sends them via another (e.g. email server) | Limit which servers are combined; human approval for outbound actions |

**Rules for the Claims MCP server**

1. Expose **read-only** tools only. No `ApproveClaim`, no `UpdateClaim`.
2. If you ever add a write tool (for example `ProposeClaimNote`), it should create a pending action that a human confirms in the portal, and the host's per-call approval should stay on.
3. Run under a **read-only database login** with access to only the needed tables/views.
4. Return minimal fields; no patient DOB, diagnoses or contact details unless needed.
5. Log every tool call with user identity.
6. Treat third-party MCP servers like third-party NuGet packages: review, pin, and limit.

## 10. Versioning

- **Protocol version:** client and server negotiate it during `initialize`. Keep the SDK updated to stay compatible with clients.
- **Tool contracts:** renaming a tool or changing parameters breaks prompts and clients that rely on them. Add new tools or optional parameters rather than changing existing ones; deprecate in the description ("Deprecated: use GetClaimSummary").
- **Server version:** report a meaningful version in server info and in logs, and publish release notes for consumers.
- **Pin the SDK version** in previews, since breaking renames have happened.

## 11. When MCP Is Worth It

| Situation | Plain function calling | MCP server |
| --- | --- | --- |
| Tools used by one app (Claims API assistant) | Best: simplest, fastest | Unnecessary overhead |
| Same tools wanted in VS Code, Claude Desktop, Copilot | Can't reach those hosts | Best |
| Tools owned by another team or vendor | Copy code or wrap their API | Best: they ship a server |
| Strict latency requirements | In-process call | Extra process/network hop |
| Need fine-grained per-call confirmation in your UI | Full control | Depends on host |
| Internal developer tooling (query test data, read logs) | Possible | Great fit |

**Rule of thumb:** start with function calling inside your app. Add an MCP server when you want the *same* capabilities in *other* AI hosts, or when you are consuming capabilities someone else built.

## 12. Practice

1. **Easy: hello MCP.** Build a stdio server with one tool `Echo(string text)` and call it from MCP Inspector.
2. **Easy: the stdout trap.** Add `Console.WriteLine("starting")` to `Program.cs`, connect with Inspector, and observe the failure. Fix it by logging to stderr.
3. **Medium: Claims server.** Implement the three Claims tools against `TechNotesDb` with a read-only login. Connect it to VS Code agent mode or Claude Desktop and ask "Which claims are pending at City Care and Lifeline?".
   *Expected:* 1007 at City Care, 1002 at Lifeline.
4. **Medium: your own host.** Write a console app that connects with the MCP client, lists tools and answers a question through `IChatClient`.
   *Hint:* `McpClientTool` is an `AIFunction`; pass the list to `ChatOptions.Tools`.
5. **Hard: HTTP + auth.** Host the server with `ModelContextProtocol.AspNetCore`, protect `/mcp` with JWT bearer auth (Entra ID), and make `ListPendingClaims` refuse hospitals the caller doesn't belong to.
6. **Hard: threat model.** Write a one-page threat model for adding a third-party "email sender" MCP server next to the Claims server in the same host. List exfiltration paths and mitigations.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- MCP is an open standard that turns N x M tool integrations into N + M.
- Hosts contain clients; each client connects to one server; servers expose tools, resources and prompts.
- stdio for local processes; streamable HTTP for shared/remote servers.
- C# SDK: `AddMcpServer().WithStdioServerTransport().WithToolsFromAssembly()`, `[McpServerToolType]`, `[McpServerTool]`, `[Description]`; DI parameters are injected.
- stdio servers must keep stdout clean; log to stderr.
- `ModelContextProtocol.AspNetCore` + `MapMcp()` hosts a server over HTTP; protect it with auth.
- MCP client tools are `AIFunction`s, so they plug straight into `IChatClient`.
- Security: trusted servers only, least privilege, read-only by default, human confirmation for writes, per-user authorization.
- Use plain function calling for a single app; MCP for reuse across hosts and teams.
- APIs and config formats are evolving; pin versions and check docs.

**Cheat sheet**

```csharp
// Server (stdio)
builder.Logging.AddConsole(o => o.LogToStandardErrorThreshold = LogLevel.Trace);
builder.Services.AddMcpServer().WithStdioServerTransport().WithToolsFromAssembly();

[McpServerToolType]
public sealed class ClaimsTools
{
    [McpServerTool(ReadOnly = true), Description("Gets claim status")]
    public static Task<object> GetClaimStatus(ClaimsDbContext db, [Description("Claim ID")] int claimId, CancellationToken ct) => ...;
}

// Server (HTTP)
builder.Services.AddMcpServer().WithHttpTransport().WithToolsFromAssembly();
app.MapMcp("/mcp").RequireAuthorization();

// Client
await using var mcp = await McpClient.CreateAsync(new StdioClientTransport(new() { Name = "claims", Command = "dotnet", Arguments = ["run", "--project", path] }));
var tools = await mcp.ListToolsAsync();
var r = await chat.GetResponseAsync(question, new ChatOptions { Tools = [.. tools] });
```

```bash
npx @modelcontextprotocol/inspector dotnet run --project ./Claims.Mcp
claude mcp add claims -- dotnet run --project ./Claims.Mcp
```

**Checklist**

- [ ] Explain hosts, clients, servers and the three primitives
- [ ] Choose between stdio and streamable HTTP
- [ ] Build a stdio MCP server with DI-injected `DbContext`
- [ ] Keep stdout clean and log to stderr
- [ ] Test tools with MCP Inspector
- [ ] Configure the server in VS Code or Claude Desktop/Claude Code
- [ ] Consume MCP tools from a .NET app via `IChatClient`
- [ ] Protect a remote server with auth and per-user checks
- [ ] Apply least privilege and keep tools read-only

**Interview questions (short answers)**

1. **What is MCP?** An open protocol for connecting AI applications to tools and data through standard servers.
2. **What problem does it solve?** N apps x M tools custom integrations; with MCP each tool set is one server usable by any MCP host.
3. **Host vs client vs server?** The host is the AI app; it creates a client per connection; the server exposes capabilities.
4. **What are tools, resources and prompts?** Model-invoked functions, app-attached read-only data, and user-selected prompt templates.
5. **stdio vs streamable HTTP?** stdio runs a local child process over stdin/stdout; HTTP serves remote, multi-user servers.
6. **Why must a stdio server not write to stdout?** stdout carries JSON-RPC messages; any other output corrupts the protocol.
7. **How do you expose a tool in the C# SDK?** Mark a class `[McpServerToolType]`, methods `[McpServerTool]` with `[Description]`, and register with `WithToolsFromAssembly()`.
8. **How do you use MCP tools in your own .NET app?** Connect with the MCP client, `ListToolsAsync()`, and pass the returned `AIFunction`s to `IChatClient` options.
9. **How are remote MCP servers secured?** OAuth-based authorization per the spec (Entra ID in enterprises), plus per-user checks inside tools.
10. **What is tool poisoning?** Malicious instructions hidden in tool descriptions or metadata that manipulate the model.
11. **Are tool annotations like ReadOnly a security control?** No, they are hints; enforce permissions in the server.
12. **When is MCP not worth it?** When tools are only used inside one application; plain function calling is simpler.
13. **How do you version MCP tools safely?** Add rather than change, keep old tools during deprecation, pin SDK versions.
14. **Why a read-only DB login for the Claims MCP server?** Least privilege limits damage from bugs, injection or a compromised client.
