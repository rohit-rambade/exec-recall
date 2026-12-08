# Services & Dependency Injection

Services hold logic and state that do not belong in a single component; dependency injection (DI) creates them and hands them to whoever asks. This page builds the `ClaimsService`, explains `inject()`, providers, injection tokens, the injector hierarchy and scoping, and compares Angular DI with ASP.NET Core.

## 1. Why Services

Components should focus on presenting data and handling user interaction. Anything else goes into a service:

- Calling the Claims API (`HttpClient`)
- Shared state (current user, loaded claims, pending count in the header)
- Business rules reused in several places (can this role approve?)
- Cross-cutting helpers (logging, notifications, local storage)

```mermaid
flowchart LR
    L["ClaimsListComponent"] --> S["ClaimsService"]
    D["ClaimDetailsComponent"] --> S
    H["HeaderComponent"] --> S
    S --> HC["HttpClient"]
    HC --> API["Claims API :7080"]
```

Benefits: one place for API calls, state shared between components without input chains, and easy testing (swap the real service for a fake).

**Coming from C#:** this is exactly the ASP.NET Core pattern: register a service, ask for it in a constructor (or `inject()`), the container builds it. Angular's DI is hierarchical, which ASP.NET Core's is not (section 13).

## 2. `@Injectable({ providedIn: 'root' })`

```bash
ng generate service features/claims/claims     # creates claims.service.ts + spec
```

```ts
import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class LoggerService {
  log(msg: string) { console.log(`[claims-portal] ${msg}`); }
}
```

- `@Injectable()` marks the class as participating in DI (it can have its own dependencies).
- `providedIn: 'root'` registers it in the **root environment injector**: one instance (singleton) for the whole app, created the first time something injects it.
- It is **tree-shakable**: if nothing injects it, it is not in the bundle.
- `providedIn: 'platform'` shares one instance across multiple Angular apps on a page (rare). `providedIn: 'any'` is deprecated.

## 3. `inject()` vs Constructor Injection

**Modern: `inject()`** (v14+, the style used in current docs and CLI output)

```ts
import { Component, inject } from '@angular/core';

@Component({ selector: 'app-claims-list', template: `...` })
export class ClaimsListComponent {
  private claimsService = inject(ClaimsService);
  private router = inject(Router);
}
```

**Older: constructor injection**

```ts
export class ClaimsListComponent {
  constructor(private claimsService: ClaimsService, private router: Router) {}
}
```

| | `inject()` | Constructor parameters |
| --- | --- | --- |
| Where it works | Injection context: field initialisers, constructor, factory functions, functional guards/interceptors | Classes only |
| Inheritance | Subclasses do not need to repeat parent dependencies | `super(dep1, dep2)` boilerplate |
| Functional APIs | Works in `CanActivateFn`, `HttpInterceptorFn`, `useFactory` | Not available |
| Type inference | Inferred from the token | Declared in parameter types |
| Decorator metadata | Not needed | Relies on TypeScript emitting parameter types |

**Injection context rule:** `inject()` must run synchronously while Angular is creating something. Calling it in `ngOnInit`, an event handler or after an `await` throws `NG0203`. If you need it later, inject `Injector` up front and use `runInInjectionContext(injector, () => inject(X))`.

`ng generate @angular/core:inject` migrates constructor injection to `inject()`.

## 4. A `ClaimsService`

