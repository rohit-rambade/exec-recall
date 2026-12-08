# Content Security Policy & Security Headers

How a Content Security Policy (CSP) limits what a page may load and run, how to write one for the Claims Portal SPA, and the other HTTP response headers (HSTS, `nosniff`, Referrer-Policy, Permissions-Policy, cross-origin isolation) you set from ASP.NET Core or Vercel. Test only applications you own or are authorised to test.

## 1. What CSP Is

A **Content Security Policy** is a response header that tells the browser which sources of script, style, images, frames and network connections a page may use. If an attacker manages to inject markup (see "Cross-Site Scripting (XSS)"), a strict CSP stops the injected script from running or from sending data anywhere.

```http
HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

| Point | Detail |
| --- | --- |
| Who enforces it | The **browser**. The server only sends the header |
| What it is | **Defence in depth**. It reduces the impact of XSS; it does not replace output encoding and safe frameworks |
| Where it applies | HTML documents (and workers). A CSP on a JSON API response matters only if that response is ever rendered |
| Delivery | `Content-Security-Policy` header (preferred). A `<meta http-equiv>` tag works for most directives but not `frame-ancestors`, `report-uri`/`report-to` or `sandbox` |
| Multiple policies | If several CSP headers are sent, the content must satisfy **all** of them (they only get stricter) |

```mermaid
graph LR
    S["Server sends HTML + CSP header"] --> B["Browser parses page"]
    B --> C{"Resource allowed by CSP?"}
    C -->|Yes| L["Load / execute"]
    C -->|No| X["Block + console error + optional report"]
```

## 2. Directives

| Directive | Controls | Typical value for the Claims Portal |
| --- | --- | --- |
| `default-src` | Fallback for most `*-src` directives not listed | `'self'` |
| `script-src` | JavaScript (files, inline, `eval`) | `'self'` or `'nonce-...' 'strict-dynamic'` |
| `style-src` | Stylesheets and inline `<style>` / `style=""` | `'self'` (add a nonce/hash if needed) |
| `img-src` | Images, favicons | `'self' data:` (only if you use data URIs) |
| `font-src` | Web fonts | `'self'` |
| `connect-src` | `fetch`, XHR, WebSocket, EventSource | `'self' https://api.claims.example` |
| `frame-src` | What the page may embed in iframes | `'none'` unless you embed something |
| `frame-ancestors` | Who may embed **this** page (clickjacking) | `'none'` |
| `base-uri` | Allowed `<base href>` values | `'none'` or `'self'` |
| `form-action` | Where forms may submit | `'self'` |
| `object-src` | `<object>`, `<embed>` (plugins) | `'none'` |
| `upgrade-insecure-requests` | Rewrites `http://` subresource URLs to `https://` | Present (no value) |

**Source expressions**

| Expression | Meaning |
| --- | --- |
| `'self'` | Same origin as the document (scheme + host + port) |
| `'none'` | Nothing allowed |
| `https://api.claims.example` | That origin |
| `https:` | Any HTTPS origin (too broad for `script-src`) |
| `data:` / `blob:` | Data / blob URLs (avoid in `script-src`) |
| `'unsafe-inline'` | Inline `<script>`, event-handler attributes, `javascript:` URLs |
| `'unsafe-eval'` | `eval`, `new Function`, string `setTimeout` |
| `'nonce-abc123'` | Inline/external scripts carrying `nonce="abc123"` |
| `'sha256-...'` | An inline script whose exact content hashes to this value |
| `'strict-dynamic'` | Trust scripts loaded by already-trusted scripts; ignore host allow-lists |

Why `base-uri` and `object-src` matter: an injected `<base href="https://evil.example/">` changes where every relative script URL resolves, and `<object>`/`<embed>` were historic script-execution routes. Both are cheap to lock down.

## 3. Nonces and Hashes vs `'unsafe-inline'`

`'unsafe-inline'` in `script-src` allows any inline script, including one an attacker injects, which defeats most of the XSS protection CSP offers.

