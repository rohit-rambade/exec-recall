# Testing JavaScript

How to test JavaScript code with confidence: Vitest (and how it compares with Jest), writing tests and matchers, testing pure functions and async code, fake timers, mocking modules and `fetch`, DOM tests with jsdom and Testing Library, snapshots, coverage, the Node built-in test runner, end-to-end tests with Playwright and a TDD walkthrough.

## 1. Why Test

- **Catch regressions**: JavaScript has no compiler to catch type and name errors, so tests do more of that safety work than in C#.
- **Refactor safely**: change internals while tests prove behaviour is unchanged.
- **Document behaviour**: a test named "excludes rejected claims from the approved total" is executable documentation.
- **Design pressure**: code that is hard to test is usually too coupled (DOM + fetch + logic in one function).

**The testing pyramid / trophy**

| Level | What | Tools | Speed | How many |
| --- | --- | --- | --- | --- |
| Unit | Pure functions, small modules | Vitest, Jest, `node --test` | Milliseconds | Many |
| Integration / component | Modules together, DOM rendering, mocked network | Vitest + jsdom + Testing Library, MSW | Fast | Many (best value for UI) |
| End-to-end | Real browser against a running app | Playwright, Cypress | Seconds | Few, critical paths |
| Static | Types and lint | TypeScript, ESLint | Instant | Always on |

**Coming from C#:** Vitest/Jest play the role of xUnit/NUnit + FluentAssertions + Moq in one package; `describe` ≈ test class, `it` ≈ `[Fact]`, `it.each` ≈ `[Theory]`, `vi.fn()` ≈ a Moq mock, Playwright is the same tool as Playwright for .NET.

## 2. Vitest Setup (and Jest)

**Vitest** is a test runner built on Vite: it reuses your Vite config (aliases, plugins, TS/JSX transforms), is fast, ESM-native, has watch mode by default and a **Jest-compatible API**, so most Jest knowledge transfers directly.

```bash
npm install -D vitest
```

```json
{
  "scripts": {
    "test": "vitest",
    "test:run": "vitest run",
    "coverage": "vitest run --coverage"
  }
}
```

```js
// vitest.config.js (or a "test" key inside vite.config.js)
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',          // 'jsdom' or 'happy-dom' for DOM tests
    globals: false,               // true = describe/it/expect without imports (Jest style)
    include: ['src/**/*.test.js'],
  },
});
```

```bash
npx vitest            # watch mode: re-runs affected tests on save
npx vitest run        # single run (CI)
npx vitest claims     # only files matching "claims"
```

| | Vitest | Jest |
| --- | --- | --- |
| Config | Shares `vite.config.js` | Own `jest.config.js`, Babel/ts-jest for transforms |
| ESM / TypeScript | Native | Works, historically needed extra config for ESM |
| Speed | Very fast, watch by default | Good; slower startup on large projects |
| Mock API | `vi.fn`, `vi.mock`, `vi.spyOn`, `vi.useFakeTimers` | `jest.fn`, `jest.mock`, `jest.spyOn`, `jest.useFakeTimers` |
| Matchers | Jest-compatible `expect` | `expect` |
| Ecosystem | Growing fast, default for Vite projects | Largest, many existing projects (React Native, older CRA apps) |

Rule of thumb: Vite project → Vitest. Existing Jest project → keep Jest unless migrating is cheap (usually it is: replace `jest.` with `vi.`).

## 3. Writing Tests

```js
// src/claims.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { totalAmount, byStatus } from './claims.js';

describe('claims', () => {
  let claims;

  beforeEach(() => {
    claims = [
      { id: 1001, amount: 45000, status: 'Settled' },
      { id: 1002, amount: 120000, status: 'Pending' },
      { id: 1007, amount: 15000, status: 'Pending' },
    ];
  });

  it('sums all claim amounts', () => {
    expect(totalAmount(claims)).toBe(180000);
  });

  it('filters claims by status', () => {
    expect(byStatus(claims, 'Pending').map((c) => c.id)).toEqual([1002, 1007]);
  });
});
```

Structure each test as **Arrange, Act, Assert**. `it` and `test` are aliases. Hooks: `beforeAll`, `beforeEach`, `afterEach`, `afterAll`. Focus/skip: `it.only`, `it.skip`, `it.todo` (never commit `.only`).

### Common matchers

