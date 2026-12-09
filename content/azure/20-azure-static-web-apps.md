# Azure Static Web Apps

Azure Static Web Apps (SWA) hosts single-page apps and static sites on a global network with free TLS, preview environments per pull request, built-in auth and an optional integrated API. This page deploys the Angular or React **Claims Portal** as `swa-claims-portal`, configures routing and security headers, connects it to the Claims API, and compares SWA with other ways of hosting a SPA on Azure.

## 1. What Static Web Apps Offers

A SPA build is just files (`index.html`, JS bundles, CSS, assets). It does not need a web server running .NET; it needs fast, cheap, global file serving plus a few routing rules. SWA gives you that and more:

| Feature | What you get |
| --- | --- |
| Global static hosting | Files served from distributed points of presence close to users |
| Free managed TLS | HTTPS for the default `*.azurestaticapps.net` host and custom domains |
| CI/CD built in | Creating the resource can generate a GitHub Actions (or Azure DevOps) workflow |
| Preview (staging) environments | Every pull request gets its own URL; deleted when the PR closes |
| Integrated API | Managed Azure Functions in an `/api` folder, or link an existing backend |
| Built-in authentication | Login with Entra ID or GitHub; role-based route protection |
| Routing config | `staticwebapp.config.json` for SPA fallback, redirects, headers, auth rules |
| Same-origin API | Frontend and `/api` share one host name, so **no CORS** needed |

**When to use it:** SPAs (Angular, React, Vue, Blazor WebAssembly), static site generators, documentation sites. **When not to:** server-rendered apps needing a long-running server (use App Service or Container Apps), or when you need fine control over the CDN layer (Front Door + Storage).

## 2. Plans (Hedged)

| | Free | Standard |
| --- | --- | --- |
| Purpose | Hobby, personal, dev | Production |
| Custom domains | A small number | More |
| Preview environments | Limited number | More |
| SLA | None | Yes |
| Bring your own Functions / linked backends | No (managed Functions only) | Yes |
| Custom auth providers (custom OIDC / your own Entra app registration) | No | Yes |
| Private endpoint | No | Yes |
| Max app size, bandwidth | Lower quotas | Higher quotas |

Exact quotas (domains, environments, app size, bandwidth) and prices change; check the SWA "quotas" and "plans" pages on Microsoft Learn and the pricing calculator. A **Dedicated** plan option has existed in preview for some scenarios; check whether it is current.

## 3. Deploying the Claims Portal via GitHub Actions

### Create the resource

```bash
az staticwebapp create -n swa-claims-portal -g rg-claims-dev \
  --location eastasia \
  --source https://github.com/<org>/claims-portal --branch main \
  --app-location "/" --output-location "dist/claims-portal/browser" \
  --login-with-github --sku Free
```

- SWA is a global service; `--location` only sets where the **metadata and managed Functions** live, and only some regions are offered (`centralindia` may not be one; check `az staticwebapp` docs). Users are served globally either way.
- With `--source` and `--login-with-github`, Azure commits a workflow file to your repo and stores a **deployment token** as a GitHub secret.
- You can also create it without a repo and deploy with the SWA CLI or your own pipeline.

### The generated workflow

```yaml
name: Azure Static Web Apps CI/CD

on:
  push:
    branches: [ main ]
  pull_request:
    types: [ opened, synchronize, reopened, closed ]
    branches: [ main ]

jobs:
  build_and_deploy_job:
    if: github.event_name == 'push' || (github.event_name == 'pull_request' && github.event.action != 'closed')
    runs-on: ubuntu-latest
    name: Build and Deploy Job
    steps:
      - uses: actions/checkout@v4
        with:
          submodules: true
      - name: Build And Deploy
        id: builddeploy
        uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN_SWA_CLAIMS_PORTAL }}
          repo_token: ${{ secrets.GITHUB_TOKEN }}   # used for PR comments with preview URL
          action: "upload"
          app_location: "/"                         # folder with package.json
          api_location: "api"                       # managed Functions folder; "" if none
          output_location: "dist/claims-portal/browser"   # build output, relative to app_location
        env:
          NG_APP_API_BASE: "/api"

  close_pull_request_job:
    if: github.event_name == 'pull_request' && github.event.action == 'closed'
    runs-on: ubuntu-latest
    name: Close Pull Request Job
    steps:
      - name: Close Pull Request
        uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN_SWA_CLAIMS_PORTAL }}
          action: "close"
```

