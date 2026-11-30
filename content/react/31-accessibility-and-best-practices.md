# Accessibility & Best Practices

Making the Claims Portal usable by everyone (semantic HTML, labels, keyboard and focus, ARIA only when needed, accessible tables, colour, live regions and testing), followed by the project-level practices that keep a React codebase healthy: structure, naming, TypeScript, configuration, consistent patterns, code review and security.

## 1. Why Accessibility Matters

**Accessibility (a11y)** means people can use the app with a keyboard only, a screen reader (NVDA, JAWS, VoiceOver), screen magnification, voice control, or with low vision or colour blindness.

| Reason | Detail |
| --- | --- |
| Users | Around 1 in 6 people live with a significant disability; many more have temporary or situational limits (broken arm, bright sunlight) |
| Legal | WCAG 2.1/2.2 level AA is the usual bar: referenced by the ADA (US), EN 301 549 and the European Accessibility Act (EU, applying from June 2025), the Rights of Persons with Disabilities Act and GIGW guidelines (India), Section 508 (US government) |
| Business | Internal tools are used by employees; an inaccessible claims screen can block someone from doing their job |
| SEO and quality | Semantic, labelled markup helps search engines and makes tests (role queries) easier and sturdier |

**WCAG principles (POUR):** Perceivable, Operable, Understandable, Robust.

## 2. Semantic HTML First

Native elements come with keyboard support, focus, and roles for free. Most accessibility bugs in React apps come from `div`s pretending to be something else.

```tsx
// Bad: not focusable, no role, no Enter/Space support
<div className="btn" onClick={approve}>Approve</div>

// Good
<button type="button" onClick={approve}>Approve</button>
```

| Need | Use | Not |
| --- | --- | --- |
| Action | `<button>` | `<div onClick>`, `<a href="#">` |
| Navigation | `<a href>` / `<Link to>` / `<NavLink>` | `<button onClick={() => navigate()}>` for plain links |
| Page regions | `<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>` | Generic `div`s only |
| Headings | `<h1>` once per page, then `h2`, `h3` in order | Bold `div`s |
| Lists | `<ul>/<ol>/<li>` | Stacked `div`s |
| Tabular data | `<table>` with `<th>` | CSS grid of `div`s |
| Form fields | `<label>` + `<input>/<select>/<textarea>` | Placeholder as label |

**Layout for the portal**

```tsx
export function AppLayout() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to main content</a>
      <header><span>Claims Portal</span><UserMenu /></header>
      <nav aria-label="Main">
        <NavLink to="/">Dashboard</NavLink>
        <NavLink to="/claims">Claims</NavLink>
        <NavLink to="/claims/new">New claim</NavLink>
      </nav>
      <main id="main" tabIndex={-1}><Outlet /></main>
    </>
  );
}
```

`NavLink` sets `aria-current="page"` on the active link automatically, so screen readers announce "current page". Set `lang="en"` on `<html>` in `index.html`, and give each page a meaningful `<title>` (React 19 lets you render `<title>` inside a component).

## 3. Labels and Form Errors

Every input needs a programmatic label. Errors must be announced and linked to their field.

```tsx
// Part of NewClaimForm (React Hook Form + Zod)
<div>
  <label htmlFor="amount">Amount (INR)</label>
  <input
    id="amount"
    type="number"
    inputMode="decimal"
    aria-invalid={errors.amount ? 'true' : 'false'}
    aria-describedby={errors.amount ? 'amount-error amount-hint' : 'amount-hint'}
    {...register('amount', { valueAsNumber: true })}
  />
  <p id="amount-hint" className="text-sm text-slate-600">Total billed by the hospital</p>
  {errors.amount && (
    <p id="amount-error" className="text-sm text-red-700">{errors.amount.message}</p>
  )}
</div>
```

| Attribute | Purpose |
| --- | --- |
| `<label htmlFor>` | Gives the input its accessible name; clicking the label focuses the input |
| `aria-describedby` | Links extra text (hint, error) that is read after the name |
| `aria-invalid="true"` | Announces the field as invalid |
| `required` / `aria-required` | Announces required fields |
| `autoComplete` | Helps password managers and users with motor or memory impairments (`username`, `current-password`) |

