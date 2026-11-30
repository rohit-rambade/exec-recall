# useContext & Context API

Sharing data with deeply nested components without passing props through every level: the prop drilling problem, `createContext`, providers and `useContext`, a type-safe custom hook pattern, ThemeContext and AuthContext for the Claims Portal, performance pitfalls, Context + `useReducer`, and when Context is enough versus when to reach for Redux.

## 1. The Prop Drilling Problem

Some data is needed by many components at different depths: the logged-in user, their roles, the theme, the locale. Passing it as props through every intermediate component is **prop drilling**.

```mermaid
flowchart TD
  App["App<br/>user, roles"] -->|user| Layout
  Layout -->|user| Header
  Header -->|user| UserMenu["UserMenu<br/>(uses user)"]
  Layout -->|user| ClaimsPage
  ClaimsPage -->|user| ClaimsTable
  ClaimsTable -->|user| ClaimRow
  ClaimRow -->|roles| ApproveButton["ApproveButton<br/>(uses roles)"]
```

`Layout`, `ClaimsPage`, `ClaimsTable` and `ClaimRow` do not use `user`; they only forward it. Problems: noisy props, tight coupling, and every intermediate component must change when the data shape changes.

With Context, the provider sits near the top and any descendant reads the value directly:

```mermaid
flowchart TD
  P["AuthProvider<br/>value: user, roles, login, logout"] --> App
  App --> Layout --> Header --> UserMenu["UserMenu<br/>useAuth()"]
  Layout --> ClaimsPage --> ClaimsTable --> ClaimRow --> ApproveButton["ApproveButton<br/>useAuth()"]
```

**Before reaching for Context**, try **component composition**: pass the element that needs the data as `children` or a prop, so the intermediate components never see it.

```tsx
// Layout does not need to know about user
<Layout header={<UserMenu user={user} />}>
  <ClaimsPage />
</Layout>
```

**C# comparison:** Context is similar to dependency injection with a scoped service: components "inject" a value provided higher up rather than receiving it through every constructor. In Blazor, it is almost exactly `<CascadingValue>` + `[CascadingParameter]`.

## 2. createContext, Provider and useContext

Three steps: create the context, provide a value, read it.

```tsx
import { createContext, useContext } from 'react';

// 1. Create (default value is used only when there is NO provider above)
const LocaleContext = createContext<string>('en-IN');

// 2. Provide
export function App() {
  return (
    <LocaleContext.Provider value="en-IN">
      <ClaimsPage />
    </LocaleContext.Provider>
  );
}

// 3. Read anywhere below
function AmountCell({ amount }: { amount: number }) {
  const locale = useContext(LocaleContext);
  return <td>{new Intl.NumberFormat(locale, { style: 'currency', currency: 'INR' }).format(amount)}</td>;
}
```

**How it works**

- `useContext` returns the value from the **nearest** provider above in the tree. Providers can be nested and override each other for a subtree.
- When the provider's `value` changes (by `Object.is`), **every component that reads that context re-renders**, even if it is inside a `memo` parent.
- With no provider above, you get the default from `createContext`.
- Context is for passing data **down**; to change it, put a setter function in the value.

React 19 also lets you read context with `use(LocaleContext)`, which unlike `useContext` can be called inside conditions and loops (see React 19 Features).

## 3. Typing a Context with a Safe Custom Hook

For contexts whose value only makes sense inside a provider (auth, a form, a store), use `undefined` as the default and a custom hook that throws a clear error when used outside the provider. This avoids fake defaults and `!` assertions everywhere.

```tsx
import { createContext, useContext } from 'react';

interface AuthContextValue { /* defined in section 5 */ }

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;          // narrowed to AuthContextValue
}
```

Benefits: consumers never import the context object, the type is non-nullable, and a missing provider fails fast with a readable message instead of `Cannot read properties of undefined`.

**File layout** for the Claims Portal:

```text
src/features/auth/
  AuthContext.tsx     <- context, AuthProvider, useAuth
src/components/
  ThemeContext.tsx    <- context, ThemeProvider, useTheme
src/main.tsx          <- wraps <App /> in the providers
```

Note: with Vite's React Fast Refresh, a file that exports both components and hooks may trigger a lint warning (`react-refresh/only-export-components`) and lose state on edit. Splitting the hook into its own file (`useAuth.ts`) avoids it; keeping them together is still common.

## 4. ThemeContext for the Claims Portal

Light/dark/system theme, persisted to `localStorage`, applied as a class on `<html>` (matching the Tailwind dark-mode setup on the Styling in React page).

```tsx
// src/components/ThemeContext.tsx
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Theme = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);
const STORAGE_KEY = 'claims-portal.theme';

function readStoredTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  // Follow OS changes (external system -> effect with cleanup)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;  // derived

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
  }, [resolvedTheme]);

  const value = useMemo<ThemeContextValue>(() => ({
    theme,
    resolvedTheme,
    setTheme: (next: Theme) => {
      setThemeState(next);
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage unavailable */ }
    },
  }), [theme, resolvedTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>.');
  return ctx;
}
```

```tsx
// src/components/ThemeToggle.tsx
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <select value={theme} onChange={e => setTheme(e.target.value as Theme)} aria-label="Theme">
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
```

## 5. AuthContext: User, Roles, Login and Logout

The Claims API's `POST /api/auth/login` returns `{ accessToken, refreshToken, expiresIn }`. This context stores the user and token, exposes role checks for `Admin`, `ClaimsOfficer` and `Viewer`, and provides `login`/`logout`. (Later, the Redux Toolkit Basics and Authentication & Authorization pages move auth into `authSlice.ts`; the shape stays similar.)

