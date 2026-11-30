# Introduction to React

What React is, how it renders UI (virtual DOM, reconciliation, one-way data flow), what React 19 adds, how it compares with Angular and Vue, the ecosystem around it, and the Claims Portal app this section builds on top of the Web API section's Claims API.

## 1. What React Is

React is a **JavaScript library for building user interfaces**. It is not a full framework: it handles rendering UI and managing UI state, and leaves routing, data fetching, forms and global state to other libraries you pick.

Three ideas define it:

| Idea | Meaning | C# / .NET analogy |
| --- | --- | --- |
| **Components** | The UI is a tree of small, reusable functions that return markup | Razor components / partial views, but plain functions |
| **Declarative** | You describe *what* the UI should look like for a given state; React works out *how* to update the DOM | XAML data binding vs manually setting `textBox.Text` |
| **State drives UI** | `UI = f(state)`. Change the state and React re-renders | `INotifyPropertyChanged` without the boilerplate |

**Imperative vs declarative**

```js
// Imperative (plain DOM): you do every step yourself
const badge = document.createElement('span');
badge.className = 'badge pending';
badge.textContent = 'Pending';
document.getElementById('status').appendChild(badge);
// ...and later you must remember to find it, update class AND text when status changes
```

```tsx
// Declarative (React): describe the result for the current state
function StatusBadge({ status }: { status: ClaimStatus }) {
  return <span className={`badge ${status.toLowerCase()}`}>{status}</span>;
}
// When status changes, React updates the class and text for you
```

**Key facts**

- Created at Facebook (Meta) in 2013; open source (MIT). Current major version: **React 19**.
- Written with **JSX**, an HTML-like syntax inside JavaScript/TypeScript (see JSX & Rendering).
- Components are **functions** today. Class components still work but are legacy.
- Split into packages: `react` (components, hooks) and a **renderer**: `react-dom` (browser), `react-native` (mobile).

## 2. SPA vs MPA

A **Multi-Page Application (MPA)** asks the server for a new HTML page on every navigation (classic ASP.NET MVC, Razor Pages). A **Single-Page Application (SPA)** loads one HTML shell and a JavaScript bundle once; after that, JavaScript swaps views and fetches only **JSON** from an API.

| Aspect | MPA (MVC / Razor Pages) | SPA (React + Web API) |
| --- | --- | --- |
| Who builds the HTML | Server, per request | Browser (JavaScript) |
| Navigation | Full page reload | Client-side routing, no reload |
| Server returns | HTML pages | JSON from an API |
| First load | Fast (HTML ready) | Slower (download + run JS) |
| Later navigation | Slower (full round trip) | Fast (only data) |
| SEO | Good by default | Needs SSR/SSG (e.g. Next.js) for public pages |
| State between pages | Lost on reload (session/cookies) | Kept in memory (React state, Redux) |
| Backend coupling | UI and server in one app | UI and API deployed separately |
| Good for | Content sites, simple CRUD | Dashboards, portals, rich interactive apps |

**Request flow**

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Web server / CDN
    participant A as Claims API (.NET)
    Note over B,W: SPA first load
    B->>W: GET /
    W-->>B: index.html + bundle.js
    B->>B: React renders the Claims page
    B->>A: GET /api/claims?page=1
    A-->>B: JSON (PagedResult of Claim)
    B->>B: React re-renders the table
    Note over B,A: Navigate to /claims/1002 (no page reload)
    B->>A: GET /api/claims/1002
    A-->>B: JSON (Claim)
```

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as ASP.NET MVC server
    Note over B,S: MPA: every navigation is a full page
    B->>S: GET /Claims
    S-->>B: Full HTML page
    B->>S: GET /Claims/Details/1002
    S-->>B: Full HTML page
```

An internal portal like the Claims Portal (logged-in users, lots of interaction, no SEO needs) is a textbook SPA.

## 3. Virtual DOM and Reconciliation

Touching the real browser DOM is slow compared with plain JavaScript objects. React keeps a lightweight description of the UI in memory (historically called the **virtual DOM**: a tree of React elements).

**What happens when state changes**