**After a failed submit**, move focus to the first invalid field (React Hook Form does this by default with `shouldFocusError: true`) or to an error summary at the top with `role="alert"`. Group related controls (radio buttons for status) in `<fieldset>` with `<legend>`. Use `useId()` to generate stable ids in reusable field components.

```tsx
function TextField({ label, error, ...props }: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} {...props} />
      {error && <p id={errorId}>{error}</p>}
    </div>
  );
}
```

## 4. Keyboard Navigation and Focus Management

**Keyboard basics:** everything clickable must be reachable with `Tab`, operable with `Enter`/`Space`, and have a visible focus ring. Never remove outlines without a replacement (`focus-visible:ring-2` in Tailwind). Avoid positive `tabIndex` values; use `tabIndex={0}` only for custom widgets and `tabIndex={-1}` for elements you focus programmatically.

**Modals (approve/reject dialog).** A dialog must move focus inside when it opens, trap `Tab` within it, close on `Esc`, and return focus to the button that opened it. The native `<dialog>` element with `showModal()` handles focus trapping, `Esc` and the backdrop:

```tsx
export function ConfirmDialog({ open, title, onClose, children }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();   // focuses first focusable, makes rest inert
    if (!open && dialog.open) dialog.close();        // browser restores focus to the opener
  }, [open]);

  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onClose={onClose}>
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}
```

Libraries such as Radix UI, React Aria and Headless UI provide accessible dialogs, menus, comboboxes and tabs; prefer them to hand-rolled widgets.

**Focus after route changes.** In an SPA the browser does not announce new pages. After navigation, move focus to the main heading (or `<main>`) so screen readers start at the new content:

```tsx
export function PageHeading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  useEffect(() => { ref.current?.focus(); }, [location.pathname]);
  return <h1 ref={ref} tabIndex={-1} className="outline-none">{children}</h1>;
}
```

Also handle focus after actions: after deleting a row, move focus to the next row or the table caption; after closing a toast, return focus where the user was.

## 5. ARIA Only When Needed

**The first rule of ARIA:** if a native element does the job, use it. ARIA changes what assistive technology announces; it adds no behaviour. Wrong ARIA is worse than none.

| Use ARIA for | Example |
| --- | --- |
| Naming icon-only controls | `<button aria-label="Delete claim 1002"><TrashIcon aria-hidden /></button>` |
| State of custom/toggle controls | `aria-expanded`, `aria-pressed`, `aria-selected`, `aria-checked` |
| Relationships | `aria-controls`, `aria-describedby`, `aria-labelledby` |
| Current item | `aria-current="page"` |
| Busy regions | `aria-busy="true"` while a table reloads |
| Hiding decoration | `aria-hidden="true"` on icons next to text |
| Live updates | `role="status"`, `role="alert"`, `aria-live` (section 8) |

```tsx
<button
  aria-expanded={filtersOpen}
  aria-controls="claim-filters"
  onClick={() => setFiltersOpen(o => !o)}
>
  Filters
</button>
<div id="claim-filters" hidden={!filtersOpen}>...</div>
```

**Don'ts:** `role="button"` on a `div` (you would then need `tabIndex`, key handlers and more), `aria-label` on non-interactive `div`s, `aria-hidden` on focusable elements, duplicating native semantics (`<button role="button">`).

## 6. Accessible Tables for the Claims List