```tsx
// src/features/auth/AuthContext.tsx
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';

export interface User { id: string; name: string; email: string; roles: Role[]; }

interface LoginResponse { accessToken: string; refreshToken: string; expiresIn: number; }

interface AuthContextValue {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  hasRole: (...roles: Role[]) => boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// Decode the JWT payload to read name and roles (no verification: the API verifies tokens)
function userFromToken(token: string): User {
  const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  const roleClaim = payload.role ?? payload['http://schemas.microsoft.com/ws/2008/06/identity/claims/role'];
  return {
    id: payload.sub,
    name: payload.name ?? payload.email,
    email: payload.email,
    roles: (Array.isArray(roleClaim) ? roleClaim : roleClaim ? [roleClaim] : []) as Role[],
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [accessToken, setAccessToken] = useState<string | null>(
    () => sessionStorage.getItem('accessToken')
  );
  const user = useMemo(() => (accessToken ? userFromToken(accessToken) : null), [accessToken]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch(`${import.meta.env.VITE_API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const problem = await res.json().catch(() => null);
      throw new Error(problem?.detail ?? problem?.title ?? 'Login failed.');
    }
    const data = (await res.json()) as LoginResponse;
    sessionStorage.setItem('accessToken', data.accessToken);
    setAccessToken(data.accessToken);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem('accessToken');
    setAccessToken(null);
  }, []);

  const hasRole = useCallback(
    (...roles: Role[]) => !!user && roles.some(r => user.roles.includes(r)),
    [user]
  );

  const value = useMemo<AuthContextValue>(
    () => ({ user, accessToken, isAuthenticated: !!user, hasRole, login, logout }),
    [user, accessToken, hasRole, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
```

**Wiring the providers**

```tsx
// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './components/ThemeContext';
import { AuthProvider } from './features/auth/AuthContext';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>
);
```

**Consuming it**

```tsx
export function UserMenu() {
  const { user, logout } = useAuth();
  if (!user) return null;
  return (
    <div className="flex items-center gap-2">
      <span>{user.name} ({user.roles.join(', ')})</span>
      <button onClick={logout}>Sign out</button>
    </div>
  );
}

export function ApproveButton({ claim, onApprove }: { claim: Claim; onApprove: (id: number) => void }) {
  const { hasRole } = useAuth();
  if (!hasRole('Admin', 'ClaimsOfficer') || claim.status !== 'Pending') return null;
  return <button onClick={() => onApprove(claim.claimId)}>Approve</button>;
}
```

Hiding a button is a UX convenience, not security: the API must enforce `[Authorize(Roles = "Admin,ClaimsOfficer")]` on the approve endpoint. Token storage trade-offs (memory vs `sessionStorage` vs httpOnly cookies) and refresh tokens are covered on the Authentication & Authorization page.

## 6. React 19: `<Context>` as the Provider

React 19 lets you render the context object itself as the provider; `<Context.Provider>` still works but is expected to be deprecated in a future version (hedge: check the React release notes before mass-migrating).

```tsx
// React 19
<ThemeContext value={value}>{children}</ThemeContext>

// Before React 19 (still supported)
<ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
```

Library code that must support React 18 should keep `.Provider`. A codemod can convert usages.

## 7. Splitting Contexts to Avoid Re-renders

Every consumer re-renders when the provider's value changes. If one context holds frequently changing data **and** rarely changing data, every consumer pays for every change.

**Split by change frequency or by concern:**

```tsx
// One big context: a theme change re-renders every component that only needs the user
<AppContext value={{ user, theme, setTheme, notifications }}>

// Separate contexts: consumers re-render only for what they read
<AuthProvider>
  <ThemeProvider>
    <NotificationsProvider>
      <App />
    </NotificationsProvider>
  </ThemeProvider>
</AuthProvider>
```

**Split state from actions (dispatch/setters):** components that only *change* data (a button calling `logout`) do not need to re-render when the data changes.

```tsx
const ClaimsFilterStateContext = createContext<ClaimFilters | undefined>(undefined);
const ClaimsFilterSetterContext = createContext<Dispatch<SetStateAction<ClaimFilters>> | undefined>(undefined);

export function ClaimsFilterProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<ClaimFilters>({ status: 'All', search: '' });
  return (
    <ClaimsFilterSetterContext value={setFilters}>          {/* setter is stable forever */}
      <ClaimsFilterStateContext value={filters}>
        {children}
      </ClaimsFilterStateContext>
    </ClaimsFilterSetterContext>
  );
}
```

A "Reset filters" button using only the setter context never re-renders when the filters change.

## 8. Context + useReducer Pattern

For state with several related actions, combine `useReducer` (centralised, testable update logic) with Context (distribution). This is a lightweight "mini Redux" and a good stepping stone to Redux Toolkit.

```tsx
// src/features/claims/ClaimsSelectionContext.tsx
import { createContext, useContext, useReducer, type Dispatch, type ReactNode } from 'react';

interface SelectionState { selectedIds: number[]; lastAction: string | null; }

type SelectionAction =
  | { type: 'toggled'; claimId: number }
  | { type: 'allSelected'; claimIds: number[] }
  | { type: 'cleared' };

function selectionReducer(state: SelectionState, action: SelectionAction): SelectionState {
  switch (action.type) {
    case 'toggled': {
      const has = state.selectedIds.includes(action.claimId);
      return {
        selectedIds: has
          ? state.selectedIds.filter(id => id !== action.claimId)
          : [...state.selectedIds, action.claimId],
        lastAction: action.type,
      };
    }
    case 'allSelected':
      return { selectedIds: action.claimIds, lastAction: action.type };
    case 'cleared':
      return { selectedIds: [], lastAction: action.type };
    default: {
      const _exhaustive: never = action;     // compile error if a case is missing
      return state;
    }
  }
}

const SelectionStateContext = createContext<SelectionState | undefined>(undefined);
const SelectionDispatchContext = createContext<Dispatch<SelectionAction> | undefined>(undefined);

export function ClaimsSelectionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(selectionReducer, { selectedIds: [], lastAction: null });
  return (
    <SelectionDispatchContext value={dispatch}>
      <SelectionStateContext value={state}>{children}</SelectionStateContext>
    </SelectionDispatchContext>
  );
}