1. A component's state changes (e.g. `setStatusFilter('Pending')`).
2. React calls that component function again (a **render**), producing a new element tree.
3. React **diffs** the new tree against the previous one (**reconciliation**).
4. React applies only the minimum set of real DOM changes (the **commit**).

```mermaid
flowchart LR
    S[State change] --> R[Re-run component function]
    R --> N[New element tree]
    N --> D{Diff with previous tree}
    D --> P[Minimal DOM patches]
    P --> DOM[Real DOM updated]
```

**Diffing heuristics (why it is fast)**

- Different element **type** at the same position (`<div>` to `<section>`, `ClaimsTable` to `Spinner`): tear down the old subtree, build a new one (state inside is lost).
- Same type: keep the DOM node, update only changed attributes, recurse into children.
- Lists: match children by **`key`** (e.g. `claimId`), so inserts, deletes and re-orders touch only the affected rows. This is why keys matter (see JSX & Rendering).

**Fiber**: the internal reconciler since React 16. It splits rendering into units of work that can be paused and prioritised, which is what makes concurrent features (transitions, Suspense) possible.

**Do not over-learn this.** For interviews: React re-renders the component, diffs element trees, and patches only what changed; keys identify list items. The React team now talks more about "render and commit" than "virtual DOM".

## 4. One-Way Data Flow

Data flows **down** the component tree through **props**. Changes flow **up** through **callbacks** passed as props. A child never edits its parent's data directly.

```mermaid
flowchart TD
    P["ClaimsPage<br/>state: claims, statusFilter"] -- "props: value, onChange" --> F[ClaimsFilter]
    P -- "props: claims" --> T[ClaimsTable]
    T -- "props: claim" --> R[ClaimRow]
    F -. "onChange('Pending')" .-> P
```

```tsx
function ClaimsPage() {
  const [statusFilter, setStatusFilter] = useState<ClaimStatus | 'All'>('All');
  const visible = statusFilter === 'All' ? claims : claims.filter(c => c.status === statusFilter);

  return (
    <>
      <ClaimsFilter value={statusFilter} onChange={setStatusFilter} />  {/* data down, events up */}
      <ClaimsTable claims={visible} />
    </>
  );
}
```

**Why one-way:** you can always trace where a value came from (the nearest owner of the state). Two-way binding (AngularJS `ng-model`, WPF `TwoWay`) is convenient but harder to debug in large apps. In React, a "two-way bound" input is just `value` + `onChange` (a **controlled component**; see Forms).

## 5. React 19 at a Glance

React 19 (stable December 2024; 19.x releases since) focuses on forms, async work and less boilerplate.

| Feature | What it does | Covered in |
| --- | --- | --- |
| **Actions** | Pass an async function to `<form action={...}>` or `startTransition`; React tracks pending state and errors | Forms pages |
| `useActionState` | State + pending flag for a form action (replaces the canary `useFormState`) | React 19 Features |
| `useOptimistic` | Show the expected result immediately (e.g. "Approved") while the request runs | React 19 Features |
| `useFormStatus` (react-dom) | A child button can read whether its parent form is submitting | React 19 Features |
| `use()` | Read a promise (with Suspense) or a context, even conditionally | React 19 Features |
| **ref as a prop** | Function components accept `ref` directly; `forwardRef` no longer needed | Refs page |
| Document metadata | Render `<title>` and `<meta>` anywhere; React hoists them into `<head>` | React 19 Features |
| `<Context>` as provider | `<ThemeContext value={...}>` instead of `<ThemeContext.Provider>` | Context page |
| Server Components / Server Actions | Components that run on the server (via a framework like Next.js) | Next.js page |
| **React Compiler** | Build-time automatic memoisation (stable 2025; opt-in plugin), reduces the need for `useMemo`/`useCallback`/`memo` | Performance page |

Removed/deprecated in 19: `propTypes` and `defaultProps` on function components (use TypeScript and default parameter values), string refs, legacy context, `ReactDOM.render` (use `createRoot`).

## 6. React vs Angular vs Vue

