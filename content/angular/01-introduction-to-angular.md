# Introduction to Angular

What Angular is, how it differs from AngularJS, React and Vue, how it is released, what changed from v14 to v21, how an Angular app is put together, and the Claims Portal app this section builds.

## 1. What Angular Is

Angular is a **full front-end framework** from Google for building single-page applications (SPAs) in TypeScript. Unlike React, which is a UI library you combine with other libraries, Angular ships the whole stack in one versioned set of packages (`@angular/*`):

| Concern | Angular piece | Package |
| --- | --- | --- |
| UI building blocks | Components, templates, directives, pipes | `@angular/core`, `@angular/common` |
| Reactivity | Signals (`signal`, `computed`, `effect`) plus RxJS interop | `@angular/core`, `@angular/core/rxjs-interop` |
| Wiring services together | Dependency injection (`inject()`, providers) | `@angular/core` |
| Navigation | Router, guards, resolvers, lazy loading | `@angular/router` |
| Forms | Template-driven and reactive forms (Signal Forms experimental in v21) | `@angular/forms` |
| Server calls | `HttpClient`, interceptors, `httpResource` | `@angular/common/http` |
| Animations | Animation DSL (newer versions favour CSS + `animate.enter`/`animate.leave`) | `@angular/animations` |
| Server rendering | SSR, prerendering, hydration | `@angular/ssr`, `@angular/platform-server` |
| Testing | `TestBed`, component harnesses, HTTP testing | `@angular/core/testing`, `@angular/common/http/testing` |
| Tooling | CLI: create, generate, serve, build, test, update | `@angular/cli` |
| UI kit (optional) | Material Design components, CDK primitives | `@angular/material`, `@angular/cdk` |

Key ideas you will meet on every page:

- **Components** own a piece of screen: a TypeScript class plus an HTML template plus styles.
- **Templates** are HTML with Angular syntax: `{{ }}`, `[prop]`, `(event)`, `@if`, `@for`.
- **Services** hold logic and data access; components get them through **dependency injection**.
- **Signals** are reactive values; when they change Angular updates exactly the parts of the view that read them.
- **The compiler** turns templates into efficient JavaScript instructions at build time (Ahead-of-Time compilation, AOT). There is no runtime template parsing in production.

**Coming from C#:** Angular feels closer to ASP.NET Core than React does. It has a DI container with scoped lifetimes, decorators that look like attributes, strongly typed models, a CLI that scaffolds files, and opinionated project structure. If you know `builder.Services.AddScoped<IClaimService, ClaimService>()`, you already understand half of `providers: [...]`.

## 2. AngularJS vs Angular

"AngularJS" (1.x, 2010) and "Angular" (2+, 2016) are **different frameworks**. Angular 2 was a full rewrite; there is no in-place upgrade. AngularJS reached end of life in January 2022.

| Aspect | AngularJS (1.x) | Angular (2+) |
| --- | --- | --- |
| Language | JavaScript | TypeScript |
| Building block | Controllers + `$scope` | Components |
| Change detection | Digest cycle with watchers (dirty checking every `$scope`) | Zone.js tree check (older) or signals + zoneless (modern) |
| Templates | `ng-repeat`, `ng-if`, `ng-model` | `@for`, `@if`, `[(ngModel)]` |
| Compilation | Runtime, in the browser | AOT at build time |
| DI | String-named, minification-sensitive | Type/token based, hierarchical |
| Mobile/SSR | Not designed for it | SSR, hydration, PWA support |
| Status | End of life | Active, major every ~6 months |

If you see `angular.module(...)`, `$scope` or `ng-app` in a codebase, it is AngularJS. Everything in this section is Angular (we write "Angular" and mean v2+).

## 3. Angular vs React vs Vue

