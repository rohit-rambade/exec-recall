# Testing Angular Apps

How to test an Angular app at every level: the test runner options, `TestBed`, pipes and services, components with signal inputs, HTTP with `HttpTestingController`, mocks, forms, guards and interceptors, async code, component harnesses, end-to-end tests with Playwright, and what is worth testing.

## 1. The Testing Pyramid

```mermaid
flowchart TB
  E["E2E (Playwright): few, slow, whole system"] --> I["Integration / component tests: TestBed + DOM"]
  I --> U["Unit tests: pipes, services, pure functions: many, fast"]
```

| Level | Tests | Example in the Claims Portal |
| --- | --- | --- |
| Unit | One function, pipe or service with dependencies mocked | `InrPipe`, `ClaimsService` URL building, a validator |
| Component / integration | A component rendered with its template, child components, maybe a real store | `ClaimsListComponent` shows rows and filters |
| End-to-end | Real browser, real (or stubbed) backend | Login → open claim 1002 → approve |

Write many fast unit tests, a solid layer of component tests, and a few E2E tests for critical journeys.

**Coming from C#:** unit tests are like xUnit tests with Moq; component tests are like `WebApplicationFactory` integration tests; Playwright is the same tool you may already use for .NET UI tests.

## 2. The Test Runner Landscape

| Runner | Status (hedge: check your Angular version) |
| --- | --- |
| **Karma + Jasmine** | The long-time default. Karma is deprecated (2023); existing projects still use it |
| **Vitest** | Default for new projects in v21 (`ng new` uses it; `ng test` runs it through the `@angular/build:unit-test` builder) |
| **Jest** | Experimental builder in v16+, or community `jest-preset-angular`; common in larger codebases |
| **Web Test Runner** | Experimental builder option, real browser |

The `TestBed` API is the same across runners. What differs is the assertion and mocking syntax:

| Jasmine | Vitest / Jest |
| --- | --- |
| `jasmine.createSpyObj('S', ['get'])` | `{ get: vi.fn() }` / `jest.fn()` |
| `spy.and.returnValue(x)` | `fn.mockReturnValue(x)` |
| `expect(x).toBeTrue()` | `expect(x).toBe(true)` |
| `toHaveBeenCalledWith` | `toHaveBeenCalledWith` (same) |

Examples on this page use **Vitest** syntax. Swap `vi.fn()` for `jasmine.createSpy()` in Karma projects.

```bash
ng test                    # run unit tests (watch mode)
ng test --no-watch         # single run, for CI
ng test --coverage         # with coverage report
```

Test files sit next to the code: `claims.service.spec.ts`.

## 3. `TestBed` Basics

`TestBed` creates a small Angular environment (an injector and, for components, a compiler) for each test.

```ts
import { TestBed } from '@angular/core/testing';

beforeEach(() => {
  TestBed.configureTestingModule({
    imports: [ClaimsListComponent],                // standalone components go in imports
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: fakeAuth },
    ],
  });
});

it('gets a service', () => {
  const service = TestBed.inject(ClaimsService);
  expect(service).toBeTruthy();
});
```

- `TestBed` is reset before each test automatically.
- `TestBed.inject(Token)` gets an instance from the test injector.
- In zoneless apps, add `provideZonelessChangeDetection()` to providers (new v21 projects test zoneless by default; hedge).
- `TestBed.runInInjectionContext(() => ...)` runs code that calls `inject()`, such as functional guards.

## 4. Testing a Pure Pipe and a Service

**A pipe is just a class: no TestBed needed.**

```ts
// src/app/shared/inr.pipe.spec.ts
import { InrPipe } from './inr.pipe';

describe('InrPipe', () => {
  const pipe = new InrPipe();

  it('formats with Indian grouping', () => {
    expect(pipe.transform(120000)).toBe('₹1,20,000.00');
  });

  it('handles null', () => {
    expect(pipe.transform(null)).toBe('');
  });
});
```

**A service with a mocked dependency**

```ts
// claims-summary.service.ts computes totals from the store
@Injectable({ providedIn: 'root' })
export class ClaimsSummaryService {
  private store = inject(ClaimsStore);
  total = computed(() => this.store.claims().reduce((s, c) => s + c.amount, 0));
  pending = computed(() =>
    this.store.claims().filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));
}
```