| Aspect | React | Angular | Vue |
| --- | --- | --- | --- |
| Type | UI library | Full framework | Progressive framework |
| Maintainer | Meta + community | Google | Community (Evan You) |
| Language | JS/TS + JSX | TypeScript (required) | JS/TS + templates (SFC `.vue`) |
| Templates | JSX (JavaScript expressions) | HTML templates + directives (`@if`, `@for`) | HTML templates + directives (`v-if`, `v-for`) |
| Data binding | One-way (+ controlled inputs) | One-way + two-way (`[(ngModel)]`) | One-way + `v-model` |
| Reactivity | Re-render on state change, diff | Signals + change detection | Fine-grained reactive proxies / refs |
| Routing, forms, HTTP | Pick libraries | Built in | Official add-ons (Vue Router, Pinia) |
| Dependency injection | No (Context instead) | Yes, built in | provide/inject |
| Learning curve | Small core, many choices | Steepest, most opinionated | Gentlest |
| Feels like (for .NET devs) | Functional, minimal | Most like ASP.NET (DI, modules, services) | Between the two |
| Job market | Largest | Strong in enterprise | Smaller, strong in some regions |

**Interview framing:** React gives you flexibility and a huge ecosystem at the cost of choosing (and agreeing on) libraries. Angular gives you one way to do everything. Vue sits between.

## 7. Where React Runs

| Target | How | Notes |
| --- | --- | --- |
| **Browser SPA** | Vite + `react-dom` | This section. Static files served by any web server/CDN |
| **Full-stack web framework** | **Next.js** (App Router), React Router framework mode (formerly Remix) | Server rendering, Server Components, file-based routing, SEO |
| **Mobile** | **React Native** (often with Expo) | Same components and hooks, renders native views (`<View>`, `<Text>`) instead of HTML |
| **Desktop** | Electron, Tauri | Web app in a desktop shell |
| **Inside an ASP.NET app** | Vite build output in `wwwroot`, or the ASP.NET Core "React and ASP.NET Core" template | One deployment, SPA + API on the same origin |

The React team's docs now recommend starting new full apps with a framework (Next.js, React Router framework mode). A plain Vite SPA is still a fully supported, common choice for internal apps behind a login, which is what we build here.

## 8. The React Ecosystem Map

React is the view layer; real apps add libraries. The ones used in this section are in bold.

| Need | Popular choices | This section |
| --- | --- | --- |
| Build tool | Vite, Next.js, (CRA deprecated) | **Vite** |
| Language | TypeScript | **TypeScript 5.x** |
| Routing | React Router, TanStack Router | **React Router 7** |
| Global client state | Redux Toolkit, Zustand, Jotai, Context | **Redux Toolkit 2.x**, Zustand compared |
| Server state / data fetching | RTK Query, TanStack Query, SWR | **RTK Query**, TanStack Query compared |
| HTTP | fetch, Axios | **fetch** and **Axios** |
| Forms + validation | React Hook Form, Formik; Zod, Yup | **React Hook Form + Zod** |
| Styling | CSS Modules, Tailwind CSS, styled-components, MUI | **CSS Modules, Tailwind CSS v4** |
| Component libraries | MUI, Ant Design, Chakra, shadcn/ui, Fluent UI | Mentioned |
| Unit/component tests | Vitest, Jest, React Testing Library | **Vitest + RTL** |
| API mocking | MSW | **MSW v2** |
| End-to-end tests | Playwright, Cypress | **Playwright** |

```mermaid
flowchart TB
    React[React 19 + TypeScript] --> Build[Vite]
    React --> Router[React Router 7]
    React --> State[Redux Toolkit / Zustand]
    State --> RTKQ[RTK Query]
    React --> Data[TanStack Query / Axios]
    React --> Forms[React Hook Form + Zod]
    React --> Style[CSS Modules / Tailwind]
    React --> Test[Vitest + RTL + MSW + Playwright]
```

## 9. The App We Build: Claims Portal

Every page in this section adds to one app, **`claims-portal`**, a React front end for the Claims API built in the ASP.NET Core Web API section (see Building a CRUD API).

**Screens**