| Matcher | Use |
| --- | --- |
| `toBe(x)` | Same value / reference (`Object.is`) for primitives |
| `toEqual(obj)` | Deep equality (ignores `undefined` properties) |
| `toStrictEqual(obj)` | Deep equality, also checks `undefined` props and class types |
| `toBeTruthy()`, `toBeFalsy()`, `toBeNull()`, `toBeUndefined()`, `toBeDefined()` | Truthiness / nullish |
| `toBeGreaterThan(n)`, `toBeCloseTo(0.3, 5)` | Numbers (use `toBeCloseTo` for floats) |
| `toContain(item)`, `toHaveLength(n)` | Arrays and strings |
| `toMatch(/regex/)` | Strings |
| `toMatchObject({...})` | Object contains at least these properties |
| `toHaveProperty('a.b', value)` | Nested property |
| `toThrow(/message/)` | Function throws (wrap in a function) |
| `resolves` / `rejects` | Promises |
| `toHaveBeenCalledWith(...)`, `toHaveBeenCalledTimes(n)` | Mocks |
| `expect.any(Number)`, `expect.objectContaining({...})`, `expect.arrayContaining([...])` | Asymmetric matchers |
| `.not` | Negate any matcher |

```js
expect({ id: 1, tags: [] }).toEqual({ id: 1, tags: [] });       // passes
expect({ id: 1, tags: [] }).toBe({ id: 1, tags: [] });          // fails: different references
expect(0.1 + 0.2).toBeCloseTo(0.3);                              // passes
expect(() => approve(null)).toThrow('Claim is required');        // pass a function, not the call result
expect(newClaim).toMatchObject({ status: 'Pending', id: expect.any(Number) });
```

## 4. Testing Pure Functions

Pure functions (same input, same output, no side effects) are the easiest and most valuable to test. Push logic into them and keep DOM/network code thin.

```js
// src/claims.js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const totalAmount = (claims) => claims.reduce((s, c) => s + c.amount, 0);
export const byStatus = (claims, status) => claims.filter((c) => c.status === status);
export const approvedTotal = (claims) => claims.reduce((s, c) => s + (c.approved ?? 0), 0);
export const formatInr = (n) => inr.format(n);
export function approvalRate(claim) {
  if (claim.approved == null) return null;
  return Math.round((claim.approved / claim.amount) * 100);
}
```

```js
// src/claims.test.js
import { describe, it, expect } from 'vitest';
import { totalAmount, approvedTotal, formatInr, approvalRate } from './claims.js';
import { claims } from './fixtures.js';     // the 7 sample claims

describe('totals', () => {
  it('totals all 7 claims', () => {
    expect(totalAmount(claims)).toBe(605000);
  });

  it('treats null approved as zero', () => {
    expect(approvedTotal(claims)).toBe(360000);   // 40000+30000+0+230000+60000
  });

  it('returns 0 for no claims', () => {
    expect(totalAmount([])).toBe(0);
  });
});

describe('formatInr', () => {
  it.each([
    [0, '₹0.00'],
    [45000, '₹45,000.00'],
    [605000, '₹6,05,000.00'],
  ])('formats %i as %s', (input, expected) => {
    expect(formatInr(input)).toBe(expected);
  });
});

describe('approvalRate', () => {
  it('returns a percentage', () => {
    expect(approvalRate({ amount: 45000, approved: 40000 })).toBe(89);   // 88.88... rounds to 89
  });
  it('returns null for pending claims', () => {
    expect(approvalRate({ amount: 15000, approved: null })).toBeNull();
  });
});
```

Test **edge cases**: empty arrays, `null`/`undefined`, zero, negative numbers, very large values, unusual strings. Note `Intl` output can contain non-breaking spaces in some locales; compare against the real formatter output if a test fails mysteriously.

## 5. Testing Async Code

### Promises and async/await

```js
// src/api.js
export async function getClaim(id, fetchFn = fetch) {
  const res = await fetchFn(`https://localhost:7080/api/claims/${id}`);
  if (!res.ok) throw new Error(`Claim ${id} not found`);
  return res.json();
}
```

```js
import { it, expect } from 'vitest';
import { getClaim } from './api.js';

const fakeFetch = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

it('returns the claim', async () => {
  const claim = await getClaim(1001, fakeFetch(200, { id: 1001 }));
  expect(claim).toEqual({ id: 1001 });
});

