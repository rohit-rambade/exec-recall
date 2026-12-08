# Building & Deploying

How `ng build` turns the Claims Portal into static files, how to handle per-environment settings, and how to ship the SPA to Vercel, Netlify, Azure Static Web Apps, ASP.NET Core `wwwroot` or a Docker/nginx container, with CI, caching, CORS and monitoring.

## 1. What `ng build` Produces

Since Angular 17 the CLI uses the esbuild-based **application builder** (`@angular/build:application` in v20+, previously `@angular-devkit/build-angular:application`). The `production` configuration is the default for `ng build`.

```bash
ng build                          # production by default
ng build --configuration development
ng build --stats-json             # writes stats.json for bundle analysis
```

```text
Initial chunk files   | Names         |  Raw size | Estimated transfer size
main-4XQ7KJ2N.js      | main          | 312.45 kB |                82.10 kB
styles-5INURTSO.css   | styles        |  98.12 kB |                10.44 kB
polyfills-FFHMD2TL.js | polyfills     |  34.52 kB |                11.28 kB   (absent if zoneless)

Lazy chunk files      | Names         |  Raw size | Estimated transfer size
chunk-BX2GAPVY.js     | claims-routes |  61.30 kB |                14.02 kB
chunk-QMJ3TN6E.js     | dashboard     |  22.80 kB |                 6.91 kB

Application bundle generation complete. [6.512 seconds]
Output location: C:\src\claims-portal-ng\dist\claims-portal-ng
```

```text
dist/claims-portal-ng/
├── 3rdpartylicenses.txt
├── prerendered-routes.json     # only with SSR/prerender
└── browser/                    # <- this is what you deploy for a pure SPA
    ├── index.html
    ├── favicon.ico
    ├── main-4XQ7KJ2N.js
    ├── chunk-BX2GAPVY.js       # one per lazy route / @defer block
    ├── polyfills-FFHMD2TL.js
    ├── styles-5INURTSO.css
    └── media/                  # fonts/images referenced from CSS, hashed
```

What the production configuration does:

| Option | Effect |
| --- | --- |
| `optimization: true` | Minify JS/CSS, tree-shake, inline critical CSS, remove dev-mode checks |
| `outputHashing: "all"` | Content hash in file names (`main-4XQ7KJ2N.js`) so they can be cached forever |
| `sourceMap: false` | No public source maps (enable `hidden` maps for Sentry uploads) |
| `extractLicenses: true` | Writes `3rdpartylicenses.txt` |
| `budgets` | Fails or warns the build when bundles grow too large |

Files in `public/` (Angular 18+; older projects use `src/assets`) are copied to the output root unchanged and **not** hashed.

**Budgets** live in `angular.json`:

```json
"configurations": {
  "production": {
    "budgets": [
      { "type": "initial", "maximumWarning": "500kB", "maximumError": "1MB" },
      { "type": "anyComponentStyle", "maximumWarning": "4kB", "maximumError": "8kB" }
    ],
    "outputHashing": "all"
  }
}
```

If the initial budget is exceeded, the fix is usually lazy loading (Routing & Navigation), `@defer` (Dynamic Components & Deferrable Views) or dropping a heavy dependency, not raising the number. See Performance Optimization for bundle analysis.

**Angular vs React:** `ng build` is the equivalent of `npm run build` with Vite in the React section's Building & Deploying page; both produce hashed static files plus `index.html`. Angular's output sits one folder deeper (`dist/<project>/browser`).

## 2. Environments with `fileReplacements`

New projects (v15+) have no environment files; generate them:

```bash
ng generate environments
```

```ts
// src/environments/environment.ts  (production, used by default)
export const environment = {
  production: true,
  apiUrl: 'https://api.claims.example.com',
};

// src/environments/environment.development.ts
export const environment = {
  production: false,
  apiUrl: 'https://localhost:7080',
};
```

The CLI adds a replacement to the development configuration:

```json
"development": {
  "optimization": false,
  "sourceMap": true,
  "fileReplacements": [
    { "replace": "src/environments/environment.ts",
      "with": "src/environments/environment.development.ts" }
  ]
}
```

Add more configurations (`staging`) the same way and build with `ng build --configuration staging`. Code always imports `environment.ts`; the builder swaps the file at compile time.

