# Setup & the Angular CLI

Install Node and the Angular CLI, create the `claims-portal-ng` project, understand every generated file, and use the CLI to serve, build, generate code, manage environments, proxy calls to the .NET Claims API and keep Angular up to date.

## 1. Prerequisites

| Tool | Version | Why |
| --- | --- | --- |
| Node.js | Active or maintenance **LTS** (Angular 20/21 support Node 20.19+, 22.12+ and 24; check the version table on angular.dev) | Runs the CLI, dev server and build |
| npm | Comes with Node (pnpm, Yarn and Bun also work) | Installs packages |
| Angular CLI | Same major as the Angular version you target | `ng` command |
| VS Code | Latest | Editor, with the Angular Language Service extension |
| .NET SDK | For the Claims API from the Web API section | Backend at `https://localhost:7080` |

```bash
node -v                       # v22.x or v24.x recommended
npm -v
```

Use a version manager (`nvm-windows`, `fnm`, `nvm`) so each project can pin its Node version. An unsupported Node version produces a clear error from `ng`.

## 2. Installing the CLI

```bash
npm install -g @angular/cli          # global install: gives you the `ng` command
ng version                           # shows CLI, Angular, Node and package versions

# Or without a global install (pin a major):
npx @angular/cli@21 new claims-portal-ng
```

Inside a project, `ng` uses the **project's local** CLI version from `node_modules`, so a newer global CLI is fine. On Windows PowerShell, if `ng` is blocked by execution policy, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` or use `npx ng ...`.

## 3. Creating the Project

```bash
ng new claims-portal-ng --style=scss --routing --ssr=false
cd claims-portal-ng
ng serve --open
```

`ng new` asks questions for anything you did not pass as flags. The exact prompts change between versions; recent versions ask roughly:

| Prompt | Flag | Our choice |
| --- | --- | --- |
| Which stylesheet format? | `--style=css\|scss\|sass\|less` | `scss` |
| Enable SSR and Static Site Generation? | `--ssr` / `--ssr=false` | No (covered on Server-Side Rendering & Hydration) |
| Create a zoneless application? (v20 prompt; zoneless is the default in v21) | `--zoneless` | Yes (default) |
| Which AI tools to configure with best practices? (v20+) | `--ai-config` | Optional; writes rules files for AI assistants |

Other useful flags:

| Flag | Effect |
| --- | --- |
| `--routing` | Generates `app.routes.ts` and `provideRouter` (default in recent versions) |
| `--prefix=app` | Selector prefix for generated components (`app-claim-card`) |
| `--skip-tests` | No `.spec.ts` files (not recommended) |
| `--skip-git` | No git init |
| `--package-manager=pnpm` | Use pnpm |
| `--inline-template --inline-style` | Single-file components |
| `--standalone=false` | Generate NgModule-based app (legacy; avoid) |
| `--test-runner` | Choose unit-test runner (v21: Vitest default; hedge, check `ng new --help`) |

Run `ng new --help` to see the options your installed version supports.

## 4. Project Structure

```text
claims-portal-ng/
  angular.json              workspace and build configuration
  package.json              dependencies and npm scripts (start, build, test)
  tsconfig.json             base TypeScript + Angular compiler options
  tsconfig.app.json         app build (excludes specs)
  tsconfig.spec.json        unit tests
  .editorconfig             formatting basics
  public/                   static assets copied as-is (favicon.ico, images)
  src/
    index.html              host page containing <app-root></app-root>
    main.ts                 entry point: bootstrapApplication(App, appConfig)
    styles.scss             global styles
    app/
      app.ts                root component class (v20+ naming)
      app.html              root template
      app.scss              root styles
      app.spec.ts           root component test
      app.config.ts         application providers (router, HTTP, change detection)
      app.routes.ts         route table
```

**File naming across versions (hedged):** up to v19 the root component was `app.component.ts` with class `AppComponent`, and `ng generate component claim-card` produced `claim-card.component.ts` with class `ClaimCardComponent`. The v20 style guide dropped the type suffix, so new v20+ projects generate `app.ts` / `App` and `claim-card.ts` / `ClaimCard`. Services, guards and interceptors follow a similar pattern (`claims.service.ts` is still common; check what your CLI version generates).

**Convention in this section:** the root component is `App` in `app.ts` as generated, while feature and shared components keep the `.component.ts` file suffix and `Component` class suffix (`claim-card.component.ts`, `ClaimCardComponent`) because it makes examples easier to read. To make the CLI generate that style, either pass `--type=component` or set the schematic default once:

