# Cross-Site Request Forgery (CSRF) & CORS

How CSRF abuses cookies that browsers attach automatically, when a bearer-token API is not exposed to it, and the defences (SameSite cookies, ASP.NET Core antiforgery, the XSRF cookie-to-header pattern). Then CORS: what it really is, how preflight works, how to configure it in ASP.NET Core and the misconfigurations that turn it into a vulnerability. Test only applications you own or are authorised to test.

## 1. How CSRF Works

**Cross-Site Request Forgery**: a malicious site makes the victim's browser send a request to your app. Because the browser attaches the victim's cookies automatically, your app sees an authenticated request it never intended to accept.

Conditions for CSRF:

1. The app authenticates with something the browser sends **automatically** (cookies, HTTP Basic, client certificates, sometimes Windows auth).
2. There is a state-changing action (approve a claim, change an email address).
3. The request has no unpredictable value the attacker can't know or set (an antiforgery token or a custom header).

```mermaid
sequenceDiagram
    participant V as Victim browser
    participant C as Claims Portal (cookie session)
    participant E as evil.example
    V->>C: Log in, receives .Claims.Auth cookie
    V->>E: Visits page while still logged in
    E-->>V: HTML with auto-submitting form to Claims Portal
    V->>C: POST /claims/1007/approve + cookie (sent automatically)
    C-->>V: 200 OK, claim approved as the victim
```

The attacker never sees the response (same-origin policy blocks reading it). CSRF is about **causing a side effect**, not stealing data.

**Vulnerable endpoint (cookie-authenticated MVC app)**

```csharp
[Authorize(Roles = "ClaimsOfficer")]
public class ClaimsController(ClaimsDbContext db) : Controller
{
    [HttpPost("/claims/{id:int}/approve")]
    public async Task<IActionResult> Approve(int id)          // no antiforgery check
    {
        var claim = await db.Claims.FindAsync(id);
        if (claim is null) return NotFound();
        claim.Status = ClaimStatus.Approved;
        await db.SaveChangesAsync();
        return RedirectToAction("Details", new { id });
    }
}
```

A cross-site page could contain a minimal form like this (illustrative only):

```html
<form action="https://portal.claims.example/claims/1007/approve" method="post">
  <button>Click to win</button>
</form>
```

Even worse: a `GET` that changes state (`GET /claims/1007/approve`) can be triggered by an `<img src>`. **Never change state on `GET`.**

## 2. When Bearer-Token APIs Are Not Vulnerable

The Claims API uses JWTs sent in the `Authorization: Bearer ...` header. Browsers never add that header on their own; only your JavaScript does, and a cross-site page can't read your token or make your page's script send it.

| How the API authenticates | CSRF exposure | Notes |
| --- | --- | --- |
| `Authorization: Bearer` set by JS | Not vulnerable to classic CSRF | But the token is readable by any XSS on the page; see "Front-End Security (Angular & React)" |
| Cookie (session or JWT in a cookie) | Vulnerable unless defended | Includes BFF pattern where the SPA's backend holds tokens |
| Cookie **and** bearer accepted | Vulnerable via the cookie path | Make each endpoint accept one scheme |
| HTTP Basic / Windows auth / client certs | Vulnerable (browser resends credentials) | Common in intranet apps |

Watch for the trap: storing the JWT in a cookie "for safety from XSS" makes it a cookie-authenticated API, so you now need CSRF protection.

## 3. SameSite Cookies

`SameSite` tells the browser when to send a cookie on requests initiated by another **site** (registrable domain, e.g. `claims.example`, not exact origin).

| Value | Sent on cross-site requests? | Typical use |
| --- | --- | --- |
| `Strict` | Never; not even on top-level link clicks from another site | Very sensitive apps; users must navigate inside the app after following an external link |
| `Lax` | Only on top-level `GET` navigations (clicking a link) | Good default for session cookies; blocks cross-site `POST` forms, `fetch`, iframes, images |
| `None` | Always (requires `Secure`) | Third-party/embedded scenarios, some SSO flows; needs other CSRF defences |

```csharp
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "__Host-Claims.Auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        o.Cookie.SameSite = SameSiteMode.Strict;   // or Lax
        o.SlidingExpiration = true;
        o.ExpireTimeSpan = TimeSpan.FromMinutes(30);
    });
```

**SameSite is not a complete defence:**