```ts
// src/app/features/claims/claims.service.ts
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { API_URL } from '../../core/api-url.token';
import { Claim, ClaimStatus, CreateClaimRequest, PagedResult } from './claim.model';

export interface ClaimsQuery {
  status?: ClaimStatus;
  hospitalId?: number;
  page?: number;
  pageSize?: number;
}

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private http = inject(HttpClient);
  private baseUrl = `${inject(API_URL)}/api/claims`;

  // state shared by every component that injects this service
  private readonly _claims = signal<Claim[]>([]);
  readonly claims = this._claims.asReadonly();
  readonly pendingCount = computed(() => this._claims().filter(c => c.status === 'Pending').length);
  readonly totalAmount = computed(() => this._claims().reduce((s, c) => s + c.amount, 0));   // 605000

  getClaims(query: ClaimsQuery = {}): Observable<PagedResult<Claim>> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v != null) params = params.set(k, String(v));
    return this.http.get<PagedResult<Claim>>(this.baseUrl, { params })
      .pipe(tap(r => this._claims.set(r.items)));
  }

  getClaim(id: number) {
    return this.http.get<Claim>(`${this.baseUrl}/${id}`);
  }

  create(req: CreateClaimRequest) {
    return this.http.post<Claim>(this.baseUrl, req)
      .pipe(tap(c => this._claims.update(list => [...list, c])));
  }

  approve(id: number, approvedAmount: number) {
    return this.http.post<Claim>(`${this.baseUrl}/${id}/approve`, { approvedAmount })
      .pipe(tap(updated => this.replace(updated)));
  }

  reject(id: number) {
    return this.http.post<Claim>(`${this.baseUrl}/${id}/reject`, {})
      .pipe(tap(updated => this.replace(updated)));
  }

  private replace(updated: Claim) {
    this._claims.update(list => list.map(c => (c.claimId === updated.claimId ? updated : c)));
  }
}
```

```ts
// usage in a component
export class ClaimsListComponent {
  private claimsService = inject(ClaimsService);
  claims = this.claimsService.claims;
  pendingCount = this.claimsService.pendingCount;

  constructor() {
    this.claimsService.getClaims({ page: 1, pageSize: 10 }).subscribe();
  }

  onApprove(id: number, amount: number) {
    this.claimsService.approve(id, amount).subscribe();
  }
}
```

Pattern: private writable signal, public read-only signal, methods that change it. Components cannot accidentally `set` shared state. HTTP details (errors, interceptors) are on the HttpClient & Calling REST APIs page.

## 5. Providers: Telling the Injector How to Create Things

A **provider** maps a **token** (what you ask for) to a **recipe** (how to make it). `providedIn: 'root'` is shorthand for a class provider. You can also list providers explicitly in `app.config.ts`, a route, or a component.

```ts
providers: [
  ClaimsService,                                            // shorthand for { provide: ClaimsService, useClass: ClaimsService }

  { provide: ClaimsService, useClass: MockClaimsService },  // useClass: substitute another class

  { provide: API_URL, useValue: 'https://localhost:7080' }, // useValue: a ready-made value

  {
    provide: LoggerService,                                 // useFactory: run a function
    useFactory: () => environment.production ? new RemoteLogger(inject(HttpClient)) : new ConsoleLogger(),
  },

  { provide: AuditLogger, useExisting: LoggerService },     // useExisting: alias to the same instance
]
```

| Recipe | Creates | Typical use |
| --- | --- | --- |
| `useClass` | `new TheClass()` (with its own DI) | Swap implementation (mock, alternative) |
| `useValue` | Nothing; returns the value | Config objects, constants, test doubles |
| `useFactory` | Result of the function | Choice at runtime, objects needing setup; use `inject()` inside |
| `useExisting` | Nothing; returns the instance for another token | Aliases, exposing one service under two tokens |

`useClass` vs `useExisting`: `{ provide: A, useClass: B }` creates a **new** `B` for token `A`, separate from any `B` instance; `useExisting: B` reuses the instance already registered for `B`.