**Limitation:** values are baked into the bundle. One build per environment means the artifact you tested in staging is not byte-identical to the one in production. Never put secrets here; everything in the bundle is public.

## 3. Runtime Configuration with `/config.json`

Build once, deploy many: ship a `config.json` that the server (or pipeline) replaces per environment and load it before the app starts.

```json
// public/config.json  (overwritten at deploy time)
{ "apiUrl": "https://localhost:7080", "sentryDsn": "" }
```

```ts
// src/app/core/app-config.ts
import { Injectable, signal } from '@angular/core';

export interface AppConfig { apiUrl: string; sentryDsn: string; }

@Injectable({ providedIn: 'root' })
export class AppConfigService {
  private readonly config = signal<AppConfig | null>(null);

  async load(): Promise<void> {
    const res = await fetch('/config.json', { cache: 'no-store' });  // fetch, not HttpClient: avoids interceptors
    this.config.set(await res.json());
  }

  get apiUrl(): string { return this.config()!.apiUrl; }
}
```

```ts
// src/app/app.config.ts
import { ApplicationConfig, inject, provideAppInitializer } from '@angular/core';
import { AppConfigService } from './core/app-config';

export const appConfig: ApplicationConfig = {
  providers: [
    provideAppInitializer(() => inject(AppConfigService).load()),  // v19+; older: APP_INITIALIZER token
    // ...provideRouter, provideHttpClient, etc.
  ],
};
```

`provideAppInitializer` arrived in v19 and replaces the now-deprecated `APP_INITIALIZER` multi-provider; check the API docs for your version. Bootstrap waits for the returned promise. `ClaimsService` then reads `inject(AppConfigService).apiUrl` instead of `environment.apiUrl`.

| | `fileReplacements` | Runtime `config.json` |
| --- | --- | --- |
| When values are set | Build time | Deploy/start time |
| Builds needed | One per environment | One for all |
| Startup cost | None | One extra request |
| Good for | Feature flags known at build, small teams | Promote the same artifact dev → staging → prod |

**Coming from C#:** `config.json` plays the role of `appsettings.{Environment}.json`, but it is public. Treat it like client-side configuration only.

## 4. Base Href and Deploy URL

`<base href="/">` in `index.html` tells the router and relative asset URLs where the app lives. When hosting under a sub-path:

```bash
ng build --base-href /claims/
```

Or set `"baseHref": "/claims/"` in a configuration. The server must then serve `index.html` for every `/claims/*` route. Symptom of a wrong base href: blank page and 404s for `main-*.js` in the Network tab.

## 5. SPA Fallback: Why Every Host Needs a Rewrite

The router uses the History API (`/claims/1002`). Refreshing that URL asks the server for `/claims/1002`, which does not exist as a file. Every host must **rewrite unknown paths to `/index.html`** (status 200) while still serving real files (`main-*.js`) directly. The alternative `withHashLocation()` (`/#/claims/1002`) avoids the rewrite but gives uglier URLs and breaks SSR; use it only when you cannot configure the server.

## 6. Vercel

```json
// vercel.json (repo root)
{
  "buildCommand": "ng build",
  "outputDirectory": "dist/claims-portal-ng/browser",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }],
  "headers": [
    { "source": "/(.*)\\.(js|css)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] }
  ]
}
```

Vercel detects Angular and serves static files before applying rewrites, so `main-*.js` is not rewritten. Set the output directory explicitly because of the `browser/` subfolder.

## 7. Netlify

Put `_redirects` in `public/` so it is copied to the output root:

```text
# public/_redirects
/*    /index.html   200
```

```toml
# netlify.toml
[build]
  command = "npm run build"
  publish = "dist/claims-portal-ng/browser"
```

## 8. Azure Static Web Apps

```json
// public/staticwebapp.config.json
{
  "navigationFallback": {
    "rewrite": "/index.html",
    "exclude": ["/*.{js,css,ico,png,svg,woff2}", "/media/*", "/config.json"]
  },
  "globalHeaders": {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  },
  "routes": [
    { "route": "/index.html", "headers": { "Cache-Control": "no-cache" } }
  ]
}
```

The Azure portal or `az staticwebapp create` generates a GitHub Actions workflow using `Azure/static-web-apps-deploy@v1` with `app_location: "/"` and `output_location: "dist/claims-portal-ng/browser"`. Static Web Apps can also link the .NET API, which avoids CORS because both share an origin.

