# TypeScript for Angular

The TypeScript features Angular code relies on every day: classes and access modifiers, interfaces and union types for the Claims Portal models, generics, decorators, strict mode, and the newer operators like `satisfies`. Each feature is shown the way Angular uses it, with C# comparisons.

## 1. Why TypeScript Matters in Angular

Angular is written in TypeScript and its tooling assumes TypeScript. The compiler (`ngc`) type-checks your **templates** as well as your classes, so a typo like `{{ claim.patientNmae }}` is a build error, not a blank cell at run time.

- Angular 20 needs TypeScript 5.8+, Angular 21 TypeScript 5.9+ (each Angular major supports a narrow TS range; `ng update` bumps it for you).
- TypeScript is erased at build time. Types do not exist at run time, so you cannot `instanceof` an interface or inject by interface (Services & Dependency Injection shows `InjectionToken` for that).
- `ng new` creates a project with `strict: true` and Angular's strict template checks on. Keep them on.

**Coming from C#:** TypeScript's syntax is close to C#: classes, interfaces, generics, access modifiers, `readonly`, enums. The big differences are **structural typing** (shapes matter, not names), **union types**, and **types disappear at run time**.

## 2. Classes, Access Modifiers and `readonly`

Components, services, directives and pipes are all classes.

```ts
// src/app/features/claims/claims-summary.ts
import { Component } from '@angular/core';

@Component({
  selector: 'app-claims-summary',
  template: `<p>{{ title }}: {{ count }} claims</p>`,
})
export class ClaimsSummaryComponent {
  title = 'Pending claims';           // public by default: usable in the template
  protected count = 2;                // protected: usable in the template, hidden from other classes
  private readonly maxRows = 50;      // private: class only; readonly: cannot be reassigned
  #auditCount = 0;                    // ECMAScript private field: truly private at run time

  protected refresh(): void {
    this.#auditCount++;
    this.count = Math.min(this.count, this.maxRows);
  }
}
```

| Modifier | Visible in class | In template | From other classes | Notes |
| --- | --- | --- | --- | --- |
| `public` (default) | Yes | Yes | Yes | Use for the component's public API |
| `protected` | Yes | **Yes** | Subclasses only | Recommended for members used only by the template |
| `private` | Yes | **No** (compile error) | No | Compile-time only |
| `#field` | Yes | No | No | Enforced by JavaScript at run time |
| `readonly` | Can be combined with any of the above | | | Set once (field initialiser or constructor) |

The Angular style guide recommends `protected` for template-only members and `readonly` for fields Angular initialises such as `input()`, `output()` and injected services:

```ts
export class ClaimRowComponent {
  readonly claim = input.required<Claim>();
  readonly selected = output<number>();
  private readonly claimsService = inject(ClaimsService);
}
```

`readonly` on a signal field means the **field** cannot point to a different signal; the signal's value can still change with `.set()`. Same as `readonly List<T>` in C#.

## 3. Parameter Properties and Why `inject()` Replaced Constructor Injection

A **parameter property** declares and assigns a field from a constructor parameter in one step:

```ts
// Older style: constructor injection with parameter properties
@Injectable({ providedIn: 'root' })
export class ClaimsService {
  constructor(private http: HttpClient, private auth: AuthService) {}   // creates this.http and this.auth
}
```

Modern Angular uses the `inject()` function in field initialisers instead:

```ts
// Modern style (v14+, recommended)
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
}
```

Why `inject()` won:

- **Inheritance:** a subclass does not have to repeat the base class constructor parameters and call `super(...)`.
- **Works in functions:** functional guards, resolvers and interceptors have no constructor; they call `inject()` directly.
- **Field order:** later field initialisers can use injected services (`readonly claims = toSignal(this.claimsService.getAll())`).
- **Type inference:** the type comes from the token; no decorators like `@Inject(TOKEN)` on parameters.
- **TC39 decorators and `useDefineForClassFields`:** parameter properties interact awkwardly with standard class-field semantics; `inject()` avoids that.