**Abstract class as a token** (closest to a C# interface, since TypeScript interfaces disappear at runtime):

```ts
export abstract class NotificationService { abstract success(msg: string): void; }

@Injectable()
export class ToastNotificationService extends NotificationService {
  success(msg: string) { /* show toast */ }
}

// app.config.ts
{ provide: NotificationService, useClass: ToastNotificationService }
// component
private notify = inject(NotificationService);
```

## 6. `InjectionToken` for Config and Non-Class Values

Strings, numbers, objects and interfaces have no runtime class to use as a token. Create an `InjectionToken`.

```ts
// src/app/core/api-url.token.ts
import { InjectionToken } from '@angular/core';
import { environment } from '../../environments/environment';

export const API_URL = new InjectionToken<string>('API_URL', {
  providedIn: 'root',
  factory: () => environment.apiUrl,          // default: https://localhost:7080
});
```

```ts
export interface ClaimsConfig { pageSize: number; maxClaimAmount: number; }
export const CLAIMS_CONFIG = new InjectionToken<ClaimsConfig>('CLAIMS_CONFIG');

// app.config.ts
{ provide: CLAIMS_CONFIG, useValue: { pageSize: 10, maxClaimAmount: 500000 } }

// anywhere
private config = inject(CLAIMS_CONFIG);
```

- The string (`'API_URL'`) is only a description for error messages; the token **object** is the key.
- A token with `providedIn` + `factory` is tree-shakable and needs no explicit provider; override it in tests with `{ provide: API_URL, useValue: 'http://test' }`.

**Coming from C#:** an `InjectionToken<ClaimsConfig>` with `useValue` plays the role of `IOptions<ClaimsConfig>` bound from `appsettings.json`.

## 7. The Injector Hierarchy

Angular has two injector trees. When a class asks for a token, Angular searches **up** the element injectors first, then the environment injectors, and throws `NG0201: No provider for X` if nothing matches.

```mermaid
flowchart BT
    C3["ClaimRowComponent (element injector)"] --> C2["ClaimsTableComponent (element injector)"]
    C2 --> C1["ClaimsListComponent (element injector, providers: ClaimsFilterState)"]
    C1 --> AppC["AppComponent (element injector)"]
    AppC --> RouteEnv["Route environment injector (route providers)"]
    RouteEnv --> Root["Root environment injector (providedIn root, app.config providers)"]
    Root --> Platform["Platform injector"]
    Platform --> Null["NullInjector: throws NG0201"]
```

| Injector | Created by | Holds |
| --- | --- | --- |
| **Platform** | `bootstrapApplication` | Platform-wide services (`providedIn: 'platform'`) |
| **Root environment** | `bootstrapApplication(App, appConfig)` | `providedIn: 'root'`, `appConfig.providers`, `provideHttpClient()` etc. |
| **Route environment** | A route with `providers: [...]` (lazy or not) | Services scoped to that route subtree |
| **Element** | Each component/directive instance | `providers` / `viewProviders` of that component |

Resolution order for `inject(ClaimsFilterState)` inside `ClaimRowComponent`: own element injector, then `ClaimsTableComponent`, then `ClaimsListComponent` (found here), never reaching root.

**Route-level providers**

```ts
// app.routes.ts
{
  path: 'claims',
  providers: [ClaimsStore],                       // one instance for everything under /claims
  loadChildren: () => import('./features/claims/claims.routes').then(m => m.CLAIMS_ROUTES),
}
```

The route environment injector is created when the route is first activated and, by default, lives for the rest of the app (it is not destroyed when you navigate away; newer versions add an opt-in to destroy it, hedge by version).

## 8. Component-Level Providers and Scoping

Listing a service in a component's `providers` creates a **new instance per component instance**, destroyed with the component.

```ts
// src/app/features/claims/claims-filter.state.ts
@Injectable()                                   // no providedIn: must be provided explicitly
export class ClaimsFilterState {
  status = signal<ClaimStatus | 'All'>('All');
  page = signal(1);
}

@Component({
  selector: 'app-claims-list',
  providers: [ClaimsFilterState],               // fresh filter state per list instance
  imports: [ClaimsTableComponent, StatusFilterComponent],
  template: `<app-status-filter /><app-claims-table [claims]="claims()" />`,
})
export class ClaimsListComponent {
  filter = inject(ClaimsFilterState);
}

// StatusFilterComponent (a child) injects the SAME instance
export class StatusFilterComponent {
  filter = inject(ClaimsFilterState);
}
```

Two `<app-claims-list>` on one page (for example "Pending" and "Settled" panels) each get their own filter state, while their children share it.

- `ngOnDestroy` on a component-provided service runs when the component is destroyed (useful for cleanup).
- `viewProviders` makes a provider visible to the component's own template children but **not** to content projected into it.

| Where provided | Lifetime | Instances |
| --- | --- | --- |
| `providedIn: 'root'` / `appConfig.providers` | App | One |
| Route `providers` | From first activation (usually app lifetime) | One per route config |
| Component `providers` | Component instance | One per component instance |
| Lazy component via `@defer` or dynamic creation | Component instance | One per instance |

**Common bug:** adding `ClaimsService` to a component's `providers` "to use it" creates a second, separate instance; state loaded by the root instance is not visible. Only provide at component level when you want a separate instance.

## 9. `provideX` Functions in `app.config.ts`

Standalone apps configure framework features with `provide...()` functions that return provider arrays.

```ts
// src/app/app.config.ts
import { ApplicationConfig, provideZonelessChangeDetection, provideAppInitializer, inject, LOCALE_ID } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { AuthService } from './core/auth.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),                        // v20+; default for new apps in v21
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideAppInitializer(() => inject(AuthService).restoreSession()),   // v19+, replaces APP_INITIALIZER
    { provide: LOCALE_ID, useValue: 'en-IN' },
  ],
};
```

Write your own for reusable features:

```ts
// src/app/features/claims/provide-claims.ts
import { makeEnvironmentProviders, EnvironmentProviders } from '@angular/core';

export function provideClaims(config: Partial<ClaimsConfig> = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: CLAIMS_CONFIG, useValue: { pageSize: 10, maxClaimAmount: 500000, ...config } },
    ClaimsStore,
  ]);
}

// app.config.ts: provideClaims({ pageSize: 25 })
```

`EnvironmentProviders` can only go in environment injectors (app config, routes), not in a component's `providers`, which prevents misuse.

## 10. Resolution Modifiers: optional, self, skipSelf, host

Pass options to `inject()` (or use the `@Optional()`, `@Self()`, `@SkipSelf()`, `@Host()` parameter decorators in older constructor code).

```ts
const logger = inject(LoggerService, { optional: true });     // LoggerService | null; no error if missing
const own    = inject(ClaimsFilterState, { self: true });     // only this element's injector
const parent = inject(ClaimsFilterState, { skipSelf: true }); // start at the parent
const host   = inject(FormGroupDirective, { host: true });    // stop at the host component
```

| Option | Search starts | Search stops | Missing provider |
| --- | --- | --- | --- |
| (none) | Current element | NullInjector | Throws `NG0201` |
| `optional: true` | Same | Same | Returns `null` |
| `self: true` | Current element | Current element | Throws (or `null` with `optional`) |
| `skipSelf: true` | Parent element | NullInjector | Throws |
| `host: true` | Current element | Host component's injector | Throws |

Typical uses: `skipSelf` for nested tree components that find their parent node of the same type; `optional` for plugins that may not be configured; `self` + `optional` in directives that enhance a form control only if one is present on the same element.

## 11. Multi Providers

With `multi: true`, several providers for the same token are collected into an **array**.

```ts
export interface ClaimRule { name: string; check(c: Claim): string | null; }
export const CLAIM_RULES = new InjectionToken<ClaimRule[]>('CLAIM_RULES');

providers: [
  { provide: CLAIM_RULES, multi: true, useValue: { name: 'max', check: (c: Claim) => c.amount > 500000 ? 'Above limit' : null } },
  { provide: CLAIM_RULES, multi: true, useClass: DuplicateClaimRule },
]

// consumer
private rules = inject(CLAIM_RULES);       // ClaimRule[]
validate(c: Claim) { return this.rules.map(r => r.check(c)).filter(Boolean); }
```

Angular itself uses multi providers for `HTTP_INTERCEPTORS` (class interceptors), `NG_VALIDATORS`, `NG_VALUE_ACCESSOR` and app initialisers. **Coming from C#:** like registering several `IClaimRule` implementations and injecting `IEnumerable<IClaimRule>`.

## 12. DI in Standalone Apps vs NgModules

| Concern | Standalone (v19+ default) | NgModule (older style) |
| --- | --- | --- |
| App-wide providers | `bootstrapApplication(App, { providers })` / `app.config.ts` | `AppModule.providers` |
| Feature providers | Route `providers`, `provideX()` | Feature module `providers` |
| Lazy-loaded scope | Route environment injector | Lazy module gets its own injector |
| Library setup | `provideHttpClient()`, `provideRouter()` | `HttpClientModule`, `RouterModule.forRoot()` |
| Singletons in libraries | `providedIn: 'root'` | `forRoot()` / `forChild()` pattern |
| Bridge | `importProvidersFrom(SomeModule)` | n/a |

`importProvidersFrom(LegacyModule)` pulls providers out of an NgModule for use in a standalone config. Migrating Legacy Angular covers the full conversion.

## 13. Angular DI vs ASP.NET Core DI

| ASP.NET Core | Angular | Notes |
| --- | --- | --- |
| `AddSingleton<IClaimsService, ClaimsService>()` | `@Injectable({ providedIn: 'root' })` or `{ provide: ClaimsService, useClass: ... }` in app config | One instance per app (per browser tab) |
| `AddScoped<T>()` (per HTTP request) | Component `providers` or route `providers` | Angular "scope" = a part of the UI tree, not a request |
| `AddTransient<T>()` (new every time) | No direct equivalent | Use a factory function or `new`; component providers give one per component |
| Constructor injection | `inject()` (or constructor) | `inject()` preferred |
| `IOptions<T>` | `InjectionToken<T>` + `useValue` | |
| `IEnumerable<T>` of registrations | `multi: true` providers | |
| Interface as service type | Abstract class or `InjectionToken` | TS interfaces do not exist at runtime |
| Single flat container (+ scopes) | Hierarchical injectors (element + environment trees) | Child can override parent's provider |
| `IServiceProvider.GetService<T>()` | `inject(Injector).get(T)` | Service locator; avoid in app code |
| `IDisposable` on scope end | `ngOnDestroy` / `DestroyRef` on component-provided services | |
| Captive dependency warnings | No equivalent check | Root services injecting component-scoped ones fail with NG0201 instead |

## 14. Practice

**1. Config token.** Create `API_URL` with a default factory from `environment.apiUrl` and use it in `ClaimsService`.

```ts
export const API_URL = new InjectionToken<string>('API_URL', { providedIn: 'root', factory: () => environment.apiUrl });
private baseUrl = `${inject(API_URL)}/api/claims`;
```

**2. Fake service for a demo.** Provide a `FakeClaimsService` that returns the seven sample claims, only in development.

```ts
providers: [
  environment.useFakeApi ? { provide: ClaimsService, useClass: FakeClaimsService } : [],
]
// FakeClaimsService.getClaims() => of({ items: SAMPLE, page: 1, pageSize: 10, totalCount: 7, totalPages: 1 })
```

**3. Per-panel state.** Show two claims lists side by side (Pending and Settled), each with its own `ClaimsFilterState`.

```ts
@Component({ selector: 'app-claims-panel', providers: [ClaimsFilterState], ... })
export class ClaimsPanelComponent {
  initialStatus = input.required<ClaimStatus>();
  filter = inject(ClaimsFilterState);
  constructor() { effect(() => this.filter.status.set(this.initialStatus())); }
}
```

**4. Optional analytics.** Inject `AnalyticsService` optionally so the app still runs if it is not provided.

```ts
private analytics = inject(AnalyticsService, { optional: true });
track(e: string) { this.analytics?.track(e); }
```

**5. Validation rules.** Register two `CLAIM_RULES` with `multi: true` and verify claim 1005 (250000) passes the 500000 limit rule.

```ts
inject(CLAIM_RULES).map(r => r.check(claim1005)).filter(Boolean);   // []
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Services hold API calls, shared state and reusable logic; components inject them.
- `@Injectable({ providedIn: 'root' })` creates a tree-shakable app-wide singleton.
- Prefer `inject()`; it works in field initialisers, constructors and functional APIs, but only in an injection context.
- Providers map tokens to recipes: `useClass`, `useValue`, `useFactory`, `useExisting`.
- Use `InjectionToken<T>` for config and non-class values; abstract classes work as interface-like tokens.
- Resolution walks element injectors up the component tree, then environment injectors (route, root, platform).
- Component `providers` create one instance per component; adding a root service there creates an unwanted second instance.
- Configure the app with `provideX()` functions in `app.config.ts`; build your own with `makeEnvironmentProviders`.
- `optional`, `self`, `skipSelf`, `host` control where lookup starts and stops.
- `multi: true` collects several providers into an array.

**Cheat sheet**

```ts
@Injectable({ providedIn: 'root' }) export class ClaimsService { private http = inject(HttpClient); }
@Injectable() export class ClaimsFilterState { status = signal<ClaimStatus | 'All'>('All'); }

export const API_URL = new InjectionToken<string>('API_URL', { providedIn: 'root', factory: () => environment.apiUrl });

providers: [
  { provide: ClaimsService, useClass: FakeClaimsService },
  { provide: CLAIMS_CONFIG, useValue: { pageSize: 10 } },
  { provide: LoggerService, useFactory: () => new ConsoleLogger(inject(LOCALE_ID)) },
  { provide: AuditLogger, useExisting: LoggerService },
  { provide: CLAIM_RULES, multi: true, useClass: MaxAmountRule },
]

@Component({ providers: [ClaimsFilterState] })           // per component instance
{ path: 'claims', providers: [ClaimsStore], loadChildren: ... }   // per route subtree

inject(LoggerService, { optional: true });
inject(TreeNode, { skipSelf: true, optional: true });
export function provideClaims(): EnvironmentProviders { return makeEnvironmentProviders([...]); }
runInInjectionContext(this.injector, () => inject(X));
```

**Checklist**

- [ ] Generate a root service and inject it with `inject()`
- [ ] Build `ClaimsService` with a private writable signal and public read-only signals
- [ ] Create `API_URL` and `CLAIMS_CONFIG` injection tokens
- [ ] Swap a real service for a fake with `useClass`
- [ ] Scope state to a component with `providers` and share it with child components
- [ ] Add route-level providers for a feature
- [ ] Use `optional` and `skipSelf` resolution options
- [ ] Register multi providers and consume the array
- [ ] Explain how Angular lifetimes map to Singleton/Scoped/Transient

**Interview questions (short answers)**

1. **What is a service in Angular?** A class (usually `@Injectable`) holding logic or state, created and supplied by DI.
2. **What does `providedIn: 'root'` do?** Registers a tree-shakable singleton in the root environment injector.
3. **`inject()` vs constructor injection?** Same result; `inject()` also works in functions and avoids constructor boilerplate, but needs an injection context.
4. **What is an injection context?** The synchronous phase where Angular creates a class or runs a factory/guard/interceptor; `inject()` only works there.
5. **What is a provider?** A mapping from a token to a recipe for producing the value.
6. **`useClass` vs `useExisting`?** `useClass` creates a new instance; `useExisting` aliases an already-provided token's instance.
7. **Why `InjectionToken`?** Interfaces and primitives have no runtime identity; the token object is the key.
8. **How does Angular resolve a dependency?** Up the element injector tree, then environment injectors (route, root, platform); throws NG0201 if not found.
9. **What happens if you add a root service to a component's `providers`?** That component subtree gets a separate new instance.
10. **What are route-level providers?** `providers` on a route create an environment injector for that route subtree.
11. **What does `skipSelf` do?** Starts lookup at the parent injector, ignoring the current element.
12. **What are multi providers?** Several providers for one token collected into an array, e.g. validators or rules.
13. **How do you share config like the API URL?** An `InjectionToken<string>` with a factory or `useValue` in `app.config.ts`.
14. **What replaces `APP_INITIALIZER`?** `provideAppInitializer(() => ...)` (v19+), which runs in an injection context.
15. **How does Angular DI compare to ASP.NET Core?** Root = Singleton; component/route providers act like scopes tied to the UI tree; no built-in Transient; injectors are hierarchical.