| Screen | Route | What it does | Who |
| --- | --- | --- | --- |
| Login | `/login` | Calls `POST /api/auth/login`, stores the access token | Everyone |
| Claims list | `/claims` | Paged, filterable, sortable table (`GET /api/claims?status=&page=`) | All roles |
| Claim details | `/claims/:id` | One claim, approve/reject buttons | All roles; actions for `ClaimsOfficer`, `Admin` |
| New claim | `/claims/new` | Form with validation, `POST /api/claims` | `ClaimsOfficer`, `Admin` |
| Edit claim | `/claims/:id/edit` | `PUT /api/claims/{id}` | `ClaimsOfficer`, `Admin` |
| Dashboard | `/` | Totals by status, pending amount | All roles |
| Not found | `*` | 404 page | Everyone |

**Sample data** (hard-coded on early pages, fetched from the API from Fetching Data from APIs onwards)

| claimId | policyNo | patientName | hospitalName | claimDate | amount | approvedAmount | status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1001 | POL-1001 | Ravi Kumar | City Care | 2025-05-10 | 45000 | 40000 | Settled |
| 1002 | POL-1001 | Ravi Kumar | Lifeline | 2025-09-02 | 120000 | null | Pending |
| 1003 | POL-1002 | Sunita Shah | Lifeline | 2025-07-15 | 30000 | 30000 | Approved |
| 1004 | POL-1002 | Sunita Shah | City Care | 2025-12-01 | 85000 | 0 | Rejected |
| 1005 | POL-1003 | Arjun Mehta | Apollo Plus | 2024-03-20 | 250000 | 230000 | Settled |
| 1006 | POL-1003 | Arjun Mehta | Apollo Plus | 2024-08-11 | 60000 | 60000 | Settled |
| 1007 | POL-1004 | Kavya Nair | City Care | 2025-11-05 | 15000 | null | Pending |

**Architecture**

```mermaid
flowchart LR
    subgraph Browser["Browser: claims-portal (Vite + React 19 + TS)"]
        UI[Pages and components] --> RR[React Router 7]
        UI --> Store[Redux store<br/>authSlice, claimsSlice]
        Store --> RTKQ[RTK Query claimsApi]
        RTKQ --> Client[src/lib api client<br/>adds Bearer token]
    end
    Client -- "HTTPS JSON<br/>VITE_API_URL" --> API
    subgraph Server["ClaimsApi (ASP.NET Core) https://localhost:7080"]
        API[Controllers<br/>/api/claims, /api/hospitals, /api/auth] --> Svc[ClaimService]
        Svc --> DB[(SQL Server)]
    end
```

**Folder structure** (set up in Project Setup with Vite)

```text
claims-portal/src/
├─ app/            store.ts, hooks.ts, router.tsx
├─ features/
│  ├─ claims/      ClaimsList.tsx, ClaimDetails.tsx, claimsSlice.ts, claimsApi.ts, types.ts
│  └─ auth/        authSlice.ts, LoginPage.tsx
├─ components/     shared UI (StatusBadge, Card, PageLayout)
├─ hooks/          custom hooks
└─ lib/            api client, formatters
```

**The core types** (from `src/features/claims/types.ts`, explained in TypeScript for React)

```ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';

export interface Claim {
  claimId: number;
  policyNo: string;
  patientName: string;
  hospitalName: string;
  claimDate: string;          // ISO date string from the API
  amount: number;
  approvedAmount: number | null;
  status: ClaimStatus;
}
```

**API errors** come back as ProblemDetails JSON (`{ type, title, status, detail, errors? }`), the same shape the Web API section produces, so the front end can show `title`/`detail` and map `errors` to form fields.

## 10. How to Learn This Section

**Suggested order**

1. **Foundations**: Modern JavaScript for React, TypeScript for React, Project Setup with Vite.
2. **Core React**: JSX & Rendering, Components & Props, state and events, hooks (`useState`, `useEffect`, `useRef`, `useReducer`, Context, custom hooks).
3. **App building**: routing, forms, fetching data from the API, styling.
4. **Redux**: Redux Toolkit slices, async thunks, RTK Query, selectors.
5. **Production**: performance, React 19 features, testing, auth, deployment.

**Tips for a .NET developer**