```ts
// claims-summary.service.spec.ts
import { signal } from '@angular/core';
import { SAMPLE_CLAIMS } from '../../testing/sample-claims';   // the 7 sample claims

describe('ClaimsSummaryService', () => {
  it('computes totals', () => {
    const claims = signal(SAMPLE_CLAIMS);
    TestBed.configureTestingModule({
      providers: [{ provide: ClaimsStore, useValue: { claims } }],
    });
    const svc = TestBed.inject(ClaimsSummaryService);

    expect(svc.total()).toBe(605000);
    expect(svc.pending()).toBe(135000);

    claims.set(SAMPLE_CLAIMS.filter((c) => c.status !== 'Pending'));
    expect(svc.pending()).toBe(0);             // computed re-evaluates on read
  });
});
```

Keep shared test data in one file (`src/testing/sample-claims.ts`) so every spec uses the same seven claims.

## 5. Testing Components

```ts
// claims-table.component.ts (presentational)
@Component({
  selector: 'app-claims-table',
  imports: [StatusBadgeComponent, InrPipe],
  template: `
    <table>
      @for (c of claims(); track c.claimId) {
        <tr data-testid="claim-row">
          <td>{{ c.claimId }}</td>
          <td>{{ c.patientName }}</td>
          <td>{{ c.amount | inr }}</td>
          <td><app-status-badge [status]="c.status" /></td>
          <td><button type="button" (click)="open.emit(c.claimId)">Open</button></td>
        </tr>
      } @empty {
        <tr><td colspan="5">No claims</td></tr>
      }
    </table>
  `,
})
export class ClaimsTableComponent {
  claims = input.required<Claim[]>();
  open = output<number>();
}
```

```ts
// claims-table.component.spec.ts
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

describe('ClaimsTableComponent', () => {
  let fixture: ComponentFixture<ClaimsTableComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ClaimsTableComponent] }).compileComponents();
    fixture = TestBed.createComponent(ClaimsTableComponent);
    fixture.componentRef.setInput('claims', SAMPLE_CLAIMS);   // signal inputs: use setInput
    fixture.detectChanges();                                   // first render
    el = fixture.nativeElement;
  });

  it('renders one row per claim', () => {
    expect(el.querySelectorAll('[data-testid="claim-row"]').length).toBe(7);
  });

  it('shows formatted amount', () => {
    const firstRow = el.querySelector('[data-testid="claim-row"]')!;
    expect(firstRow.textContent).toContain('₹45,000.00');
  });

  it('shows empty state', () => {
    fixture.componentRef.setInput('claims', []);
    fixture.detectChanges();
    expect(el.textContent).toContain('No claims');
  });

  it('emits open with the claim id', () => {
    let opened: number | undefined;
    fixture.componentInstance.open.subscribe((id) => (opened = id));

    const btn = fixture.debugElement.queryAll(By.css('button'))[1];
    btn.triggerEventHandler('click');          // or btn.nativeElement.click()
    expect(opened).toBe(1002);
  });
});
```

**Key pieces**

| API | Use |
| --- | --- |
| `TestBed.createComponent(C)` | Creates the component and its fixture |
| `fixture.componentInstance` | The component class instance |
| `fixture.nativeElement` | The host DOM element (use `querySelector`) |
| `fixture.debugElement.query(By.css(...))` | Angular-aware query; `triggerEventHandler` |
| `fixture.componentRef.setInput(name, value)` | Set an input, including signal `input()`s, which are read-only on the instance |
| `fixture.detectChanges()` | Run change detection so the DOM updates |
| `await fixture.whenStable()` | Wait for pending async work (preferred in zoneless tests) |

- `setInput` also marks OnPush components dirty, which assigning a property directly would not.
- Prefer `data-testid` or role/text queries over CSS classes that designers may rename.
- Older code: `component.claims = [...]` worked with `@Input()` properties; it does not work with signal inputs.

## 6. Testing with `HttpTestingController`