The action uses **Oryx** to detect the framework, run `npm install` and `npm run build`, then uploads the output.

| Setting | Angular (v17+, application builder) | React (Vite) | React (Create React App, legacy) |
| --- | --- | --- | --- |
| `app_location` | `/` | `/` | `/` |
| `output_location` | `dist/<project-name>/browser` | `dist` | `build` |

The wrong `output_location` is the number one cause of "deployment succeeded but site shows the default page". Run `npm run build` locally and check the folder that contains `index.html`.

**Build yourself instead of Oryx:** build in an earlier step and set `skip_app_build: true` with `app_location` pointing at the built folder. Useful when you need a specific Node version, tests, or a monorepo.

**Token vs OIDC:** the deployment token is a long-lived secret; rotate it with `az staticwebapp secrets reset-api-key` if it leaks. Check current docs for OIDC-based deployment options.

## 4. staticwebapp.config.json

Put this file in the app's **output** (for Angular, add it to `assets` in `angular.json` or the `public/` folder; for Vite, `public/`). It controls routing, headers and auth.

```json
{
  "navigationFallback": {
    "rewrite": "/index.html",
    "exclude": ["/assets/*", "/*.{css,js,png,jpg,svg,ico,json,woff2}", "/api/*"]
  },
  "routes": [
    { "route": "/admin/*", "allowedRoles": ["claims-admin"] },
    { "route": "/claims/*", "allowedRoles": ["authenticated"] },
    { "route": "/login", "rewrite": "/.auth/login/aad" },
    { "route": "/logout", "redirect": "/.auth/logout?post_logout_redirect_uri=/" },
    { "route": "/.auth/login/github", "statusCode": 404 },
    { "route": "/old-claims", "redirect": "/claims", "statusCode": 301 },
    {
      "route": "/assets/*",
      "headers": { "Cache-Control": "public, max-age=31536000, immutable" }
    }
  ],
  "responseOverrides": {
    "401": { "redirect": "/login", "statusCode": 302 },
    "403": { "rewrite": "/forbidden.html" },
    "404": { "rewrite": "/index.html" }
  },
  "globalHeaders": {
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://stclaimsdocsdev.blob.core.windows.net; connect-src 'self' https://login.microsoftonline.com https://*.applicationinsights.azure.com; frame-ancestors 'none'; base-uri 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains"
  },
  "mimeTypes": {
    ".json": "application/json"
  }
}
```

**What each part does:**

- **`navigationFallback`**: the key SPA setting. A deep link like `/claims/1002` has no file on disk; without fallback you get a 404. The rewrite serves `index.html` and the Angular/React router takes over. `exclude` stops real files and the API from being rewritten.
- **`routes`**: evaluated in order, first match wins. Can `rewrite` (server-side, URL unchanged), `redirect` (browser goes to a new URL), restrict `allowedRoles`, set `headers`, or block methods.
- **`responseOverrides`**: customise 401/403/404 responses, e.g. send unauthenticated users to login.
- **`globalHeaders`**: security headers on every response. Build the **CSP** carefully: Angular may need `style-src 'unsafe-inline'` for component styles; MSAL needs `connect-src` to `login.microsoftonline.com`; if the API is on another host, add it to `connect-src`. Test in report-only mode first (`Content-Security-Policy-Report-Only`).

See "Content Security Policy & Security Headers" in the Security section for what each header protects against.

## 5. Linking a Backend API

Three options (feature availability per plan changes; check docs):