| Aspect | Angular | React | Vue |
| --- | --- | --- | --- |
| Type | Full framework | UI library | Progressive framework |
| Language | TypeScript (required) | JS or TS | JS or TS |
| Templates | HTML templates with Angular syntax | JSX (JavaScript) | HTML templates (or JSX) |
| Reactivity | Signals (+ RxJS for streams) | State + re-render, hooks | Proxies (`ref`, `reactive`) |
| Routing | Built in (`@angular/router`) | React Router / TanStack Router | Vue Router (official) |
| Forms | Built in (template-driven, reactive) | React Hook Form, Formik | v-model + libraries |
| HTTP | Built in `HttpClient` | `fetch`, Axios, RTK Query | `fetch`, Axios |
| DI | Built in, hierarchical | None (Context as a substitute) | `provide`/`inject` (simple) |
| State management | Services + signals, NgRx SignalStore | Redux Toolkit, Zustand | Pinia |
| CLI / scaffolding | `ng` CLI (generate, update, migrate) | Vite templates | `create-vue` (Vite) |
| Upgrades | `ng update` with automatic migrations | Manual | Manual |
| Learning curve | Steeper at the start, consistent later | Gentle, but you assemble the stack | Gentle |
| Typical users | Enterprise, large teams, long-lived apps | Everywhere | Small to large apps |

**Angular vs React in one line:** React gives you a rendering model and lets you choose everything else; Angular gives you the decisions up front. Two Angular projects from different companies usually look alike, which matters in large teams. The Angular vs React Side by Side page compares the Claims Portal in both.

## 4. Release Cycle and Support

- **Major release about every 6 months** (typically May and November). Minor releases roughly monthly, patches weekly.
- Each major gets **18 months** of support: **6 months active** (new features and fixes) then **12 months LTS** (critical fixes and security only).
- Breaking changes are announced with **deprecations** at least two majors ahead where possible.
- `ng update @angular/core @angular/cli` upgrades one major at a time and runs **automatic code migrations** (schematics).
- Features go through stages: **experimental** → **developer preview** → **stable**. Do not build critical code on experimental APIs without accepting that they may change.

Upgrade guidance lives at `angular.dev/update-guide`, which produces a checklist for "from version X to version Y". The Migrating Legacy Angular page covers jumping several versions.

## 5. What Changed from v14 to v21

Angular went through a "renaissance" from v14 onwards. Older tutorials (NgModules, `*ngIf`, `@Input()`, constructor injection, Karma) still work, but new code looks quite different. Versions below are approximate for when a feature first appeared; many features started in developer preview and became stable one or two majors later.

| Version (year) | Headline changes |
| --- | --- |
| v14 (2022) | Standalone components (developer preview), typed reactive forms, `inject()` usable in more places |
| v15 (2022) | Standalone APIs stable, functional guards and interceptors, `provideRouter`, `provideHttpClient`, directive composition API, `NgOptimizedImage` |
| v16 (2023) | **Signals** (developer preview), required inputs, `takeUntilDestroyed`, `DestroyRef`, non-destructive hydration (preview), esbuild builder preview |
| v17 (2023) | **Built-in control flow** `@if`/`@for`/`@switch`, **deferrable views** `@defer`, Vite + esbuild dev server by default, new docs site angular.dev, SSR option in `ng new`; later minors added `input()`, `model()`, `output()` and signal queries |
| v18 (2024) | Experimental **zoneless** change detection, control flow and `@defer` stable, `@let` (18.1), event replay, fallback content for `ng-content` |
| v19 (2024) | **Standalone by default** (no `standalone: true` needed), `linkedSignal`, `resource` (experimental), **incremental hydration** (preview), route-level render modes, hot module replacement for styles/templates |
| v20 (2025) | Core signal APIs (`effect`, `linkedSignal`, `toSignal`) stable, zoneless promoted (developer preview in 20.0, stable during the v20 line), incremental hydration stable, new **style guide** (file names without `.component` suffix), template support for more JS operators |
| v21 (late 2025) | **Zoneless by default** for new apps, **Vitest** as the default unit-test runner for new projects (Karma deprecated), **Signal Forms** (experimental), Angular Aria headless components (preview) |

Treat the v21 row as "what new projects get by default"; existing apps keep their setup until you migrate. Check the official release notes for the exact status of an API in your version.

**What this means for you**

