# Styling in React

The main ways to style a React app and how to choose between them: plain CSS, CSS Modules, Tailwind CSS v4, CSS-in-JS and component libraries, with conditional classes, responsive layout, dark mode and icons applied to the Claims Portal's table and status badges.

## 1. Options Overview

| Approach | How it works | Scoping | Runtime cost | Server Components (RSC) | Best for |
| --- | --- | --- | --- | --- | --- |
| Plain / global CSS | `.css` files imported once, `className` on elements | Global (naming conventions like BEM) | None | Works | Small apps, resets, base styles |
| CSS Modules | `Button.module.css`, class names hashed per file | Local per file | None | Works | Component-scoped CSS without new tooling |
| Tailwind CSS v4 | Utility classes in markup, CSS generated at build | Per element | None | Works | Fast UI building, consistent design tokens |
| CSS-in-JS (styled-components, Emotion) | Styles written in JS, injected at runtime | Local per component | Yes (runtime injection) | Limited (client components only) | Existing codebases, highly dynamic theming |
| Zero-runtime CSS-in-JS (vanilla-extract, Panda CSS, Linaria) | Styles in TS, extracted to CSS at build | Local | None | Works | Typed styles without runtime cost |
| Component libraries (MUI, Ant Design, Chakra, shadcn/ui) | Pre-built styled components | Library-defined | Varies | Varies | Admin portals, forms-heavy apps, speed |

There is no single right answer; most production apps combine two: for example Tailwind for layout plus shadcn/ui for components, or MUI plus a small global stylesheet.

## 2. Global CSS and className

React uses `className` (because `class` is a reserved word in JavaScript) and `htmlFor` instead of `for`. With Vite, importing a CSS file adds it to the page.

```tsx
// src/main.tsx
import './index.css';      // global styles: reset, fonts, CSS variables
```

```css
/* src/index.css */
:root {
  --color-primary: #0891b2;
  --color-danger: #dc2626;
  --radius: 6px;
  font-family: system-ui, sans-serif;
}

.badge { padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.badge-pending  { background: #fef3c7; color: #92400e; }
.badge-approved { background: #dcfce7; color: #166534; }
.badge-rejected { background: #fee2e2; color: #991b1b; }
.badge-settled  { background: #e0f2fe; color: #075985; }
```

```tsx
export function StatusBadge({ status }: { status: ClaimStatus }) {
  return <span className={`badge badge-${status.toLowerCase()}`}>{status}</span>;
}
```

**Inline styles** use the `style` prop with a camelCase object. Good for truly dynamic values (a computed width, a CSS variable), poor for everything else (no media queries, no `:hover`, no reuse).

```tsx
<div className="progress"><div style={{ width: `${percent}%` }} /></div>
<div style={{ '--accent': color } as React.CSSProperties} />   // set a CSS variable
```

**Problem with global CSS:** every class is global, so `.title` in two components collide, and it is hard to know which rules are safe to delete. CSS Modules and Tailwind solve this differently.

## 3. Conditional Classes with clsx

Building class strings with template literals gets messy. `clsx` (tiny, ~250 bytes) takes strings, objects and arrays and drops falsy values.

```bash
npm install clsx
```

```tsx
import clsx from 'clsx';

<tr
  className={clsx('claim-row', {
    'is-selected': selectedIds.has(c.claimId),
    'is-pending': c.status === 'Pending',
    'is-high-value': c.amount >= 100000,
  })}
/>

clsx('btn', isPrimary && 'btn-primary', disabled ? 'opacity-50' : null);
// -> 'btn btn-primary' when isPrimary is true and disabled is false
```

`classnames` is the older equivalent with the same API. With Tailwind, combine `clsx` with `tailwind-merge` so later classes override earlier conflicting ones (`p-2` vs `p-4`); shadcn/ui wraps this in a `cn()` helper:

```ts
// src/lib/utils.ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```

## 4. CSS Modules

Name the file `*.module.css`. Vite turns each class into a unique hashed name and gives you an object mapping original names to generated ones. No setup is needed.