- Think of a component as a **pure function of props and state** that returns UI, not as a class with a lifecycle.
- Do not mutate objects or arrays in state; create new ones (like working with immutable records and `with` expressions).
- TypeScript types cover what C# models cover; the API's DTOs map to TS interfaces.
- Keep the Claims API running (`dotnet run`) while working through the data pages.
- Use the browser DevTools and the **React Developer Tools** extension (Components and Profiler tabs) constantly.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- React is a UI **library**, not a framework: rendering + state; routing, data and forms come from other libraries.
- UI is a function of state. You describe the UI declaratively; React updates the DOM.
- Components are functions returning JSX; class components are legacy.
- A state change re-renders the component; React diffs the new element tree and commits minimal DOM changes.
- Keys let React match list items between renders.
- Data flows down via props; events flow up via callbacks (one-way data flow).
- SPA: one HTML shell, client-side routing, JSON from an API. MPA: server returns HTML per navigation.
- React 19 adds Actions, `useActionState`, `useOptimistic`, `useFormStatus`, `use()`, ref as a prop, metadata tags; the React Compiler automates memoisation.
- Create React App is deprecated; use Vite (SPA) or a framework like Next.js.
- The Claims Portal talks to the .NET Claims API at `VITE_API_URL` and shows ProblemDetails errors.

**Cheat sheet**

```tsx
// main.tsx: mount the app (React 18+ root API)
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// A component = function of props + state -> JSX
function ClaimsCounter({ claims }: { claims: Claim[] }) {
  const [showPendingOnly, setShowPendingOnly] = useState(false);
  const list = showPendingOnly ? claims.filter(c => c.status === 'Pending') : claims;
  return (
    <button onClick={() => setShowPendingOnly(p => !p)}>
      {showPendingOnly ? 'Pending' : 'All'}: {list.length}
    </button>
  );
}
```

**Checklist**

- [ ] Explain "library vs framework" for React
- [ ] Explain declarative UI with a before/after example
- [ ] Draw the SPA request flow against a Web API
- [ ] Describe render, diff (reconciliation) and commit
- [ ] Explain one-way data flow with props down, callbacks up
- [ ] List five React 19 features
- [ ] Compare React, Angular and Vue in a table
- [ ] Name a library for routing, server state, global state, forms and testing
- [ ] Sketch the Claims Portal architecture and its screens

**Interview questions (short answers)**

1. **What is React?** A JavaScript library for building UIs from components, using a declarative model where the UI is a function of state.
2. **Library or framework?** Library: it covers rendering and component state; routing, data fetching and forms come from other packages (or a framework like Next.js).
3. **What is the virtual DOM?** An in-memory tree of React elements describing the UI. React compares the new tree with the old and applies minimal changes to the real DOM.
4. **What is reconciliation?** The diffing process React uses to decide which DOM updates are needed after a render.
5. **Why are keys needed in lists?** They give each item a stable identity so React can match items across renders and avoid wrong reuse of DOM and state.
6. **What is one-way data flow?** Data passes from parent to child via props; children notify parents through callbacks. Children never modify props.
7. **SPA vs MPA?** SPA loads once and swaps views in the browser using JSON from an API; MPA reloads a server-rendered HTML page on every navigation.
8. **Disadvantages of a plain SPA?** Slower first load, SEO needs extra work, more client-side complexity. Frameworks with SSR address this.
9. **What is JSX?** HTML-like syntax in JavaScript that compiles to `jsx()`/`createElement` calls producing React elements.
10. **What is new in React 19?** Actions, `useActionState`, `useOptimistic`, `useFormStatus`, `use()`, ref as a prop, document metadata, `<Context>` as provider, stable Server Components.
11. **What is the React Compiler?** A build-time tool that automatically memoises components and values, reducing manual `useMemo`/`useCallback`/`memo`.
12. **React vs Angular?** React is a flexible UI library with JSX and chosen libraries; Angular is a full, opinionated TypeScript framework with DI, routing, forms and HTTP built in.
13. **What is React Native?** React for mobile: same component model and hooks, rendering native views instead of DOM elements.
14. **Why is Create React App not used now?** It was deprecated in February 2025; Vite (or a framework) is faster and maintained.
15. **What does `StrictMode` do?** Enables extra development checks, such as double-invoking renders and effects, to surface impure code. No effect in production.
