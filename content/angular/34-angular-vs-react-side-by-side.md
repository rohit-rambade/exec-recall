# Angular vs React Side by Side

The same Claims Portal features written in both frameworks, Angular 20/21 (`ts`) next to React 19 (`tsx`), followed by the differences in philosophy, learning curve, ecosystem, performance and team fit, and a decision table. React references point to pages in the React section by title.

## 1. The Big Picture

| | Angular | React |
| --- | --- | --- |
| What it is | Full framework (router, HTTP, forms, DI, i18n, testing, CLI) | UI library; you pick router, data, forms, state |
| Language | TypeScript, required | JavaScript or TypeScript |
| Templates | HTML templates with Angular syntax (`@if`, `[prop]`, `(event)`) | JSX: markup inside TypeScript |
| Reactivity | Signals (`signal`, `computed`, `effect`), fine-grained | Re-render the component on state change, diff the virtual DOM |
| Code organisation | Classes + decorators + DI | Functions + hooks |
| Tooling | Angular CLI (esbuild/Vite under the hood) | Vite, Next.js, or other meta-frameworks |
| Release rhythm | Major every 6 months, `ng update` migrations | Less frequent majors; ecosystem moves independently |

Both build the same SPA against the same .NET Claims API. The differences are in how much is decided for you.

## 2. A Component with Inputs / Props

```ts
// Angular: status-badge.component.ts
import { Component, computed, input } from '@angular/core';
import { ClaimStatus } from '../features/claims/claim.model';

@Component({
  selector: 'app-status-badge',
  template: `<span class="badge" [class]="'badge-' + css()">{{ status() }}</span>`,
  styles: `.badge { padding: 2px 8px; border-radius: 12px; }`,
})
export class StatusBadgeComponent {
  readonly status = input.required<ClaimStatus>();
  readonly compact = input(false);
  protected readonly css = computed(() => this.status().toLowerCase());
}
// usage: <app-status-badge [status]="claim.status" />
```

```tsx
// React: StatusBadge.tsx
import type { ClaimStatus } from '../features/claims/types';

type Props = { status: ClaimStatus; compact?: boolean };

export function StatusBadge({ status, compact = false }: Props) {
  return <span className={`badge badge-${status.toLowerCase()}`}>{status}</span>;
}
// usage: <StatusBadge status={claim.status} />
```

Angular inputs are signals read with `()`. React props are plain function arguments. Styles: Angular scopes component styles by default; React needs CSS Modules, Tailwind or CSS-in-JS (React: Styling in React).

## 3. Local State: `signal` vs `useState`

```ts
// Angular
@Component({
  selector: 'app-counter',
  template: `<button (click)="increment()">Clicked {{ count() }} times</button>`,
})
export class CounterComponent {
  protected readonly count = signal(0);
  increment() { this.count.update(c => c + 1); }
}
```

```tsx
// React
export function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(c => c + 1)}>Clicked {count} times</button>;
}
```

A signal update marks only the views that read it for refresh; the class instance lives for the component's lifetime. In React the whole function re-runs on every state change, and values persist only through hooks.

## 4. Derived State: `computed` vs `useMemo`

```ts
// Angular
readonly claims = input.required<Claim[]>();
readonly pendingTotal = computed(() =>
  this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));   // 135000
```

```tsx
// React
const pendingTotal = useMemo(
  () => claims.filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0),
  [claims],
);
// often just compute inline; React Compiler (React: React 19 Features) can memoise automatically
```

`computed` tracks its dependencies automatically and caches until one changes. `useMemo` needs a dependency array and is an optimisation hint; forgetting a dependency gives stale values (React: useRef, useMemo & useCallback).

## 5. Side Effects: `effect` vs `useEffect`

```ts
// Angular: save filters to localStorage whenever they change
constructor() {
  effect(() => localStorage.setItem('claims.filter', JSON.stringify(this.filter())));
}
```

```tsx
// React
useEffect(() => {
  localStorage.setItem('claims.filter', JSON.stringify(filter));
}, [filter]);
```