**Vulnerable policy**

```http
Content-Security-Policy: script-src 'self' 'unsafe-inline' 'unsafe-eval' https:
```

Any injected `<script>alert(1)</script>` or `<img src=x onerror=alert(1)>` runs.

**Nonce-based policy (server-rendered pages)**

The server generates a fresh random nonce **per response**, puts it in the header, and adds the same value to each legitimate `<script>` tag. Injected scripts don't know the nonce.

```html
<script nonce="r4nd0mPerRequest==" src="/js/app.js"></script>
<script nonce="r4nd0mPerRequest==">window.appConfig = { apiBase: "/api" };</script>
```

```http
Content-Security-Policy: script-src 'nonce-r4nd0mPerRequest==' 'strict-dynamic'; object-src 'none'; base-uri 'none'
```

**Hash-based policy (static pages)**

A static SPA served from a CDN can't generate a nonce per request. Instead, hash each inline script and list the hash. Changing a single character changes the hash.

```bash
# Hash an inline script's exact contents (between the tags)
echo -n 'window.appConfig = { apiBase: "/api" };' | openssl dgst -sha256 -binary | openssl base64
```

```http
Content-Security-Policy: script-src 'self' 'sha256-BASE64HASH='
```

| Approach | Works for | Pros | Cons |
| --- | --- | --- | --- |
| `'unsafe-inline'` | Anything | Easy | Little XSS protection |
| Nonce | Server-rendered HTML (Razor, SSR) | Strong; simple with `'strict-dynamic'` | Must be unique and unpredictable per response; breaks caching of HTML |
| Hash | Static HTML with few inline scripts | Works on CDNs | Every change needs a new hash |
| External files only (`'self'`) | Built SPAs (Vite/Angular CLI output) | Simplest | Must remove inline scripts and inline event handlers |

**Nonce rules:** at least 128 bits from a CSPRNG, base64-encoded, new for every response, never reused, never derived from user input.

## 4. `strict-dynamic`