it('throws on 404', async () => {
  await expect(getClaim(9999, fakeFetch(404, {}))).rejects.toThrow('Claim 9999 not found');
});
```

Always `await` (or `return`) the promise; otherwise the test finishes before the assertion runs and passes falsely. Passing dependencies like `fetchFn` as parameters (dependency injection) often removes the need for module mocks.

### Fake timers (testing debounce)

```js
// src/debounce.js
export function debounce(fn, ms) {
  let id;
  return (...args) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...args), ms);
  };
}
```

```js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { debounce } from './debounce.js';

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('calls once with the last arguments after the wait', () => {
    const search = vi.fn();
    const debounced = debounce(search, 300);

    debounced('Ra');
    debounced('Rav');
    debounced('Ravi');
    expect(search).not.toHaveBeenCalled();

    vi.advanceTimersByTime(299);
    expect(search).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('Ravi');
  });
});
```

Fake timers replace `setTimeout`, `setInterval` and `Date`, so a 5-minute timeout test runs in milliseconds. Other helpers: `vi.runAllTimers()`, `vi.advanceTimersByTimeAsync(ms)` (when timers and promises interleave), `vi.setSystemTime(new Date('2026-04-01'))`.

## 6. Mocking

**Mock** = a fake replacement that records calls and returns what you configure. Mock at the boundaries (network, time, randomness, storage), not your own pure logic.

### `vi.fn` (mock functions)

```js
const onApprove = vi.fn();
onApprove.mockReturnValue(true);              // or mockResolvedValue / mockRejectedValue / mockImplementation

onApprove(1002);
expect(onApprove).toHaveBeenCalledWith(1002);
expect(onApprove.mock.calls).toEqual([[1002]]);
```

### Spying on `fetch`

```js
import { it, expect, vi, afterEach } from 'vitest';
import { loadPending } from './claims-service.js';   // calls fetch('/api/claims') and filters Pending

afterEach(() => vi.restoreAllMocks());