Run the migration on existing code with `ng generate @angular/core:inject`. `inject()` only works in an **injection context**: field initialisers, constructors, factory functions and functions called from them, or inside `runInInjectionContext`.

Parameter properties are still fine for plain classes that are not part of DI.

## 4. Interfaces and Types for Models

API data is modelled with **interfaces** (or `type` aliases). They describe the JSON shape; nothing is generated at run time.

```ts
// src/app/features/claims/claim.model.ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';

export interface Claim {
  claimId: number;
  policyNo: string;
  patientName: string;
  hospitalName: string;
  claimDate: string;                 // JSON has no Date type: keep as ISO string, format with the date pipe
  amount: number;
  approvedAmount: number | null;     // null until approved
  status: ClaimStatus;
}

export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number; }
export interface CreateClaimRequest { policyId: number; hospitalId: number; claimDate: string; amount: number; }
```

**`interface` vs `type`**

| | `interface` | `type` |
| --- | --- | --- |
| Object shapes | Yes | Yes |
| Union / literal types | No | Yes (`'A' \| 'B'`) |
| `extends` / declaration merging | Yes | Intersections (`A & B`) |
| Typical use in Angular | Models, DTOs | Unions, function types, mapped types |

Use `interface` for objects and `type` for unions; either is fine as long as the project is consistent.

**Structural typing:** any object with the right properties is a `Claim`. The API response does not need to be "constructed"; `http.get<Claim>(...)` just **asserts** the shape. TypeScript does not validate it at run time. If the API might send something else, validate (for example with Zod) at the boundary.

**Optional properties** use `?`: `interface ClaimsQuery { status?: ClaimStatus; hospitalId?: number; page: number; pageSize: number; sortBy?: keyof Claim; sortDir?: 'asc' | 'desc'; }`.

## 5. Union and Literal Types

A **literal type** is a single exact value; a **union** is "one of these". `ClaimStatus` is a union of string literals, so the compiler rejects `'Aproved'` and knows every possible value.

```ts
function badgeClass(status: ClaimStatus): string {
  switch (status) {
    case 'Pending':  return 'badge-warning';
    case 'Approved': return 'badge-info';
    case 'Rejected': return 'badge-danger';
    case 'Settled':  return 'badge-success';
    default: {
      const unreachable: never = status;   // compile error if a new status is added and not handled
      return unreachable;
    }
  }
}
```

**Narrowing:** TypeScript tracks checks and narrows types inside branches. Angular templates narrow too (`@if (claim.approvedAmount !== null)` makes `approvedAmount` a `number` inside the block, with `strictTemplates`).

```ts
type LoadState<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; data: T };            // discriminated union: `kind` is the discriminator

function describe(s: LoadState<Claim[]>): string {
  if (s.kind === 'loaded') return `${s.data.length} claims`;   // s.data is available only here
  if (s.kind === 'error') return s.message;
  return 'Loading...';
}
```

**Coming from C#:** C# has no direct equivalent of string literal unions; you would use an enum. Discriminated unions resemble a record hierarchy with pattern matching (`switch` on type).

## 6. Generics

Generics work as in C#: a type parameter filled in by the caller.

```ts
// A reusable paged result, used for claims and hospitals
const page: PagedResult<Claim> = { items: [], page: 1, pageSize: 10, totalCount: 0, totalPages: 0 };

// Generic function with a constraint
function byId<T extends { claimId: number }>(items: T[], id: number): T | undefined {
  return items.find((x) => x.claimId === id);
}
```

Angular APIs are generic everywhere:

```ts
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api/claims`;

  getClaims(query: ClaimsQuery): Observable<PagedResult<Claim>> {          // Observable<T>: a stream of T
    const params = new HttpParams({ fromObject: { ...query } as Record<string, string | number> });
    return this.http.get<PagedResult<Claim>>(this.baseUrl, { params });   // get<T> asserts the body type
  }

  getClaim(id: number): Observable<Claim> {
    return this.http.get<Claim>(`${this.baseUrl}/${id}`);
  }
}
```

| Generic API | Meaning |
| --- | --- |
| `signal<Claim[]>([])` | Writable signal holding `Claim[]` |
| `computed<number>(() => ...)` | Usually inferred; explicit type is optional |
| `input.required<Claim>()` | Required input of type `Claim` |
| `output<number>()` | Event that emits a `number` |
| `Observable<T>` | RxJS stream of `T` (RxJS Essentials for Angular) |
| `InjectionToken<T>` | DI token for a non-class value |
| `FormControl<string \| null>` | Typed reactive form control |

`Observable<T>` is roughly `IObservable<T>` / `IAsyncEnumerable<T>` in .NET; `Promise<T>` is roughly `Task<T>`.

## 7. Decorators: What `@Component` Really Is

A decorator is a function applied to a class or member with `@name(...)`. Angular uses decorators to attach **metadata** that its compiler reads.

```ts
@Component({
  selector: 'app-status-badge',             // where it appears: <app-status-badge>
  template: `<span [class]="'badge badge-' + status()">{{ status() }}</span>`,
  styles: `.badge { padding: 2px 8px; border-radius: 12px; }`,
})
export class StatusBadgeComponent {
  readonly status = input.required<ClaimStatus>();
}
```

What happens:

1. At build time the Angular compiler reads the metadata object (selector, template, imports).
2. It compiles the template into JavaScript instructions and adds a static definition (internally `ɵcmp`) to the class.
3. The decorator itself is removed from production output. The class is just a class plus generated code.

| Decorator | Purpose | Modern alternative for members |
| --- | --- | --- |
| `@Component` | Class is a component | (still used) |
| `@Directive` | Class is a directive | (still used) |
| `@Pipe` | Class is a pipe | (still used) |
| `@Injectable` | Class can be created by DI | (still used) |
| `@Input()`, `@Output()` | Component inputs/outputs | `input()`, `output()`, `model()` |
| `@ViewChild()`, `@ContentChild()` | Query child elements | `viewChild()`, `contentChild()` |
| `@HostBinding()`, `@HostListener()` | Bind to the host element | `host: { ... }` in metadata |
| `@Inject(TOKEN)` | Constructor parameter token | `inject(TOKEN)` |

So the class-level decorators stay; member decorators are being replaced by **signal-based functions**.

**Coming from C#:** decorators look like attributes (`[ApiController]`), and like attributes they mostly carry metadata. The difference: an attribute is read by reflection at run time; Angular's decorators are consumed by the compiler at build time.

## 8. Strict Mode and `strictTemplates`

`ng new` generates:

```json
// tsconfig.json (excerpt)
{
  "compilerOptions": {
    "strict": true,
    "noImplicitOverride": true,
    "noPropertyAccessFromIndexSignature": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true
  },
  "angularCompilerOptions": {
    "strictInjectionParameters": true,
    "strictInputAccessModifiers": true,
    "strictTemplates": true
  }
}
```

- `strict` turns on `strictNullChecks`, `noImplicitAny`, `strictPropertyInitialization` and more. `null` and `undefined` must be handled explicitly, like C# nullable reference types with warnings as errors.
- `strictTemplates` type-checks templates: input types, event `$event` types, `@for` item types, and narrowing in `@if`.

```ts
@Component({
  selector: 'app-claim-amount',
  imports: [StatusBadgeComponent],
  template: `
    <!-- build error: Property 'patientNmae' does not exist on type 'Claim' -->
    <p>{{ claim().patientNmae }}</p>
    <!-- build error with strictTemplates: Type 'string' is not assignable to type 'ClaimStatus' -->
    <app-status-badge [status]="'Aproved'" />
  `,
})
export class ClaimAmountComponent { readonly claim = input.required<Claim>(); }
```

`strictPropertyInitialization` means a field must be initialised. Signal APIs solve the classic "`@Input() claim!: Claim`" problem: `input.required<Claim>()` is always initialised (it is a signal), and Angular errors at run time if the parent forgets to bind it.

## 9. Non-Null Assertion vs Optional Chaining vs Nullish Coalescing

```ts
const claim: Claim | undefined = claims.find((c) => c.claimId === 1002);