```ts
// claims.service.ts (excerpt)
getClaims(q: { status?: ClaimStatus; page: number; pageSize: number }) {
  const params = new HttpParams({ fromObject: { ...q } as Record<string, string | number> });
  return this.http.get<PagedResult<Claim>>(`${environment.apiUrl}/api/claims`, { params });
}
approve(id: number, approvedAmount: number) {
  return this.http.post<Claim>(`${environment.apiUrl}/api/claims/${id}/approve`, { approvedAmount });
}
```

```ts
// claims.service.spec.ts
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

describe('ClaimsService', () => {
  let service: ClaimsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],   // order: HttpClient first
    });
    service = TestBed.inject(ClaimsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());           // fail if unexpected requests were made

  it('sends filters as query params', () => {
    let result: PagedResult<Claim> | undefined;
    service.getClaims({ status: 'Pending', page: 1, pageSize: 10 }).subscribe((r) => (result = r));

    const req = httpMock.expectOne(
      (r) => r.url === 'https://localhost:7080/api/claims' && r.params.get('status') === 'Pending',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('pageSize')).toBe('10');

    req.flush({ items: [SAMPLE_CLAIMS[1], SAMPLE_CLAIMS[6]], page: 1, pageSize: 10, totalCount: 2, totalPages: 1 });
    expect(result!.items.map((c) => c.claimId)).toEqual([1002, 1007]);
  });

  it('posts approvedAmount', () => {
    service.approve(1002, 110000).subscribe();
    const req = httpMock.expectOne('https://localhost:7080/api/claims/1002/approve');
    expect(req.request.body).toEqual({ approvedAmount: 110000 });
    req.flush({ ...SAMPLE_CLAIMS[1], status: 'Approved', approvedAmount: 110000 });
  });

  it('surfaces ProblemDetails errors', () => {
    let error: HttpErrorResponse | undefined;
    service.approve(1004, 1).subscribe({ error: (e) => (error = e) });
    httpMock.expectOne(/\/approve$/).flush(
      { title: 'Claim already rejected', status: 409 },
      { status: 409, statusText: 'Conflict' },
    );
    expect(error!.status).toBe(409);
    expect(error!.error.title).toBe('Claim already rejected');
  });
});
```

**Older style:** `imports: [HttpClientTestingModule]` does the same thing; it is deprecated in favour of the provider functions.

## 7. Mocking Dependencies

```ts
// A component that uses ClaimsService and Router
const claimsServiceMock = {
  getClaim: vi.fn().mockReturnValue(of(SAMPLE_CLAIMS[1])),
  approve: vi.fn().mockReturnValue(of({ ...SAMPLE_CLAIMS[1], status: 'Approved' })),
};

TestBed.configureTestingModule({
  imports: [ClaimDetailsComponent],
  providers: [
    { provide: ClaimsService, useValue: claimsServiceMock },
    { provide: AuthService, useValue: { hasRole: (r: string) => r === 'ClaimsOfficer' } },
    provideRouter([]),                                 // real router with no routes
  ],
});
```

| Technique | When |
| --- | --- |
| `{ provide: X, useValue: obj }` | Simple object with `vi.fn()` methods |
| `{ provide: X, useClass: FakeX }` | A reusable hand-written fake |
| `TestBed.overrideComponent(C, { set: { providers: [...] } })` | Component declares its own providers |
| `TestBed.overrideComponent(C, { remove: { imports: [Heavy] }, add: { imports: [HeavyStub] } })` | Replace a heavy child component with a stub |
| `provideRouter([])` + `RouterTestingHarness` | Components that read route params or navigate |

```ts
// Route params with RouterTestingHarness (v15.2+)
TestBed.configureTestingModule({
  providers: [provideRouter([{ path: 'claims/:id', component: ClaimDetailsComponent }], withComponentInputBinding())],
});
const harness = await RouterTestingHarness.create();
const cmp = await harness.navigateByUrl('/claims/1002', ClaimDetailsComponent);
expect(harness.routeNativeElement!.textContent).toContain('Ravi Kumar');
```

**Do not over-mock:** mocking signals-based stores or simple pure services often makes tests weaker than using the real thing with a mocked HTTP layer.

## 8. Testing Forms and Validators

**A custom validator is a pure function.**