```json
// angular.json (inside projects.claims-portal-ng)
"schematics": {
  "@schematics/angular:component": { "type": "component", "style": "scss" },
  "@schematics/angular:service": { "type": "service" },
  "@schematics/angular:guard": { "typeSeparator": "." },
  "@schematics/angular:interceptor": { "typeSeparator": "." }
}
```

Either style is fine; pick one per project and stay consistent.

**What each startup file does**

```ts
// src/main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
```

```ts
// src/app/app.config.ts (roughly what a new v21 app contains)
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),   // v20+: forwards unhandled errors to ErrorHandler
    provideRouter(routes),
    // v20 zone-based apps instead have provideZoneChangeDetection({ eventCoalescing: true })
    // zoneless v20 apps have provideZonelessChangeDetection(); in v21 zoneless is the default
  ],
};
```

```ts
// src/app/app.routes.ts
import { Routes } from '@angular/router';
export const routes: Routes = [];
```

```html
<!-- src/index.html -->
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Claims Portal</title>
  <base href="/" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" type="image/x-icon" href="favicon.ico" />
</head>
<body>
  <app-root></app-root>
</body>
</html>
```

`<base href="/">` is required by the router to resolve relative URLs; change it (`ng build --base-href /claims/`) when the app is hosted under a sub-path.

## 5. `angular.json`

The workspace file configures **projects** and their **architect targets** (build, serve, test, extract-i18n).

```json
{
  "projects": {
    "claims-portal-ng": {
      "projectType": "application",
      "sourceRoot": "src",
      "prefix": "app",
      "architect": {
        "build": {
          "builder": "@angular/build:application",
          "options": {
            "browser": "src/main.ts",
            "tsConfig": "tsconfig.app.json",
            "inlineStyleLanguage": "scss",
            "assets": [{ "glob": "**/*", "input": "public" }],
            "styles": ["src/styles.scss"]
          },
          "configurations": {
            "production": {
              "budgets": [
                { "type": "initial", "maximumWarning": "500kB", "maximumError": "1MB" },
                { "type": "anyComponentStyle", "maximumWarning": "4kB", "maximumError": "8kB" }
              ],
              "outputHashing": "all"
            },
            "development": { "optimization": false, "extractLicenses": false, "sourceMap": true }
          },
          "defaultConfiguration": "production"
        },
        "serve": {
          "builder": "@angular/build:dev-server",
          "configurations": {
            "production": { "buildTarget": "claims-portal-ng:build:production" },
            "development": { "buildTarget": "claims-portal-ng:build:development" }
          },
          "defaultConfiguration": "development"
        }
      }
    }
  }
}
```

- **Builder:** `@angular/build:application` (esbuild-based, default since v17/v18). Older projects use `@angular-devkit/build-angular:browser` (webpack); `ng update` offers a migration.
- **Budgets:** the production build fails if the initial bundle exceeds `maximumError`. Raise them deliberately, not by habit.
- **Configurations:** `production` and `development`; `ng build` defaults to production, `ng serve` to development.

## 6. TypeScript Config

`tsconfig.json` holds shared compiler options (strict mode, target, module resolution) and `angularCompilerOptions` (`strictTemplates`, `strictInjectionParameters`). `tsconfig.app.json` and `tsconfig.spec.json` extend it for app and tests. The TypeScript for Angular page explains the strict flags. Path aliases are convenient for deep imports:

```json
// tsconfig.json (compilerOptions)
"paths": {
  "@core/*": ["src/app/core/*"],
  "@shared/*": ["src/app/shared/*"],
  "@env": ["src/environments/environment"]
}
```

Then `import { AuthService } from '@core/auth.service';`.

## 7. `ng serve`, `ng build` and Friends

```bash
ng serve                         # dev server at http://localhost:4200, rebuilds on save
ng serve --open --port 4300      # open browser, custom port
ng serve --ssl                   # HTTPS dev server with a generated certificate
ng build                         # production build to dist/claims-portal-ng/browser/
ng build --configuration development
ng test                          # unit tests (Vitest in new v21 projects; Karma in older ones)
ng lint                          # after `ng add @angular-eslint/schematics`
ng e2e                           # after adding an e2e package (Playwright or Cypress)
ng extract-i18n                  # extract translatable text
```