```tsx
<table aria-describedby="claims-summary">
  <caption className="sr-only">Claims, sorted by {sortBy} {sortDir === 'asc' ? 'ascending' : 'descending'}</caption>
  <thead>
    <tr>
      <th scope="col" aria-sort={sortBy === 'claimId' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => toggleSort('claimId')}>Claim #</button>
      </th>
      <th scope="col">Patient</th>
      <th scope="col">Hospital</th>
      <th scope="col" className="text-right">Amount</th>
      <th scope="col">Status</th>
      <th scope="col"><span className="sr-only">Actions</span></th>
    </tr>
  </thead>
  <tbody>
    {claims.map(c => (
      <tr key={c.claimId}>
        <th scope="row">{c.claimId}</th>
        <td>{c.patientName}</td>
        <td>{c.hospitalName}</td>
        <td className="text-right">{formatInr(c.amount)}</td>
        <td><StatusBadge status={c.status} /></td>
        <td><Link to={`/claims/${c.claimId}`} aria-label={`View claim ${c.claimId}`}>View</Link></td>
      </tr>
    ))}
  </tbody>
</table>
<p id="claims-summary">Showing 1-7 of 7 claims</p>
```

- `<caption>` names the table (Testing Library: `getByRole('table', { name: /claims/i })`).
- `scope="col"` / `scope="row"` tie cells to headers so a screen reader says "Amount, ₹1,20,000.00".
- Sortable headers contain a real `<button>`; `aria-sort` goes on the `<th>`.
- Links need distinct names ("View claim 1002", not seven identical "View" links).
- On small screens, allow horizontal scroll in a focusable, labelled container (`<div role="region" aria-label="Claims table" tabIndex={0} className="overflow-x-auto">`) rather than hiding columns.

## 7. Colour Contrast and Status Badges

**Contrast minimums (WCAG AA):** 4.5:1 for normal text, 3:1 for large text (18.66 px bold / 24 px) and for UI component boundaries and focus indicators. Check with the browser DevTools colour picker or the WebAIM contrast checker. Tailwind's `-100` backgrounds with `-800` text usually pass.

**Never rely on colour alone.** About 1 in 12 men has some colour-vision deficiency, so a red/green dot cannot be the only signal of Rejected vs Approved.

