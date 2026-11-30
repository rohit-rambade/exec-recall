# Testing React Apps

How to test the Claims Portal with confidence: Vitest and React Testing Library for components and hooks, pure reducer tests for Redux slices, MSW v2 for mocking the Claims API behind RTK Query, and Playwright for a real end-to-end flow.

## 1. The Testing Pyramid for Front Ends

Front-end tests trade speed for realism. The classic pyramid still applies, but for React apps most of the value sits in the middle: **integration-style component tests** that render a component with its real children, real store and a mocked network.

```mermaid
flowchart TB
    E2E["End-to-end (Playwright)<br/>few, slow, real browser + real or staged API"]
    INT["Integration / component (Vitest + RTL + MSW)<br/>most tests: render, click, assert on the DOM"]
    UNIT["Unit (Vitest)<br/>pure functions, reducers, selectors, formatters"]
    E2E --> INT --> UNIT
```

| Level | Tool | What it covers in the Claims Portal | Speed |
| --- | --- | --- | --- |
| Static | TypeScript, ESLint | Type errors, hook rules, a11y lint | Instant |
| Unit | Vitest | `formatInr`, `authSlice` reducer, `selectClaimTotals` | Milliseconds |
| Component / integration | Vitest + React Testing Library + MSW | `StatusBadge`, `NewClaimForm`, `ClaimsList` with RTK Query | Tens of ms |
| End-to-end | Playwright | Login, open claim 1002, approve, see status change | Seconds |

**C# comparison:** Vitest is your xUnit/NUnit, React Testing Library is closer to a UI-level `WebApplicationFactory` test than to a mocked unit test, MSW plays the role of a fake `HttpMessageHandler`, and Playwright is the same Playwright you may already use with .NET.

**Guiding principle (from Testing Library):** the more your tests resemble the way the software is used, the more confidence they give you. Test what the user sees and does, not component internals such as state variables or which hook was called.

## 2. Setting Up Vitest, jsdom and Testing Library

Vitest reuses your Vite config, so TypeScript, JSX, path aliases and env variables just work.

```bash
npm install -D vitest jsdom @testing-library/react @testing-library/dom \
  @testing-library/jest-dom @testing-library/user-event @vitest/coverage-v8 msw
```

**`vite.config.ts`**

```ts
/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',            // fake browser DOM in Node
    globals: true,                   // describe/it/expect without imports
    setupFiles: './src/test/setup.ts',
    css: false,
    coverage: { provider: 'v8', reporter: ['text', 'html'], include: ['src/**/*.{ts,tsx}'] },
  },
});
```

**`src/test/setup.ts`**

```ts
import '@testing-library/jest-dom/vitest';   // adds toBeInTheDocument, toHaveTextContent, ...
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server';           // MSW server (section 8)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();                    // drop per-test overrides
  cleanup();                                 // unmount rendered trees
});
afterAll(() => server.close());
```

**`package.json` scripts and `tsconfig` types**

```json
{
  "scripts": {
    "test": "vitest",
    "test:run": "vitest run",
    "coverage": "vitest run --coverage",
    "e2e": "playwright test"
  }
}
```

Add `"types": ["vitest/globals", "@testing-library/jest-dom"]` to `compilerOptions` in `tsconfig.app.json` (or a separate `tsconfig.test.json`) so `describe` and `toBeInTheDocument` type-check.

| Package | Role |
| --- | --- |
| `vitest` | Test runner, assertions (`expect`), mocks (`vi.fn`, `vi.mock`) |
| `jsdom` | DOM implementation in Node (`happy-dom` is a faster alternative) |
| `@testing-library/react` | `render`, `screen`, `renderHook`, `waitFor` |
| `@testing-library/jest-dom` | DOM matchers: `toBeInTheDocument`, `toBeDisabled`, `toHaveAccessibleName` |
| `@testing-library/user-event` | Realistic typing, clicking, tabbing |
| `msw` | Intercepts `fetch` at the network level |

## 3. Writing Component Tests

The shape of almost every test: **arrange** (render), **act** (user events), **assert** (query the DOM).

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