**The dev server** is built on **Vite** with **esbuild** for compilation (Angular 17+). Rebuilds are fast; template and style edits can be hot-replaced without a full reload (HMR, on by default in v19+). Vite is used as an internal dev server, so you do not write a `vite.config.ts`.

**`ng build` output**

```text
dist/claims-portal-ng/
  browser/
    index.html
    main-ABCD1234.js         hashed file names for cache busting
    chunk-EFGH5678.js        lazy-loaded route chunks
    styles-IJKL9012.css
    favicon.ico
```

Deploy the `browser/` folder to any static host and configure it to fall back to `index.html` for unknown paths (Building & Deploying covers IIS, Nginx, Azure Static Web Apps).

## 8. `ng generate`

`ng generate` (alias `ng g`) creates files from schematics and wires them up.

```bash
ng g component features/claims/claims-list          # c
ng g component features/claims/claim-details
ng g component features/claims/new-claim
ng g component shared/status-badge --inline-template --inline-style
ng g service features/claims/claims                 # s  -> claims.service.ts
ng g service core/auth
ng g pipe shared/inr                                # p  -> inr.pipe.ts
ng g guard core/auth --functional                   # functional guard (default in recent versions)
ng g interceptor core/auth                          # functional interceptor
ng g directive shared/highlight                     # d
ng g interface features/claims/claim --type=model   # claim.model.ts
ng g environments
ng g --help                                         # list all schematics
```

| Schematic | Creates | Notes |
| --- | --- | --- |
| `component` | `.ts`, `.html`, `.scss`, `.spec.ts` | Standalone by default |
| `service` | `.service.ts`, spec | `@Injectable({ providedIn: 'root' })` |
| `pipe` | `.pipe.ts`, spec | Standalone pipe |
| `guard` | `auth.guard.ts` (or `auth-guard.ts` with v20 naming) | Asks which interface: `CanActivate`, `CanMatch`, ... |
| `interceptor` | `auth.interceptor.ts` | `HttpInterceptorFn` |
| `directive` | `.directive.ts` | Standalone |
| `environments` | `src/environments/*.ts` | Adds file replacement to `angular.json` |

Add `--dry-run` (`-d`) to preview without writing files. Add `--skip-tests` to skip the spec.

## 9. Environments

```bash
ng generate environments
```

This creates two files and adds a `fileReplacements` entry so the development build swaps them:

```ts
// src/environments/environment.ts (production: used by ng build)
export const environment = {
  production: true,
  apiUrl: 'https://claims-api.example.com',
};
```

```ts
// src/environments/environment.development.ts (used by ng serve)
export const environment = {
  production: false,
  apiUrl: '',            // empty: calls go to /api/... on the dev server and are proxied (section 10)
  // apiUrl: 'https://localhost:7080',   // alternative: call the API directly (needs CORS)
};
```

```json
// angular.json: build.configurations.development
"fileReplacements": [
  { "replace": "src/environments/environment.ts", "with": "src/environments/environment.development.ts" }
]
```

Always import from `environment.ts`; the build swaps the file:

```ts
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/claims`;
}
```

Environment files are **compiled into the bundle**: never put secrets there. For values that change per deployment without rebuilding (same build promoted dev → test → prod), load a `config.json` at startup with `provideAppInitializer` (Building & Deploying).

**React comparison:** this replaces `import.meta.env.VITE_API_URL` and `.env` files from the React section.

## 10. Proxy to the .NET API (Avoid CORS in Development)

The Angular dev server runs on `http://localhost:4200`, the API on `https://localhost:7080`. A browser call between them is cross-origin and needs CORS. Instead, let the dev server **proxy** `/api` to the API so the browser sees one origin.

```json
// proxy.conf.json (project root)
{
  "/api": {
    "target": "https://localhost:7080",
    "secure": false,
    "changeOrigin": true,
    "logLevel": "debug"
  }
}
```

- `secure: false` accepts the ASP.NET Core development certificate.
- `changeOrigin: true` rewrites the `Host` header to the target.

Wire it in `angular.json` so plain `ng serve` uses it:

```json
"serve": {
  "builder": "@angular/build:dev-server",
  "options": { "proxyConfig": "proxy.conf.json" },
  ...
}
```

```mermaid
flowchart LR
    B["Browser localhost:4200"] -->|"GET /api/claims"| DS["ng serve dev server"]
    DS -->|"proxy /api/*"| API["Claims API localhost:7080"]
    DS -->|"other paths"| APP["Angular bundles"]
```