| Option | How | Plan |
| --- | --- | --- |
| **Managed Functions** | Functions code in `api/`, deployed with the site, served at `/api/*` | Free and Standard |
| **Bring your own Functions** | Link an existing Function App (e.g. `func-claims-dev`) | Standard |
| **Linked backend** | Link App Service, Container App (`ca-claims-api`) or APIM (`apim-claims-dev`) | Standard |

With a linked backend, requests to `https://<swa-host>/api/*` are proxied to the backend. Benefits: same origin (no CORS), and SWA forwards the authenticated user's info to the backend.

```bash
CA_ID=$(az containerapp show -n ca-claims-api -g rg-claims-dev --query id -o tsv)
az staticwebapp backends link -n swa-claims-portal -g rg-claims-dev \
  --backend-resource-id $CA_ID --backend-region centralindia
```

**Important:** a linked backend only maps the `/api` prefix. The Claims API's routes must start with `/api` (`/api/claims/1002`), which is the convention in the Web API section.

Managed Functions are convenient for small BFF-style endpoints but have limits (HTTP triggers only, no managed identity in the managed mode as of writing, fixed plan). For the full Claims API, link the real backend or call it directly.

**Calling the API directly (no linking):** the SPA calls `https://apim-claims-dev.azure-api.net/claims/...` or `https://ca-claims-api...` with an Entra access token. This needs CORS on the API/APIM and a CSP `connect-src` entry, but works on the Free plan and keeps the API independent.

## 6. Authentication: Built-in vs MSAL

### Built-in SWA auth ("Easy Auth")

- Pre-configured providers: Microsoft Entra ID and GitHub (other providers have been retired over time; check docs). Login at `/.auth/login/aad`, logout at `/.auth/logout`, user info at `/.auth/me`.
- Roles: everyone is `anonymous`; logged-in users are `authenticated`. **Custom roles** (`claims-admin`) via invitations (Free/Standard, limited count) or a role-assignment Function (Standard).
- Route protection with `allowedRoles` in `staticwebapp.config.json`, enforced by the platform, not by JS.
- For managed/linked APIs, SWA passes the user as a base64-encoded JSON header `x-ms-client-principal`.

```typescript
// Angular service: who is logged in?
const res = await fetch('/.auth/me');
const { clientPrincipal } = await res.json();
// { identityProvider: "aad", userId: "...", userDetails: "ravi@contoso.com", userRoles: ["anonymous","authenticated"] }
```

```csharp
// Reading the SWA principal in a linked .NET backend (only trust it if the backend is locked to SWA!)
app.MapGet("/api/me", (HttpRequest req) =>
{
    var header = req.Headers["x-ms-client-principal"].FirstOrDefault();
    if (header is null) return Results.Unauthorized();
    var json = Encoding.UTF8.GetString(Convert.FromBase64String(header));
    return Results.Content(json, "application/json");
});
```

To use **your own Entra app registration** (specific tenant, custom claims), configure `auth.identityProviders.azureActiveDirectory` in the config file with client ID/secret from app settings (Standard plan).

### When to use MSAL instead

Use **MSAL (`@azure/msal-angular` / `@azure/msal-react`)** and call the API with bearer tokens when:

- The API is shared by other clients (mobile, partners) and validates Entra JWTs itself (the Claims API does).
- You need scopes/consent for downstream APIs (`api://claims-api/Claims.Read`).
- The API is called via APIM with `validate-jwt`.
- You want auth to work the same on any host (SWA, Storage, App Service, localhost).

Built-in auth is simplest when the SWA and its `/api` are one app with cookie-based sessions. Don't mix the two models casually. See "Microsoft Entra ID for Developers".

## 7. Environment Configuration for API URLs

A SPA is compiled to static files, so **runtime app settings in SWA are only visible to the API (Functions)**, not to browser JS. Options:

| Approach | How | Notes |
| --- | --- | --- |
| Relative `/api` | Frontend always calls `/api/...`; linking decides the backend per environment | Simplest; no per-env build |
| Build-time env vars | Angular `environment.prod.ts` / file replacements; Vite `import.meta.env.VITE_API_BASE` set in the workflow `env:` | One build per environment |
| Runtime config file | Pipeline writes `/config.json` (API URL, client ID); app fetches it on startup (Angular `APP_INITIALIZER` / `provideAppInitializer`) | One build, many environments |

