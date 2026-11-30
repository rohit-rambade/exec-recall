# Building & Deploying

Taking the Claims Portal from `npm run dev` to production: what `vite build` produces, environment-specific and runtime configuration, deploying to Vercel, Netlify, Azure Static Web Apps, ASP.NET Core `wwwroot` or Docker with nginx, production API URLs and CORS, a GitHub Actions pipeline, caching headers, monitoring and a release checklist.

## 1. npm run build and What Vite Produces

```bash
npm run build      # "tsc -b && vite build" in the react-ts template: type-check, then bundle
```

```text
vite v7.x building for production...
✓ 412 modules transformed.
dist/index.html                          0.62 kB │ gzip:  0.38 kB
dist/assets/index-DiwrgTda.css          18.40 kB │ gzip:  4.61 kB
dist/assets/ClaimDetails-BqT9x2Lk.js      6.21 kB │ gzip:  2.48 kB
dist/assets/NewClaimForm-C8vR3mZp.js     71.95 kB │ gzip: 21.30 kB
dist/assets/index-Bn3kQ1sV.js           248.10 kB │ gzip: 79.92 kB
✓ built in 3.12s
```

| Output | What it is |
| --- | --- |
| `dist/index.html` | The only HTML file; references the hashed entry JS/CSS |
| `dist/assets/*-[hash].js` | Bundled, minified JS. The hash changes only when the content changes |
| Extra chunks (`ClaimDetails-...js`) | **Code splitting**: produced by `React.lazy(() => import(...))` or route `lazy` in React Router (see Performance Optimization) |
| `dist/assets/*.css` | Extracted, minified CSS (Tailwind purges unused classes) |
| `public/` files | Copied as-is to `dist/` (favicon, `robots.txt`, `config.json`) |

**What the build does:** transpiles TS/JSX (esbuild/SWC/Rolldown depending on Vite version), bundles and tree-shakes (Rollup, or Rolldown in newer Vite releases), minifies, hashes file names, inlines `import.meta.env.VITE_*` values, and removes dev-only code (`import.meta.env.DEV` branches, React dev warnings).

**Note:** `vite build` does **not** type-check by itself; that is why the template runs `tsc -b` first. Keep it in CI.

**Inspecting bundle size**

```bash
npx vite-bundle-visualizer        # treemap of what is in each chunk
```

Manual chunking for stable vendor caching:

```ts
// vite.config.ts
build: {
  sourcemap: true,                      // upload to Sentry, don't necessarily serve publicly
  rollupOptions: {
    output: {
      manualChunks: { react: ['react', 'react-dom', 'react-router'], redux: ['@reduxjs/toolkit', 'react-redux'] },
    },
  },
},
```

## 2. vite preview

```bash
npm run build && npm run preview     # serves dist/ at http://localhost:4173
```

`vite preview` is a **local check of the production build**, not a production server. Use it to catch issues that dev mode hides: missing env variables, broken lazy chunks, case-sensitive import paths (Linux hosts), and SPA routing on refresh. Playwright tests usually run against it (see Testing React Apps).

## 3. Environment-Specific Builds

Vite loads env files by **mode**:

```text
.env                  # all modes
.env.local            # all modes, git-ignored
.env.development      # npm run dev
.env.production       # npm run build
.env.staging          # vite build --mode staging
```

```bash
# .env.development
VITE_API_URL=https://localhost:7080

# .env.production
VITE_API_URL=https://claims-api.example.com
```

```ts
const apiUrl = import.meta.env.VITE_API_URL;   // replaced with a string literal at build time
```

```json
"scripts": {
  "build": "tsc -b && vite build",
  "build:staging": "tsc -b && vite build --mode staging"
}
```

Type the variables in `src/vite-env.d.ts`:

```ts
interface ImportMetaEnv { readonly VITE_API_URL: string; readonly VITE_SENTRY_DSN?: string; }
interface ImportMeta { readonly env: ImportMetaEnv; }
```

**Rules:** only `VITE_`-prefixed variables are exposed; values are **baked into the JS at build time**; everything in them is public. Never put secrets (API keys with write access, connection strings) in front-end env files.

### Build-time vs runtime config