In production, either host the Angular build and the API on the same origin (reverse proxy) or configure CORS in ASP.NET Core with the production front-end origin. The proxy exists only in development.

## 11. Editor Setup

- **VS Code + Angular Language Service** (`Angular.ng-template`): completions, go-to-definition and type errors **inside templates**, plus quick fixes like "import this component".
- **ESLint:** `ng add @angular-eslint/schematics` adds `ng lint` with Angular-specific rules (for example preferring `inject()`, output naming).
- **Prettier:** add a `.prettierrc`; recent versions of the CLI may set one up for you.
- **Angular DevTools** (Chrome/Firefox extension): inspect the component tree, signal graph, DI tree and change detection profiling.
- **Debugging:** use the browser DevTools or a VS Code `launch.json` with `"type": "chrome"` and `"url": "http://localhost:4200"`; source maps are on for development builds.

## 12. Recommended Folder Structure

Group by **feature**, with a small `core` and `shared`:

```text
src/app/
  core/                         app-wide singletons, used once
    auth.service.ts
    auth.interceptor.ts
    auth.guard.ts
    error-handler.ts
    layout/                     header, nav shell
  features/
    claims/
      claims-list/              claims-list.component.ts/.html/.scss/.spec.ts
      claim-details/
      new-claim/
      claims.service.ts         HTTP calls for this feature
      claims.store.ts           signal store for this feature
      claim.model.ts
      claims.routes.ts          lazy-loaded child routes
    auth/
      login/
  shared/                       reusable, no feature knowledge
    status-badge/
    inr.pipe.ts
  app.config.ts
  app.routes.ts
  app.ts
```

| Folder | Contains | Rule |
| --- | --- | --- |
| `core/` | Singletons (auth, interceptors, guards, layout) | Imported by the app shell; never imports from `features/` |
| `features/x/` | Everything for one business area | May import `shared` and `core` services; not other features |
| `shared/` | Dumb components, pipes, directives, utilities | No dependency on features |

Each feature exports its routes and is lazy-loaded (`loadChildren: () => import('./features/claims/claims.routes')`), so its code is a separate chunk. This replaces the "CoreModule / SharedModule / FeatureModule" pattern of NgModule-era apps.

## 13. `ng add` and `ng update`

**`ng add`** installs a package **and** runs its setup schematic:

```bash
ng add @angular/material          # theme, typography, animations setup
ng add @angular/ssr               # adds server rendering to an existing app
ng add @angular-eslint/schematics # ESLint
ng add @ngrx/signals              # NgRx SignalStore
ng add @angular/localize          # i18n
ng add @angular/pwa               # service worker, manifest
```

**`ng update`** upgrades and migrates:

```bash
ng update                                   # list available updates
ng update @angular/core @angular/cli        # next major, with migrations
ng update @angular/material
ng update @angular/core@21 @angular/cli@21  # explicit target (one major at a time)
```

- Commit before updating; migrations edit your code and you want a clean diff.
- Update one major at a time; follow angular.dev/update-guide.
- Migrations you can run any time: `ng generate @angular/core:control-flow`, `@angular/core:standalone`, `@angular/core:inject`, `@angular/core:signal-input-migration`, `@angular/core:output-migration`, `@angular/core:signal-queries-migration`, `@angular/core:self-closing-tag`, `@angular/core:route-lazy-loading`.

## 14. Practice

1. **Task:** Create the project with SCSS, no SSR, and run it on port 4300. **Solution:** `ng new claims-portal-ng --style=scss --routing --ssr=false`, then `cd claims-portal-ng` and `ng serve --port 4300 --open`.
2. **Task:** Generate the claims feature skeleton: list, details and new-claim components, a service and a model. **Solution:**
   ```bash
   ng g c features/claims/claims-list
   ng g c features/claims/claim-details
   ng g c features/claims/new-claim
   ng g s features/claims/claims
   ng g interface features/claims/claim --type=model
   ```