it('shows the approve dialog when the button is clicked', async () => {
  const user = userEvent.setup();                     // create once per test, before render
  render(<ApproveButton claimId={1002} amount={120000} />);

  await user.click(screen.getByRole('button', { name: /approve/i }));

  expect(screen.getByRole('dialog', { name: /approve claim 1002/i })).toBeInTheDocument();
});
```

**Query variants**

| Variant | No match | Many matches | Async | Use for |
| --- | --- | --- | --- | --- |
| `getBy...` | Throws | Throws | No | Element that must be there now |
| `queryBy...` | Returns `null` | Throws | No | Asserting something is **absent** |
| `findBy...` | Rejects | Rejects | Yes (polls up to 1 s by default) | Element that appears after a fetch or state update |
| `getAllBy` / `queryAllBy` / `findAllBy` | as above | Returns array | | Lists, table rows |

```tsx
expect(screen.queryByText(/no claims found/i)).not.toBeInTheDocument();
const rows = await screen.findAllByRole('row');      // waits for data to load
```

**`userEvent` vs `fireEvent`:** `fireEvent.click` dispatches one DOM event. `userEvent.click` simulates the full sequence (pointer down, focus, mouse up, click) and `user.type` fires keydown/keypress/input/keyup for each character, so validation on blur and change behaves as in a browser. Prefer `userEvent`; all its methods return promises, so always `await` them.

**`waitFor`** retries an assertion until it passes or times out. Use it for things that are not a new element (for example, a mock being called). Prefer `findBy` when you are waiting for an element.

```tsx
await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
```

## 4. Query Priority

Testing Library recommends querying the way users (including screen-reader users) find things. Following this order also nudges your markup towards accessibility (see Accessibility & Best Practices).

| Priority | Query | Example |
| --- | --- | --- |
| 1 | `getByRole` (with `name`) | `getByRole('button', { name: /approve/i })` |
| 2 | `getByLabelText` | `getByLabelText(/amount/i)` |
| 3 | `getByPlaceholderText` | Only if there is no label |
| 4 | `getByText` | Non-interactive text: `getByText(/ravi kumar/i)` |
| 5 | `getByDisplayValue` | Current value of an input |
| 6 | `getByAltText`, `getByTitle` | Images, titled elements |
| 7 | `getByTestId` | Last resort when nothing semantic exists |

Use `within` to scope a query to part of the page, for example a single table row:

```tsx
const row = screen.getByRole('row', { name: /1002/ });
expect(within(row).getByText('Pending')).toBeInTheDocument();
```

Tip: `screen.debug()` prints the current DOM; `screen.logTestingPlaygroundURL()` gives a link that suggests the best query.

## 5. Testing StatusBadge and NewClaimForm

**StatusBadge** (from Components & Props) renders a coloured pill with text and an accessible label.

```tsx
// src/components/StatusBadge.test.tsx
import { render, screen } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';
import type { ClaimStatus } from '@/features/claims/types';

describe('StatusBadge', () => {
  it.each<[ClaimStatus, string]>([
    ['Pending', 'bg-amber-100'],
    ['Approved', 'bg-green-100'],
    ['Rejected', 'bg-red-100'],
    ['Settled', 'bg-slate-100'],
  ])('renders %s with text and style', (status, cssClass) => {
    render(<StatusBadge status={status} />);
    const badge = screen.getByText(status);
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveClass(cssClass);
  });
});
```

Asserting on a CSS class is acceptable here because the colour is part of the component's contract; the text assertion matters more, since status must not rely on colour alone.

**NewClaimForm** (React Hook Form + Zod, see Forms with React Hook Form & Zod) takes an `onSubmit` prop, which makes it easy to test without a network.

```tsx
// src/features/claims/NewClaimForm.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewClaimForm } from './NewClaimForm';

const hospitals = [
  { hospitalId: 1, name: 'City Care' },
  { hospitalId: 2, name: 'Lifeline' },
];

describe('NewClaimForm', () => {
  it('shows validation errors when submitted empty', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<NewClaimForm hospitals={hospitals} onSubmit={onSubmit} />);

    await user.click(screen.getByRole('button', { name: /submit claim/i }));

    expect(await screen.findByText(/policy is required/i)).toBeInTheDocument();
    expect(screen.getByText(/amount must be greater than 0/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/amount/i)).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits typed values when valid', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<NewClaimForm hospitals={hospitals} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/policy id/i), '1');
    await user.selectOptions(screen.getByLabelText(/hospital/i), 'Lifeline');
    await user.type(screen.getByLabelText(/claim date/i), '2025-09-02');
    await user.type(screen.getByLabelText(/amount/i), '120000');
    await user.click(screen.getByRole('button', { name: /submit claim/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      { policyId: 1, hospitalId: 2, claimDate: '2025-09-02', amount: 120000 },
      expect.anything(),   // RHF passes the event as the 2nd argument
    );
  });
});
```

Test the **Zod schema** directly too; it is a pure function and the fastest place to cover edge cases:

```ts
import { newClaimSchema } from './newClaimSchema';