```css
/* src/features/claims/ClaimsTable.module.css */
.table { width: 100%; border-collapse: collapse; }
.table th, .table td { padding: 8px 12px; border-bottom: 1px solid #e5e7eb; text-align: left; }
.amount { text-align: right; font-variant-numeric: tabular-nums; }
.selected { background: #ecfeff; }

/* composes reuses another class */
.headerCell { composes: amount; font-weight: 600; }

/* escape hatch for global selectors */
.table :global(.badge) { vertical-align: middle; }
```

```tsx
import styles from './ClaimsTable.module.css';
import clsx from 'clsx';

<table className={styles.table}>
  <tr className={clsx(isSelected && styles.selected)}>
    <td className={styles.amount}>{inr.format(c.amount)}</td>
  </tr>
</table>
```

```html
<!-- rendered (development naming; production names are shorter hashes) -->
<table class="_table_1x2ab_1">
```

**Typing**

Vite's client types (`/// <reference types="vite/client" />` in `src/vite-env.d.ts`, present in the template) declare `*.module.css` as `{ readonly [key: string]: string }`. That compiles, but typos like `styles.amout` are not caught. Options for strict typing:

- `typescript-plugin-css-modules` (editor-only TS plugin: autocomplete and errors in the IDE).
- Generate `.d.ts` files with a tool such as `typed-css-modules`, or enable the Vite option `css.modules.localsConvention: 'camelCaseOnly'` so `.claim-row` becomes `styles.claimRow`.

**C# comparison:** CSS Modules are the same idea as Blazor's CSS isolation (`Component.razor.css`), which rewrites selectors with a scope attribute.

## 5. Tailwind CSS v4 Setup with Vite

Tailwind is a utility-first framework: you compose small single-purpose classes (`px-3`, `text-sm`, `bg-amber-100`) in the markup. The build scans your files and emits only the classes you used.

**Tailwind v4 changes (from v3)**

- CSS-first configuration: no `tailwind.config.js` by default. Theme values are CSS variables in an `@theme` block.
- One import line: `@import "tailwindcss";` replaces the three `@tailwind base/components/utilities` directives.
- First-party Vite plugin (`@tailwindcss/vite`), no PostCSS config needed for Vite projects.
- Automatic content detection (no `content: [...]` array).
- New engine, much faster builds; uses modern CSS (cascade layers, `color-mix`, OKLCH colours), so it targets modern browsers.

**Install**

```bash
npm install tailwindcss @tailwindcss/vite
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

```css
/* src/index.css */
@import "tailwindcss";

@theme {
  --color-brand-500: #0891b2;
  --color-brand-600: #0e7490;
  --font-sans: "Inter", system-ui, sans-serif;
}
/* now bg-brand-500, text-brand-600 and font-sans exist as utilities */
```

## 6. Styling the Claims Table and Status Badges with Tailwind

**Status badge with a variant map**

Keep full class names in a lookup object. Tailwind detects classes by scanning source text, so building names dynamically (`bg-${color}-100`) will **not** work: the class never appears literally and is not generated.

```tsx
// src/components/StatusBadge.tsx
import type { ClaimStatus } from '../features/claims/types';
import { cn } from '../lib/utils';

const statusStyles: Record<ClaimStatus, string> = {
  Pending:  'bg-amber-100 text-amber-800 ring-amber-600/20 dark:bg-amber-900/40 dark:text-amber-300',
  Approved: 'bg-green-100 text-green-800 ring-green-600/20 dark:bg-green-900/40 dark:text-green-300',
  Rejected: 'bg-red-100 text-red-800 ring-red-600/20 dark:bg-red-900/40 dark:text-red-300',
  Settled:  'bg-sky-100 text-sky-800 ring-sky-600/20 dark:bg-sky-900/40 dark:text-sky-300',
};