## 9. Serving from ASP.NET Core `wwwroot`

For an internal app, one deployment unit is often simplest: the Claims API serves the Angular files.

```json
// angular.json -> build options
"outputPath": { "base": "../ClaimsApi/wwwroot", "browser": "" }
```

`"browser": ""` removes the `browser/` subfolder so `index.html` lands directly in `wwwroot` (v17+ object syntax).

```csharp
// ClaimsApi/Program.cs
var app = builder.Build();

app.UseDefaultFiles();      // / -> index.html
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        var name = ctx.File.Name;
        ctx.Context.Response.Headers.CacheControl = name == "index.html"
            ? "no-cache"
            : "public,max-age=31536000,immutable";
    }
});

app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();                 // /api/... first
app.MapFallbackToFile("index.html");  // everything else -> Angular router

app.Run();
```

Same origin means no CORS and `apiUrl` can be `''` (relative `/api/claims`). For development, keep `ng serve` and use a proxy (`proxy.conf.json`) so `/api` goes to `https://localhost:7080` (see Setup & the Angular CLI).

**Coming from C#:** `MapFallbackToFile` is the server-side equivalent of the SPA rewrite rules above; register it after API endpoints so API 404s stay 404s.

## 10. Docker Multi-Stage Build with nginx

```dockerfile
# Dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npx ng build --configuration production

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/claims-portal-ng/browser /usr/share/nginx/html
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

  location / {
    try_files $uri $uri/ /index.html;           # SPA fallback
  }

  location = /index.html {
    add_header Cache-Control "no-cache";
  }

  location ~* \.(js|css|woff2|png|svg)$ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;                          # missing chunk -> real 404, not index.html
  }
}
```

```bash
docker build -t claims-portal-ng .
docker run -p 8080:80 claims-portal-ng
```

With runtime config, mount or generate `config.json` at container start (for example an entrypoint script that writes it from environment variables), so one image runs in every environment. Add a `.dockerignore` with `node_modules`, `dist`, `.angular`.

## 11. CI with GitHub Actions

```yaml
# .github/workflows/ci.yml
name: ci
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
      - run: npx ng lint                              # after: ng add angular-eslint
      - run: npx ng test --watch=false                # Vitest (v21 default); Karma: add --browsers=ChromeHeadless
      - run: npx ng build
      - uses: actions/upload-artifact@v4
        with: { name: web, path: dist/claims-portal-ng/browser }

  deploy:
    needs: build
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with: { name: web, path: web }
      - uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN }}
          action: upload
          app_location: web
          skip_app_build: true
```

Notes:

- `npm ci` installs exactly what `package-lock.json` says; cache with `setup-node`.
- The Angular CLI cache (`.angular/cache`) can also be cached between runs.
- Add Playwright E2E (`npx playwright test`) against `ng serve` or the built output in a separate job (Testing Angular Apps).
- Keep secrets (deploy tokens, Sentry auth token) in repository secrets, never in `environment.ts`.

## 12. Caching Headers for Hashed Files

| File | Header | Why |
| --- | --- | --- |
| `index.html` | `Cache-Control: no-cache` | Must be revalidated so users get new chunk names after a deploy |
| `main-*.js`, `chunk-*.js`, `styles-*.css`, `media/*` | `public, max-age=31536000, immutable` | Name changes whenever content changes |
| `config.json` | `no-cache` or `no-store` | Changes per environment, not hashed |
| `public/` assets (logo.png) | Short max-age or add a version query | Not hashed |

**Stale chunk problem:** a user with an old tab open navigates to a lazy route after a deploy; the old chunk is gone and the import fails (`ChunkLoadError` / "Failed to fetch dynamically imported module"). Mitigations: keep previous deploy's assets for a while (most static hosts do), handle the router's navigation error by reloading once, or use the Angular service worker's version update events (`SwUpdate.versionUpdates`).

## 13. API URL and CORS in Production

- With separate origins (`https://claims.example.com` → `https://api.claims.example.com`), the .NET API must allow the SPA origin:

```csharp
builder.Services.AddCors(o => o.AddPolicy("spa", p => p
    .WithOrigins("https://claims.example.com")
    .AllowAnyHeader()
    .AllowAnyMethod()));
// ...
app.UseCors("spa");
```