| | Build-time (`import.meta.env`) | Runtime (`/config.json`) |
| --- | --- | --- |
| When values are set | `vite build` | When the container/site starts or is deployed |
| One artifact for all environments? | No: rebuild per environment | Yes: build once, promote dev → test → prod |
| Speed | No extra request | One small fetch at start-up |
| Fits | Vercel/Netlify per-environment builds | Docker images, Azure slots, "build once, deploy many" pipelines |

**The "config.json at runtime" pattern**

```json
// public/config.json (dev default; replaced per environment at deploy time)
{ "apiUrl": "https://localhost:7080", "sentryDsn": "" }
```

```ts
// src/lib/config.ts
export interface AppConfig { apiUrl: string; sentryDsn?: string; }
let config: AppConfig;

export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch('/config.json', { cache: 'no-store' });
  config = await res.json();
  return config;
}
export const getConfig = () => config;
```

```tsx
// src/main.tsx
loadConfig().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode><Provider store={store}><RouterProvider router={router} /></Provider></StrictMode>,
  );
});
```

The RTK Query base query then reads `getConfig().apiUrl` instead of `import.meta.env.VITE_API_URL`. In Docker, an entrypoint script writes `config.json` from container env vars (section 9). Serve `config.json` with `Cache-Control: no-cache`.

## 4. SPA Routing on Static Hosts

React Router handles `/claims/1002` in the browser, but when the user refreshes, the **host** receives `GET /claims/1002` and has no such file. Every host needs a **fallback rewrite**: unknown paths serve `index.html` (with status 200), while real files under `/assets` are served normally.

```mermaid
flowchart LR
    R["GET /claims/1002"] --> F{"File exists in dist/?"}
    F -- yes --> S["Serve the file"]
    F -- no --> I["Serve index.html (200)"]
    I --> RR["React Router renders ClaimDetails"]
```

Without it you get a 404 on refresh or deep links: the most common SPA deployment bug.

## 5. Deploying to Vercel

1. Push the repo to GitHub, then "Add New Project" in Vercel and import it.
2. Vercel detects Vite: build `npm run build`, output `dist`.
3. Add environment variables per environment (Production, Preview): `VITE_API_URL`.
4. Every push to `main` deploys to production; every PR gets a preview URL.