- `Lax` still allows top-level `GET` navigations, so state-changing `GET`s are still exploitable.
- Requests from **same-site** subdomains (e.g. a compromised `blog.claims.example`) are not cross-site.
- Browser defaults and exceptions have varied over time (some browsers briefly allowed `POST` shortly after a cookie was set without an explicit `SameSite`). Set the attribute explicitly and check current browser behaviour.

Use SameSite **plus** antiforgery tokens for cookie-authenticated apps.

## 4. ASP.NET Core Antiforgery Tokens

The antiforgery system issues a token pair: a cookie and a request token (form field or header). The server validates that they match and belong to the current user. An attacker's page can't read the token, so it can't forge the request.

**MVC / Razor Pages**

```csharp
builder.Services.AddControllersWithViews(o =>
{
    // Validate on all unsafe methods (POST, PUT, PATCH, DELETE) globally
    o.Filters.Add(new AutoValidateAntiforgeryTokenAttribute());
});

builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-XSRF-TOKEN";                 // for AJAX calls
    o.Cookie.Name = "__Host-Claims.Antiforgery";
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Strict;
});
```

**Fixed endpoint**

```csharp
[HttpPost("/claims/{id:int}/approve")]
[ValidateAntiForgeryToken]                          // explicit; or rely on the global filter
[Authorize(Policy = "CanApproveClaims")]
public async Task<IActionResult> Approve(int id) { /* ... */ }
```

```html
<!-- The form tag helper adds the hidden __RequestVerificationToken automatically for method="post" -->
<form asp-action="Approve" asp-route-id="@Model.ClaimId" method="post">
    <button type="submit">Approve</button>
</form>
```

Razor Pages validate antiforgery tokens on `POST` handlers by default.

**Minimal APIs (.NET 8+)**

In .NET 8 and later, minimal API endpoints that bind **form data** (`[FromForm]`, `IFormFile`, `IFormCollection`) get antiforgery validation automatically when `app.UseAntiforgery()` is in the pipeline. JSON endpoints are not covered by that automatic behaviour. Check the current Microsoft docs, as the details have shifted between releases.

```csharp
builder.Services.AddAntiforgery();
var app = builder.Build();

app.UseAuthentication();
app.UseAuthorization();
app.UseAntiforgery();

// Cookie-authenticated form endpoint: validated automatically
app.MapPost("/claims/{id:int}/notes", ([FromForm] string note, int id) => Results.Ok());

// Bearer-token API endpoint that accepts files: CSRF not applicable
app.MapPost("/api/claims/{id:int}/documents", UploadDocument)
   .RequireAuthorization()
   .DisableAntiforgery();
```

Only call `.DisableAntiforgery()` when the endpoint is **not** cookie-authenticated.

## 5. The XSRF Cookie-to-Header Pattern (Angular, axios)

For a SPA that uses cookie authentication against its own backend (same site), the common pattern is:

1. Server sets a **readable** (non-HttpOnly) cookie `XSRF-TOKEN` containing the request token.
2. The SPA's HTTP client reads it and sends it back as the `X-XSRF-TOKEN` header.
3. The server validates the header against the antiforgery cookie.

A cross-site attacker can't read cookies for your domain, so it can't set the header.

```csharp
// Issue the readable request token after login / on app load
app.MapGet("/api/antiforgery/token", (IAntiforgery af, HttpContext ctx) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    ctx.Response.Cookies.Append("XSRF-TOKEN", tokens.RequestToken!,
        new CookieOptions { HttpOnly = false, Secure = true, SameSite = SameSiteMode.Strict });
    return Results.NoContent();
}).RequireAuthorization();

// Validate on state-changing JSON endpoints
app.MapPost("/api/claims/{id:int}/approve", async (int id, IAntiforgery af, HttpContext ctx) =>
{
    await af.ValidateRequestAsync(ctx);              // throws AntiforgeryValidationException if invalid
    // ... approve
    return Results.NoContent();
}).RequireAuthorization("CanApproveClaims");
```

**Angular** — `HttpClient` has built-in support (reads `XSRF-TOKEN`, sends `X-XSRF-TOKEN` on mutating requests to **relative** URLs only):

```ts
// app.config.ts
provideHttpClient(
  withXsrfConfiguration({ cookieName: 'XSRF-TOKEN', headerName: 'X-XSRF-TOKEN' })
);
```

**axios** — supports the same cookie/header names; in recent versions it only sends the header to same-origin URLs unless `withXSRFToken` is set. Check your version's docs.

```ts
const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  xsrfCookieName: 'XSRF-TOKEN',
  xsrfHeaderName: 'X-XSRF-TOKEN',
});
```