it('rejects future claim dates', () => {
  const result = newClaimSchema.safeParse({ policyId: 1, hospitalId: 1, claimDate: '2999-01-01', amount: 100 });
  expect(result.success).toBe(false);
});
```

## 6. Testing Custom Hooks with renderHook

`renderHook` runs a hook inside a tiny test component. Use `act` for state updates triggered outside React events, and fake timers for time-based hooks.

```ts
// src/hooks/useDebounce.test.ts
import { renderHook, act } from '@testing-library/react';
import { useDebounce } from './useDebounce';

describe('useDebounce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('updates only after the delay', () => {
    const { result, rerender } = renderHook(({ value }) => useDebounce(value, 300), {
      initialProps: { value: 'Ravi' },
    });

    rerender({ value: 'Ravi K' });
    expect(result.current).toBe('Ravi');        // not yet

    act(() => vi.advanceTimersByTime(300));
    expect(result.current).toBe('Ravi K');
  });
});
```

If the hook needs a provider (Redux store, router, context), pass a `wrapper`:

```tsx
const { result } = renderHook(() => useAuth(), {
  wrapper: ({ children }) => <Provider store={setupStore()}>{children}</Provider>,
});
```

Many hooks are easier to test through a component that uses them. Use `renderHook` for reusable hooks with a clear input/output contract (`useDebounce`, `useLocalStorage`, `usePagination`).

## 7. Testing Redux: Reducers and Connected Components

**Slices are pure functions**, so test them with no React at all: give state + action, assert on the new state.

```ts
// src/features/auth/authSlice.test.ts
import authReducer, { loggedIn, loggedOut, type AuthState } from './authSlice';

const initial: AuthState = { user: null, accessToken: null, refreshToken: null };

it('stores user and tokens on loggedIn', () => {
  const state = authReducer(initial, loggedIn({
    user: { name: 'Priya', roles: ['ClaimsOfficer'] },
    accessToken: 'abc', refreshToken: 'xyz',
  }));
  expect(state.user?.roles).toContain('ClaimsOfficer');
  expect(state.accessToken).toBe('abc');
});

it('clears everything on loggedOut', () => {
  const state = authReducer({ ...initial, accessToken: 'abc' }, loggedOut());
  expect(state).toEqual(initial);
});
```

Selectors built with `createSelector` are also pure: call them with a hand-made `RootState`-shaped object.

**Components that use the store** need a real store. Never share one store across tests; build a fresh one each time. That is why `store.ts` exports a `setupStore(preloadedState?)` factory (see Redux Toolkit Basics and the Capstone page).

```tsx
// src/test/test-utils.tsx
import type { ReactElement } from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { setupStore, type AppStore, type RootState } from '@/app/store';

interface ExtendedRenderOptions extends Omit<RenderOptions, 'queries'> {
  preloadedState?: Partial<RootState>;
  store?: AppStore;
  route?: string;
  path?: string;
}