Example `config.json` written by the pipeline per environment (it is public, so no secrets):

```json
{
  "apiBaseUrl": "https://apim-claims-dev.azure-api.net/claims",
  "entraClientId": "00000000-0000-0000-0000-000000000000",
  "entraAuthority": "https://login.microsoftonline.com/<tenant-id>",
  "appInsightsConnectionString": "InstrumentationKey=<placeholder>;IngestionEndpoint=https://<region>.in.applicationinsights.azure.com/"
}
```

**Everything shipped to the browser is public.** Never put client secrets, storage keys or connection strings with secrets in a SPA. Client IDs and App Insights connection strings are not secrets.

App settings for managed Functions:

```bash
az staticwebapp appsettings set -n swa-claims-portal -g rg-claims-dev \
  --setting-names "ClaimsApiBase=https://ca-claims-api.example.azurecontainerapps.io"
```

## 8. Custom Domains

```bash
# Subdomain via CNAME (portal.claims.example.com → default host)
az staticwebapp show -n swa-claims-portal -g rg-claims-dev --query defaultHostname -o tsv
# Create CNAME in your DNS: portal  CNAME  <random-name>.azurestaticapps.net
az staticwebapp hostname set -n swa-claims-portal -g rg-claims-dev --hostname portal.claims.example.com

# Apex domain (claims.example.com) uses TXT validation, then an ALIAS/A record
az staticwebapp hostname set -n swa-claims-portal -g rg-claims-dev \
  --hostname claims.example.com --validation-method dns-txt-token
az staticwebapp hostname show -n swa-claims-portal -g rg-claims-dev --hostname claims.example.com --query validationToken
```

SWA issues and renews the TLS certificate automatically. Apex domains need a DNS provider that supports ALIAS/ANAME or Azure DNS alias records. See "Networking Basics for Developers" for DNS record types.

## 9. Preview Environments per PR

- Every PR to `main` deploys to a URL like `https://<name>-<pr-number>.<region>.azurestaticapps.net`; the bot comments the URL on the PR.
- Closing the PR runs the `close` job and deletes the environment.
- **Preview environments are publicly accessible** by default. Protect them with route `allowedRoles` or password protection (Standard; check docs), and never point them at production data.
- Named environments from branches: add `deployment_environment: staging` in the workflow for a stable `staging` URL.
- Plans cap the number of concurrent preview environments; stale ones can block new deployments. List and delete with `az staticwebapp environment list` / `delete`.

## 10. SWA CLI for Local Development

The SWA CLI emulates the SWA platform locally: routing rules, auth (`/.auth/*` with a mock login page) and the API proxy.

```bash
npm install -g @azure/static-web-apps-cli

# Proxy the Angular dev server and a local API under one origin (localhost:4280)
swa start http://localhost:4200 --api-devserver-url http://localhost:5080

# Or with managed Functions in ./api
swa start http://localhost:4200 --api-location ./api

# Generate swa-cli.config.json interactively, then deploy without GitHub
swa init
swa deploy ./dist/claims-portal/browser --env production --deployment-token <token-from-portal>
```

Open `http://localhost:4280`, not `4200`, to test the config file and auth emulation.

## 11. Comparison: Other Ways to Host a SPA on Azure

| | Static Web Apps | App Service `wwwroot` | Blob static website + Front Door |
| --- | --- | --- | --- |
| How | Managed SPA host | ASP.NET Core serves SPA via `UseStaticFiles` + `MapFallbackToFile("index.html")` | `$web` container + CDN/Front Door |
| Global edge | Built in | No (single region unless fronted) | Yes via Front Door |
| TLS + custom domains | Free, managed | Managed certs available | Front Door managed certs |
| SPA fallback | `navigationFallback` | `MapFallbackToFile` | Front Door rule or error document = `index.html` (returns 404 status) |
| Preview per PR | Built in | Deployment slots (manual) | DIY |
| Auth | Built-in or MSAL | Easy Auth or MSAL | MSAL only |
| API | Managed/linked `/api` | Same app (no CORS) | Separate; CORS needed |
| WAF | Via Front Door in front (Standard) | Via Front Door/App Gateway | Front Door Premium WAF |
| Cost (illustrative) | Free tier or low fixed monthly | Pay for the plan (often already paid for the API) | Storage + Front Door base fee and traffic |
| Best for | Most SPAs | SPA + API deployed as one unit | Large-scale, fine-grained CDN control |