**Simpler alternative for JSON APIs:** require a custom header (e.g. `X-Requested-With`) or `Content-Type: application/json`. Cross-site forms can't set either, and cross-site `fetch` with them triggers a CORS preflight your server will reject. This works only if your CORS policy is strict; a token is more robust.

## 6. What CORS Is (and Isn't)

The **same-origin policy** stops script on one origin from reading responses from another. **CORS** lets a server relax that for specific origins: "JavaScript from `https://portal.claims.example` may read my responses."

| Myth | Reality |
| --- | --- |
| "CORS protects my API" | CORS is enforced by **browsers**; curl, Postman and server scripts ignore it. Protection comes from authentication and authorization |
| "CORS stops CSRF" | A simple cross-site `POST` form is sent **before** CORS has any say; CORS only controls whether the response can be **read** (and whether preflighted requests are sent) |
| "A CORS error means the request didn't reach the server" | Simple requests do reach the server and run; only the response is hidden |
| "`*` is fine everywhere" | Fine for public, unauthenticated, read-only data; wrong for patient data |

Misconfigured CORS **weakens** security: if your API returns `Access-Control-Allow-Origin: https://evil.example` with `Access-Control-Allow-Credentials: true`, that site can read the victim's claims using their cookies.

## 7. Preflight

A request is "simple" (no preflight) if it uses `GET`/`HEAD`/`POST`, only CORS-safelisted headers, and `Content-Type` of `text/plain`, `multipart/form-data` or `application/x-www-form-urlencoded`. Anything else (JSON body, `Authorization` header, `PUT`/`DELETE`) triggers a preflight.

```http
OPTIONS /api/claims/1007/approve HTTP/1.1
Origin: https://portal.claims.example
Access-Control-Request-Method: POST
Access-Control-Request-Headers: authorization, content-type
```

```http
HTTP/1.1 204 No Content
Access-Control-Allow-Origin: https://portal.claims.example
Access-Control-Allow-Methods: GET, POST, PUT, DELETE
Access-Control-Allow-Headers: authorization, content-type
Access-Control-Max-Age: 600
Vary: Origin
```

If the preflight fails, the browser never sends the real request. `Vary: Origin` matters when responses differ per origin, so caches don't serve one origin's CORS headers to another.

## 8. `AddCors` Named Policies

```csharp
const string Portal = "ClaimsPortal";
var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];

builder.Services.AddCors(o =>
{
    o.AddPolicy(Portal, p => p
        .WithOrigins(origins)                                  // exact origins, no trailing slash
        .WithMethods("GET", "POST", "PUT", "DELETE")
        .WithHeaders("Authorization", "Content-Type", "X-XSRF-TOKEN")
        .WithExposedHeaders("Location", "ETag")
        .SetPreflightMaxAge(TimeSpan.FromMinutes(10)));
    // .AllowCredentials() only if the portal uses cookies against this API
});

var app = builder.Build();
app.UseRouting();
app.UseCors(Portal);
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
```

Keep allowed origins in configuration per environment (`http://localhost:5173` only in Development).

## 9. Common CORS Misconfigurations

**Vulnerable: reflecting any origin with credentials**

```csharp
// BAD: every site on the internet becomes "trusted", with cookies
builder.Services.AddCors(o => o.AddPolicy("Open", p => p
    .SetIsOriginAllowed(_ => true)
    .AllowAnyHeader().AllowAnyMethod()
    .AllowCredentials()));
```

**Fixed**

```csharp
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins("https://portal.claims.example")
    .WithHeaders("Content-Type", "X-XSRF-TOKEN")
    .WithMethods("GET", "POST")
    .AllowCredentials()));
```

| Misconfiguration | Why it's dangerous | Fix |
| --- | --- | --- |
| Reflecting `Origin` back with `Allow-Credentials: true` | Any site can read authenticated responses | Explicit allow-list |
| `Access-Control-Allow-Origin: *` with credentials | Not allowed by the spec; browsers refuse it and ASP.NET Core throws when you combine `AllowAnyOrigin()` and `AllowCredentials()`. Teams then "fix" it by reflecting the origin (above) | Explicit origins |
| Allowing `null` origin | Sandboxed iframes and `file://` pages send `Origin: null`; anyone can produce it | Never allow `null` |
| Overly broad patterns | `EndsWith("claims.example")` matches `evilclaims.example`; regex without anchors matches `claims.example.evil.example` | Exact match; if wildcards are needed use `SetIsOriginAllowedToAllowWildcardSubdomains()` with `https://*.claims.example` and understand that every subdomain is trusted |
| Trusting all subdomains | A takeover or XSS on any subdomain becomes a trusted origin | List the subdomains you actually use |
| Allowing `http://` origins in production | Network attackers can inject script on the HTTP origin | HTTPS only |
| Treating CORS as auth | Non-browser clients ignore it | Authenticate and authorize every request |