export function renderWithProviders(
  ui: ReactElement,
  {
    preloadedState = {},
    store = setupStore(preloadedState),     // fresh store per test
    route = '/',
    path = '/',
    ...renderOptions
  }: ExtendedRenderOptions = {},
) {
  const router = createMemoryRouter([{ path, element: ui }], { initialEntries: [route] });
  return {
    store,
    user: userEvent.setup(),
    ...render(<Provider store={store}><RouterProvider router={router} /></Provider>, renderOptions),
  };
}
```

Usage:

```tsx
it('hides Approve for a Viewer', async () => {
  renderWithProviders(<ClaimDetails />, {
    route: '/claims/1002', path: '/claims/:claimId',
    preloadedState: { auth: { user: { name: 'Asha', roles: ['Viewer'] }, accessToken: 't', refreshToken: null } },
  });
  expect(await screen.findByText(/ravi kumar/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
});
```

**Do not mock `useSelector` / `useDispatch`.** Mocking hides real bugs (wrong selector, wrong action). Render with a real store, then assert on the DOM, or on `store.getState()` when a side effect matters.

## 8. Mocking the Claims API with MSW v2

MSW intercepts requests at the network layer, so RTK Query, Axios and plain `fetch` all run their real code. The same handlers can power tests (Node) and local development (browser service worker).

```ts
// src/test/handlers.ts
import { http, HttpResponse, delay } from 'msw';
import type { Claim, PagedResult } from '@/features/claims/types';

const API = 'https://localhost:7080';   // must match VITE_API_URL used in tests

export const sampleClaims: Claim[] = [
  { claimId: 1001, policyNo: 'POL-1001', patientName: 'Ravi Kumar', hospitalName: 'City Care', claimDate: '2025-05-10', amount: 45000, approvedAmount: 40000, status: 'Settled' },
  { claimId: 1002, policyNo: 'POL-1001', patientName: 'Ravi Kumar', hospitalName: 'Lifeline', claimDate: '2025-09-02', amount: 120000, approvedAmount: null, status: 'Pending' },
  { claimId: 1003, policyNo: 'POL-1002', patientName: 'Sunita Shah', hospitalName: 'Lifeline', claimDate: '2025-07-15', amount: 30000, approvedAmount: 30000, status: 'Approved' },
];

export const handlers = [
  http.get(`${API}/api/claims`, ({ request }) => {
    const status = new URL(request.url).searchParams.get('status');
    const items = status ? sampleClaims.filter(c => c.status === status) : sampleClaims;
    const body: PagedResult<Claim> = { items, page: 1, pageSize: 10, totalCount: items.length, totalPages: 1 };
    return HttpResponse.json(body);
  }),

  http.get(`${API}/api/claims/:id`, ({ params }) => {
    const claim = sampleClaims.find(c => c.claimId === Number(params.id));
    return claim
      ? HttpResponse.json(claim)
      : HttpResponse.json({ title: 'Not Found', status: 404, detail: `Claim ${params.id} not found` }, { status: 404 });
  }),

  http.post(`${API}/api/claims/:id/approve`, async ({ params, request }) => {
    const { approvedAmount } = (await request.json()) as { approvedAmount: number };
    await delay(50);
    const claim = sampleClaims.find(c => c.claimId === Number(params.id))!;
    return HttpResponse.json({ ...claim, status: 'Approved', approvedAmount });
  }),
];
```

```ts
// src/test/server.ts
import { setupServer } from 'msw/node';
import { handlers } from './handlers';
export const server = setupServer(...handlers);
```

**MSW v1 to v2 changes worth remembering:** `rest.get` became `http.get`; resolvers receive one object `{ request, params, cookies }`; return `HttpResponse.json(...)` instead of `res(ctx.json(...))`.

**Testing an RTK Query component**

```tsx
// src/features/claims/ClaimsList.test.tsx
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/server';
import { renderWithProviders } from '@/test/test-utils';
import { ClaimsList } from './ClaimsList';

describe('ClaimsList', () => {
  it('shows a loading state then the claims', async () => {
    renderWithProviders(<ClaimsList />, { route: '/claims', path: '/claims' });

    expect(screen.getByRole('status', { name: /loading claims/i })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: /claims/i });
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 3);   // header + 3 claims
    expect(within(table).getByText('₹1,20,000.00')).toBeInTheDocument();
  });

  it('filters by status from the URL', async () => {
    renderWithProviders(<ClaimsList />, { route: '/claims?status=Pending', path: '/claims' });
    expect(await screen.findByText('1002')).toBeInTheDocument();
    expect(screen.queryByText('1001')).not.toBeInTheDocument();
  });

  it('shows the ProblemDetails message on server error', async () => {
    server.use(                                          // per-test override
      http.get('https://localhost:7080/api/claims', () =>
        HttpResponse.json({ title: 'Server error', status: 500, detail: 'Database unavailable' }, { status: 500 })),
    );
    renderWithProviders(<ClaimsList />, { route: '/claims', path: '/claims' });
    expect(await screen.findByRole('alert')).toHaveTextContent(/database unavailable/i);
  });
});
```

**RTK Query gotcha:** its cache lives in the store. Because `renderWithProviders` creates a new store per test, cached data never leaks between tests. If you reuse a store, call `store.dispatch(claimsApi.util.resetApiState())` in `afterEach`.

**Network-error case:** `http.get(url, () => HttpResponse.error())` simulates a failed connection (RTK Query reports `status: 'FETCH_ERROR'`).

## 9. Snapshot Testing (Sparingly)

```tsx
it('matches snapshot', () => {
  const { container } = render(<StatusBadge status="Approved" />);
  expect(container.firstChild).toMatchInlineSnapshot(`
    <span class="rounded-full px-2 py-0.5 text-xs bg-green-100 text-green-800">Approved</span>
  `);
});
```

| Good use | Bad use |
| --- | --- |
| Small, stable output (a badge, a formatter's output, a serialised config) | Whole pages: huge diffs nobody reads |
| Inline snapshots you review in the code | Approving `-u` updates without reading them |

Snapshots detect *change*, not *correctness*. A failing snapshot after a styling tweak teaches people to run `vitest -u` blindly. Prefer explicit assertions on text and roles.

## 10. Coverage

```bash
npm run coverage        # vitest run --coverage  (v8 provider)
```

```text
 % Coverage report from v8