```tsx
const statusStyles: Record<ClaimStatus, { className: string; icon: string }> = {
  Pending:  { className: 'bg-amber-100 text-amber-900', icon: '◷' },
  Approved: { className: 'bg-green-100 text-green-800', icon: '✓' },
  Rejected: { className: 'bg-red-100 text-red-800',     icon: '✕' },
  Settled:  { className: 'bg-slate-100 text-slate-800', icon: '₹' },
};

export function StatusBadge({ status }: { status: ClaimStatus }) {
  const { className, icon } = statusStyles[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${className}`}>
      <span aria-hidden="true">{icon}</span>
      {status}
    </span>
  );
}
```

Text plus icon plus colour: each carries the meaning on its own. The same applies to charts on the dashboard (use labels or patterns, not only colour) and to form errors (text message, not just a red border). Respect `prefers-reduced-motion` for animations and `prefers-color-scheme` if you support dark mode.

## 8. Live Regions for Toasts and Async Updates

Screen readers only read what has focus or what is in a **live region**. Toasts ("Claim 1002 approved"), "3 results found" and save confirmations must be announced.

| Region | Politeness | Use |
| --- | --- | --- |
| `role="status"` (= `aria-live="polite"`) | Waits for the user to pause | Success toasts, result counts, "Saving..." |
| `role="alert"` (= `aria-live="assertive"`) | Interrupts | Errors that need immediate attention |

```tsx
// The live region must exist in the DOM BEFORE the message is inserted
export function Toaster() {
  const toasts = useAppSelector(s => s.ui.toasts);
  return (
    <div className="fixed bottom-4 right-4 space-y-2">
      <div role="status" aria-live="polite">
        {toasts.filter(t => t.kind === 'success').map(t => <p key={t.id}>{t.message}</p>)}
      </div>
      <div role="alert">
        {toasts.filter(t => t.kind === 'error').map(t => <p key={t.id}>{t.message}</p>)}
      </div>
    </div>
  );
}
```

- Mount the containers once (in the layout) and change their content; a region mounted together with its text is often not announced.
- Do not auto-dismiss error toasts too quickly; give users time or a close button (WCAG 2.2.1 Timing Adjustable).
- Loading indicators: `<div role="status" aria-label="Loading claims"><Spinner aria-hidden /></div>`, and `aria-busy` on the table while it refetches.

## 9. Testing Accessibility

| Tool | When | Catches |
| --- | --- | --- |
| `eslint-plugin-jsx-a11y` | While coding / CI | Missing `alt`, click handlers on `div`s, invalid ARIA, labels without controls |
| Testing Library role/label queries | Unit/integration tests | Missing names and roles (the test cannot find the element) |
| `vitest-axe` / `jest-axe` | Component tests | Automated WCAG rule violations in rendered output |
| axe DevTools, Lighthouse, WAVE | Manual, in the browser | Contrast, landmarks, headings, ARIA misuse |
| `@axe-core/playwright` | E2E | Violations on full pages |
| Keyboard-only and screen-reader pass | Before release | Focus order, traps, announcements: things tools can't judge |

```bash
npm install -D eslint-plugin-jsx-a11y
```

```js
// eslint.config.js (flat config)
import jsxA11y from 'eslint-plugin-jsx-a11y';
export default [
  // ...other configs
  jsxA11y.flatConfigs.recommended,
];
```

```ts
// e2e/a11y.spec.ts
import AxeBuilder from '@axe-core/playwright';
test('claims page has no detectable a11y violations', async ({ page }) => {
  await page.goto('/claims');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toEqual([]);
});
```

Automated tools find roughly a third to a half of issues; manual keyboard and screen-reader checks are still required. See Testing React Apps for role queries.

## 10. Best Practices: Structure and Naming

**Feature-based folder structure** (what this section uses): group by feature, not by file type.

```text
src/
├── app/                 # store.ts, hooks.ts, router.tsx, providers
├── features/
│   ├── auth/            # authSlice.ts, LoginPage.tsx, RequireAuth.tsx
│   ├── claims/          # claimsApi.ts, ClaimsList.tsx, ClaimDetails.tsx, NewClaimForm.tsx, types.ts, *.test.tsx
│   └── dashboard/
├── components/          # shared UI: StatusBadge, ConfirmDialog, Pagination, Skeleton
├── hooks/               # shared hooks: useDebounce, useLocalStorage
├── lib/                 # api base query, formatters, env config
└── test/                # setup, MSW handlers, renderWithProviders
```

Rules: a feature may import from `components`, `hooks`, `lib` and `app`; avoid features importing each other's internals (export a small public surface or move shared code up). Similar to a .NET solution split by vertical slice instead of Controllers/Services/Repositories folders.

**Naming conventions**

| Thing | Convention | Example |
| --- | --- | --- |
| Components and their files | PascalCase | `ClaimDetails.tsx` |
| Hooks | `use` + camelCase | `useDebounce.ts` |
| Slices, APIs, utilities | camelCase | `authSlice.ts`, `claimsApi.ts`, `formatInr.ts` |
| Types/interfaces | PascalCase, no `I` prefix | `Claim`, `PagedResult<T>` |
| Constants | UPPER_SNAKE or `as const` objects | `PAGE_SIZE`, `ROLES.ClaimsOfficer` |
| Event handler props / handlers | `onX` / `handleX` | `onApprove`, `handleSubmit` |
| Booleans | `is/has/can` | `isLoading`, `canApprove` |
| Tests | Next to source, `.test.tsx` | `ClaimsList.test.tsx` |

**Component size:** if a component exceeds roughly 150-200 lines, mixes data fetching with lots of markup, or has many unrelated `useState`s, split it: container (data) vs presentational (props in, JSX out), extract custom hooks, extract sub-components (`ClaimsTable`, `ClaimsFilters`, `Pagination`).

## 11. Best Practices: TypeScript, Imports, Config and Constants

**TypeScript strictness** (`tsconfig.app.json`):

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] }
  }
}
```

Avoid `any` (use `unknown` and narrow), type API responses once in `types.ts`, prefer union types (`ClaimStatus`) over loose strings, and let inference work for local variables.

**Absolute imports:** `import { StatusBadge } from '@/components/StatusBadge'` instead of `../../../components/StatusBadge`. Add the alias to Vite too:

```ts
// vite.config.ts
resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
```

(or use the `vite-tsconfig-paths` plugin to read `paths` from tsconfig).

**Environment config:** read `import.meta.env` in one module, validate it, and import that everywhere.

```ts
// src/lib/env.ts
import { z } from 'zod';

const schema = z.object({
  VITE_API_URL: z.string().url(),
  VITE_SENTRY_DSN: z.string().optional(),
});

export const env = schema.parse(import.meta.env);   // fails fast at start-up if misconfigured
```

Only `VITE_`-prefixed variables reach the browser, and everything in the bundle is public: no secrets in front-end env files (see Building & Deploying).

**Avoid magic strings:**

```ts
export const ROLES = { Admin: 'Admin', ClaimsOfficer: 'ClaimsOfficer', Viewer: 'Viewer' } as const;
export type Role = (typeof ROLES)[keyof typeof ROLES];

export const ROUTES = {
  dashboard: '/',
  claims: '/claims',
  claim: (id: number) => `/claims/${id}`,
  newClaim: '/claims/new',
} as const;

const canApprove = user.roles.some(r => r === ROLES.Admin || r === ROLES.ClaimsOfficer);
navigate(ROUTES.claim(1002));
```

## 12. Best Practices: Consistent Patterns, Review and Security

**Consistent loading/error/empty states.** Every data screen should handle the same four states the same way:

```tsx
export function QueryState({ isLoading, error, isEmpty, empty, children }: QueryStateProps) {
  if (isLoading) return <TableSkeleton rows={5} />;
  if (error) return <ErrorPanel error={error} />;          // maps ProblemDetails to a message + retry
  if (isEmpty) return <EmptyState>{empty}</EmptyState>;
  return <>{children}</>;
}
```

Also: one way of calling the API (RTK Query), one way of showing errors (toast for actions, inline panel for page loads), one error boundary per route (see Error Handling & Suspense), one form approach (React Hook Form + Zod).

**Code review checklist**

- [ ] Component has one clear responsibility and a sensible size
- [ ] Props and API data are typed; no `any`, no non-null `!` without reason
- [ ] Hooks follow the rules; effect dependencies are complete; no effect used to derive state
- [ ] Lists have stable keys (ids, not indexes)
- [ ] Loading, error and empty states handled
- [ ] Interactive elements are native, labelled and keyboard-accessible
- [ ] No magic strings for routes/roles/statuses; no hard-coded API URLs
- [ ] Role checks present in UI and enforced by the API
- [ ] Tests cover the behaviour change
- [ ] No secrets, console logs or commented-out code

**Security basics**