## 10. Testing CSRF and CORS in Your Own App

**CSRF**

- Code review: find every state-changing endpoint; confirm it uses `POST`/`PUT`/`DELETE` (never `GET`), and that cookie-authenticated ones validate antiforgery tokens.
- Integration test: a cookie-authenticated `POST` without a token must fail.
- ZAP: the passive scanner flags forms without anti-CSRF tokens on your local app.

```csharp
[Fact]
public async Task Approve_without_antiforgery_token_is_rejected()
{
    var client = await _factory.CreateLoggedInCookieClientAsync("officer@cityCare"); // test helper
    var res = await client.PostAsync("/claims/1007/approve", content: null);
    Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);       // antiforgery failure
}
```

**CORS**

```bash
# Allowed origin: expect Access-Control-Allow-Origin echoing it
curl -si -X OPTIONS https://localhost:5001/api/claims \
  -H "Origin: https://portal.claims.example" \
  -H "Access-Control-Request-Method: GET" | grep -i access-control

# Disallowed origin: expect NO Access-Control-Allow-Origin header
curl -si https://localhost:5001/api/claims -H "Origin: https://evil.example" | grep -i access-control

# null origin: expect no ACAO
curl -si https://localhost:5001/api/claims -H "Origin: null" | grep -i access-control
```

```csharp
[Theory]
[InlineData("https://evil.example")]
[InlineData("null")]
[InlineData("https://portal.claims.example.evil.example")]
public async Task Untrusted_origins_get_no_cors_headers(string origin)
{
    var req = new HttpRequestMessage(HttpMethod.Get, "/api/claims");
    req.Headers.Add("Origin", origin);
    var res = await _client.SendAsync(req);
    Assert.False(res.Headers.Contains("Access-Control-Allow-Origin"));
}
```

**Checklist**

- [ ] No state change on `GET`
- [ ] Cookie-authenticated endpoints validate antiforgery tokens; cookies have `SameSite`, `Secure`, `HttpOnly`
- [ ] `.DisableAntiforgery()` used only on bearer-token endpoints
- [ ] CORS uses exact origins from config; no reflection, no `null`, no `http://` in production
- [ ] `AllowCredentials()` only when cookies are really used cross-origin
- [ ] Tests cover rejected tokens and untrusted origins

## 11. Practice

1. **Spot the vulnerability.**
   ```csharp
   [HttpGet("/claims/{id}/approve")]
   [Authorize(Roles = "ClaimsOfficer")]
   public async Task<IActionResult> Approve(int id) { ... }
   ```
   *Answer:* State change on `GET` in a cookie app: an `<img>` or link on any site triggers it, and `SameSite=Lax` still sends cookies on top-level `GET` navigations. Use `POST` with antiforgery validation.

2. **Is this API vulnerable to CSRF?** The Angular portal stores a JWT in memory and sends it in `Authorization`; the API has no cookie auth. *Answer:* No classic CSRF, because browsers don't attach the header automatically. Focus on XSS and token lifetime instead.

3. **Spot the vulnerability.**
   ```csharp
   p.SetIsOriginAllowed(o => o.Contains("claims.example")).AllowCredentials();
   ```
   *Answer:* `Contains` matches `https://claims.example.evil.example` and `https://notclaims.example`. Use an exact allow-list.

4. **A developer says "we enabled CORS only for our portal, so CSRF is impossible".** Why is that wrong for a cookie-authenticated form endpoint? *Answer:* A cross-site HTML form `POST` is a simple request; it is sent and processed regardless of CORS. CORS only controls reading the response.

5. **The SPA gets "CORS error" on `POST /api/claims` in production but not locally.** Likely causes? *Answer:* The production origin isn't in `Cors:AllowedOrigins` (or has a trailing slash/wrong scheme), `UseCors` is in the wrong place, or the preflight is rejected by auth middleware.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- CSRF exploits credentials the browser sends automatically (cookies, Basic, client certs) to perform state changes; the attacker can't read the response.
- Bearer tokens set by JavaScript are not exposed to classic CSRF; a JWT stored in a cookie is.
- Never change state on `GET`.
- `SameSite=Lax/Strict` greatly reduces CSRF but isn't complete; add antiforgery tokens for cookie apps.
- ASP.NET Core: `AutoValidateAntiforgeryToken` / `[ValidateAntiForgeryToken]`, form tag helpers, `UseAntiforgery()` for minimal APIs (form binding validated automatically in .NET 8+).
- Angular `HttpClient` and axios implement the `XSRF-TOKEN` cookie to `X-XSRF-TOKEN` header pattern.
- CORS relaxes the same-origin policy; it is enforced by browsers and is not access control.
- Never reflect arbitrary origins with credentials, never allow `null`, use exact origin matching.