```ts
// approvedAmountValidator: approved amount must not exceed the claim amount
export function maxAmount(max: number): ValidatorFn {
  return (c) => (c.value != null && c.value > max ? { maxAmount: { max, actual: c.value } } : null);
}
```

```ts
it('maxAmount validator', () => {
  const v = maxAmount(120000);
  expect(v(new FormControl(110000))).toBeNull();
  expect(v(new FormControl(130000))).toEqual({ maxAmount: { max: 120000, actual: 130000 } });
});
```

**A reactive form in a component**

```ts
it('disables submit until the form is valid', () => {
  const fixture = TestBed.createComponent(NewClaimComponent);
  fixture.detectChanges();
  const el: HTMLElement = fixture.nativeElement;
  const submit = el.querySelector<HTMLButtonElement>('button[type=submit]')!;
  expect(submit.disabled).toBe(true);

  const amount = el.querySelector<HTMLInputElement>('#amount')!;
  amount.value = '45000';
  amount.dispatchEvent(new Event('input'));              // tells the form control
  fixture.componentInstance.form.patchValue({ policyId: 1, hospitalId: 2, claimDate: '2025-05-10' });
  fixture.detectChanges();

  expect(fixture.componentInstance.form.valid).toBe(true);
  expect(submit.disabled).toBe(false);
});
```

Template-driven forms update asynchronously; call `await fixture.whenStable()` after `detectChanges()` before asserting.

## 9. Testing Guards and Interceptors

**Functional guard**

```ts
// auth.guard.ts
export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isLoggedIn() ? true : inject(Router).createUrlTree(['/login']);
};
```

```ts
describe('authGuard', () => {
  const run = () =>
    TestBed.runInInjectionContext(() => authGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot));

  it('allows logged-in users', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { isLoggedIn: () => true } }] });
    expect(run()).toBe(true);
  });

  it('redirects to /login', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: { isLoggedIn: () => false } }],
    });
    const result = run() as UrlTree;
    expect(TestBed.inject(Router).serializeUrl(result)).toBe('/login');
  });
});
```

**Functional interceptor**: register it on a real `HttpClient` and inspect the request.

```ts
describe('authInterceptor', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { accessToken: () => 'abc' } },
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
  });

  it('adds the bearer token', () => {
    TestBed.inject(HttpClient).get('https://localhost:7080/api/claims').subscribe();
    const req = TestBed.inject(HttpTestingController).expectOne('https://localhost:7080/api/claims');
    expect(req.request.headers.get('Authorization')).toBe('Bearer abc');
    req.flush({});
  });
});
```

## 10. Async Testing

| Tool | Runner | Use |
| --- | --- | --- |
| `fakeAsync` + `tick(ms)` / `flush()` | Zone.js required | Virtual time for `setTimeout`, `debounceTime`, intervals |
| `waitForAsync` | Zone.js required | Wait for all real async work in the test (older style) |
| `async`/`await` + `fixture.whenStable()` | Any | Promises, zoneless apps |
| `vi.useFakeTimers()` + `vi.advanceTimersByTime(ms)` | Vitest | Virtual time without Zone.js |

```ts
// Zone-based: debounced search
it('searches after 300ms', fakeAsync(() => {
  const fixture = TestBed.createComponent(ClaimSearchComponent);
  fixture.componentInstance.query.set('Ravi');
  fixture.detectChanges();
  tick(299);
  expect(claimsServiceMock.search).not.toHaveBeenCalled();
  tick(1);
  expect(claimsServiceMock.search).toHaveBeenCalledWith('Ravi');
}));
```

```ts
// Vitest fake timers (works zoneless)
it('searches after 300ms', async () => {
  vi.useFakeTimers();
  const fixture = TestBed.createComponent(ClaimSearchComponent);
  fixture.componentInstance.query.set('Ravi');
  fixture.detectChanges();
  await vi.advanceTimersByTimeAsync(300);
  expect(claimsServiceMock.search).toHaveBeenCalledWith('Ravi');
  vi.useRealTimers();
});
```

**Signals and effects:** `effect`s run during change detection. Call `fixture.detectChanges()` or `TestBed.tick()` (v20+; older `TestBed.flushEffects()`, hedge) to flush them in tests.