- Write **standalone components** (no `NgModule`).
- Use **`@if`/`@for`/`@switch`** rather than `*ngIf`/`*ngFor`.
- Use **signals** for component state and **`input()`/`output()`/`model()`** for component APIs.
- Use **`inject()`** rather than constructor parameters.
- Use **functional** guards, resolvers and interceptors.
- Expect **zoneless** change detection in new apps; learn why `OnPush` and signals matter (Change Detection page).

## 6. Architecture Overview

An Angular app starts in `main.ts`, which bootstraps a root component with an application config. The config registers app-wide **providers** (router, HTTP client, change detection mode). The router decides which **feature components** to show; components use **services** injected by DI; services call the API with `HttpClient`.

```mermaid
flowchart TD
    MAIN["main.ts: bootstrapApplication()"] --> CFG["app.config.ts: providers"]
    CFG --> ROUTER["provideRouter(routes)"]
    CFG --> HTTP["provideHttpClient(withInterceptors)"]
    CFG --> CD["provideZonelessChangeDetection()"]
    MAIN --> ROOT["Root component (App)"]
    ROOT --> OUTLET["router-outlet"]
    ROUTER --> OUTLET
    OUTLET --> LIST["ClaimsListComponent"]
    OUTLET --> DETAILS["ClaimDetailsComponent"]
    OUTLET --> NEW["NewClaimComponent"]
    LIST --> SVC["ClaimsService (injected)"]
    DETAILS --> SVC
    NEW --> SVC
    SVC --> HC["HttpClient"]
    HTTP --> HC
    HC --> INT["authInterceptor adds JWT"]
    INT --> API["Claims API https://localhost:7080"]
```

The minimal code for that picture:

```ts
// src/main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
```

```ts
// src/app/app.config.ts
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),              // default in new v21 apps; explicit here for clarity
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};
```

```ts
// src/app/app.ts
import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink],
  template: `
    <header>
      <h1>Claims Portal</h1>
      <nav><a routerLink="/claims">Claims</a> | <a routerLink="/claims/new">New claim</a></nav>
    </header>
    <main><router-outlet /></main>
  `,
})
export class App {}
```

**Building blocks at a glance**

| Building block | Decorator / function | Purpose |
| --- | --- | --- |
| Component | `@Component` | Screen piece with a template |
| Directive | `@Directive` | Adds behaviour to an existing element |
| Pipe | `@Pipe` | Transforms a value in a template (`amount \| currency`) |
| Service | `@Injectable` | Shared logic and data, injected via DI |
| Route | `Routes` array | URL to component mapping |
| Guard / resolver | Plain functions | Allow/deny navigation, preload data |
| Interceptor | Plain function | Modify every HTTP request/response |

**Older style you will meet:** before v15/v19 apps had an `AppModule` with `@NgModule({ declarations, imports, providers, bootstrap })` and `platformBrowserDynamic().bootstrapModule(AppModule)` in `main.ts`. It still works; the Migrating Legacy Angular page shows how to convert.

## 7. The Claims Portal App

This section builds the same Claims Portal as the React section, against the Web API section's Claims API (`https://localhost:7080`). Project name: `claims-portal-ng`.

**Screens**

| Screen | Route | What it does | Pages that build it |
| --- | --- | --- | --- |
| Login | `/login` | Email/password → JWT (`POST /api/auth/login`) | Authentication & Authorization |
| Claims list | `/claims` | Paged, filterable, sortable table of claims with status badges and INR amounts | Data Binding, Built-in Control Flow & Directives, HttpClient & Calling REST APIs |
| Claim details | `/claims/:id` | One claim; Approve / Reject buttons for `ClaimsOfficer` | Routing & Navigation, Route Guards & Resolvers |
| New claim | `/claims/new` | Form: policy, hospital, date, amount with validation | Reactive Forms |
| Dashboard tile | `/claims` header | Totals by status (total 605000, pending 135000 for the sample data) | Signals, State Management |

**Roles:** `Admin` (everything), `ClaimsOfficer` (can approve/reject), `Viewer` (read only).