- Do not use `AllowAnyOrigin()` with credentials. List exact origins per environment from configuration.
- Same-origin options (ASP.NET Core `wwwroot`, Static Web Apps linked API, a reverse proxy routing `/api`) remove CORS and preflight requests entirely.
- `environment.apiUrl` (or `config.json`) holds the API base; `ClaimsService` builds URLs from it. Check there is no trailing-slash mismatch (`//api/claims`).
- Production must be HTTPS end to end; mixed content (HTTPS page → HTTP API) is blocked by browsers.

## 14. Monitoring in Production

**Sentry**

```bash
npm install @sentry/angular
```

```ts
// src/main.ts
import * as Sentry from '@sentry/angular';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

Sentry.init({
  dsn: 'https://<key>@o0.ingest.sentry.io/0',
  environment: 'production',
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
});

bootstrapApplication(App, appConfig);
```

```ts
// app.config.ts providers
{ provide: ErrorHandler, useValue: Sentry.createErrorHandler({ showDialog: false }) },
```

Upload source maps in CI (`"sourceMap": { "scripts": true, "hidden": true }` then `sentry-cli sourcemaps upload`) so stack traces are readable without publishing maps.

**Azure Application Insights**

```ts
import { ApplicationInsights } from '@microsoft/applicationinsights-web';
import { AngularPlugin } from '@microsoft/applicationinsights-angularplugin-js';

const angularPlugin = new AngularPlugin();
const appInsights = new ApplicationInsights({
  config: {
    connectionString: '<from config.json>',
    extensions: [angularPlugin],
    enableCorsCorrelation: true,           // correlate SPA calls with .NET API telemetry
  },
});
appInsights.loadAppInsights();
```

The plugin tracks route changes as page views and offers an `ErrorHandler`. Correlation headers let you follow a click through to the SQL query in the API's telemetry, which suits .NET shops.

Also track Core Web Vitals (LCP, INP, CLS) and API failure rates; see Performance Optimization.

## 15. Deployment Checklist

| Area | Check |
| --- | --- |
| Build | `ng build` passes with no budget errors; no `console.log` noise; lint and tests green in CI |
| Config | Correct `apiUrl` per environment; no secrets in the bundle; `config.json` not cached |
| Routing | SPA fallback configured; deep link refresh works (`/claims/1002`); correct base href |
| Caching | `index.html` no-cache; hashed assets immutable; old chunks retained or reload on chunk error |
| Security | HTTPS only; CSP and security headers (Security in Angular); CORS limited to real origins |
| API | Auth flow works against the production identity setup; refresh token path tested |
| Monitoring | Error tracking with readable stack traces; page views and API failures visible |
| Rollback | Previous artifact kept; one-click redeploy |
| Smoke test | Login, claims list, approve as ClaimsOfficer, create claim |

## 16. Practice

1. **Task:** Your production build fails with "bundle initial exceeded maximum budget". Name three fixes that do not change the budget.
   **Solution:** Lazy-load feature routes with `loadChildren`/`loadComponent`; wrap heavy widgets (charts) in `@defer`; replace or remove a large dependency (for example import only needed functions, drop moment.js).

2. **Task:** Write the nginx `location` block that makes `/claims/1002` work on refresh.
   **Solution:**
   ```nginx
   location / { try_files $uri $uri/ /index.html; }
   ```

3. **Task:** Configure the build so Angular writes directly into `ClaimsApi/wwwroot` without a `browser/` folder.
   **Solution:** `"outputPath": { "base": "../ClaimsApi/wwwroot", "browser": "" }` and in `Program.cs` add `UseDefaultFiles`, `UseStaticFiles` and `MapFallbackToFile("index.html")` after `MapControllers()`.

4. **Task:** Load `apiUrl` at startup from `/config.json` so one build serves dev, staging and prod.
   **Solution:**
   ```ts
   provideAppInitializer(() => inject(AppConfigService).load())
   ```
   where `load()` fetches `/config.json` with `cache: 'no-store'` and stores it in a signal; services read `apiUrl` from it.