export function StatusBadge({ status, className }: { status: ClaimStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        statusStyles[status],
        className,
      )}
    >
      {status}
    </span>
  );
}
```

**Claims table**

```tsx
// src/features/claims/ClaimsTable.tsx
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function ClaimsTable({ claims, selectedId, onSelect }: {
  claims: Claim[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
      <table className="min-w-full divide-y divide-gray-200 text-sm dark:divide-gray-700">
        <thead className="bg-gray-50 dark:bg-gray-800">
          <tr>
            {['Claim', 'Patient', 'Hospital', 'Date', 'Amount', 'Status'].map(h => (
              <th key={h} scope="col"
                  className="px-4 py-2 text-left font-semibold text-gray-700 last:text-right dark:text-gray-200">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-800 dark:bg-gray-900">
          {claims.map(c => (
            <tr
              key={c.claimId}
              onClick={() => onSelect(c.claimId)}
              className={cn(
                'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800',
                selectedId === c.claimId && 'bg-cyan-50 dark:bg-cyan-950',
              )}
            >
              <td className="px-4 py-2 font-mono">{c.claimId}</td>
              <td className="px-4 py-2">
                <div className="font-medium text-gray-900 dark:text-gray-100">{c.patientName}</div>
                <div className="text-xs text-gray-500">{c.policyNo}</div>
              </td>
              <td className="px-4 py-2 max-md:hidden">{c.hospitalName}</td>
              <td className="px-4 py-2 max-md:hidden">{c.claimDate}</td>
              <td className="px-4 py-2 text-right tabular-nums">{inr.format(c.amount)}</td>
              <td className="px-4 py-2 text-right"><StatusBadge status={c.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

**Reading utility classes:** `px-4` = horizontal padding 1rem; `text-sm` = small font; `divide-y` = border between rows; `hover:` / `dark:` / `md:` = variants (state, theme, breakpoint); `last:` = last child; `max-md:hidden` = hide below the `md` breakpoint.

**Avoiding class soup:** extract a **component** (like `StatusBadge`) rather than reaching for `@apply`. Tailwind's own guidance is that components are the unit of reuse; `@apply` is still available for things like third-party markup you cannot add classes to.

## 7. Responsive Design and Dark Mode

**Responsive (mobile-first)**

Unprefixed utilities apply to all sizes; `sm:`, `md:`, `lg:`, `xl:`, `2xl:` apply **from** that width up (min-width media queries). `max-md:` applies below. v4 also supports container queries (`@container` on a parent, `@md:` on children) out of the box.

```tsx
<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
  <SummaryCard label="Pending" value={2} />
  <SummaryCard label="Approved" value={1} />
  <SummaryCard label="Rejected" value={1} />
  <SummaryCard label="Settled" value={3} />
</div>
```

```text
phone   : 1 column of cards
tablet  : 2 columns
desktop : 4 columns
```

With plain CSS or CSS Modules, use media queries (`@media (min-width: 768px)`) and modern layout (CSS Grid, Flexbox, `clamp()` for fluid type). Tables on small screens: allow horizontal scroll (`overflow-x-auto`), hide secondary columns, or switch to a card list.

**Dark mode**

By default, Tailwind's `dark:` variant follows the OS setting (`prefers-color-scheme: dark`). To let users toggle it with a class on `<html>`, override the variant in CSS (v4 syntax):

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));
```

```tsx
// toggle (persisting the choice is covered with ThemeContext on the useContext & Context API page)
document.documentElement.classList.toggle('dark', theme === 'dark');
```

With plain CSS, define colours as CSS variables and redefine them for dark mode, so components reference only variables:

```css
:root { --bg: #ffffff; --text: #111827; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b1220; --text: #e5e7eb; } }
:root.dark { --bg: #0b1220; --text: #e5e7eb; }
body { background: var(--bg); color: var(--text); }
```

## 8. CSS-in-JS and Its Trade-offs

Libraries like **styled-components** and **Emotion** let you write CSS inside TypeScript, scoped to a component, with props driving styles.

```tsx
import styled from 'styled-components';

const Badge = styled.span<{ $status: ClaimStatus }>`
  padding: 2px 8px;
  border-radius: 999px;
  background: ${p => (p.$status === 'Rejected' ? '#fee2e2' : '#dcfce7')};
`;

<Badge $status={claim.status}>{claim.status}</Badge>
```

**Pros:** co-location, dynamic styles from props, theming via a ThemeProvider, automatic scoping, dead-code removal with the component.

**Cons:**

- **Runtime cost:** styles are generated and injected into `<head>` while rendering, which adds JS and slows rendering, especially for large lists.
- **React Server Components:** runtime CSS-in-JS relies on context and client-side injection, so it only works in Client Components (`'use client'`) and needs extra SSR setup in frameworks like Next.js App Router.
- **Maintenance status:** styled-components entered maintenance mode in 2025 (hedge: check its repo for the current status); many teams are moving to Tailwind, CSS Modules or zero-runtime alternatives.
- Bigger bundles, and another library to keep up to date.

**Zero-runtime alternatives** (vanilla-extract, Panda CSS, Linaria, StyleX) keep the "styles in TypeScript" authoring experience but compile to static CSS at build time, so they work with Server Components and have no runtime cost.

**Recommendation for new projects:** avoid runtime CSS-in-JS unless an existing design system requires it.

## 9. Component Libraries

| Library | Style | Strengths | Watch out for |
| --- | --- | --- | --- |
| **MUI (Material UI)** | Material Design, Emotion-based (with a zero-runtime option in progress) | Huge component set, `DataGrid`, date pickers, mature docs | Material look is hard to escape; bundle size; advanced DataGrid features are paid |
| **shadcn/ui** | Copy-paste components built on Radix/Base UI primitives + Tailwind | You own the code, fully customisable, accessible, popular with Tailwind | Not an npm dependency: you maintain the copied code; needs Tailwind |
| **Ant Design** | Enterprise design language, CSS-in-JS | Very rich data-entry and table components, good for admin apps | Distinctive look; large; theming via tokens |
| **Chakra UI** | Style props, themeable | Fast to build with, accessible defaults | v3 was a big rewrite (migration effort) |
| **Headless (Radix, React Aria, Headless UI)** | Behaviour and accessibility only, no styles | Full design control, accessible menus/dialogs/comboboxes | You style everything |

shadcn/ui setup sketch (it uses a CLI that writes components into `src/components/ui`):

```bash
npx shadcn@latest init
npx shadcn@latest add button table badge dialog
```

```tsx
import { Button } from '@/components/ui/button';
<Button variant="destructive" size="sm" onClick={() => onReject(c.claimId)}>Reject</Button>
```

**When to use a component library**

- Internal admin/back-office portals (like the Claims Portal) where speed and consistency matter more than a unique brand.
- Teams without a dedicated designer.
- You need complex, accessible widgets (date pickers, comboboxes, data grids, dialogs with focus traps) that are expensive to build correctly.

**When to avoid or go headless:** a strong custom brand, strict bundle budgets, or a public marketing site.

## 10. Icons with lucide-react

`lucide-react` ships each icon as a tree-shakable React component (only imported icons end up in the bundle). It is the default icon set for shadcn/ui.

```bash
npm install lucide-react
```

```tsx
import { CheckCircle2, XCircle, Clock, Wallet, Search } from 'lucide-react';

const statusIcon: Record<ClaimStatus, React.ComponentType<{ className?: string }>> = {
  Pending: Clock,
  Approved: CheckCircle2,
  Rejected: XCircle,
  Settled: Wallet,
};

export function StatusIcon({ status }: { status: ClaimStatus }) {
  const Icon = statusIcon[status];
  return <Icon className="size-4" aria-hidden="true" />;
}

<label className="relative block">
  <span className="sr-only">Search claims</span>
  <Search className="absolute left-2 top-2.5 size-4 text-gray-400" aria-hidden="true" />
  <input className="w-full rounded-md border pl-8 pr-3 py-2" placeholder="Search patient or policy" />
</label>
```

Icons are decorative when next to text: mark them `aria-hidden`. An icon-only button needs an accessible name: `<button aria-label="Delete claim"><Trash2 /></button>`. Alternatives: Heroicons, React Icons (many sets, larger), Material Icons (with MUI).

## 11. Choosing a Strategy

| Situation | Good choice |
| --- | --- |
| New Vite + React app, team happy with utility classes | Tailwind v4 (+ shadcn/ui for components) |
| Team prefers writing real CSS, wants scoping | CSS Modules + CSS variables for theming |
| Internal admin portal, needs a rich data grid fast | MUI or Ant Design |
| Next.js App Router with Server Components | Tailwind, CSS Modules or zero-runtime CSS-in-JS |
| Existing app on styled-components/Emotion | Keep it; consider migrating gradually if performance or RSC matters |
| Strict brand with a design team | Headless primitives (Radix/React Aria) + Tailwind or CSS Modules |

For the Claims Portal these notes use **Tailwind v4 + `clsx`/`cn` + lucide-react**, with optional shadcn/ui components, because it needs no runtime, works with any rendering mode, and gives consistent spacing and colours with little CSS.

**Whatever you pick:** define design tokens (colours, spacing, radius) once, keep one approach per concern, make focus states visible, and check contrast in both light and dark themes.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use `className`, not `class`; inline `style` takes a camelCase object and suits only dynamic values.
- Global CSS is simple but unscoped; CSS Modules scope classes per file at build time with zero runtime.
- `clsx` builds conditional class strings; `tailwind-merge` resolves conflicting Tailwind classes (`cn()` helper).
- Tailwind v4: `@tailwindcss/vite` plugin, `@import "tailwindcss"`, theme in an `@theme` block, no config file by default.
- Never construct Tailwind class names dynamically; map values to full class strings.
- Tailwind is mobile-first: `md:` means "from md and up"; `dark:` follows the OS unless you override the variant.
- Runtime CSS-in-JS has a rendering cost and only works in Client Components with RSC.
- Component libraries trade design freedom for speed and accessible, complex widgets.
- Icons from `lucide-react` are tree-shakable components; hide decorative icons from screen readers.

**Cheat sheet**

```tsx
import './index.css';                                     // global CSS
import styles from './ClaimsTable.module.css';            // CSS Module
<td className={styles.amount} />
<div style={{ width: `${pct}%` }} />                       // inline (dynamic only)
<tr className={clsx('row', { 'is-selected': sel })} />    // conditional
cn('px-2 py-1', isLarge && 'px-4')                         // clsx + tailwind-merge
```

```css
/* Tailwind v4 */
@import "tailwindcss";
@theme { --color-brand-500: #0891b2; }
@custom-variant dark (&:where(.dark, .dark *));
```

```ts
// vite.config.ts
plugins: [react(), tailwindcss()]   // import tailwindcss from '@tailwindcss/vite'
```

**Checklist**

- [ ] Explain the scoping problem with global CSS
- [ ] Create a CSS Module and use `composes` and `:global`
- [ ] Write conditional classes with `clsx`
- [ ] Install Tailwind v4 with the Vite plugin and define a theme colour
- [ ] Build a `StatusBadge` with a status-to-class map
- [ ] Make the claims table responsive (scroll, hidden columns)
- [ ] Add class-based dark mode
- [ ] Explain why runtime CSS-in-JS is a poor fit for Server Components
- [ ] Pick a component library for an admin portal and justify it

**Interview questions (short answers)**

1. **Why `className` instead of `class`?** JSX compiles to JavaScript, where `class` is a reserved word; React maps `className` to the DOM `class` attribute.
2. **What are CSS Modules?** CSS files whose class names are made locally unique at build time and imported as an object, giving component-level scoping with no runtime.
3. **What does `clsx` do?** Joins class names from strings, objects and arrays, skipping falsy values, for readable conditional classes.
4. **What is utility-first CSS?** Styling by composing many small single-purpose classes in markup instead of writing custom selectors.
5. **What changed in Tailwind v4?** CSS-first config with `@theme`, a single `@import "tailwindcss"`, a Vite plugin, automatic content detection and a faster engine.
6. **Why doesn't `bg-${color}-500` work in Tailwind?** Tailwind finds classes by scanning source text at build time; dynamic strings never appear in full, so the CSS is not generated.
7. **How does responsive design work in Tailwind?** Mobile-first breakpoint prefixes (`sm:`, `md:`, `lg:`) apply min-width media queries.
8. **How do you implement dark mode?** CSS variables or Tailwind `dark:` variants, driven by `prefers-color-scheme` or a `.dark` class on `<html>` toggled by the app.
9. **Downsides of runtime CSS-in-JS?** Runtime style generation cost, larger bundles, SSR complexity, and incompatibility with Server Components.
10. **What is shadcn/ui and how is it different from MUI?** A set of copy-paste components (Radix + Tailwind) you own in your repo, versus MUI's installed, versioned component package.
11. **When are inline styles appropriate?** For values computed at runtime (widths, positions, CSS variables); not for static styling, hover states or media queries.
12. **What is a headless UI library?** One that provides behaviour and accessibility (focus, keyboard, ARIA) without styles, e.g. Radix or React Aria.
13. **How do you make icon-only buttons accessible?** Give the button an `aria-label` and mark the icon `aria-hidden`.