Both are for syncing with the outside world, not for deriving state. Angular effects track signals automatically and are cleaned up with the component; React effects run after render, need dependency arrays and return a cleanup function. Angular also has lifecycle hooks (`ngOnInit`, `ngOnDestroy`) and `DestroyRef` (Lifecycle Hooks); React uses `useEffect` for all of them (React: useEffect & Side Effects).

## 6. Lists: `@for` vs `map`

```html
<!-- Angular -->
<ul>
  @for (c of claims(); track c.claimId) {
    <li>{{ c.patientName }}: {{ c.amount | inr }}</li>
  } @empty {
    <li>No claims</li>
  }
</ul>
```

```tsx
// React
<ul>
  {claims.length === 0 ? <li>No claims</li> :
    claims.map(c => <li key={c.claimId}>{c.patientName}: {formatInr(c.amount)}</li>)}
</ul>
```

`track` and `key` do the same job: identify items so DOM nodes are reused. Angular makes `track` mandatory and has a built-in `@empty`.

## 7. Conditional Rendering

```html
<!-- Angular -->
@if (loading()) {
  <app-spinner />
} @else if (error(); as err) {
  <p role="alert">{{ err }}</p>
} @else {
  <app-claims-table [claims]="claims()" />
}

@switch (claim().status) {
  @case ('Pending') { <app-decision-panel /> }
  @case ('Rejected') { <p>Rejected</p> }
  @default { <p>No action needed</p> }
}
```

```tsx
// React
{loading ? <Spinner /> : error ? <p role="alert">{error}</p> : <ClaimsTable claims={claims} />}

{claim.status === 'Pending' && <DecisionPanel />}
```

Angular has explicit block syntax (Built-in Control Flow & Directives); React uses JavaScript expressions (`&&`, ternaries, early `return`).

## 8. Events and Outputs

```ts
// Angular: child emits, parent listens
@Component({
  selector: 'app-approve-button',
  template: `<button (click)="approve.emit(claimId())">Approve</button>`,
})
export class ApproveButtonComponent {
  readonly claimId = input.required<number>();
  readonly approve = output<number>();
}
// parent: <app-approve-button [claimId]="c.claimId" (approve)="onApprove($event)" />
```

```tsx
// React: callbacks are just props
function ApproveButton({ claimId, onApprove }: { claimId: number; onApprove: (id: number) => void }) {
  return <button onClick={() => onApprove(claimId)}>Approve</button>;
}
// parent: <ApproveButton claimId={c.claimId} onApprove={handleApprove} />
```

Two-way binding: Angular has `model()` and `[(value)]`; React always lifts state and passes `value` + `onChange` (Component Communication vs React: Components & Props).

## 9. Forms: Reactive Forms vs React Hook Form + Zod

```ts
// Angular
@Component({
  selector: 'app-new-claim',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <input type="number" formControlName="amount" />
      @if (form.controls.amount.hasError('min')) { <span>Amount must be at least 1</span> }
      <button [disabled]="form.invalid">Save</button>
    </form>`,
})
export class NewClaimComponent {
  protected readonly form = inject(NonNullableFormBuilder).group({
    policyId: [0, [Validators.required, Validators.min(1)]],
    hospitalId: [0, Validators.min(1)],
    claimDate: ['', Validators.required],
    amount: [0, [Validators.required, Validators.min(1)]],
  });
  save() { this.api.createClaim(this.form.getRawValue()).subscribe(); }
  private readonly api = inject(ClaimsService);
}
```

```tsx
// React
const schema = z.object({
  policyId: z.coerce.number().min(1),
  hospitalId: z.coerce.number().min(1),
  claimDate: z.string().min(1, 'Required'),
  amount: z.coerce.number().min(1, 'Amount must be at least 1'),
});
type FormValues = z.infer<typeof schema>;