Large apps load scripts dynamically (bundlers' chunk loaders, analytics tags). Listing every host is fragile and host allow-lists are often bypassable (a whitelisted CDN may host other content). `'strict-dynamic'` says: "trust scripts with a valid nonce or hash, **and** anything they load programmatically". In browsers that support it, host sources and `'self'` in `script-src` are ignored.

```http
Content-Security-Policy:
  script-src 'nonce-{random}' 'strict-dynamic' https: 'unsafe-inline';
  object-src 'none';
  base-uri 'none'
```

The trailing `https: 'unsafe-inline'` is a **fallback for old browsers only**: browsers that understand nonces ignore `'unsafe-inline'`, and browsers that understand `'strict-dynamic'` ignore `https:`. This is the "strict CSP" pattern recommended in current Google/OWASP guidance; check the current docs because browser support evolves.

## 5. Report-Only Mode and Reporting

Rolling out a strict CSP on an existing app will break things. Start with **report-only**: the browser reports violations but blocks nothing.

```http
Content-Security-Policy-Report-Only: default-src 'self'; script-src 'self'; report-to csp-endpoint
Reporting-Endpoints: csp-endpoint="https://api.claims.example/csp-reports"
```

| Mechanism | Status |
| --- | --- |
| `report-uri https://...` | Older directive, deprecated but still widely supported |
| `report-to <group>` + `Reporting-Endpoints` header | Newer Reporting API |
| Both | Common in practice for compatibility; check current browser support |

A minimal report collector (keep it rate-limited and size-limited; reports are attacker-controllable input):

```csharp
app.MapPost("/csp-reports", async (HttpRequest req, ILogger<Program> log) =>
{
    using var reader = new StreamReader(req.Body);
    var body = await reader.ReadToEndAsync();
    if (body.Length > 10_000) return Results.StatusCode(413);
    log.LogWarning("CSP violation: {Report}", body);      // goes to your log pipeline
    return Results.NoContent();
})
.AllowAnonymous()
.RequireRateLimiting("csp-reports")
.DisableAntiforgery();
```

**Rollout plan:** report-only for a week or two → fix legitimate violations (inline handlers, third-party scripts) → switch to enforcing → keep reporting on so regressions show up.

## 6. A CSP for the Claims SPA Calling the API

The React/Angular Claims Portal is a built SPA at `https://portal.claims.example`, calling `https://api.claims.example`. The build output has only external JS/CSS files.

```http
Content-Security-Policy:
  default-src 'self';
  script-src 'self';
  style-src 'self';
  img-src 'self' data:;
  font-src 'self';
  connect-src 'self' https://api.claims.example https://login.claims.example;
  frame-src 'none';
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'self';
  object-src 'none';
  upgrade-insecure-requests
```

(Header values must be one line; it is wrapped here for reading.)

| Need | Adjustment |
| --- | --- |
| Angular inlines critical CSS or uses component styles | Angular can emit a nonce (`ngCspNonce` / `CSP_NONCE`) when HTML is server-generated; otherwise you may need a hash or, as a last resort, `'unsafe-inline'` in `style-src` only (much lower risk than in `script-src`) |
| OIDC login with a hosted identity provider | Add its origin to `connect-src` (token endpoint) and allow the redirect; `form-action` may need it for form-post flows |
| Telemetry (e.g. Application Insights) | Add the ingestion origin to `connect-src`; load its script from your own origin if possible |
| Vite dev server | Development needs `'unsafe-eval'` / websocket in `connect-src`; keep the dev policy separate from production |

And for the **API itself** (JSON only), keep the tight policy from "API Security Essentials":

```http
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
```

## 7. Adding Headers in ASP.NET Core Middleware

**A small middleware with a per-request nonce (Razor Pages / MVC)**

```csharp
public sealed class SecurityHeadersMiddleware(RequestDelegate next)
{
    public async Task Invoke(HttpContext context)
    {
        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
        context.Items["csp-nonce"] = nonce;                 // Razor reads it for <script nonce="...">

        context.Response.OnStarting(() =>
        {
            var h = context.Response.Headers;
            h.ContentSecurityPolicy =
                $"default-src 'self'; script-src 'nonce-{nonce}' 'strict-dynamic'; " +
                "style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
                "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
            h.XContentTypeOptions = "nosniff";
            h["Referrer-Policy"] = "strict-origin-when-cross-origin";
            h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()";
            h["Cross-Origin-Opener-Policy"] = "same-origin";
            return Task.CompletedTask;
        });

        await next(context);
    }
}

// Program.cs
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);
var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/error");
    app.UseHsts();
}
app.UseHttpsRedirection();
app.UseMiddleware<SecurityHeadersMiddleware>();
```

```html
@* _Layout.cshtml *@
<script nonce="@Context.Items["csp-nonce"]" src="~/js/site.js"></script>
```

`OnStarting` ensures headers are added even when a later component writes the response, and they are also applied to error pages produced by the exception handler.

**NetEscapades.AspNetCore.SecurityHeaders**

The `NetEscapades.AspNetCore.SecurityHeaders` package wraps the same ideas in a fluent API with nonce support and a Razor tag helper. The API shape changes between major versions, so check its README; roughly:

```csharp
// Package: NetEscapades.AspNetCore.SecurityHeaders (API varies by version)
var policies = new HeaderPolicyCollection()
    .AddDefaultSecurityHeaders()
    .AddContentSecurityPolicy(csp =>
    {
        csp.AddDefaultSrc().Self();
        csp.AddScriptSrc().WithNonce().StrictDynamic();
        csp.AddObjectSrc().None();
        csp.AddBaseUri().None();
        csp.AddFrameAncestors().None();
    });

app.UseSecurityHeaders(policies);
```

## 8. Other Security Headers

| Header | Recommended value | What it does |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Browser uses only HTTPS for the host for the max-age |
| `X-Content-Type-Options` | `nosniff` | Stops MIME sniffing (a `.txt` upload can't be run as script; a JSON response can't be treated as HTML) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (or `no-referrer` for very sensitive apps) | Stops full URLs (which may contain claim IDs or tokens) leaking to other sites |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | Disables powerful browser features the app doesn't use, including for embedded frames |
| `Cross-Origin-Opener-Policy` | `same-origin` | Severs `window.opener` links with cross-origin popups; part of cross-origin isolation |
| `Cross-Origin-Embedder-Policy` | `require-corp` (or `credentialless`) | Page may only load cross-origin resources that opt in; needed with COOP for `SharedArrayBuffer` |
| `Cross-Origin-Resource-Policy` | `same-origin` / `same-site` on your API/static files | Stops other sites embedding your resources (e.g. patient document images) via `<img>`/`<script>` |
| `Cache-Control` | `no-store` on sensitive responses | Patient data not stored in browser or shared caches |
| `X-Frame-Options` | `DENY` | **Legacy** clickjacking protection; superseded by `frame-ancestors` |
| `X-XSS-Protection` | `0` (or omit) | **Legacy**; the XSS auditor was removed from modern browsers and could itself introduce bugs |

**HSTS in ASP.NET Core**

```csharp
builder.Services.AddHsts(o =>
{
    o.MaxAge = TimeSpan.FromDays(365);
    o.IncludeSubDomains = true;
    o.Preload = false;          // see caveats below
});

if (!app.Environment.IsDevelopment()) app.UseHsts();   // not sent for localhost
```

**Preload caveats**

- `preload` plus submission to the browsers' HSTS preload list hard-codes "HTTPS only" for your domain **and all subdomains** into browsers.
- Removal from the list is slow (months, tied to browser releases). An internal subdomain still on HTTP becomes unreachable.
- Requires `includeSubDomains` and a long max-age. Only preload after every subdomain has been HTTPS for a while. Check hstspreload.org for current requirements.
- Start with a short `max-age` (e.g. 5 minutes, then a day, then a year) when enabling HSTS for the first time.

**Don't rely on legacy headers.** `X-Frame-Options` is still worth sending for very old browsers alongside `frame-ancestors`, but `frame-ancestors` wins where supported. `X-XSS-Protection` should be `0` or absent: protection comes from encoding and CSP.

## 9. Setting Headers on Vercel for a Static SPA

When the React Claims Portal is deployed as static files on Vercel, there is no ASP.NET Core middleware in front of it. Set headers in `vercel.json`:

```json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.claims.example; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests" },
        { "key": "Strict-Transport-Security", "value": "max-age=31536000; includeSubDomains" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()" },
        { "key": "Cross-Origin-Opener-Policy", "value": "same-origin" },
        { "key": "X-Frame-Options", "value": "DENY" }
      ]
    }
  ],
  "rewrites": [{ "source": "/((?!assets/).*)", "destination": "/index.html" }]
}
```

Notes:

- A static host can't generate per-request nonces, so use `'self'` with no inline scripts, or hashes.
- Netlify (`_headers` file), Azure Static Web Apps (`staticwebapp.config.json` `globalHeaders`), nginx (`add_header ... always`) and CloudFront (response headers policies) have equivalents.
- Check the current Vercel docs for HSTS defaults; some platforms already send it.

## 10. How to Test Your App

| Tool | What to check |
| --- | --- |
| Browser devtools, **Network** tab | Response headers on the HTML document, the API and static files |
| Browser devtools, **Console** | CSP violation messages ("Refused to execute inline script...") |
| securityheaders.com | Grades the headers of a **public** URL you own |
| Google CSP Evaluator | Flags weak CSP expressions (`'unsafe-inline'`, broad hosts, missing `object-src`) |
| ZAP (baseline scan against localhost or your staging) | Passive rules report missing/weak CSP, HSTS, `nosniff`, cookie flags |
| Integration tests | Assert headers so they can't silently disappear |

```bash
# Quick check of your own app
curl -sI https://localhost:5001/ | grep -iE "content-security|strict-transport|x-content-type|referrer|permissions"

# ZAP baseline scan against your local app (Docker); only scan systems you own
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:5000
```

```csharp
[Fact]
public async Task Home_page_sends_strict_csp()
{
    var client = _factory.CreateClient();
    var res = await client.GetAsync("/");

    var csp = res.Headers.GetValues("Content-Security-Policy").Single();
    Assert.Contains("object-src 'none'", csp);
    Assert.Contains("frame-ancestors 'none'", csp);
    Assert.DoesNotContain("'unsafe-inline'", csp.Split("script-src")[1].Split(';')[0]);
    Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
}
```

**Checklist**

- [ ] CSP sent on every HTML response, including error pages
- [ ] No `'unsafe-inline'` / `'unsafe-eval'` in `script-src` in production
- [ ] `object-src 'none'`, `base-uri`, `frame-ancestors`, `form-action` set
- [ ] HSTS on in production with a sensible max-age; preload only deliberately
- [ ] `nosniff`, Referrer-Policy and Permissions-Policy on all responses
- [ ] Headers covered by an automated test

## 11. Practice

1. **Spot the weakness.**
   ```http
   Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net
   ```
   *Answer:* `'unsafe-inline'` allows injected inline scripts; a whole public CDN in `script-src` lets an attacker load any script hosted there; `base-uri` is not set at all (it doesn't fall back to `default-src`), and `object-src` is only `'self'` via the fallback rather than `'none'`. Use `'self'` or nonces + `'strict-dynamic'`, and add `object-src 'none'; base-uri 'self'`.

2. **Why does this nonce not help?**
   ```csharp
   private static readonly string Nonce = Guid.NewGuid().ToString("N");
   ```
   *Answer:* It's static for the lifetime of the app, so an attacker can read it from any page and use it in injected scripts. Generate a new nonce per response with `RandomNumberGenerator`.

3. **The portal works locally but in production every API call fails with "Refused to connect".** *Answer:* `connect-src` doesn't include `https://api.claims.example` (it's a different origin from the portal). Add it.

4. **A team adds `X-XSS-Protection: 1; mode=block` and removes their CSP "because XSS is covered".** What's wrong? *Answer:* The XSS auditor no longer exists in modern browsers; the header does nothing useful. Restore the CSP and keep output encoding.

5. **Write a report-only CSP for the API's Swagger UI page in staging** that blocks nothing but reports inline script use. *Answer:* `Content-Security-Policy-Report-Only: script-src 'self'; report-to csp; object-src 'none'` with a `Reporting-Endpoints: csp="https://.../csp-reports"` header.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- CSP is browser-enforced defence in depth against XSS and data exfiltration; it does not replace encoding and safe templating.
- `'unsafe-inline'` in `script-src` removes most of the value. Use external files, nonces (per response, random) or hashes.
- `'strict-dynamic'` + nonce is the modern "strict CSP"; host allow-lists are fragile.
- Always set `object-src 'none'`, `base-uri`, `frame-ancestors` and `form-action` (`base-uri` and `form-action` don't fall back to `default-src`).
- Roll out with `Content-Security-Policy-Report-Only` and collect reports.
- HSTS: long max-age in production; preload only when every subdomain is HTTPS, because it's hard to undo.
- `nosniff`, Referrer-Policy, Permissions-Policy and COOP/COEP/CORP are cheap wins. `X-Frame-Options` is legacy; `X-XSS-Protection` should be `0` or absent.
- Static hosts (Vercel, Netlify, Static Web Apps) set headers in config files; test them in production too.

**Cheat sheet**

```text
SPA (static, external scripts only):
  default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
  connect-src 'self' https://api.claims.example; object-src 'none'; base-uri 'self';
  form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests

Server-rendered (strict CSP):
  script-src 'nonce-{per-response}' 'strict-dynamic' https: 'unsafe-inline';
  object-src 'none'; base-uri 'none'

JSON API:
  default-src 'none'; frame-ancestors 'none'

Rollout:  Content-Security-Policy-Report-Only + Reporting-Endpoints / report-uri
Other:    Strict-Transport-Security: max-age=31536000; includeSubDomains
          X-Content-Type-Options: nosniff
          Referrer-Policy: strict-origin-when-cross-origin
          Permissions-Policy: camera=(), microphone=(), geolocation=()
          Cross-Origin-Opener-Policy: same-origin
          Cache-Control: no-store (sensitive responses)
          X-Frame-Options: DENY (legacy), X-XSS-Protection: 0 (legacy)
ASP.NET:  app.UseHsts(); Response.OnStarting(...) middleware; NetEscapades.AspNetCore.SecurityHeaders
Test:     devtools Network/Console, curl -I, securityheaders.com, CSP Evaluator, ZAP baseline
```

**Checklist**

- [ ] Explain what CSP protects against and why it's defence in depth
- [ ] Write a CSP for a static SPA that calls a separate API origin
- [ ] Generate a per-response nonce and use it in Razor
- [ ] Explain nonce vs hash vs `'unsafe-inline'` and `'strict-dynamic'`
- [ ] Roll out a policy in report-only mode and collect reports
- [ ] Configure HSTS and explain the preload risks
- [ ] Set `nosniff`, Referrer-Policy, Permissions-Policy and COOP
- [ ] Configure headers on Vercel or another static host
- [ ] Verify headers with devtools, securityheaders.com and a ZAP baseline scan
- [ ] Assert security headers in an integration test

**Interview questions (short answers)**

1. **What is a Content Security Policy?** A response header listing which sources a page may load scripts, styles, images, frames and connections from; the browser blocks everything else.
2. **Does CSP prevent XSS?** It mitigates XSS impact (blocks injected scripts and exfiltration) but the root fix is output encoding and safe APIs; CSP is defence in depth.
3. **Why is `'unsafe-inline'` dangerous in `script-src`?** It allows any inline script or event handler, including injected ones.
4. **Nonce vs hash?** A nonce is a random per-response value added to trusted script tags; a hash allow-lists one exact inline script's content. Nonces suit dynamic pages, hashes suit static ones.
5. **What does `'strict-dynamic'` do?** Trusts scripts loaded by already-trusted (nonce/hash) scripts and ignores host allow-lists in supporting browsers.
6. **How do you roll out CSP safely?** Use `Content-Security-Policy-Report-Only` with a reporting endpoint, fix violations, then enforce.
7. **Which directive prevents clickjacking?** `frame-ancestors` (`'none'` or `'self'`); `X-Frame-Options` is the legacy equivalent.
8. **Why set `base-uri` and `object-src`?** They don't fall back to `default-src` (`base-uri`) or are classic script vectors (`object-src`); lock them down explicitly.
9. **What does HSTS do and what is preload?** Forces browsers to use HTTPS for the host for max-age; preload bakes it into browsers before the first visit, which is hard to undo.
10. **What does `X-Content-Type-Options: nosniff` do?** Prevents the browser guessing content types, so files or JSON can't be executed as script or rendered as HTML.
11. **Why `Referrer-Policy`?** To avoid leaking full URLs (which may contain IDs or tokens) to other sites.
12. **What is `Permissions-Policy`?** A header that disables browser features (camera, geolocation, etc.) for the page and its frames.
13. **Should you send `X-XSS-Protection: 1`?** No. The auditor is gone from modern browsers and caused issues; send `0` or omit.
14. **How do you set headers for a static SPA on Vercel?** In `vercel.json` under `headers` with a `source` pattern.
15. **How do you test security headers?** Devtools, `curl -I`, securityheaders.com, Google CSP Evaluator, a ZAP baseline scan against your own app, and integration tests.