**Folder layout (built up over the section)**

```text
claims-portal-ng/src/app/
  core/                      auth.service.ts, auth.interceptor.ts, auth.guard.ts
  features/claims/
    claims-list/             claims-list component
    claim-details/           claim-details component
    new-claim/               new-claim component
    claims.service.ts        HttpClient calls
    claims.store.ts          signal-based store
    claim.model.ts           Claim, ClaimStatus, PagedResult<T>, CreateClaimRequest
  shared/                    status-badge component, inr pipe
  app.config.ts  app.routes.ts  app.ts
src/environments/            environment.ts (apiUrl)
```

**The model every page uses**

```ts
// src/app/features/claims/claim.model.ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';

export interface Claim {
  claimId: number;
  policyNo: string;
  patientName: string;
  hospitalName: string;
  claimDate: string;          // ISO date from the API
  amount: number;
  approvedAmount: number | null;
  status: ClaimStatus;
}

export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number; }
export interface CreateClaimRequest { policyId: number; hospitalId: number; claimDate: string; amount: number; }
```

Sample rows: 1001 Ravi Kumar (City Care, 45000, Settled), 1002 Ravi Kumar (Lifeline, 120000, Pending), 1003 Sunita Shah (Lifeline, 30000, Approved), 1004 Sunita Shah (City Care, 85000, Rejected), 1005 and 1006 Arjun Mehta (Apollo Plus, Settled), 1007 Kavya Nair (City Care, 15000, Pending).

## 8. How to Learn This Section

The pages are ordered so each one uses only what came before.

| Stage | Pages | Goal |
| --- | --- | --- |
| Foundations | 01-06 | TypeScript, CLI, components, binding, control flow: render a static claims table |
| Component design | 07-12 | Inputs/outputs, pipes, signals, DI, lifecycle, change detection |
| App plumbing | 13-17 | Routing, guards, HTTP, interceptors, RxJS: load real data |
| Forms and state | 18-21 | Forms, state management, auth: create and approve claims |
| Advanced | 22-31 | Directives, `@defer`, Material, styling, performance, SSR, testing, a11y/i18n, security, deployment |
| Wrap-up | 32-35 | Legacy migration, capstone, Angular vs React, interview practice |

Tips:

- **Type the code.** Run `ng serve` alongside the API and build the portal page by page.
- **Use the CLI.** `ng generate` gives consistent files and wires tests.
- **Read the errors.** Angular compiler errors (`NG8001: 'app-status-badge' is not a known element`) name the problem precisely and link to docs.
- **Compare with React.** If you did the React section, ask "what is the React equivalent?" for each concept; the Angular vs React Side by Side page collects the answers.
- **Check the version.** When an online answer uses `NgModule`, `*ngIf` or `@Input()`, it is older style. It still works, but prefer the modern equivalent.

## 9. Practice

1. **Task:** List five things Angular ships that a React app would need separate libraries for. **Solution:** Router (`@angular/router` vs React Router), forms (`@angular/forms` vs React Hook Form), HTTP (`HttpClient` vs Axios/fetch wrappers), DI (none in React), testing utilities (`TestBed` vs React Testing Library), CLI with migrations.
2. **Task:** A colleague's code has `$scope.claims = []` and `ng-repeat`. Which framework and what does it mean for upgrades? **Solution:** AngularJS 1.x, end of life since January 2022. There is no `ng update` path; it needs a rewrite or a hybrid migration with `@angular/upgrade`.
3. **Task:** Your company is on Angular 18. Which versions are supported today (December 2026) and how do you upgrade? **Solution:** With 18 months of support per major, only the most recent majors are supported (check angular.dev/reference/releases). Upgrade one major at a time: `ng update @angular/core@19 @angular/cli@19`, test, then 20, then 21.
4. **Task:** Draw the request path when the claims list loads. **Solution:** Router activates `ClaimsListComponent` → it reads data from injected `ClaimsService` → `HttpClient.get('/api/claims')` → `authInterceptor` adds `Authorization: Bearer ...` → Claims API → `PagedResult<Claim>` back → a signal updates → the template re-renders the table.
5. **Task:** Name four modern replacements for older Angular patterns. **Solution:** NgModule → standalone components; `*ngIf`/`*ngFor` → `@if`/`@for`; `@Input()`/`@Output()` → `input()`/`output()`; constructor injection → `inject()`; class guards → functional guards; Zone.js → zoneless.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Angular is a full framework: components, DI, router, forms, HTTP, testing and CLI in one versioned package set.
- AngularJS (1.x) and Angular (2+) are different frameworks; AngularJS is end of life.
- Major releases about every 6 months; each gets 6 months active plus 12 months LTS support.
- Modern Angular (v17+) means standalone components, built-in control flow, signals, `inject()` and functional APIs.
- v21 makes zoneless and Vitest the defaults for new projects; Signal Forms are experimental.
- Apps bootstrap with `bootstrapApplication(App, appConfig)`; app-wide services are registered with `provide*()` functions.
- Templates are compiled ahead of time; errors surface at build time.
- Features move experimental → developer preview → stable; check the status before relying on one.