-------------------|---------|----------|---------|---------|
File               | % Stmts | % Branch | % Funcs | % Lines |
-------------------|---------|----------|---------|---------|
 claims/ClaimsList |   92.3  |   85.7   |   100   |   92.3  |
 auth/authSlice    |   100   |   100    |   100   |   100   |
```

- Coverage shows what was **executed**, not what was **verified**. 100 % with weak assertions is still weak.
- Use it to find untested branches (error paths, role checks), not as a target to game. A threshold such as 70-80 % lines in CI (`coverage.thresholds`) prevents regressions.
- Exclude generated files, `main.tsx`, type-only files and test utilities.

## 11. End-to-End with Playwright

Playwright drives real Chromium, Firefox and WebKit. Run it against `vite preview` (production build) with either the real API in a test environment or a seeded database.

```bash
npm init playwright@latest      # creates playwright.config.ts and tests/ folder
npx playwright test             # headless
npx playwright test --ui        # interactive runner with time-travel
npx playwright codegen http://localhost:4173   # record a test
```

```ts
// playwright.config.ts (key parts)
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:4173', trace: 'on-first-retry' },
  webServer: { command: 'npm run build && npm run preview', port: 4173, reuseExistingServer: !process.env.CI },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
```

```ts
// e2e/approve-claim.spec.ts
import { test, expect } from '@playwright/test';

test('claims officer approves a pending claim', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(process.env.E2E_OFFICER_EMAIL!);
  await page.getByLabel('Password').fill(process.env.E2E_OFFICER_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('link', { name: 'Claims' }).click();
  await page.getByRole('row', { name: /1002/ }).getByRole('link', { name: 'View' }).click();

  await expect(page).toHaveURL(/\/claims\/1002$/);
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByLabel('Approved amount').fill('110000');
  await page.getByRole('button', { name: 'Confirm approval' }).click();

  await expect(page.getByRole('status')).toContainText('Claim 1002 approved');
  await expect(page.getByText('Approved', { exact: true })).toBeVisible();
});
```

- Locators auto-wait and retry, so no manual sleeps.
- Use **test accounts** from environment variables or a seeded test database, never real credentials.
- To skip the login UI in other tests, log in once in a setup project and reuse `storageState`.
- Keep E2E tests to a handful of critical journeys: login, list, approve/reject, create claim.

## 12. Test Naming and What Not to Test

**Naming:** describe behaviour from the user's point of view: `describe('ClaimsList')` + `it('filters by status from the URL')`. A failing test name should read like a bug report. Some teams use `should ...` or Given/When/Then; pick one style.

**Structure:** one behaviour per test, Arrange-Act-Assert, no logic (loops/ifs) in tests except `it.each`, put test files next to the code (`ClaimsList.test.tsx`).

**What not to test**

| Don't test | Why |
| --- | --- |
| Internal state (`useState` values), private helper calls | Breaks on refactors that do not change behaviour |
| That React re-renders or that `useEffect` ran | Framework detail |
| Third-party libraries (RTK Query caching, React Router matching) | Already tested by their authors |
| Exact Tailwind classes everywhere | Brittle; assert visible text/roles instead |
| Implementation of a mocked child component | Render the real child where practical |
| Trivial pass-through components | Low value; covered by integration tests |

**What to prioritise:** role-based rules (Viewer cannot approve), form validation, error and empty states, money formatting, URL-synced filters, and the reducers/selectors behind dashboard totals.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Most React test value is in component/integration tests: real components, real store, mocked network.
- Vitest + jsdom runs tests in Node with a fake DOM and reuses `vite.config.ts`.
- Query by role and label first; `getByTestId` is a last resort.
- `getBy` throws, `queryBy` returns null (for absence), `findBy` waits (for async).
- Always `await` `userEvent` calls and create it with `userEvent.setup()`.
- Slices and selectors are pure: test them without React.
- `renderWithProviders` builds a fresh store per test so RTK Query caches never leak.
- MSW v2 mocks at the network level: `http.get(url, () => HttpResponse.json(data))`, `setupServer` in Node, `server.use` for overrides.
- Snapshots sparingly; coverage is a guide, not a goal.
- Playwright covers a few critical end-to-end journeys with test accounts.

**Cheat sheet**

```tsx
// render + query + interact
const user = userEvent.setup();
render(<NewClaimForm hospitals={hospitals} onSubmit={onSubmit} />);
await user.type(screen.getByLabelText(/amount/i), '5000');
await user.click(screen.getByRole('button', { name: /submit/i }));
expect(await screen.findByText(/policy is required/i)).toBeInTheDocument();
expect(screen.queryByRole('alert')).not.toBeInTheDocument();