claim!.amount;                 // non-null assertion: "trust me, not null". No runtime check. Crashes if wrong.
claim?.amount;                 // optional chaining: undefined if claim is null/undefined
claim?.approvedAmount ?? 0;    // nullish coalescing: 0 if left side is null or undefined (not if 0)
claim?.approvedAmount || 0;    // logical OR: also replaces 0 and '' (often a bug for amounts)
```

| Operator | When to use |
| --- | --- |
| `?.` | Value may genuinely be missing; render nothing or fall back |
| `??` | Provide a default for `null`/`undefined` only |
| `!` | You know better than the compiler (e.g. after a guard TS cannot see); use rarely |
| `@if (x; as y)` in templates | Narrow once and use `y` safely inside the block |

In templates, `?.` is the "safe navigation operator": `{{ claim()?.patientName }}`. With `strictTemplates`, Angular warns when `?.` is used on a value that can never be null (extended diagnostic `NG8107`), and when `??` is unnecessary (`NG8102`).

## 10. Enums vs Union Types

```ts
// Enum: generates a runtime object
export enum ClaimStatusEnum { Pending = 'Pending', Approved = 'Approved', Rejected = 'Rejected', Settled = 'Settled' }

// Union: zero runtime cost
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';

// Union + const array when you also need the list at run time (e.g. for a filter dropdown)
export const CLAIM_STATUSES = ['Pending', 'Approved', 'Rejected', 'Settled'] as const;
export type ClaimStatusFromList = (typeof CLAIM_STATUSES)[number];   // same union
```

| | Enum | String-literal union |
| --- | --- | --- |
| Runtime object | Yes | No (add a `const` array if needed) |
| JSON compatibility | String enums match; numeric enums do not match string JSON | Matches string JSON directly |
| Use in template | Must expose it on the component (`protected readonly Status = ClaimStatusEnum`) | Compare to string literals directly |
| Typical Angular code | Older codebases | Modern codebases (this section) |

The Claims API serialises status as a string, so a union type matches it exactly. In C#, configure `JsonStringEnumConverter` so the API sends `"Pending"` rather than `0`.

## 11. `satisfies` and Utility Types

**`satisfies`** checks that a value matches a type while keeping the value's more specific inferred type.

```ts
// Each status must have a label and class; keys are checked, and literal values stay precise
export const STATUS_META = {
  Pending:  { label: 'Pending',  css: 'badge-warning' },
  Approved: { label: 'Approved', css: 'badge-info' },
  Rejected: { label: 'Rejected', css: 'badge-danger' },
  Settled:  { label: 'Settled',  css: 'badge-success' },
} satisfies Record<ClaimStatus, { label: string; css: string }>;   // missing or extra key = error

// Routes: check the type without widening
export const routes = [
  { path: 'claims', loadComponent: () => import('./features/claims/claims-list/claims-list.component').then((m) => m.ClaimsListComponent) },
] satisfies Routes;
```

**Utility types** derive new types from existing ones:

| Utility | Example | Result |
| --- | --- | --- |
| `Partial<T>` | `Partial<Claim>` | All properties optional (patch payloads) |
| `Required<T>` | `Required<ClaimsQuery>` | All properties required |
| `Readonly<T>` | `Readonly<Claim>` | Properties cannot be reassigned |
| `Pick<T, K>` | `Pick<Claim, 'claimId' \| 'status'>` | Only those properties |
| `Omit<T, K>` | `Omit<Claim, 'claimId'>` | All except those |
| `Record<K, V>` | `Record<ClaimStatus, number>` | Object with those keys (totals by status) |
| `keyof T` | `keyof Claim` | `'claimId' \| 'policyNo' \| ...` (sort columns) |
| `ReturnType<F>` | `ReturnType<typeof buildQuery>` | Return type of a function |
| `NonNullable<T>` | `NonNullable<number \| null>` | `number` |

```ts
type ClaimRow = Pick<Claim, 'claimId' | 'patientName' | 'amount' | 'status'>;
type UpdateClaimRequest = Partial<Omit<Claim, 'claimId' | 'status'>>;