**Cheat sheet**

```ts
// main.ts
bootstrapApplication(App, appConfig);

// app.config.ts
export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};

// a modern component
@Component({
  selector: 'app-claim-total',
  template: `<p>Total: {{ total() }}</p>`,
})
export class ClaimTotalComponent {
  claims = input.required<Claim[]>();
  total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));
}

// CLI
// npm i -g @angular/cli; ng new claims-portal-ng; ng serve; ng generate component x; ng update
```

**Checklist**

- [ ] Explain what Angular provides out of the box versus React
- [ ] Tell AngularJS code apart from Angular code
- [ ] Describe the release cycle and support window
- [ ] Name the main changes from v14 to v21
- [ ] Draw the bootstrap → config → root → routes → components → services → API flow
- [ ] Recognise older patterns (NgModule, `*ngIf`, `@Input()`) and their modern equivalents
- [ ] Know the Claims Portal screens, roles and `Claim` model
- [ ] Know where the official docs and update guide live (angular.dev)

**Interview questions (short answers)**

1. **What is Angular?** A TypeScript-based, full front-end framework from Google with components, DI, routing, forms, HTTP, testing and a CLI.
2. **Angular vs AngularJS?** AngularJS (1.x) is a JavaScript MVC framework with `$scope` and digest cycles; Angular (2+) is a TypeScript rewrite built on components and AOT compilation. AngularJS is end of life.
3. **Framework vs library?** A framework (Angular) provides structure and calls your code; a library (React) is called by your code and leaves architecture decisions to you.
4. **How often is Angular released?** A major about every 6 months, with 18 months of support (6 active, 12 LTS).
5. **What is a standalone component?** A component that declares its own dependencies in `imports` and needs no NgModule; the default since v19.
6. **What are signals?** Reactive values (`signal`, `computed`, `effect`) that notify Angular exactly which views to update.
7. **What is zoneless change detection?** Running Angular without Zone.js; change detection is triggered by signals, events and `markForCheck` instead of patched async APIs. Default for new apps in v21.
8. **What is AOT compilation?** Compiling templates to JavaScript at build time, giving smaller bundles, faster startup and template errors at build time.
9. **What is `bootstrapApplication`?** The function that starts a standalone Angular app with a root component and an `ApplicationConfig` of providers.
10. **What does `ng update` do?** Updates Angular packages and runs migration schematics that rewrite code for breaking changes.
11. **What is built-in control flow?** Template blocks `@if`, `@for`, `@switch` (v17+) that replace `*ngIf`, `*ngFor`, `ngSwitch` and need no imports.
12. **What is `@defer`?** A template block that lazy-loads its content (and its dependencies) on a trigger such as viewport or idle.
13. **When would you choose Angular over React?** Large teams and long-lived enterprise apps that benefit from built-in conventions, DI, forms and upgrade tooling.
14. **What does "developer preview" mean?** The API is usable and production-ready in quality but may still change outside semver before it becomes stable.