**Recommendation for the Claims Portal:** SWA Standard with a linked backend or MSAL + APIM. Host from App Service when the SPA must be deployed together with the API (one artifact). Choose Storage + Front Door when you already run Front Door for everything else and need its rules engine and WAF.

## 12. Security, Reliability and Cost Notes

- **Security**: CSP and security headers in `globalHeaders`; protect routes with roles; lock preview environments; no secrets in the bundle; if using a linked backend, make sure the backend only accepts traffic from SWA (linking restricts this for some backend types; verify) or validates JWTs.
- **Reliability**: content is served from the global edge; the API is your weakest link, so make it resilient (see "Reliability, Scaling & Disaster Recovery").
- **Cost**: Free plan costs nothing within quotas; Standard is a fixed monthly fee per app plus bandwidth over the included amount (illustrative; check the calculator). Managed Functions usage is included within limits.

## 13. Common Mistakes

- Wrong `output_location`, so the default "Congratulations" page appears.
- Missing `navigationFallback`, so refreshing `/claims/1002` returns 404.
- Fallback without `exclude`, so missing JS files return `index.html` with status 200 and confusing errors.
- Putting `staticwebapp.config.json` in the source root but not in the build output (check that it is copied).
- Expecting SWA app settings to be visible in browser JavaScript.
- Shipping secrets in `environment.ts`.
- Linked backend whose routes don't start with `/api`.
- Leaving preview environments open to the internet with real data.
- A CSP that blocks MSAL login or App Insights telemetry because `connect-src` is incomplete.

## 14. Practice

1. **Deploy the portal.** Create `swa-claims-portal` from your Angular or React repo, fix `output_location` until the real app loads, then open a PR and use the preview URL.
   *Hint:* run `npm run build` locally and look for the folder containing `index.html`.

2. **Deep links.** Navigate to `/claims/1002` and refresh. Add `navigationFallback` with sensible `exclude` patterns and confirm refresh works while `/assets/missing.js` still returns 404.
   *Hint:* `exclude` takes glob patterns; test with the SWA CLI on port 4280 first.

3. **Protect admin routes.** Add `/admin/*` with `allowedRoles: ["claims-admin"]`, invite yourself with that role, and verify a non-admin gets your 403 page.
   *Hint:* Role management → Invite in the portal, or `az staticwebapp users invite`.

4. **Security headers.** Add a CSP in report-only mode, check browser console violations, tighten it, then switch to enforcing mode. Verify headers with `curl -I https://<your-site>`.
   *Hint:* MSAL needs `login.microsoftonline.com` in `connect-src`.

5. **Runtime config.** Replace a hard-coded API URL with `/config.json` loaded at startup; have the workflow write a different file for preview and production environments.
   *Hint:* Write the file into the build output before the deploy step and set `skip_app_build: true`.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- SWA = global static hosting + free TLS + CI/CD + preview environments + optional API + built-in auth.
- `app_location` is the source folder, `output_location` is the build output relative to it.
- `navigationFallback` rewrites unknown routes to `index.html` for SPA routers; exclude assets and `/api/*`.
- `routes` are matched in order; use `allowedRoles` for platform-enforced protection.
- Linked backends (App Service, Container Apps, Functions, APIM) need Standard and are served under `/api`.
- Built-in auth suits a self-contained app; use MSAL when the API validates Entra JWTs and is shared.
- SWA app settings are for the API only; browser config comes from build-time variables or a runtime JSON file.
- Preview environments are public by default.
- Plans, quotas and provider lists change; check Microsoft Learn.