| Risk | React-specific guidance |
| --- | --- |
| XSS | JSX escapes values by default: `{claim.patientName}` is safe even if it contains `<script>` |
| `dangerouslySetInnerHTML` | Avoid; if you must render HTML (rich notes), sanitise with DOMPurify first |
| `javascript:` URLs | Validate user-supplied URLs before putting them in `href` (React 19 blocks `javascript:` URLs with a warning, but don't rely on it) |
| Token storage | `localStorage` is readable by any injected script; prefer short-lived access tokens in memory + refresh via `httpOnly` cookie where the API supports it (see Authentication & Authorization) |
| Secrets in the bundle | Anything in `VITE_*` or the code is public |
| Dependencies | Run `npm audit` / Dependabot / Renovate; commit `package-lock.json`; use `npm ci` in CI; review new packages before adding |
| Content Security Policy | Set a CSP header on the host (no `unsafe-inline` scripts) to limit damage from XSS |
| Authorisation | Hiding the Approve button is UX, not security; the .NET API must check roles |

```tsx
import DOMPurify from 'dompurify';
<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(claim.notesHtml) }} />
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use semantic HTML first; native elements give roles, focus and keyboard behaviour for free.
- Every input needs a label; link errors with `aria-describedby` and mark fields `aria-invalid`.
- Manage focus: into and out of dialogs, to the heading after navigation, after deletions.
- ARIA adds semantics, not behaviour; use it only when HTML can't express the state.
- Tables need `<caption>`, `<th scope>`, `aria-sort` on sortable headers and distinct link names.
- Contrast 4.5:1 for text; never convey status by colour alone.
- Announce toasts with pre-mounted `role="status"` / `role="alert"` regions.
- Combine lint rules, role-based tests, axe and manual keyboard/screen-reader checks.
- Feature folders, strict TypeScript, `@/` imports, validated env config, constants instead of magic strings.
- JSX escapes by default; sanitise before `dangerouslySetInnerHTML`; keep secrets out of the bundle; audit dependencies.

**Cheat sheet**

```tsx
<button type="button" aria-label="Delete claim 1002"><TrashIcon aria-hidden="true" /></button>
<label htmlFor="amount">Amount</label>
<input id="amount" aria-invalid={!!err} aria-describedby={err ? 'amount-error' : undefined} />
{err && <p id="amount-error">{err}</p>}
<nav aria-label="Main"><NavLink to="/claims">Claims</NavLink></nav>   {/* aria-current set automatically */}
<th scope="col" aria-sort="ascending"><button>Claim #</button></th>
<div role="status">{successMessage}</div>
<div role="alert">{errorMessage}</div>
<dialog ref={ref} aria-labelledby="title" />   // ref.current.showModal()
const id = useId();
export const ROLES = { Admin: 'Admin', ClaimsOfficer: 'ClaimsOfficer', Viewer: 'Viewer' } as const;
```

**Checklist**

- [ ] Replace clickable `div`s with `button`/`a`
- [ ] Label every form field and wire errors with `aria-describedby` and `aria-invalid`
- [ ] Make the approve dialog trap focus, close on Esc and restore focus
- [ ] Move focus to the page heading after route changes
- [ ] Add caption, scopes and `aria-sort` to the claims table
- [ ] Make StatusBadge readable without colour
- [ ] Announce toasts via live regions
- [ ] Enable `eslint-plugin-jsx-a11y` and run axe in Playwright
- [ ] Apply strict TypeScript, `@/` alias, validated env and route/role constants

**Interview questions (short answers)**

1. **What is WCAG and which level is usually required?** The W3C accessibility guidelines; level AA of WCAG 2.1/2.2 is the common legal and corporate target.
2. **What is the first rule of ARIA?** Don't use ARIA if a native HTML element or attribute already provides the semantics and behaviour.
3. **Why is `<div onClick>` a problem?** It is not focusable, has no role and doesn't respond to Enter/Space.
4. **How do you connect an error message to an input?** Give the message an id and reference it with `aria-describedby`; set `aria-invalid="true"`.
5. **How should focus behave in a modal?** Move into it on open, stay trapped inside, close on Esc and return to the trigger on close.
6. **Why manage focus after navigation in an SPA?** Browsers don't announce client-side route changes; focusing the new heading tells screen-reader users where they are.
7. **`role="status"` vs `role="alert"`?** Polite announcements that wait vs assertive ones that interrupt.
8. **How do you make a data table accessible?** Real `<table>` with `<caption>`, `<th scope>`, `aria-sort` and descriptive link/button names.
9. **What contrast ratio is required for body text?** At least 4.5:1 (3:1 for large text and UI components).
10. **How do you test accessibility in React?** jsx-a11y lint, Testing Library role queries, axe (vitest-axe, axe DevTools, @axe-core/playwright) plus manual keyboard and screen-reader checks.
11. **Why feature-based folders?** Code that changes together lives together, making features easier to find, own and delete.
12. **Is React safe from XSS?** JSX escapes interpolated values, but `dangerouslySetInnerHTML`, unsafe URLs and third-party scripts can still introduce XSS.
13. **Can you put an API key in `VITE_` env vars?** Only if it is meant to be public; everything in the bundle is visible to users.
14. **Why avoid magic strings?** Constants and union types give autocomplete, compile-time checks and one place to change values.
15. **What does `useId` solve?** Generates unique, SSR-stable ids for linking labels, hints and errors in reusable components.