3. **Task:** Make `ng serve` forward `/api` calls to the .NET API. **Solution:** create `proxy.conf.json` with `"/api": { "target": "https://localhost:7080", "secure": false, "changeOrigin": true }` and set `"proxyConfig": "proxy.conf.json"` under `serve.options` in `angular.json`; set `environment.development.ts` `apiUrl: ''`.
4. **Task:** The production build fails with "bundle initial exceeded maximum budget". What do you check? **Solution:** Run `ng build --stats-json` and inspect with a bundle analyser; lazy-load routes, use `@defer` for heavy widgets, remove unused imports (e.g. a whole icon library). Raise the budget only if the size is justified.
5. **Task:** Upgrade an Angular 19 app to 21. **Solution:** Commit, `ng update @angular/core@20 @angular/cli@20`, build and test, commit; then `ng update @angular/core@21 @angular/cli@21`, build and test. Also update Material, NgRx and other Angular libraries to matching majors.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use a supported Node LTS; install `@angular/cli` globally or use `npx`.
- `ng new` creates a standalone app with `main.ts`, `app.config.ts`, `app.routes.ts` and a root component (`app.ts` / `App` from v20).
- v20 changed generated file names (no `.component` suffix); choose a convention and configure schematics.
- `angular.json` holds build/serve configurations, budgets and file replacements.
- `ng serve` uses a Vite + esbuild dev server on port 4200; `ng build` outputs hashed files to `dist/<project>/browser`.
- Environments are swapped at build time and compiled in: no secrets.
- Proxy `/api` to `https://localhost:7080` in development to avoid CORS.
- Organise by feature with `core/`, `features/`, `shared/`; lazy-load features.
- `ng add` installs and configures; `ng update` upgrades and runs migrations.

**Cheat sheet**

```ts
// Commands (bash):
// npm i -g @angular/cli
// ng new claims-portal-ng --style=scss --routing --ssr=false
// ng serve --open | ng build | ng test | ng g c|s|p|d|guard|interceptor <path> | ng g environments
// ng add @angular/material | ng update @angular/core @angular/cli

// main.ts
bootstrapApplication(App, appConfig);

// environment.development.ts
export const environment = { production: false, apiUrl: '' };   // proxied

// proxy.conf.json -> { "/api": { "target": "https://localhost:7080", "secure": false, "changeOrigin": true } }
// angular.json serve.options -> "proxyConfig": "proxy.conf.json"

// service using the environment
private readonly baseUrl = `${environment.apiUrl}/api/claims`;
```

**Checklist**

- [ ] Install Node LTS and the Angular CLI; check with `ng version`
- [ ] Create `claims-portal-ng` with SCSS and no SSR
- [ ] Explain the role of `main.ts`, `app.config.ts`, `app.routes.ts` and `app.ts`
- [ ] Read `angular.json` build/serve configurations and budgets
- [ ] Generate components, services, pipes, guards and interceptors
- [ ] Add environments with `apiUrl` and use them in a service
- [ ] Configure `proxy.conf.json` for the .NET API
- [ ] Install the Angular Language Service and Angular DevTools
- [ ] Set up the `core` / `features` / `shared` folders
- [ ] Use `ng update` one major at a time

**Interview questions (short answers)**

1. **What is the Angular CLI?** A command-line tool (`ng`) to create, generate, serve, build, test and update Angular projects.
2. **What does `ng serve` do?** Builds the app in memory and runs a Vite-based dev server with live reload on port 4200.
3. **Where does `ng build` put output?** `dist/<project>/browser/` with hashed file names.
4. **What is `angular.json`?** The workspace configuration: projects, builders, build/serve/test options, configurations, budgets.
5. **What are budgets?** Size limits on bundles and component styles that warn or fail the build.
6. **How do environments work?** `fileReplacements` swaps `environment.ts` for a configuration-specific file at build time.
7. **Can you store secrets in environment files?** No; they are compiled into the JavaScript bundle that the browser downloads.
8. **Why use a proxy config?** To forward `/api` requests from the dev server to the backend so the browser sees one origin and CORS is not needed in development.
9. **What changed in file naming in v20?** The style guide dropped type suffixes, so the CLI generates `app.ts`/`App` instead of `app.component.ts`/`AppComponent`.
10. **`ng add` vs `npm install`?** `ng add` installs the package and runs its schematic to configure the project.
11. **What does `ng update` do differently from `npm update`?** It updates Angular packages together and runs migration schematics that rewrite code.
12. **What builder do modern projects use?** `@angular/build:application`, based on esbuild (with Vite for the dev server).
13. **Why is `<base href>` needed?** The router uses it to resolve relative URLs; change it when hosting under a sub-path.
14. **How should you structure folders?** By feature (`features/claims`), with `core` for singletons and `shared` for reusable UI.