export function NewClaimForm() {
  const { register, handleSubmit, formState: { errors, isValid } } =
    useForm<FormValues>({ resolver: zodResolver(schema), mode: 'onChange' });
  const [createClaim] = useCreateClaimMutation();
  return (
    <form onSubmit={handleSubmit(v => createClaim(v))}>
      <input type="number" {...register('amount')} />
      {errors.amount && <span>{errors.amount.message}</span>}
      <button disabled={!isValid}>Save</button>
    </form>
  );
}
```

Angular ships forms (typed reactive forms, template-driven forms, and experimental Signal Forms in v21). React relies on libraries (React: Forms with React Hook Form & Zod). Zod schemas can be shared with other code; Angular validators are functions on controls.

## 10. Routing: Angular Router vs React Router 7

```ts
// Angular
export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login.component').then(m => m.LoginComponent) },
  { path: 'claims', canActivate: [authGuard], loadChildren: () => import('./claims.routes').then(m => m.CLAIMS_ROUTES) },
  { path: '**', component: NotFoundComponent },
];
// reading a param: readonly id = input.required<string>();   (withComponentInputBinding)
```

```tsx
// React
const router = createBrowserRouter([
  { path: '/login', lazy: () => import('./routes/login') },
  { element: <RequireAuth />, children: [
      { path: '/claims', lazy: () => import('./routes/claims') },
  ]},
  { path: '*', element: <NotFound /> },
]);
// reading a param: const { claimId } = useParams();
```

Angular guards (`CanActivateFn`) and resolvers are built in (Route Guards & Resolvers). React Router uses wrapper components or `loader` functions for the same job (React: React Router).

## 11. Data Fetching: HttpClient / httpResource vs RTK Query

```ts
// Angular
@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  getClaims(q: ClaimsQuery) {
    return this.http.get<PagedResult<Claim>>(`${environment.apiUrl}/api/claims`, { params: { ...q } });
  }
}

// in a component (httpResource: v19.2+, experimental/preview depending on version)
readonly status = signal<ClaimStatus>('Pending');
readonly claims = httpResource<PagedResult<Claim>>(() => ({
  url: `${environment.apiUrl}/api/claims`,
  params: { status: this.status(), page: 1, pageSize: 10 },
}));
// template: @if (claims.isLoading()) {...} @for (c of claims.value()?.items ?? []; track c.claimId) {...}
```

```tsx
// React (RTK Query)
export const claimsApi = createApi({
  reducerPath: 'claimsApi',
  baseQuery: fetchBaseQuery({ baseUrl: `${import.meta.env.VITE_API_URL}/api` }),
  tagTypes: ['Claim'],
  endpoints: b => ({
    getClaims: b.query<PagedResult<Claim>, ClaimsQuery>({ query: params => ({ url: '/claims', params }), providesTags: ['Claim'] }),
  }),
});

function ClaimsPage() {
  const [status, setStatus] = useState<ClaimStatus>('Pending');
  const { data, isLoading } = useGetClaimsQuery({ status, page: 1, pageSize: 10 });
  // ...
}
```

Both refetch when the argument changes. RTK Query adds a shared cache, deduplication and tag invalidation (React: RTK Query). Angular's `HttpClient` returns cold observables and has interceptors built in (HttpClient & Calling REST APIs, HTTP Interceptors); caching is up to you or a store. TanStack Query exists for both frameworks if you want the same cache model in Angular.

## 12. Global State: SignalStore vs Redux Toolkit

```ts
// Angular (@ngrx/signals)
export const ClaimsStore = signalStore(
  { providedIn: 'root' },
  withState({ claims: [] as Claim[], loading: false }),
  withComputed(({ claims }) => ({
    pendingCount: computed(() => claims().filter(c => c.status === 'Pending').length),
  })),
  withMethods(store => ({
    approved(id: number, amount: number) {
      patchState(store, s => ({ claims: s.claims.map(c =>
        c.claimId === id ? { ...c, status: 'Approved' as const, approvedAmount: amount } : c) }));
    },
  })),
);
// component: readonly store = inject(ClaimsStore);  template: {{ store.pendingCount() }}
```

```tsx
// React (Redux Toolkit)
const claimsSlice = createSlice({
  name: 'claims',
  initialState: { claims: [] as Claim[], loading: false },
  reducers: {
    approved(state, action: PayloadAction<{ id: number; amount: number }>) {
      const c = state.claims.find(x => x.claimId === action.payload.id);
      if (c) { c.status = 'Approved'; c.approvedAmount = action.payload.amount; }   // Immer
    },
  },
});
export const selectPendingCount = createSelector(
  [(s: RootState) => s.claims.claims], cs => cs.filter(c => c.status === 'Pending').length);