export function useClaimsSelection() {
  const ctx = useContext(SelectionStateContext);
  if (!ctx) throw new Error('useClaimsSelection must be used inside <ClaimsSelectionProvider>.');
  return ctx;
}

export function useClaimsSelectionDispatch() {
  const ctx = useContext(SelectionDispatchContext);
  if (!ctx) throw new Error('useClaimsSelectionDispatch must be used inside <ClaimsSelectionProvider>.');
  return ctx;
}
```

```tsx
function BulkActionsBar() {
  const { selectedIds } = useClaimsSelection();
  const dispatch = useClaimsSelectionDispatch();
  if (selectedIds.length === 0) return null;
  return (
    <div role="toolbar" aria-label="Bulk actions">
      {selectedIds.length} selected
      <button onClick={() => dispatch({ type: 'cleared' })}>Clear</button>
    </div>
  );
}
```

`dispatch` from `useReducer` is stable, so the dispatch context never triggers re-renders. The reducer is a pure function you can unit test without React. Compare with the Redux Toolkit Basics page, where `createSlice` generates the action types and lets you write "mutating" reducer code with Immer.

## 9. Context Performance Pitfalls

**1. New value object every render**

```tsx
// The object literal is new on every render of AuthProvider -> all consumers re-render
// even when user and token did not change
<AuthContext value={{ user, login, logout }}>

// Memoise the value (and stabilise the functions inside it)
const value = useMemo(() => ({ user, login, logout }), [user, login, logout]);
<AuthContext value={value}>
```

This matters when the provider's parent re-renders for unrelated reasons. With the React Compiler enabled this memoisation is generated for you (see useRef, useMemo & useCallback).

**2. No selector support:** a component reading `useAuth()` re-renders when *any* field changes, even if it uses only `hasRole`. Context has no built-in "subscribe to part of the value". Fixes: split contexts, split state/actions, or use a store with selectors (Redux `useSelector`, Zustand, or the `use-context-selector` library).

**3. Rapidly changing values in context:** search text updated on every keystroke, mouse position, a timer. Every consumer re-renders on every change. Keep such state local, or use a store designed for it.

**4. `memo` does not block context updates:** a `memo` component that calls `useContext` still re-renders when that context changes. To protect expensive children, read the context in a small wrapper and pass only the needed primitive down as a prop to the memoised child.

**5. Provider placement:** put providers as low in the tree as possible. A filter context used only on the Claims page should wrap that page, not the whole app.

## 10. When Context Is Enough vs When to Use Redux

Context is a **dependency injection** mechanism, not a state manager. It moves a value down the tree; the state itself lives in `useState`/`useReducer`. Redux (Toolkit) is a **state management** library with a store, selectors, middleware and DevTools.

| Need | Context (+ useState/useReducer) | Redux Toolkit |
| --- | --- | --- |
| Theme, locale, current user, feature flags | Ideal | Overkill |
| Values that change rarely | Ideal | Works |
| Frequent updates read by many components | Re-renders all consumers | Selectors re-render only affected components |
| Subscribe to part of the state | No (split contexts instead) | Yes, `useSelector` with memoised selectors |
| Debugging | React DevTools only | Redux DevTools: action log, time travel, state diff |
| Side effects / async logic | Hand-written in components or hooks | Thunks, listener middleware, RTK Query |
| Server data caching | Not provided | RTK Query (or use TanStack Query) |
| Large team, many features sharing state | Becomes many ad-hoc providers | Consistent structure (slices), conventions |
| Extra dependency and boilerplate | None | Small with RTK, but some |
| Usable outside React (e.g. in an Axios interceptor) | No | Yes, `store.getState()` / `store.dispatch()` |

**Guidelines for the Claims Portal**

- **Server data** (claims, hospitals): neither Context nor hand-written Redux; use RTK Query (see the RTK Query page).
- **Theme**: Context.
- **Auth**: Context is fine for small apps; this portal moves it to Redux (`authSlice.ts`) because the API client's interceptor must read and refresh the token outside React, and RTK Query's `prepareHeaders` reads it from the store.
- **Claims page UI state** (filters, selection): local state or a scoped Context; Redux if other pages or URL sync need it (or keep filters in the URL with `useSearchParams`).
- **Lightweight alternative:** Zustand gives a global store with selectors and almost no boilerplate; it is a reasonable choice when you want global state without Redux's structure.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Prop drilling is passing props through components that do not use them; Context or composition solves it.
- `createContext(default)` creates it; a provider supplies `value`; `useContext` reads the nearest provider's value.
- The default value is used only when there is no provider above.
- Use `undefined` as default plus a custom hook (`useAuth`) that throws outside the provider.
- All consumers re-render when the value changes by reference; memoise the value object.
- Split contexts by concern and by state vs actions to limit re-renders.
- Context + `useReducer` gives centralised, testable updates for moderate shared state.
- React 19: `<Context value>` replaces `<Context.Provider value>`; `use(Context)` can be called conditionally.
- Context is dependency injection, not a state manager: no selectors, middleware or DevTools.
- UI role checks are for UX; the API must enforce authorisation.

**Cheat sheet**

```tsx
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const logout = useCallback(() => setUser(null), []);
  const value = useMemo(() => ({ user, logout }), [user, logout]);
  return <AuthContext value={value}>{children}</AuthContext>;   // React 19 (.Provider before)
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}