**Cheat sheet**

```bash
az staticwebapp create -n swa-claims-portal -g rg-claims-dev -l eastasia \
  --source https://github.com/<org>/claims-portal --branch main \
  --app-location "/" --output-location "dist/claims-portal/browser" --login-with-github --sku Standard
az staticwebapp show -n swa-claims-portal -g rg-claims-dev --query defaultHostname -o tsv
az staticwebapp hostname set -n swa-claims-portal -g rg-claims-dev --hostname portal.claims.example.com
az staticwebapp backends link -n swa-claims-portal -g rg-claims-dev --backend-resource-id $CA_ID --backend-region centralindia
az staticwebapp appsettings set -n swa-claims-portal -g rg-claims-dev --setting-names "Key=Value"
az staticwebapp environment list -n swa-claims-portal -g rg-claims-dev
az staticwebapp secrets reset-api-key -n swa-claims-portal -g rg-claims-dev
swa start http://localhost:4200 --api-devserver-url http://localhost:5080
swa deploy ./dist/claims-portal/browser --env production --deployment-token <token>
```

```json
{
  "navigationFallback": { "rewrite": "/index.html", "exclude": ["/assets/*", "/api/*"] },
  "routes": [ { "route": "/admin/*", "allowedRoles": ["claims-admin"] } ],
  "responseOverrides": { "401": { "redirect": "/.auth/login/aad", "statusCode": 302 } },
  "globalHeaders": { "Content-Security-Policy": "default-src 'self'", "X-Content-Type-Options": "nosniff" }
}
```

**Checklist**

- [ ] Create a Static Web App and connect it to a GitHub repo
- [ ] Set correct `app_location`, `api_location` and `output_location` for Angular/React
- [ ] Write `staticwebapp.config.json` with fallback, routes, response overrides and security headers
- [ ] Link the Claims API (Container App or APIM) or call it directly with MSAL
- [ ] Choose built-in auth vs MSAL for a given design
- [ ] Configure API URLs per environment without secrets in the bundle
- [ ] Add a custom domain with CNAME or TXT validation
- [ ] Use preview environments safely and run the SWA CLI locally

**Interview questions (short answers)**

1. **What is Azure Static Web Apps?** A managed service for hosting static front ends globally with CI/CD, free TLS, preview environments, built-in auth and an optional API.
2. **What do `app_location` and `output_location` mean?** The folder containing the front-end source (package.json) and the build output folder relative to it that gets deployed.
3. **Why is `navigationFallback` needed?** Client-side routes have no file on the server, so unknown paths must be rewritten to `index.html` for the SPA router.
4. **Rewrite vs redirect?** Rewrite serves different content at the same URL; redirect tells the browser to go to a new URL.
5. **How are routes protected?** `allowedRoles` in `staticwebapp.config.json`, enforced by the platform.
6. **What roles exist by default?** `anonymous` and `authenticated`; custom roles are assigned by invitation or a role function.
7. **How does a linked backend receive the user?** In the `x-ms-client-principal` header as base64 JSON.
8. **Free vs Standard?** Free is for hobby/dev without SLA; Standard adds SLA, linked backends, custom auth, more domains and environments (check current quotas).
9. **Can browser code read SWA app settings?** No, they apply only to the API; use build-time variables or a runtime config file.
10. **When use MSAL instead of built-in auth?** When the API is shared and validates Entra JWTs, or you need scoped access tokens for downstream APIs.
11. **What are preview environments?** Per-PR deployments with their own URLs, deleted when the PR closes; public by default.
12. **How do you run SWA locally?** The SWA CLI (`swa start`) emulates routing, auth and the API proxy on port 4280.
13. **SWA vs Blob static website + Front Door?** SWA is simpler with built-in CI/CD, auth and previews; Storage + Front Door offers finer CDN and WAF control at higher setup effort.
14. **Why no CORS with a linked API?** Frontend and API share the same origin via the `/api` path.