// hooks
const { result, rerender } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 'a' } });

// reducers
expect(authReducer(initial, loggedOut())).toEqual(initial);

// Redux + router
renderWithProviders(<ClaimsList />, { route: '/claims?status=Pending', path: '/claims' });

// MSW v2
server.use(http.get(`${API}/api/claims`, () => HttpResponse.json({ detail: 'boom' }, { status: 500 })));

// Playwright
await page.getByRole('button', { name: 'Approve' }).click();
await expect(page.getByRole('status')).toContainText('approved');
```

**Checklist**

- [ ] Configure Vitest with jsdom, globals and a setup file importing jest-dom
- [ ] Write a component test using role and label queries and `userEvent`
- [ ] Explain `getBy` vs `queryBy` vs `findBy`
- [ ] Test form validation errors and a successful submit
- [ ] Test a custom hook with `renderHook` and fake timers
- [ ] Test a slice reducer without rendering anything
- [ ] Build `renderWithProviders` with a fresh store and memory router
- [ ] Mock the Claims API with MSW v2 and override a handler for an error case
- [ ] Write one Playwright flow: login, approve claim

**Interview questions (short answers)**

1. **What is React Testing Library's philosophy?** Test behaviour the way a user experiences it (roles, labels, text), not implementation details.
2. **Why Vitest over Jest for a Vite app?** It shares Vite's config and transform pipeline, is fast, ESM-native and Jest-compatible in API.
3. **`getBy` vs `queryBy` vs `findBy`?** Throw if missing; return null if missing; return a promise that waits for the element.
4. **Why prefer `getByRole`?** It matches how assistive technology sees the page and catches accessibility problems.
5. **`fireEvent` vs `userEvent`?** `fireEvent` dispatches a single event; `userEvent` simulates the full interaction sequence like a real user.
6. **How do you test a custom hook?** `renderHook`, with `act` for updates and a `wrapper` for providers; or test it via a component.
7. **How do you test a Redux slice?** Call the reducer with state and an action creator and assert on the returned state.
8. **Why a fresh store per test?** Prevents state and RTK Query cache leaking between tests, making them order-independent.
9. **Why MSW instead of mocking `fetch` or the API hooks?** It exercises the real data layer (RTK Query, serialisation, error handling) and handlers are reusable in dev.
10. **What changed in MSW v2?** `http` replaces `rest`, resolvers take `{ request, params }`, and responses use the standard `HttpResponse` class.
11. **When are snapshot tests useful?** For small, stable output; large snapshots get approved without review and give false confidence.
12. **Is 100 % coverage a good target?** No; coverage measures execution, not verification. Use it to find gaps.
13. **What belongs in E2E tests?** A few critical journeys across the real stack, such as login and approve claim.
14. **How do you avoid flaky async tests?** Use `findBy`/`waitFor` and Playwright's auto-waiting locators instead of fixed sleeps; set `onUnhandledRequest: 'error'`.
15. **What should you not test?** Internal state, framework behaviour, third-party libraries and styling details.