const { user, logout } = useAuth();                   // consumer

const [state, dispatch] = useReducer(reducer, initial); // context + reducer
<DispatchContext value={dispatch}><StateContext value={state}>{children}</StateContext></DispatchContext>
```

**Checklist**

- [ ] Draw the prop drilling problem and solve it with composition first
- [ ] Create a context, provide a value and consume it with `useContext`
- [ ] Write a `useAuth` hook that throws outside its provider
- [ ] Build `ThemeProvider` with persistence and system-theme support
- [ ] Build `AuthProvider` with `login`, `logout` and `hasRole`
- [ ] Memoise a provider value and explain why
- [ ] Split a context into state and dispatch contexts
- [ ] Implement Context + `useReducer` for claim selection
- [ ] Decide between Context, Redux and Zustand for a given piece of state

**Interview questions (short answers)**

1. **What is prop drilling?** Passing props through intermediate components that do not use them, just to reach a deeply nested component.
2. **What is the Context API?** A React mechanism to provide a value high in the tree and read it in any descendant without passing props.
3. **When is the `createContext` default value used?** Only when a component reads the context with no matching provider above it.
4. **Why use a custom hook like `useAuth`?** It hides the context object, gives a non-nullable type and throws a clear error when used outside the provider.
5. **What re-renders when a context value changes?** Every component that reads that context, regardless of `React.memo` on parents.
6. **Why memoise the provider value?** An object literal is a new reference every render, so all consumers would re-render even when the data has not changed.
7. **How do you reduce context re-renders?** Memoise the value, split contexts by concern, separate state from dispatch/setters, place providers low, keep fast-changing state elsewhere.
8. **What is the Context + useReducer pattern?** `useReducer` holds state and update logic; contexts distribute `state` and the stable `dispatch` to the tree.
9. **Is Context a state management solution?** No, it is a transport mechanism; state still lives in `useState`/`useReducer`, without selectors, middleware or DevTools.
10. **When would you pick Redux over Context?** Frequently updated global state read by many components, complex async flows, the need for DevTools, or access to state outside React.
11. **What changed for Context in React 19?** You can render `<Context value>` directly as the provider, and read context with `use()`, which works conditionally.
12. **Can you have multiple providers of the same context?** Yes; the nearest provider wins, so nested providers override values for their subtree.
13. **Does hiding the Approve button with `hasRole` secure the app?** No; it is UX only. The API must enforce roles on the endpoint.
14. **Context vs dependency injection in .NET?** Similar idea: a value registered higher up is resolved by consumers, like a scoped service or Blazor's `CascadingValue`.