## 11. Component Harnesses (CDK Testing)

Harnesses give a stable, high-level API for components, so tests do not depend on internal DOM. Angular Material ships harnesses for every component.

```ts
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { MatButtonHarness } from '@angular/material/button/testing';

it('filters by status', async () => {
  const fixture = TestBed.createComponent(ClaimsFilterComponent);
  const loader = TestbedHarnessEnvironment.loader(fixture);

  const select = await loader.getHarness(MatSelectHarness.with({ selector: '#status' }));
  await select.open();
  await select.clickOptions({ text: 'Pending' });

  const apply = await loader.getHarness(MatButtonHarness.with({ text: 'Apply' }));
  await apply.click();

  expect(fixture.componentInstance.status()).toBe('Pending');
});
```

- Harness methods are async and run change detection for you.
- You can write your own harness for shared components (`ComponentHarness` subclass) such as a `StatusBadgeHarness` with `getText()`.

## 12. End-to-End with Playwright

Protractor was removed years ago; Playwright and Cypress are the common choices. Playwright is not wired in by the CLI by default; add it with `npm init playwright@latest` (a community `ng e2e` builder also exists).

```ts
// e2e/approve-claim.spec.ts
import { test, expect } from '@playwright/test';

test('claims officer approves a pending claim', async ({ page }) => {
  await page.goto('http://localhost:4200/login');
  await page.getByLabel('Email').fill('officer@test.local');
  await page.getByLabel('Password').fill(process.env['E2E_PASSWORD']!);   // test account from CI secrets
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/claims/);
  await page.getByRole('row', { name: /1002/ }).getByRole('link', { name: 'Open' }).click();

  await page.getByLabel('Approved amount').fill('110000');
  await page.getByRole('button', { name: 'Approve' }).click();

  await expect(page.getByText('Claim 1002 approved')).toBeVisible();
  await expect(page.getByTestId('status-badge')).toHaveText('Approved');
});
```

- Use role and label locators (`getByRole`, `getByLabel`): they double as accessibility checks.
- Run against a seeded test API, or stub with `page.route('**/api/claims/**', ...)` for UI-only flows.
- Keep E2E tests to the critical journeys: login, list/filter, create claim, approve/reject.

## 13. Coverage and What Not to Test

```bash
ng test --no-watch --coverage      # coverage/ folder with an HTML report
```

**Worth testing**

- Business logic: totals, status rules, validators, role checks.
- Services: URLs, params, bodies, error mapping.
- Component behaviour: what the user sees and what happens on click.
- Guards and interceptors: redirects, headers, 401 handling.

**Not worth testing**

- Angular itself (that `@if` works, that a pipe is called).
- Private methods directly: test through public behaviour.
- Exact DOM structure or CSS classes that change with design.
- Trivial getters and one-line wiring.
- Third-party library internals.

Coverage is a signal, not a goal: 70-80% with meaningful assertions beats 100% that only checks "should create".

## 14. Practice

**1. Test that `StatusBadgeComponent` renders the status text and the correct class.**

```ts
const f = TestBed.createComponent(StatusBadgeComponent);
f.componentRef.setInput('status', 'Rejected');
f.detectChanges();
expect(f.nativeElement.textContent).toContain('Rejected');
expect(f.nativeElement.classList).toContain('badge--rejected');
```

**2. Verify `getHospitals()` calls the right URL.**

```ts
service.getHospitals().subscribe();
httpMock.expectOne('https://localhost:7080/api/hospitals').flush([]);
```

**3. Test a `roleGuard('ClaimsOfficer')` that returns `false` for a Viewer.**

```ts
TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { hasRole: () => false } }] });
const res = TestBed.runInInjectionContext(() => roleGuard('ClaimsOfficer')({} as any, {} as any));
expect(res).toBe(false);
```

**4. Make a test fail if the component makes an unexpected HTTP call.** Add `afterEach(() => httpMock.verify())`.

**5. Write a Playwright check that a Viewer cannot see the Approve button.**