const totals: Record<ClaimStatus, number> = { Pending: 135000, Approved: 30000, Rejected: 85000, Settled: 355000 };
```

## 12. Other Everyday Features

- **Arrow functions** keep `this` from the surrounding class: `this.claims().filter((c) => c.status === this.filter())`.
- **Template literals:** `` `${environment.apiUrl}/api/claims/${id}` ``.
- **Destructuring and spread:** `const { items, totalCount } = page;` and immutable updates `this.claims.update((list) => [...list, created])`.
- **`as const`:** freezes literals to their narrowest types (`['asc', 'desc'] as const`).
- **Type-only imports:** `import type { Claim } from './claim.model';` erased completely from output.
- **`async`/`await`:** works with Promises; Angular HTTP returns Observables, so use `firstValueFrom(obs)` when you want a Promise.
- **`unknown` over `any`:** forces a check before use (catch blocks are `unknown` under strict).

## 13. C# and TypeScript Side by Side

| C# | TypeScript | Notes |
| --- | --- | --- |
| `class Claim { public int ClaimId { get; set; } }` | `interface Claim { claimId: number; }` | DTOs are usually interfaces in TS |
| `int`, `decimal`, `double` | `number` | One numeric type (use integer paise or a decimal library for money maths) |
| `string?` / nullable reference types | `string \| null` | Unions model nullability |
| `enum ClaimStatus { ... }` | `type ClaimStatus = 'Pending' \| ...` | Unions preferred |
| `List<Claim>` | `Claim[]` or `Array<Claim>` | |
| `Dictionary<string, int>` | `Record<string, number>` or `Map<string, number>` | |
| `Task<T>` | `Promise<T>` | Angular HTTP uses `Observable<T>` |
| `IObservable<T>` (Rx.NET) | `Observable<T>` (RxJS) | Same ReactiveX ideas |
| `[Attribute]` | `@Decorator()` | TS decorators are compiled by Angular at build time |
| `readonly` field | `readonly` field | Same |
| Constructor injection | `inject()` (or constructor injection, older style) | |
| `x?.Y`, `x ?? y` | `x?.y`, `x ?? y` | Same |
| `null!` | `x!` | Same idea: suppress the null check |
| `is` pattern matching | Type guards (`x is Claim`), `in`, `typeof` | |
| Nominal typing | Structural typing | Same shape = same type in TS |
| `record` with `with` | Spread `{ ...claim, status: 'Approved' }` | Immutable updates |
| LINQ `Where`, `Select`, `Sum` | `filter`, `map`, `reduce` | |

## 14. Practice

1. **Task:** Write a type for the claims list filter: optional status (any `ClaimStatus` or `'All'`), optional hospital ID, page, page size, sort column (a key of `Claim`) and direction. **Solution:**
   ```ts
   export interface ClaimsFilter {
     status?: ClaimStatus | 'All';
     hospitalId?: number;
     page: number;
     pageSize: number;
     sortBy?: keyof Claim;
     sortDir?: 'asc' | 'desc';
   }
   ```
2. **Task:** Compute totals by status from the sample claims with a typed `Record`. **Solution:**
   ```ts
   function totalsByStatus(claims: Claim[]): Record<ClaimStatus, number> {
     const totals: Record<ClaimStatus, number> = { Pending: 0, Approved: 0, Rejected: 0, Settled: 0 };
     for (const c of claims) totals[c.status] += c.amount;
     return totals;   // sample data: Pending 135000, Approved 30000, Rejected 85000, Settled 355000
   }
   ```
3. **Task:** Convert this service to `inject()`: `constructor(private http: HttpClient) {}`. **Solution:** `private readonly http = inject(HttpClient);` and remove the constructor (or run `ng generate @angular/core:inject`).
4. **Task:** Make a status → CSS class map that fails to compile if a status is missing, without losing literal types. **Solution:** `const css = { Pending: 'warn', Approved: 'info', Rejected: 'danger', Settled: 'ok' } as const satisfies Record<ClaimStatus, string>;`
5. **Task:** Show the paid amount: `approvedAmount` if not null, otherwise `0`, without treating a real `0` as missing. **Solution:** `const paid = claim.approvedAmount ?? 0;` (`||` would also work here by luck, but `??` states the intent).

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Angular type-checks templates too; keep `strict` and `strictTemplates` on.
- Use `protected` for template-only members and `readonly` for `input()`, `output()` and injected fields; `private` members are not usable in templates.
- Use `inject()` in field initialisers; constructor parameter properties are older style.
- Model API data with interfaces; use string-literal unions for statuses rather than enums.
- `http.get<T>()` only asserts the type; nothing is validated at run time.
- Generics appear in `signal<T>`, `input<T>`, `Observable<T>`, `PagedResult<T>`.
- Class decorators (`@Component`, `@Injectable`) are compile-time metadata; member decorators are being replaced by signal functions.
- Prefer `?.` and `??` to `!`; use `satisfies` to check objects without widening.

**Cheat sheet**

```ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';
export interface Claim { claimId: number; amount: number; approvedAmount: number | null; status: ClaimStatus; /* ... */ }
export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number; }