// component: const pending = useAppSelector(selectPendingCount); dispatch(approved({ id, amount }));
```

SignalStore is closer to a service with signals: call methods directly. Redux uses actions, reducers and selectors with a single store and great devtools (React: Redux Toolkit Basics, Redux Advanced Patterns). Classic NgRx Store is the Angular equivalent of Redux if you want the action/reducer model (State Management).

## 13. Dependency Injection vs Context and Hooks

```ts
// Angular: services are injected; the injector hierarchy controls lifetime and scope
@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly currentUser = signal<CurrentUser | null>(null);
  readonly roles = computed(() => this.currentUser()?.roles ?? []);
  hasRole(...r: Role[]) { return r.some(x => this.roles().includes(x)); }
}

export class ClaimDetailsComponent {
  private readonly auth = inject(AuthService);
  protected readonly canApprove = computed(() => this.auth.hasRole('Admin', 'ClaimsOfficer'));
}
// tests: { provide: AuthService, useValue: fakeAuth }
```

```tsx
// React: context provides values, custom hooks consume them
const AuthContext = createContext<AuthValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

function ClaimDetails() {
  const { hasRole } = useAuth();
  const canApprove = hasRole('Admin', 'ClaimsOfficer');
}
// tests: wrap in <AuthContext.Provider value={fakeAuth}>
```

**Coming from C#:** Angular DI feels like ASP.NET Core's `IServiceCollection` (singletons via `providedIn: 'root'`, scoped via component/route providers, swap implementations in tests). React has no container; context plus hooks is the pattern (React: useContext & Context API, Custom Hooks).

## 14. Testing: TestBed vs Testing Library

```ts
// Angular (Vitest + TestBed; Testing Library for Angular also exists)
it('shows the status text', async () => {
  const fixture = TestBed.createComponent(StatusBadgeComponent);
  fixture.componentRef.setInput('status', 'Pending');
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('Pending');
});
```

```tsx
// React (Vitest + React Testing Library)
it('shows the status text', () => {
  render(<StatusBadge status="Pending" />);
  expect(screen.getByText('Pending')).toBeInTheDocument();
});
```

Angular tests configure DI with `TestBed` and use `HttpTestingController` for HTTP (Testing Angular Apps). React tests render with providers and usually mock HTTP with MSW (React: Testing React Apps). Playwright works identically for both.

## 15. Build Tooling

| Task | Angular | React (Vite) |
| --- | --- | --- |
| New project | `ng new claims-portal-ng` | `npm create vite@latest claims-portal -- --template react-ts` |
| Dev server | `ng serve` (Vite-based dev server) | `npm run dev` |
| Generate code | `ng generate component claims-list` | Manual or editor snippets |
| Build | `ng build` → `dist/<app>/browser` | `npm run build` → `dist/` |
| Unit tests | `ng test` (Vitest default in v21) | `vitest` |
| Upgrade | `ng update` with code migrations | Manual per library, codemods for some |
| SSR | `@angular/ssr`, hydration, incremental hydration | Next.js, React Router framework mode |
| Env config | `environment.ts` + `fileReplacements` | `import.meta.env.VITE_*` |

See Building & Deploying here and in the React section; the hosting steps are the same.

## 16. Philosophy Differences

- **Batteries included vs choose your stack.** Angular gives one answer for routing, HTTP, forms, DI and i18n. React gives a rendering model; teams assemble the rest (React Router, RTK Query/TanStack Query, React Hook Form, Zod).
- **Templates vs JSX.** Angular keeps HTML separate with a compiled template language; React treats UI as JavaScript, so any JS construct works in markup.
- **Reactivity.** Angular signals update exactly the bindings that depend on changed values; React re-runs components and reconciles (the React Compiler reduces manual memoisation).
- **Structure.** Angular is opinionated (style guide, CLI generators, standalone components, services). React codebases vary much more between teams.
- **Change over time.** Angular evolves with automated migrations (`ng update`, schematics). React's core API is small and stable, but the surrounding ecosystem changes often.

## 17. Learning Curve, Ecosystem, Team Fit and Performance

**Learning curve**

- Angular: more concepts up front (DI, decorators, templates, RxJS, signals, router config, forms modules). Once learned, every Angular project looks similar.
- React: quick to start (components, props, state), but real apps require learning and choosing many libraries plus hook rules (dependencies, stale closures).

**Ecosystem**

- React has the larger ecosystem, more component libraries, more jobs worldwide, and meta-frameworks (Next.js).
- Angular has fewer but more official pieces: Angular Material/CDK, `@angular/ssr`, `@angular/localize`, NgRx, Nx monorepo tooling.

**Typical team and enterprise fit**

- **.NET shops often pick Angular:** class-based TypeScript, decorators that look like attributes, constructor-style DI, services and interfaces feel familiar to C# developers. The opinionated structure helps large teams with many mid-level developers stay consistent.
- Banks, insurers and government back-offices (forms-heavy, long-lived, many screens) are common Angular users.
- React fits product teams, startups, design-system-heavy apps, React Native sharing, and teams that want Next.js for SEO/SSR.

**Performance**

- Both are fast enough for line-of-business apps; architecture (lazy loading, pagination, avoiding huge lists) matters more than the framework.
- Angular: zoneless + signals + OnPush give fine-grained updates; `@defer` and incremental hydration cut initial JS.
- React: concurrent rendering, Server Components (Next.js), React Compiler; unnecessary re-renders need attention in large trees.
- Initial bundle: a minimal React app is smaller; a complete app with router, forms and data libraries ends up comparable.

## 18. Decision Table

| Situation | Lean towards |
| --- | --- |
| .NET/C# team building a large internal back-office | Angular |
| Many developers, need consistent structure and conventions | Angular |
| Heavy, complex forms with validation everywhere | Angular (built-in reactive forms) or React + RHF/Zod |
| Public marketing site or content-heavy app needing SEO | React with Next.js (Angular SSR also works) |
| Sharing code with a mobile app | React (React Native) |
| Small team, fast prototyping, flexible stack | React |
| Existing codebase or team skills | Whatever you already have |
| Long-lived app, predictable upgrades | Angular (`ng update` migrations, LTS policy) |
| Large hiring pool | React |

For the Claims Portal, both work: compare Capstone: Claims Portal with Angular with the React section's Capstone: Claims Portal with React & Redux.

## 19. Practice

1. **Task:** Translate this React snippet to Angular: `const [q, setQ] = useState(''); const filtered = useMemo(() => claims.filter(c => c.patientName.includes(q)), [claims, q]);`
   **Solution:**
   ```ts
   readonly q = signal('');
   readonly filtered = computed(() => this.claims().filter(c => c.patientName.includes(this.q())));
   ```

2. **Task:** Translate this Angular template to JSX: `@for (h of hospitals(); track h.hospitalId) { <option [value]="h.hospitalId">{{ h.hospitalName }}</option> }`
   **Solution:**
   ```tsx
   {hospitals.map(h => <option key={h.hospitalId} value={h.hospitalId}>{h.hospitalName}</option>)}
   ```

3. **Task:** What is the React equivalent of `providedIn: 'root'` `AuthService` used by many components?
   **Solution:** An `AuthProvider` at the top of the tree exposing a context value, a `useAuth()` hook, or the auth slice in Redux read with `useAppSelector`.

4. **Task:** Translate an Angular `output<number>()` named `approve` into React.
   **Solution:** A callback prop `onApprove: (id: number) => void`, called as `onApprove(claimId)`.

5. **Task:** A team of 15 C# developers needs an internal claims back-office with 60 forms. Which framework and why (two reasons)?
   **Solution:** Angular: built-in typed reactive forms, DI and an opinionated structure that keeps a large team consistent; class-based TypeScript and DI are familiar to C# developers.

## 20. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Angular is a full framework; React is a UI library plus chosen libraries.
- `signal`/`computed`/`effect` map to `useState`/`useMemo`/`useEffect`, but signals track dependencies automatically and do not re-run the whole component.
- `@if`/`@for`/`@switch` map to ternaries, `&&` and `map`; `track` equals `key`.
- `input()`/`output()` map to props and callback props; `model()` gives two-way binding.
- Reactive Forms are built in; React uses React Hook Form + Zod.
- `HttpClient` + interceptors vs RTK Query (`fetchBaseQuery`, `prepareHeaders`, tags).
- SignalStore vs Redux Toolkit: direct methods vs actions/reducers/selectors.
- Angular DI vs React context + hooks.
- TestBed + HttpTestingController vs Testing Library + MSW; Playwright for both.
- .NET enterprise teams often choose Angular; product teams often choose React.

**Cheat sheet**

```ts
// Angular                                  // React
signal(0); count.set(1); count.update(f)    // const [count, setCount] = useState(0)
computed(() => a() + b())                   // useMemo(() => a + b, [a, b])
effect(() => save(filter()))                // useEffect(() => save(filter), [filter])
input.required<T>(); output<T>()            // props: { value: T; onChange: (v: T) => void }
@if (x) {...} @else {...}                   // {x ? ... : ...}
@for (c of list(); track c.id) {...}        // list.map(c => <X key={c.id} />)
(click)="save()"  [disabled]="busy()"       // onClick={save} disabled={busy}
inject(ClaimsService)                       // useContext / custom hook / RTK Query hook
provideRouter(routes); CanActivateFn        // createBrowserRouter; <RequireAuth /> / loader
HttpClient + withInterceptors([...])        // fetchBaseQuery + prepareHeaders
signalStore(withState, withMethods)         // createSlice + configureStore
TestBed.createComponent(C)                  // render(<C />)
ng new / ng serve / ng build / ng update    // npm create vite / npm run dev / npm run build
```

**Checklist**

- [ ] Rewrite the status badge in both frameworks
- [ ] Map `signal`, `computed`, `effect` to their React hooks and explain the differences
- [ ] Convert an `@for` list with `@empty` to JSX
- [ ] Build the new-claim form with Reactive Forms and with React Hook Form + Zod
- [ ] Compare `httpResource`/`HttpClient` with an RTK Query endpoint
- [ ] Compare a SignalStore method with a Redux Toolkit reducer
- [ ] Explain Angular DI vs React context to a C# developer
- [ ] Write the same component test with TestBed and Testing Library
- [ ] Use the decision table to justify a framework for a real project

**Interview questions (short answers)**

1. **Framework vs library?** Angular includes routing, HTTP, forms, DI and tooling; React focuses on rendering and relies on separate libraries.
2. **How do signals differ from `useState`?** Signals notify only their dependents; `useState` re-runs the whole component function and its children by default.
3. **`computed` vs `useMemo`?** `computed` tracks dependencies automatically and is a core primitive; `useMemo` needs an explicit dependency array and is an optimisation.
4. **`effect` vs `useEffect`?** Both sync with external systems; `effect` tracks signals automatically, `useEffect` runs after render based on a dependency array.
5. **What is the equivalent of `key` in Angular?** The `track` expression in `@for`.
6. **How do child-to-parent events differ?** Angular uses `output()` and `(event)` bindings; React passes callback props.
7. **Which has built-in forms?** Angular (reactive, template-driven, experimental Signal Forms); React uses libraries such as React Hook Form.
8. **How is authentication header injection done?** Angular: a functional HTTP interceptor; React with RTK Query: `prepareHeaders` or a custom base query.
9. **What replaces DI in React?** Context providers and custom hooks, or importing modules directly.
10. **SignalStore vs Redux Toolkit?** SignalStore exposes signals and methods directly; Redux uses dispatched actions, reducers and selectors in a single store.
11. **Why do .NET teams often choose Angular?** Familiar TypeScript classes, DI and structure, built-in solutions and predictable upgrades.
12. **Which is faster?** Neither by default for typical apps; architecture matters more. Angular's signals give fine-grained updates; React has concurrent rendering and the compiler.
13. **How do upgrades differ?** Angular has `ng update` with automatic code migrations; React upgrades are per library.
14. **SSR options?** Angular: `@angular/ssr` with hydration; React: Next.js or React Router framework mode.
15. **When would you pick React over Angular?** Smaller flexible teams, React Native sharing, Next.js/SEO needs, or an existing React skill base.