```ts
await loginAs(page, 'viewer@test.local');
await page.goto('http://localhost:4200/claims/1002');
await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Many unit tests, a good layer of component tests, few E2E tests.
- Karma is deprecated; Vitest is the default for new projects in v21; Jest is common in existing projects.
- `TestBed.configureTestingModule` with standalone components in `imports` and fakes in `providers`.
- Pipes and pure functions need no TestBed.
- Use `fixture.componentRef.setInput` for signal inputs, then `detectChanges()`.
- `provideHttpClient()` + `provideHttpClientTesting()` + `HttpTestingController.expectOne/flush/verify`.
- Test functional guards with `TestBed.runInInjectionContext`.
- `fakeAsync`/`tick` need Zone.js; use runner fake timers or `whenStable` in zoneless tests.
- Material harnesses give a stable test API.
- Playwright for E2E with role and label locators.

**Cheat sheet**

```ts
TestBed.configureTestingModule({ imports: [Cmp], providers: [{ provide: Svc, useValue: mock }] });
const svc = TestBed.inject(Svc);
const f = TestBed.createComponent(Cmp);
f.componentRef.setInput('claims', SAMPLE_CLAIMS); f.detectChanges(); await f.whenStable();
f.nativeElement.querySelector('[data-testid=row]');  f.debugElement.query(By.css('button')).triggerEventHandler('click');
providers: [provideHttpClient(), provideHttpClientTesting()]
const req = httpMock.expectOne(url); req.flush(body); req.flush(err, { status: 409, statusText: 'Conflict' }); httpMock.verify();
TestBed.runInInjectionContext(() => authGuard(route, state));
fakeAsync(() => { tick(300); flush(); });   vi.useFakeTimers(); await vi.advanceTimersByTimeAsync(300);
const loader = TestbedHarnessEnvironment.loader(f); await loader.getHarness(MatButtonHarness.with({ text: 'Save' }));
// Playwright: page.getByRole('button', { name: 'Approve' }).click(); expect(page.getByText('...')).toBeVisible();
```

**Checklist**

- [ ] Know which test runner your project uses and how to run it in CI
- [ ] Test the `inr` pipe without TestBed
- [ ] Test a component with `setInput`, DOM queries and an output
- [ ] Test `ClaimsService` with `HttpTestingController` including an error
- [ ] Mock a service with `useValue` and stub a heavy child component
- [ ] Test a custom validator and a reactive form's submit state
- [ ] Test `authGuard` and `authInterceptor`
- [ ] Test debounced search with fake timers
- [ ] Write one Playwright test for login → approve claim

**Interview questions (short answers)**

1. **What is `TestBed`?** Angular's testing utility that creates an injector and compiles components for a test.
2. **Why is Karma deprecated?** It is no longer maintained; Angular moved to modern runners such as Vitest.
3. **How do you set a signal input in a test?** `fixture.componentRef.setInput('name', value)`.
4. **What does `fixture.detectChanges()` do?** Runs change detection so the DOM reflects component state.
5. **How do you test HTTP calls?** Provide `provideHttpClientTesting()`, use `HttpTestingController.expectOne`, `flush` a response and `verify` at the end.
6. **How do you mock a dependency?** `{ provide: Service, useValue: mockObject }` in the test providers.
7. **How do you test a functional guard?** Call it inside `TestBed.runInInjectionContext` with fake route/state.
8. **`fakeAsync` vs `waitForAsync`?** `fakeAsync` uses virtual time controlled with `tick`; `waitForAsync` waits for real async work. Both need Zone.js.
9. **How do you test timers without Zone.js?** Use Vitest/Jest fake timers or `await fixture.whenStable()`.
10. **What are component harnesses?** Test APIs that interact with components through stable methods instead of DOM details.
11. **`nativeElement` vs `debugElement`?** `nativeElement` is the raw DOM; `debugElement` is Angular's wrapper with `query(By.css)` and `triggerEventHandler`.
12. **Why use role-based locators in Playwright?** They are resilient and verify accessible names.
13. **What should you not test?** Framework behaviour, private methods, exact markup and trivial code.
14. **How do you replace a heavy child component?** `TestBed.overrideComponent` to remove it from `imports` and add a stub.
15. **Is 100% coverage the goal?** No; meaningful assertions on important behaviour matter more than the number.