export class ClaimRowComponent {
  readonly claim = input.required<Claim>();          // signal input
  readonly approve = output<number>();               // event
  private readonly svc = inject(ClaimsService);      // DI
  protected readonly paid = computed(() => this.claim().approvedAmount ?? 0);
}

type ClaimRow = Pick<Claim, 'claimId' | 'status'>;
type Patch = Partial<Omit<Claim, 'claimId'>>;
const totals: Record<ClaimStatus, number> = { Pending: 0, Approved: 0, Rejected: 0, Settled: 0 };
const meta = { Pending: 'warn', Approved: 'info', Rejected: 'danger', Settled: 'ok' } satisfies Record<ClaimStatus, string>;
const STATUSES = ['Pending', 'Approved', 'Rejected', 'Settled'] as const;
```

**Checklist**

- [ ] Write the `Claim`, `ClaimStatus` and `PagedResult<T>` types from memory
- [ ] Explain `public` vs `protected` vs `private` for template access
- [ ] Replace constructor injection with `inject()`
- [ ] Use a discriminated union with exhaustive `never` checking
- [ ] Type an `HttpClient.get<T>` call returning `Observable<PagedResult<Claim>>`
- [ ] Explain what `@Component` does at build time
- [ ] Turn on and understand `strictTemplates`
- [ ] Choose between `?.`, `??` and `!`
- [ ] Use `Pick`, `Omit`, `Partial`, `Record` and `satisfies`

**Interview questions (short answers)**

1. **Why does Angular use TypeScript?** Static types for large codebases, tooling support, and type-checking of templates by the Angular compiler.
2. **Can a template use a `private` member?** No; templates can use `public` and `protected` members only.
3. **What is a parameter property?** A constructor parameter with a modifier (`private http: HttpClient`) that declares and assigns a field in one step.
4. **Why prefer `inject()` over constructor injection?** Works in functions, simplifies inheritance, allows use in later field initialisers, and avoids decorator parameter metadata.
5. **Interface vs type alias?** Both describe object shapes; only `type` can express unions and mapped types; interfaces support declaration merging and `extends`.
6. **Why string-literal unions instead of enums?** Zero runtime cost, match JSON strings directly, and can be compared directly in templates.
7. **What does `http.get<Claim>()` guarantee?** Only the compile-time type; the response is not validated at run time.
8. **What is a decorator in Angular?** A function that attaches metadata; Angular's compiler reads it at build time to generate component, directive, pipe or injectable definitions.
9. **What does `strictTemplates` do?** Type-checks bindings, inputs, events and control-flow narrowing inside templates.
10. **`?.` vs `!`?** `?.` safely returns `undefined` when the value is missing; `!` tells the compiler to assume non-null with no runtime check.
11. **`??` vs `||`?** `??` falls back only on `null`/`undefined`; `||` also falls back on `0`, `''` and `false`.
12. **What does `satisfies` do?** Checks a value against a type without changing the value's inferred (narrower) type.
13. **What is structural typing?** Types are compatible if their shapes match, regardless of names.
14. **What is `keyof Claim`?** A union of the property names of `Claim`, useful for typed sort columns.