**SPA rewrite** (`vercel.json` at the repo root):

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }],
  "headers": [
    {
      "source": "/assets/(.*)",
      "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }]
    }
  ]
}
```

Vercel serves existing static files before applying rewrites, so `/assets/*.js` still works. CLI alternative: `npm i -g vercel && vercel --prod`.

## 6. Deploying to Netlify

Build command `npm run build`, publish directory `dist`. Add the SPA fallback as `public/_redirects` (copied to `dist/`):

```text
/*    /index.html   200
```

Or in `netlify.toml`:

```toml
[build]
  command = "npm run build"
  publish = "dist"

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200

[[headers]]
  for = "/assets/*"
  [headers.values]
    Cache-Control = "public, max-age=31536000, immutable"
```

Netlify can also proxy API calls to avoid CORS: `/api/*  https://claims-api.example.com/api/:splat  200`.

## 7. Deploying to Azure Static Web Apps

Azure Static Web Apps (SWA) hosts the static `dist/` on a global CDN with free SSL, PR preview environments and a GitHub Actions workflow it generates for you. It fits teams already running the .NET Claims API on Azure.

**Create:** Azure Portal → Static Web Apps → Create → link the GitHub repo → build preset "React" (or Custom) with app location `/`, output location `dist`. Azure commits a workflow file using `Azure/static-web-apps-deploy@v1` and a deployment token secret.

**`staticwebapp.config.json`** (put it in `public/` so it lands in `dist/`):

```json
{
  "navigationFallback": {
    "rewrite": "/index.html",
    "exclude": ["/assets/*", "/*.{png,jpg,svg,ico,json,txt}"]
  },
  "routes": [
    { "route": "/assets/*", "headers": { "cache-control": "public, max-age=31536000, immutable" } },
    { "route": "/config.json", "headers": { "cache-control": "no-cache" } }
  ],
  "globalHeaders": {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'self'; connect-src 'self' https://claims-api.example.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'"
  },
  "responseOverrides": { "404": { "rewrite": "/index.html" } }
}
```

**Linking the .NET API.** Two options:

| Option | How | Result |
| --- | --- | --- |
| Linked backend ("bring your own API", Standard plan) | SWA → APIs → link an existing App Service / Container App / Functions app | Requests to `/api/*` on the SWA domain are proxied to the .NET API: same origin, **no CORS**, set `VITE_API_URL` to empty/relative |
| Separate domain | Call `https://claims-api.azurewebsites.net` directly | Configure CORS on the API (section 10) |

With a linked backend the RTK Query base URL becomes `''` and requests go to `/api/claims`. Check the current SWA docs for plan requirements and supported backend types, which have changed over time.

## 8. Alternative: Serve the SPA from ASP.NET Core wwwroot

Ship one deployable: the .NET Claims API also serves the React build. Same origin, so no CORS and the API's cookies/auth work naturally.

```bash
npm run build
# copy dist/* into ClaimsApi/wwwroot/ (or set build.outDir to ../ClaimsApi/wwwroot)
```

```csharp
// Program.cs (ClaimsApi)
var app = builder.Build();

app.UseDefaultFiles();          // "/" -> index.html
app.UseStaticFiles();           // serves wwwroot/assets/*

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();           // /api/... routes win first
app.MapFallbackToFile("index.html");   // any other path -> React app (client routing)

app.Run();
```

`MapFallbackToFile` only matches requests that no other endpoint handled and that don't look like files (no extension), so `/api/claims` still hits the controller and `/claims/1002` gets `index.html`. Make sure unknown `/api/*` paths return 404 rather than the HTML fallback (for example, map a `/api/{**rest}` endpoint returning `Results.NotFound()`).

Cache headers for hashed files:

```csharp
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        if (ctx.File.Name != "index.html" && ctx.Context.Request.Path.StartsWithSegments("/assets"))
            ctx.Context.Response.Headers.CacheControl = "public,max-age=31536000,immutable";
    }
});
```

**MSBuild integration:** the ASP.NET Core "React and ASP.NET Core" Visual Studio template (`.esproj` + SPA proxy) can run `npm run build` during `dotnet publish`. Trade-off: front end and API deploy together, which is simple but couples release cycles.

## 9. Docker with nginx

A multi-stage build: Node builds the app, a tiny nginx image serves it.

```dockerfile
# Dockerfile
# ---- build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

# ---- runtime stage ----
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY docker-entrypoint.sh /docker-entrypoint.d/40-write-config.sh
RUN chmod +x /docker-entrypoint.d/40-write-config.sh
EXPOSE 80
```

```nginx
# nginx.conf
server {
  listen 80;
  root /usr/share/nginx/html;
  index index.html;

  gzip on;
  gzip_types text/css application/javascript application/json image/svg+xml;

  # hashed assets: cache for a year
  location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }

  # runtime config and HTML: always revalidate
  location = /config.json { add_header Cache-Control "no-cache"; }
  location = /index.html  { add_header Cache-Control "no-cache"; }

  # SPA fallback
  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

```sh
#!/bin/sh
# docker-entrypoint.sh: write runtime config from env vars (official nginx image runs /docker-entrypoint.d/*.sh)
cat > /usr/share/nginx/html/config.json <<EOF
{ "apiUrl": "${API_URL:-https://localhost:7080}", "sentryDsn": "${SENTRY_DSN:-}" }
EOF
```

```bash
docker build -t claims-portal .
docker run -p 8080:80 -e API_URL=https://claims-api.example.com claims-portal
```

`try_files $uri $uri/ /index.html` is the nginx SPA fallback. Use a `.dockerignore` with `node_modules`, `dist` and `.env*`. The image can run on Azure Container Apps, App Service for Containers, Kubernetes or alongside the API in `docker compose`.

## 10. API URLs and CORS in Production

| Setup | API URL in the SPA | CORS needed? |
| --- | --- | --- |
| SPA on `portal.example.com`, API on `claims-api.example.com` | Absolute URL from env/config | Yes |
| SPA served by ASP.NET Core `wwwroot` | Relative (`/api`) | No |
| SWA linked backend, Netlify/Vercel/nginx reverse proxy for `/api` | Relative (`/api`) | No |

**CORS on the .NET API** (see the Web API section's CORS page):

```csharp
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins("https://portal.example.com", "https://claims-portal.vercel.app")
    .AllowAnyHeader()
    .AllowAnyMethod()));
// .AllowCredentials() only if you send cookies; never combine with AllowAnyOrigin

app.UseCors("ClaimsPortal");   // before UseAuthentication/UseAuthorization
```

- List exact origins (scheme + host + port, no trailing slash). Preview URLs change per PR, so add a pattern carefully (`SetIsOriginAllowed`) or proxy instead.
- CORS errors appear in the browser console only; the API logs a normal request. Check the preflight `OPTIONS` response.
- HTTPS everywhere: a page on HTTPS cannot call an HTTP API (mixed content).

## 11. GitHub Actions CI

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push: { branches: [main] }
  pull_request:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run lint
      - run: npx tsc -b
      - run: npm run test:run -- --coverage
      - run: npm run build
        env:
          VITE_API_URL: ${{ vars.VITE_API_URL }}
      - uses: actions/upload-artifact@v4
        with: { name: dist, path: dist }

  e2e:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - run: npx playwright test
        env:
          E2E_OFFICER_EMAIL: ${{ secrets.E2E_OFFICER_EMAIL }}
          E2E_OFFICER_PASSWORD: ${{ secrets.E2E_OFFICER_PASSWORD }}

  deploy:
    if: github.ref == 'refs/heads/main'
    needs: [build, e2e]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with: { name: dist, path: dist }
      - uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN }}
          action: upload
          app_location: dist
          skip_app_build: true
```

**Pipeline principles:** `npm ci` (exact lockfile), fail fast (lint, types, tests before build), build once and deploy the same artifact, secrets in GitHub Secrets (only test-account credentials and deploy tokens, nothing that ends up in the bundle), and PR previews for review. Vercel and Netlify can instead deploy from their own Git integration, with this workflow acting only as a quality gate.

## 12. Caching Headers for Hashed Assets

| File | Header | Why |
| --- | --- | --- |
| `/assets/*-[hash].js/.css`, fonts, images | `Cache-Control: public, max-age=31536000, immutable` | Content change = new filename, so cache forever |
| `index.html` | `Cache-Control: no-cache` (revalidate every time) | Must pick up new hashed file names after a deploy |
| `config.json`, `service-worker.js` | `no-cache` | Must reflect the current environment/version |

**Stale chunk after deploy:** a user with the old `index.html` open navigates to a lazy route whose old chunk was deleted, and the dynamic import fails. Mitigations: keep the previous deploy's assets for a while (most hosts do), and catch the error to reload once:

```ts
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  window.location.reload();   // fetch the new index.html and chunks
});
```

## 13. Monitoring in Production

**Web Vitals**

```bash
npm install web-vitals
```

```ts
// src/lib/vitals.ts
import { onCLS, onINP, onLCP, type Metric } from 'web-vitals';

function send(metric: Metric) {
  navigator.sendBeacon('/api/telemetry/vitals', JSON.stringify({ name: metric.name, value: metric.value, id: metric.id }));
}
onCLS(send); onINP(send); onLCP(send);
```

Targets (good, 75th percentile): LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1. Vercel Speed Insights, Azure Application Insights (JS SDK) or Google Analytics can collect these for you.

**Error tracking with Sentry**

```ts
// src/main.tsx (before rendering)
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
  release: import.meta.env.VITE_APP_VERSION,
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
});
```

- Wrap routes with `Sentry.ErrorBoundary` or report from your error boundary's `componentDidCatch` / React 19 root `onCaughtError` / `onUncaughtError` options (see Error Handling & Suspense).
- Upload source maps in CI (`@sentry/vite-plugin`) so stack traces show TypeScript lines; don't serve the maps publicly if code is sensitive.
- Scrub personal data (patient names, policy numbers) before sending events.
- A DSN is not a secret (it only allows sending events), so it can live in `VITE_SENTRY_DSN`.

**Application Insights** is the natural choice if the .NET API already uses it: the JS SDK correlates front-end requests with API traces end to end.

## 14. Deployment Checklist

- [ ] `npm run build` passes locally and in CI (lint, `tsc`, tests)
- [ ] Production `VITE_API_URL` or `config.json` points to the deployed API over HTTPS
- [ ] SPA fallback configured; deep link and refresh on `/claims/1002` works
- [ ] CORS allows exactly the portal's origin(s), or the API is proxied same-origin
- [ ] Hashed assets cached for a year; `index.html` and `config.json` set to `no-cache`
- [ ] No secrets in env files, bundle or repo; `npm audit` reviewed
- [ ] Security headers (CSP, `X-Content-Type-Options`, `Referrer-Policy`) set on the host
- [ ] Sentry/App Insights and web vitals reporting enabled; source maps uploaded
- [ ] Login, list, approve/reject and create claim smoke-tested on the deployed URL
- [ ] Rollback path known (previous deployment on Vercel/SWA, previous image tag)

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `vite build` outputs `dist/`: one `index.html` plus content-hashed, minified, code-split assets.
- `vite build` does not type-check; run `tsc -b` too.
- `vite preview` checks the production build locally; it is not a production server.
- `VITE_*` variables are inlined at build time and are public.
- Use runtime `config.json` to build once and deploy the same artifact to many environments.
- Every SPA host needs a fallback to `index.html` for client routes.
- Vercel: `rewrites`; Netlify: `_redirects`; Azure SWA: `navigationFallback`; ASP.NET Core: `MapFallbackToFile`; nginx: `try_files`.
- Same-origin hosting (wwwroot, proxy, SWA linked backend) avoids CORS.
- Cache hashed assets forever; never cache `index.html`.
- Monitor errors (Sentry/App Insights) and Core Web Vitals after release.

**Cheat sheet**

```bash
npm run build                      # tsc -b && vite build -> dist/
npm run preview                    # http://localhost:4173
vite build --mode staging          # uses .env.staging
docker build -t claims-portal . && docker run -p 8080:80 -e API_URL=https://api claims-portal
```

```text
Vercel   vercel.json: { "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
Netlify  public/_redirects: /*  /index.html  200
SWA      staticwebapp.config.json: { "navigationFallback": { "rewrite": "/index.html" } }
ASP.NET  app.MapFallbackToFile("index.html");
nginx    location / { try_files $uri $uri/ /index.html; }
Headers  /assets/*  -> public, max-age=31536000, immutable ; index.html -> no-cache
```

**Checklist**

- [ ] Explain each file in `dist/` and why names are hashed
- [ ] Configure `.env.development` / `.env.production` and type `import.meta.env`
- [ ] Implement the runtime `config.json` pattern
- [ ] Deploy to Vercel or Netlify with an SPA rewrite
- [ ] Deploy to Azure SWA with `navigationFallback` and a linked .NET API
- [ ] Serve the SPA from ASP.NET Core with `MapFallbackToFile`
- [ ] Write a multi-stage Dockerfile and nginx `try_files` config
- [ ] Set up GitHub Actions: install, lint, test, build, deploy
- [ ] Configure Sentry and web vitals reporting

**Interview questions (short answers)**

1. **What does `vite build` produce?** A `dist/` folder with `index.html` and minified, tree-shaken, content-hashed JS/CSS chunks.
2. **Why are asset file names hashed?** So they can be cached forever; any content change produces a new name, busting the cache.
3. **Why does refreshing `/claims/1002` give a 404 on a static host?** The server looks for a file at that path; you need a fallback rewrite to `index.html`.
4. **Are `VITE_` environment variables secret?** No; they are inlined into the public bundle at build time.
5. **Build-time vs runtime configuration?** Build-time values are baked in per build; runtime config (`config.json`) is loaded at start-up so one build serves all environments.
6. **What is `vite preview` for?** Locally serving the production build to verify it; not for production traffic.
7. **How do you avoid CORS in production?** Serve SPA and API from the same origin (wwwroot, reverse proxy, SWA linked backend); otherwise allow the exact origin on the API.
8. **What does `MapFallbackToFile("index.html")` do?** Serves the SPA's `index.html` for any request not matched by an endpoint or static file.
9. **Why a multi-stage Dockerfile?** Build with Node, ship only static files on a small nginx image: smaller and safer.
10. **What caching headers should `index.html` and hashed assets get?** `no-cache` for `index.html`; `max-age=31536000, immutable` for hashed assets.
11. **What does a typical front-end CI pipeline run?** `npm ci`, lint, type-check, unit tests, build, optional E2E, then deploy the built artifact.
12. **Why `npm ci` instead of `npm install` in CI?** It installs exactly from the lockfile, fails on mismatch and is faster and reproducible.
13. **How do you handle a missing lazy chunk after a new deploy?** Keep old assets for a while and reload on `vite:preloadError`.
14. **What are Core Web Vitals?** LCP (loading), INP (responsiveness) and CLS (visual stability).
15. **Why upload source maps to Sentry?** To map minified stack traces back to original TypeScript without serving maps publicly.