it('loads and filters pending claims', async () => {
  const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify([
      { id: 1002, amount: 120000, status: 'Pending' },
      { id: 1001, amount: 45000, status: 'Settled' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  );

  const pending = await loadPending();

  expect(spy).toHaveBeenCalledWith('/api/claims', expect.anything());
  expect(pending.map((c) => c.id)).toEqual([1002]);
});
```

`vi.spyOn(obj, 'method')` wraps an existing method (calls through unless you mock the implementation). `vi.stubGlobal('fetch', vi.fn())` replaces a global. For many endpoints, **MSW (Mock Service Worker)** intercepts requests at the network layer and works in tests and the browser alike.

### `vi.mock` (module mocks)

```js
// src/notify.js exports sendEmail(to, subject)
import { it, expect, vi } from 'vitest';
import { sendEmail } from './notify.js';
import { approveClaim } from './approve.js';      // approveClaim calls sendEmail internally

vi.mock('./notify.js', () => ({
  sendEmail: vi.fn().mockResolvedValue({ sent: true }),
}));

it('emails the patient after approval', async () => {
  await approveClaim({ id: 1002, patient: 'Ravi Kumar', email: 'ravi@example.com' });
  expect(sendEmail).toHaveBeenCalledWith('ravi@example.com', expect.stringContaining('1002'));
});
```

`vi.mock` is **hoisted** to the top of the file, so it runs before imports. Reset between tests with `vi.clearAllMocks()` (clears calls), `vi.resetAllMocks()` (also implementations), `vi.restoreAllMocks()` (restores spied originals), or set `restoreMocks: true` in config.

| Vitest | Jest | Moq (C#) |
| --- | --- | --- |
| `vi.fn()` | `jest.fn()` | `new Mock<T>()` |
| `mockReturnValue(x)` | same | `.Setup(...).Returns(x)` |
| `toHaveBeenCalledWith(a)` | same | `.Verify(m => m.Do(a))` |
| `vi.mock('./mod')` | `jest.mock('./mod')` | DI container swap |

## 7. Testing DOM Code with jsdom / happy-dom and Testing Library

Tests run in Node, which has no DOM. **jsdom** and **happy-dom** are JavaScript implementations of the DOM; set `environment: 'jsdom'` (or per file with a `// @vitest-environment jsdom` comment).

```bash
npm install -D jsdom @testing-library/dom @testing-library/user-event @testing-library/jest-dom
```

```js
// vitest.config.js
export default defineConfig({ test: { environment: 'jsdom', setupFiles: ['./test/setup.js'] } });

// test/setup.js
import '@testing-library/jest-dom/vitest';    // adds toBeInTheDocument, toHaveTextContent, toBeDisabled ...
```

**Code under test**

```js
// src/claim-form.js
export function mountClaimForm(root, onSubmit) {
  root.innerHTML = `
    <form>
      <label for="patient">Patient</label>
      <input id="patient" name="patient" required>
      <label for="amount">Amount</label>
      <input id="amount" name="amount" type="number">
      <button type="submit">Submit claim</button>
      <p role="alert"></p>
    </form>`;
  const form = root.querySelector('form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number(form.amount.value);
    if (amount <= 0) {
      root.querySelector('[role="alert"]').textContent = 'Amount must be positive';
      return;
    }
    onSubmit({ patient: form.patient.value, amount });
  });
}
```

**Test written the way a user interacts**

```js
import { it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import { mountClaimForm } from './claim-form.js';

beforeEach(() => { document.body.innerHTML = ''; });

it('submits a valid claim', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  mountClaimForm(root, onSubmit);

  await user.type(screen.getByLabelText('Patient'), 'Kavya Nair');
  await user.type(screen.getByLabelText('Amount'), '15000');
  await user.click(screen.getByRole('button', { name: 'Submit claim' }));

  expect(onSubmit).toHaveBeenCalledWith({ patient: 'Kavya Nair', amount: 15000 });
});

it('shows an error for a zero amount', async () => {
  const user = userEvent.setup();
  const root = document.createElement('div');
  document.body.append(root);
  mountClaimForm(root, vi.fn());

  await user.type(screen.getByLabelText('Patient'), 'Ravi Kumar');
  await user.type(screen.getByLabelText('Amount'), '0');
  await user.click(screen.getByRole('button', { name: /submit/i }));

  expect(screen.getByRole('alert')).toHaveTextContent('Amount must be positive');
});
```

**Query priority** (Testing Library): `getByRole` (accessible role + name) > `getByLabelText` > `getByPlaceholderText` > `getByText` > `getByTestId` (last resort). Querying by role also checks accessibility.

| Query prefix | No match | Many matches | Async |
| --- | --- | --- | --- |
| `getBy...` | Throws | Throws | No |
| `queryBy...` | Returns `null` (use for "not present") | Throws | No |
| `findBy...` | Rejects after timeout | Rejects | Yes (waits for appearance) |
| `getAllBy...` / `queryAllBy...` / `findAllBy...` | | Returns array | |

jsdom does not do layout (no real sizes, `getBoundingClientRect` returns zeros) and does not navigate pages; use Playwright for that. happy-dom is faster but less complete. React projects use `@testing-library/react` with the same queries.

## 8. Snapshot Tests (Sparingly)

A snapshot stores serialised output on the first run and fails if it changes later.

```js
it('renders the summary text', () => {
  expect(summaryText(claims)).toMatchInlineSnapshot(`"7 claims, 2 pending, total ₹6,05,000.00"`);
});

it('renders the table markup', () => {
  expect(renderTable(claims).outerHTML).toMatchSnapshot();   // stored in __snapshots__/
});
```

```bash
npx vitest -u          # update snapshots after an intended change
```

**Use sparingly:** large snapshots get rubber-stamped with `-u` and stop catching bugs. Prefer small inline snapshots or explicit assertions on what matters (text, roles, values). Snapshots are fine for serialised data structures and error messages.

## 9. Coverage

```bash
npm install -D @vitest/coverage-v8
npx vitest run --coverage
```

```js
export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**'],
      thresholds: { lines: 80, branches: 75 },
    },
  },
});
```

| Metric | Measures |
| --- | --- |
| Statements / lines | Which lines executed |
| Branches | Both sides of every `if`, `?:`, `??`, `&&` |
| Functions | Which functions were called |

Coverage shows what is **not** tested; high coverage does not prove the assertions are good. Aim for strong coverage of business logic, not 100% everywhere.

## 10. The Node Built-in Test Runner

For libraries and Node scripts, `node:test` needs no dependencies (see "Node.js Essentials").

```js
// claims.test.js
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { totalAmount } from './claims.js';

describe('totalAmount', () => {
  it('sums amounts', () => {
    assert.equal(totalAmount([{ amount: 100 }, { amount: 50 }]), 150);
  });

  it('mocks a function', () => {
    const fn = mock.fn(() => 42);
    fn('x');
    assert.equal(fn.mock.callCount(), 1);
    assert.deepEqual(fn.mock.calls[0].arguments, ['x']);
  });
});
```

```bash
node --test
node --test --watch
node --test --experimental-test-coverage
```

| | Vitest | `node:test` |
| --- | --- | --- |
| Install | npm package | Built in |
| Assertions | Rich `expect` matchers | `node:assert` (`equal`, `deepEqual`, `throws`, `rejects`) |
| DOM / Vite transforms | Yes | No (plain Node) |
| Best for | Front-end apps | Node libraries, scripts, CLIs |

## 11. End-to-End Testing with Playwright

Playwright drives real Chromium, Firefox and WebKit browsers against a running app. Use it for a handful of critical journeys (log in, submit a claim, approve it).

```bash
npm init playwright@latest
npx playwright test
npx playwright test --ui          # interactive runner with time travel
npx playwright codegen localhost:5173   # record actions into a test
```

```js
// e2e/claims.spec.js
import { test, expect } from '@playwright/test';

test('officer approves a pending claim', async ({ page }) => {
  await page.goto('http://localhost:5173/claims');
  await page.getByRole('row', { name: /1002/ }).getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('row', { name: /1002/ })).toContainText('Approved');
});
```

Playwright auto-waits for elements and has web-first assertions (`toBeVisible`, `toHaveText` retry until timeout), which removes most flakiness. It can also mock network routes (`page.route`). Cypress is the main alternative.

## 12. TDD Workflow Example

**Red → Green → Refactor**: write a failing test, write the minimum code to pass, then clean up with tests green.

**Requirement:** `claimSummary(claims)` returns count and total per hospital, sorted by total descending.

**Red**

```js
import { it, expect } from 'vitest';
import { claimSummary } from './summary.js';
import { claims } from './fixtures.js';

it('summarises by hospital, highest total first', () => {
  expect(claimSummary(claims)).toEqual([
    { hospital: 'Apollo Plus', count: 2, total: 310000 },
    { hospital: 'Lifeline', count: 2, total: 150000 },
    { hospital: 'City Care', count: 3, total: 145000 },
  ]);
});
```

Fails: `summary.js` does not exist.

**Green**

```js
// summary.js
export function claimSummary(claims) {
  const map = new Map();
  for (const c of claims) {
    const s = map.get(c.hospital) ?? { hospital: c.hospital, count: 0, total: 0 };
    s.count++;
    s.total += c.amount;
    map.set(c.hospital, s);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}
```

Check: City Care 45000 + 85000 + 15000 = 145000; Lifeline 120000 + 30000 = 150000; Apollo Plus 250000 + 60000 = 310000. Passes.

**Refactor** (tests stay green):

```js
export const claimSummary = (claims) =>
  Object.entries(Object.groupBy(claims, (c) => c.hospital))        // ES2024
    .map(([hospital, list]) => ({ hospital, count: list.length, total: list.reduce((s, c) => s + c.amount, 0) }))
    .sort((a, b) => b.total - a.total);
```

**Next test** (another red): "returns an empty array for no claims"; it already passes, which confirms the edge case.

## 13. Practice

**1. Test `isHighValue(claim)`** (true when amount > 100000) with `it.each`.

```js
const isHighValue = (c) => c.amount > 100000;

it.each([
  [100000, false],
  [100001, true],
  [250000, true],
])('amount %i → %s', (amount, expected) => {
  expect(isHighValue({ amount })).toBe(expected);
});
```

**2. Test that a function throws** for a negative amount.

```js
function createClaim(amount) {
  if (amount <= 0) throw new RangeError('Amount must be positive');
  return { amount, status: 'Pending' };
}
it('rejects non-positive amounts', () => {
  expect(() => createClaim(-5)).toThrow(RangeError);
  expect(() => createClaim(0)).toThrow('Amount must be positive');
});
```

**3. Test a throttle with fake timers.**

```js
function throttle(fn, ms) {
  let last = -Infinity;
  return (...args) => {
    const now = Date.now();
    if (now - last >= ms) { last = now; fn(...args); }
  };
}

it('runs at most once per window', () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const t = throttle(fn, 1000);
  t(); t(); t();
  expect(fn).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  t();
  expect(fn).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
```

**4. Mock `fetch` to return 500** and assert the error.

```js
it('throws on server error', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('boom', { status: 500 }));
  await expect(getClaim(1001)).rejects.toThrow('Claim 1001 not found');
  vi.restoreAllMocks();
});
```

**5. Assert something is NOT shown** with Testing Library.

```js
expect(screen.queryByRole('alert')).not.toBeInTheDocument();   // queryBy returns null instead of throwing
// (if the alert element always exists but is empty: expect(screen.getByRole('alert')).toBeEmptyDOMElement())
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Tests matter more in JavaScript because there is no compiler checking types and names.
- Most tests should be fast unit and component tests; keep E2E tests for critical journeys.
- Vitest is the natural choice for Vite projects and has a Jest-compatible API.
- `toBe` checks identity; `toEqual` checks deep equality; use `toBeCloseTo` for floats.
- Always `await` async assertions (`await expect(p).rejects.toThrow()`).
- Fake timers make debounce, throttle and timeout tests instant and deterministic.
- Mock at boundaries (fetch, time, email); prefer dependency injection over module mocking where simple.
- Testing Library queries by role and label, like a user; `getBy` throws, `queryBy` returns null, `findBy` waits.
- Use snapshots sparingly; coverage shows gaps, not quality.
- `node --test` is enough for Node libraries; Playwright for real browser flows.

**Cheat sheet**

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('unit', () => {
  it('works', () => { expect(sum(1, 2)).toBe(3); });
  it.each([[1, 2], [2, 4]])('double(%i) = %i', (a, b) => expect(a * 2).toBe(b));
  it('async', async () => { await expect(load()).resolves.toEqual({ ok: true }); });
  it('throws', () => { expect(() => bad()).toThrow(/invalid/); });
});

const fn = vi.fn().mockResolvedValue(42);           // mock function
vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'));
vi.mock('./notify.js', () => ({ sendEmail: vi.fn() }));
vi.useFakeTimers(); vi.advanceTimersByTime(300); vi.useRealTimers();
screen.getByRole('button', { name: 'Submit claim' });
await userEvent.setup().click(button);
// npx vitest | npx vitest run --coverage | node --test | npx playwright test
```

**Checklist**

- [ ] Set up Vitest and run it in watch and single-run modes
- [ ] Use `describe`, `it`, hooks and the common matchers correctly
- [ ] Test pure functions with edge cases and `it.each`
- [ ] Test promises with `resolves`/`rejects` and timers with fake timers
- [ ] Mock functions, modules and `fetch`, and reset mocks between tests
- [ ] Test DOM code with jsdom and Testing Library using `getByRole`
- [ ] Explain when snapshots help and when they hurt
- [ ] Generate a coverage report and set thresholds
- [ ] Write a Playwright test for one critical user journey
- [ ] Follow red-green-refactor for a small feature

**Interview questions (short answers)**

1. **Unit vs integration vs E2E tests?** Unit tests check small pieces in isolation; integration tests check pieces working together (often with mocked network); E2E tests drive the real app in a browser.
2. **Why Vitest over Jest for a Vite app?** It reuses the Vite config and transforms, is ESM-native and fast, and keeps a Jest-compatible API.
3. **`toBe` vs `toEqual`?** `toBe` uses `Object.is` (same primitive value or same reference); `toEqual` compares structure recursively.
4. **How do you test async code?** Make the test `async` and `await` the call, or use `await expect(promise).resolves/rejects`.
5. **What are fake timers?** Replacements for `setTimeout`/`setInterval`/`Date` that you advance manually so time-based code tests instantly.
6. **Mock vs spy vs stub?** A mock is a fake that records calls; a spy wraps a real function and records calls; a stub returns canned values. In Vitest `vi.fn` and `vi.spyOn` cover all three.
7. **Why is `vi.mock` hoisted?** Imports are evaluated before other code, so the mock must be registered first to replace the module.
8. **What is jsdom?** A JavaScript implementation of the DOM that lets DOM code run in Node tests (no layout or real rendering).
9. **Why prefer `getByRole`?** It mirrors how users and assistive tech find elements, makes tests resilient to markup changes and checks accessibility.
10. **`getBy` vs `queryBy` vs `findBy`?** `getBy` throws if missing; `queryBy` returns null (for absence checks); `findBy` returns a promise that waits for the element.
11. **What is the problem with snapshot tests?** Large snapshots are updated blindly and do not express intent; keep them small and focused.
12. **Does 100% coverage mean no bugs?** No; it only shows code ran, not that the assertions were meaningful.
13. **What is TDD?** Write a failing test, make it pass with minimal code, then refactor while tests stay green.
14. **How do you avoid flaky tests?** No real timers or network, isolate state between tests, wait for conditions not fixed delays, and use auto-waiting tools like Playwright.