5. **Task:** Choose cache headers for `index.html`, `main-4XQ7KJ2N.js` and `config.json`.
   **Solution:** `no-cache`; `public, max-age=31536000, immutable`; `no-store` (or `no-cache`).

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `ng build` uses the production configuration by default and writes to `dist/<project>/browser`.
- Output hashing makes JS/CSS safe to cache for a year; `index.html` must not be cached.
- Budgets in `angular.json` protect bundle size; fix with lazy loading and `@defer`.
- `fileReplacements` swaps `environment.ts` at build time; values end up in the public bundle.
- Runtime `config.json` + `provideAppInitializer` (v19+) gives build-once, deploy-anywhere.
- Every host needs an SPA fallback to `index.html`: Vercel rewrites, Netlify `_redirects`, Static Web Apps `navigationFallback`, ASP.NET Core `MapFallbackToFile`, nginx `try_files`.
- Use `--base-href` when hosting under a sub-path.
- Same-origin hosting removes CORS; otherwise allow exact SPA origins in the .NET API.
- CI: `npm ci`, lint, test, build, upload artifact, deploy from `main`.
- Monitor with Sentry or Application Insights and upload hidden source maps.

**Cheat sheet**

```ts
// CLI
// ng build                                  -> dist/claims-portal-ng/browser
// ng build --configuration staging --base-href /claims/
// ng generate environments
// angular.json: "outputPath": { "base": "../ClaimsApi/wwwroot", "browser": "" }

// Runtime config (v19+)
providers: [provideAppInitializer(() => inject(AppConfigService).load())];

// SPA fallbacks
// vercel.json      { "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
// public/_redirects   /*  /index.html  200
// staticwebapp.config.json { "navigationFallback": { "rewrite": "/index.html" } }
// Program.cs       app.MapFallbackToFile("index.html");
// nginx            try_files $uri $uri/ /index.html;

// Headers: index.html -> no-cache ; *-HASH.js/css -> public, max-age=31536000, immutable

// Monitoring
{ provide: ErrorHandler, useValue: Sentry.createErrorHandler() };
```

**Checklist**

- [ ] Run `ng build` and identify the initial and lazy chunks in the output
- [ ] Set sensible budgets and keep the build under them
- [ ] Generate environments and use `fileReplacements` for development
- [ ] Implement runtime `config.json` loaded with `provideAppInitializer`
- [ ] Deploy to one static host with a working SPA fallback
- [ ] Serve the app from ASP.NET Core `wwwroot` with `MapFallbackToFile`
- [ ] Build and run the Docker image with nginx `try_files`
- [ ] Write a GitHub Actions workflow with lint, test, build and deploy
- [ ] Configure cache headers and CORS for production
- [ ] Wire up Sentry or Application Insights

**Interview questions (short answers)**

1. **What does `ng build` output?** Hashed JS/CSS bundles, lazy chunks and `index.html` in `dist/<project>/browser`, using the esbuild application builder.
2. **Why are file names hashed?** So browsers can cache them indefinitely; a content change produces a new name.
3. **What are budgets?** Size thresholds in `angular.json` that warn or fail the build when bundles grow too large.
4. **How do environment files work?** `fileReplacements` in a build configuration swaps `environment.ts` for another file at compile time.
5. **Why use runtime config instead?** To build once and promote the same artifact across environments; settings come from `config.json` at startup.
6. **How do you run code before the app starts?** `provideAppInitializer(() => ...)` (v19+) or the older `APP_INITIALIZER` token; bootstrap waits for the returned promise or observable.
7. **Why does refreshing `/claims/1002` give a 404 on a static host?** The server looks for a file at that path; you need a rewrite to `index.html`.
8. **What is base href for?** It tells the router and relative URLs the app's root path; set it with `--base-href` for sub-path hosting.
9. **How do you serve Angular from ASP.NET Core?** Build into `wwwroot`, use `UseStaticFiles` and `MapFallbackToFile("index.html")` after API routes.
10. **What does `try_files $uri $uri/ /index.html` do?** Serves the file if it exists, otherwise falls back to `index.html` for client routing.
11. **Which files should not be cached long-term?** `index.html` and unhashed files like `config.json`.
12. **How do you avoid CORS in production?** Serve the SPA and API from one origin (wwwroot, reverse proxy, Static Web Apps linked API); otherwise configure a CORS policy with exact origins.
13. **Are environment values secret?** No; everything in the bundle can be read by users.
14. **How do you get readable production stack traces?** Generate hidden source maps and upload them to Sentry/App Insights in CI.
15. **What is a ChunkLoadError after deploy?** An open tab requests a lazy chunk that no longer exists; keep old assets or reload on failure.