**Cheat sheet**

```text
CSRF needs: auto-sent credential + state-changing request + no unpredictable token
Defences:   POST/PUT/DELETE only for changes
            Cookie: HttpOnly; Secure; SameSite=Lax|Strict; __Host- prefix
            Antiforgery: AddAntiforgery + AutoValidateAntiforgeryToken / UseAntiforgery
            SPA: XSRF-TOKEN cookie (readable) -> X-XSRF-TOKEN header -> IAntiforgery.ValidateRequestAsync
            Bearer-only API: .DisableAntiforgery() is fine

CORS:       AddCors(o => o.AddPolicy("ClaimsPortal", p => p.WithOrigins("https://portal.claims.example")
                .WithMethods(...).WithHeaders(...)));   app.UseCors("ClaimsPortal");
Preflight:  OPTIONS + Origin + Access-Control-Request-Method/Headers
Never:      SetIsOriginAllowed(_ => true) + AllowCredentials(); allow "null"; EndsWith/Contains matching
Test:       curl -H "Origin: https://evil.example" -> no ACAO; POST without token -> 400
```

**Checklist**

- [ ] Draw the CSRF sequence for a cookie-authenticated app
- [ ] Explain why bearer-token APIs aren't vulnerable to classic CSRF
- [ ] Configure cookies with `SameSite`, `Secure`, `HttpOnly`
- [ ] Add global antiforgery validation in MVC and `UseAntiforgery()` for minimal APIs
- [ ] Implement the XSRF cookie-to-header pattern for Angular or axios
- [ ] Explain the same-origin policy, CORS and preflight
- [ ] Configure a named CORS policy from configuration
- [ ] Recognise reflected-origin, `null` origin and broad-pattern misconfigurations
- [ ] Write tests for missing CSRF tokens and untrusted origins

**Interview questions (short answers)**

1. **What is CSRF?** An attack where another site makes the victim's browser send an authenticated request (using auto-attached cookies) that performs an action the user didn't intend.
2. **Can CSRF read data?** No; the same-origin policy hides the response. It causes side effects.
3. **Why aren't bearer-token APIs vulnerable to CSRF?** Browsers don't attach the `Authorization` header automatically; only your own script can.
4. **What does `SameSite=Lax` do?** Sends the cookie on same-site requests and cross-site top-level `GET` navigations only, blocking cross-site `POST`s, iframes and subresource requests.
5. **Is SameSite enough?** Not on its own: state-changing `GET`s, same-site subdomains and browser differences remain. Combine with tokens.
6. **How do ASP.NET Core antiforgery tokens work?** A cookie token and a request token (form field or header) are issued together and validated as a matching pair for the user.
7. **What changed for minimal APIs in .NET 8?** Endpoints binding form data are validated automatically when `UseAntiforgery()` is used; `.DisableAntiforgery()` opts out.
8. **Explain the XSRF-TOKEN pattern.** The server sets a readable cookie; the SPA copies it into an `X-XSRF-TOKEN` header; cross-site pages can't read the cookie to forge the header.
9. **What is CORS?** A browser mechanism letting a server allow specific other origins to read its responses.
10. **Does CORS prevent CSRF?** No; simple cross-site requests are sent anyway. CORS only controls reading responses and whether preflighted requests are sent.
11. **What triggers a preflight?** Non-simple methods, non-safelisted headers (e.g. `Authorization`) or content types like `application/json`.
12. **Why can't you combine `*` with credentials?** The spec forbids it; browsers reject the response because it would let any site make credentialed reads.
13. **Why is allowing the `null` origin dangerous?** Any attacker can produce `Origin: null` from a sandboxed iframe or local file.
14. **What's wrong with `origin.EndsWith("claims.example")`?** It matches attacker domains like `evilclaims.example`; use exact matching.
15. **How do you test CORS?** Send requests with allowed, disallowed and `null` `Origin` headers and assert which responses carry `Access-Control-Allow-Origin`.
