# useReducer

Manage state that changes in several related ways with one pure function instead of many `useState` setters: the reducer idea, typed actions, real reducers for the Claims Portal, Context for app-wide state, testing, and how all of it maps onto Redux.

## 1. The Reducer Concept

A **reducer** is a pure function that takes the current state and an action describing what happened, and returns the **next** state.

```ts
type Reducer<S, A> = (state: S, action: A) => S;
```

Rules a reducer must follow:

| Rule | Why |
| --- | --- |
| Pure: same inputs give the same output | React may call it twice in Strict Mode; results must match |
| No side effects (no fetch, no `localStorage`, no `Math.random()`, no `Date.now()`) | Effects belong in event handlers or `useEffect` |
| Never mutate `state`; return a new object/array | React compares by reference (`Object.is`); a mutated object looks "unchanged" |
| Return the same `state` if nothing changed | React can skip the re-render |
| Handle unknown actions (return `state` or throw) | Catches typos early |

The name comes from `Array.prototype.reduce`: if you replay a list of actions through the reducer you get the final state.

```ts
const actions = [{ type: 'inc' }, { type: 'inc' }, { type: 'dec' }] as const;
const final = actions.reduce((s, a) => (a.type === 'inc' ? s + 1 : s - 1), 0);
console.log(final);
```

```text
1
```

**C# analogy:** a reducer is like a state machine's transition function, or a command handler that takes `(State, Command)` and returns a new immutable `record` using `with { ... }`. The action is the command/event; the reducer is the single place that knows how to apply it.

```mermaid
flowchart LR
  UI[Event handler] -->|dispatch action| R[reducer state, action]
  S[(current state)] --> R
  R -->|new state| S
  S -->|re-render| UI
```

## 2. useReducer Basics

```tsx
const [state, dispatch] = useReducer(reducer, initialState);
```

- `state` is the current state.
- `dispatch(action)` queues the action; React calls the reducer during the next render and re-renders if the result differs.
- `dispatch` has a **stable identity** (never changes between renders), so it is safe to pass down or leave out of dependency arrays.

```tsx
import { useReducer } from 'react';

type CounterAction = { type: 'increment' } | { type: 'decrement' } | { type: 'reset'; to: number };

function counterReducer(state: number, action: CounterAction): number {
  switch (action.type) {
    case 'increment': return state + 1;
    case 'decrement': return state - 1;
    case 'reset':     return action.to;
  }
}

export function Counter() {
  const [count, dispatch] = useReducer(counterReducer, 0);
  return (
    <div>
      <span>{count}</span>
      <button onClick={() => dispatch({ type: 'increment' })}>+</button>
      <button onClick={() => dispatch({ type: 'decrement' })}>-</button>
      <button onClick={() => dispatch({ type: 'reset', to: 0 })}>Reset</button>
    </div>
  );
}
```

Like `setState`, `dispatch` does not change `state` in the current render. Reading `state` right after `dispatch` gives the old value.

## 3. useReducer vs useState

| Situation | Prefer |
| --- | --- |
| One or two independent primitive values (a toggle, an input string) | `useState` |
| Several values that change together (`items`, `loading`, `error`) | `useReducer` |
| Next state depends on previous state in complex ways | `useReducer` |
| Many event handlers each doing a few `setX` calls | `useReducer` (handlers become one `dispatch`) |
| You want to test the state logic without rendering | `useReducer` (reducer is a plain function) |
| Logic that may later move to Redux | `useReducer` (same shape) |
| Very simple form with 2 fields | `useState` |

**Signs you have outgrown `useState`:** handlers that call 3+ setters in a row, "impossible" combinations (both `loading` and `error` true), and bugs where one setter was forgotten. A reducer centralises the transitions so each event updates everything consistently.

`useState` is actually implemented on top of the same mechanism: it is a reducer whose action is "the new value or an updater function".

## 4. Typing State and a Discriminated-Union Action

A **discriminated union** is a union of object types that share a literal `type` field. TypeScript narrows `action` inside each `case`, so `action.payload` has the right type and a missing case is caught.

```ts
// src/features/claims/claimsListReducer.ts
import type { Claim, ClaimStatus } from './types';

export type StatusFilter = ClaimStatus | 'All';

export interface ClaimsListState {
  claims: Claim[];
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: string | null;
  selectedId: number | null;
  filter: StatusFilter;
}

export type ClaimsListAction =
  | { type: 'loadStarted' }
  | { type: 'loadSucceeded'; claims: Claim[] }
  | { type: 'loadFailed'; error: string }
  | { type: 'selected'; claimId: number | null }
  | { type: 'filterChanged'; filter: StatusFilter }
  | { type: 'approvedLocally'; claimId: number; approvedAmount: number };

export const initialClaimsListState: ClaimsListState = {
  claims: [],
  status: 'idle',
  error: null,
  selectedId: null,
  filter: 'All',
};
```

Name actions in the past tense ("what happened": `loadSucceeded`, `filterChanged`) rather than as setters (`setClaims`). This is the same advice the Redux style guide gives.

**Exhaustiveness check:** add a `never` default so a new action type that you forget to handle is a compile error.

```ts
function assertNever(x: never): never {
  throw new Error(`Unhandled action: ${JSON.stringify(x)}`);
}
```

C# comparison: this is like a sealed hierarchy of `record` commands with a `switch` expression over them; the `never` check is the TypeScript version of the compiler warning for a non-exhaustive switch.

## 5. A Claims-List Reducer

```ts
// src/features/claims/claimsListReducer.ts (continued)
export function claimsListReducer(state: ClaimsListState, action: ClaimsListAction): ClaimsListState {
  switch (action.type) {
    case 'loadStarted':
      return { ...state, status: 'loading', error: null };

    case 'loadSucceeded':
      return { ...state, status: 'succeeded', claims: action.claims };

    case 'loadFailed':
      return { ...state, status: 'failed', error: action.error };

    case 'selected':
      return state.selectedId === action.claimId ? state : { ...state, selectedId: action.claimId };

    case 'filterChanged':
      return { ...state, filter: action.filter, selectedId: null };

    case 'approvedLocally':
      return {
        ...state,
        claims: state.claims.map((c) =>
          c.claimId === action.claimId
            ? { ...c, status: 'Approved', approvedAmount: action.approvedAmount }
            : c,
        ),
      };

    default:
      return assertNever(action);
  }
}

// Derived data: compute it, do not store it in state
export function selectVisibleClaims(state: ClaimsListState): Claim[] {
  return state.filter === 'All' ? state.claims : state.claims.filter((c) => c.status === state.filter);
}
```

**Using it in a component** (sample data for now; real fetching comes in Fetching Data from APIs):

```tsx
// src/features/claims/ClaimsList.tsx
import { useEffect, useReducer } from 'react';
import { claimsListReducer, initialClaimsListState, selectVisibleClaims, type StatusFilter } from './claimsListReducer';
import { sampleClaims } from './sampleClaims';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function ClaimsList() {
  const [state, dispatch] = useReducer(claimsListReducer, initialClaimsListState);

  useEffect(() => {
    dispatch({ type: 'loadStarted' });
    const id = setTimeout(() => dispatch({ type: 'loadSucceeded', claims: sampleClaims }), 300);
    return () => clearTimeout(id);
  }, []);

  const visible = selectVisibleClaims(state);

  if (state.status === 'loading') return <p>Loading claims...</p>;
  if (state.status === 'failed') return <p role="alert">{state.error}</p>;

  return (
    <section>
      <select
        value={state.filter}
        onChange={(e) => dispatch({ type: 'filterChanged', filter: e.target.value as StatusFilter })}
      >
        {['All', 'Pending', 'Approved', 'Rejected', 'Settled'].map((s) => <option key={s}>{s}</option>)}
      </select>

      <ul>
        {visible.map((c) => (
          <li key={c.claimId} aria-selected={c.claimId === state.selectedId}>
            <button onClick={() => dispatch({ type: 'selected', claimId: c.claimId })}>
              {c.claimId} {c.patientName} {inr.format(c.amount)} ({c.status})
            </button>
            {c.status === 'Pending' && (
              <button onClick={() => dispatch({ type: 'approvedLocally', claimId: c.claimId, approvedAmount: c.amount })}>
                Approve
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
```

With filter `Pending` the list shows:

```text
1002 Ravi Kumar ₹1,20,000.00 (Pending)   [Approve]
1007 Kavya Nair ₹15,000.00 (Pending)     [Approve]
```

Clicking Approve on 1007 dispatches `approvedLocally`; the claim becomes `Approved` and drops out of the Pending view. The reducer only changes local state; calling `POST /api/claims/{id}/approve` is a side effect that belongs in the event handler (see Fetching Data from APIs, and RTK Query for optimistic updates).

## 6. A Multi-Step Form Reducer

A wizard has a current step, per-step data and validation errors that must stay in sync. A reducer keeps the transitions in one place.

```ts
// src/features/claims/newClaimWizardReducer.ts
import type { CreateClaimRequest } from './types';

type Step = 'policy' | 'treatment' | 'review';
const order: Step[] = ['policy', 'treatment', 'review'];

export interface WizardState {
  step: Step;
  data: Partial<CreateClaimRequest>;
  errors: Partial<Record<keyof CreateClaimRequest, string>>;
  submitting: boolean;
}

export type WizardAction =
  | { type: 'fieldChanged'; field: keyof CreateClaimRequest; value: string | number }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'submitStarted' }
  | { type: 'submitFailed'; errors: WizardState['errors'] }
  | { type: 'reset' };

export const initialWizard: WizardState = { step: 'policy', data: {}, errors: {}, submitting: false };

function validate(step: Step, data: WizardState['data']): WizardState['errors'] {
  const e: WizardState['errors'] = {};
  if (step === 'policy' && !data.policyId) e.policyId = 'Select a policy';
  if (step === 'treatment') {
    if (!data.hospitalId) e.hospitalId = 'Select a hospital';
    if (!data.amount || Number(data.amount) <= 0) e.amount = 'Amount must be greater than 0';
  }
  return e;
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'fieldChanged': {
      const { [action.field]: _removed, ...otherErrors } = state.errors;   // clear that field's error
      return { ...state, data: { ...state.data, [action.field]: action.value }, errors: otherErrors };
    }
    case 'next': {
      const errors = validate(state.step, state.data);
      if (Object.keys(errors).length > 0) return { ...state, errors };
      const i = order.indexOf(state.step);
      return { ...state, step: order[Math.min(i + 1, order.length - 1)], errors: {} };
    }
    case 'back': {
      const i = order.indexOf(state.step);
      return { ...state, step: order[Math.max(i - 1, 0)] };
    }
    case 'submitStarted':
      return { ...state, submitting: true };
    case 'submitFailed':
      return { ...state, submitting: false, errors: action.errors };
    case 'reset':
      return initialWizard;
    default:
      return state;
  }
}
```

The `next` case shows a key benefit: validation and step change happen atomically. With `useState` you would need `setErrors` and `setStep` and could forget one. For production forms prefer React Hook Form (see Forms with React Hook Form & Zod); a reducer is still the right tool for the wizard's step logic around it.

## 7. Dispatching Actions

```tsx
// In the wizard component
<input
  type="number"
  value={state.data.amount ?? ''}
  onChange={(e) => dispatch({ type: 'fieldChanged', field: 'amount', value: Number(e.target.value) })}
/>
{state.errors.amount && <p role="alert">{state.errors.amount}</p>}

<button onClick={() => dispatch({ type: 'back' })} disabled={state.step === 'policy'}>Back</button>
<button onClick={() => dispatch({ type: 'next' })}>Next</button>
```

**Async work around dispatch:** the reducer is synchronous, so do the async work in the handler and dispatch the outcomes.

```tsx
async function handleSubmit() {
  dispatch({ type: 'submitStarted' });
  try {
    await createClaim(state.data as CreateClaimRequest);
    dispatch({ type: 'reset' });
  } catch (err) {
    dispatch({ type: 'submitFailed', errors: { amount: 'Server rejected the claim' } });
  }
}
```

**Action creators (optional):** small functions that build actions, so call sites do not repeat object literals.

```ts
export const claimActions = {
  selected: (claimId: number | null): ClaimsListAction => ({ type: 'selected', claimId }),
  filterChanged: (filter: StatusFilter): ClaimsListAction => ({ type: 'filterChanged', filter }),
};
dispatch(claimActions.filterChanged('Pending'));
```

Redux Toolkit's `createSlice` generates these for you.

## 8. Lazy Initialisation

The third argument is an `init` function. React calls `init(initialArg)` **once**, on the first render. Use it when building initial state is expensive or reads from storage.

```tsx
function initFilters(defaultFilter: StatusFilter): ClaimsListState {
  let saved: StatusFilter | null = null;
  try {
    saved = localStorage.getItem('claims.filter') as StatusFilter | null;
  } catch { /* private mode */ }
  return { ...initialClaimsListState, filter: saved ?? defaultFilter };
}

const [state, dispatch] = useReducer(claimsListReducer, 'All', initFilters);
```

| Form | Runs `initFilters` |
| --- | --- |
| `useReducer(reducer, initFilters('All'))` | On **every** render (result thrown away after the first) |
| `useReducer(reducer, 'All', initFilters)` | Once |

The same `init` function is handy for a `reset` action: `case 'reset': return initFilters('All');`.

## 9. Immutable Updates by Hand (and Immer)

React needs new references for anything that changed. Common patterns:

| Change | Immutable code |
| --- | --- |
| Update a field | `{ ...state, filter: 'Pending' }` |
| Update nested object | `{ ...state, data: { ...state.data, amount: 500 } }` |
| Add to array | `[...state.claims, newClaim]` |
| Remove from array | `state.claims.filter(c => c.claimId !== id)` |
| Replace one item | `state.claims.map(c => c.claimId === id ? { ...c, status: 'Approved' } : c)` |
| Sort without mutating | `[...state.claims].sort(...)` or `state.claims.toSorted(...)` (ES2023) |
| Remove a key | `const { [key]: _, ...rest } = obj` |

**Mistakes that cause "state changed but UI did not update":**

```ts
// WRONG: mutates and returns the same reference
state.claims.push(newClaim);
return state;

// WRONG: sort() mutates in place
return { ...state, claims: state.claims.sort(byDate) };
```

**Immer** lets you write "mutating" code against a draft and produces an immutable result. Redux Toolkit uses Immer inside `createSlice`. For plain `useReducer` you can use the `use-immer` package:

```ts
import { useImmerReducer } from 'use-immer';

function claimsDraftReducer(draft: ClaimsListState, action: ClaimsListAction) {
  switch (action.type) {
    case 'approvedLocally': {
      const claim = draft.claims.find((c) => c.claimId === action.claimId);
      if (claim) { claim.status = 'Approved'; claim.approvedAmount = action.approvedAmount; }
      break;
    }
    // ...
  }
}
const [state, dispatch] = useImmerReducer(claimsDraftReducer, initialClaimsListState);
```

Hand-written spreads are fine for shallow state; reach for Immer once nesting goes 3+ levels deep.

## 10. Combining useReducer with Context

For state that several distant components need (without Redux), put the reducer in a provider and expose `state` and `dispatch` through two contexts. Splitting them means components that only dispatch do not re-render when state changes, because `dispatch` never changes.

```tsx
// src/features/claims/ClaimsContext.tsx
import { createContext, useContext, useReducer, type Dispatch, type ReactNode } from 'react';
import { claimsListReducer, initialClaimsListState, type ClaimsListAction, type ClaimsListState } from './claimsListReducer';

const ClaimsStateContext = createContext<ClaimsListState | null>(null);
const ClaimsDispatchContext = createContext<Dispatch<ClaimsListAction> | null>(null);

export function ClaimsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(claimsListReducer, initialClaimsListState);
  return (
    <ClaimsStateContext value={state}>
      <ClaimsDispatchContext value={dispatch}>{children}</ClaimsDispatchContext>
    </ClaimsStateContext>
  );
}

export function useClaimsState() {
  const ctx = useContext(ClaimsStateContext);
  if (!ctx) throw new Error('useClaimsState must be used inside <ClaimsProvider>');
  return ctx;
}

export function useClaimsDispatch() {
  const ctx = useContext(ClaimsDispatchContext);
  if (!ctx) throw new Error('useClaimsDispatch must be used inside <ClaimsProvider>');
  return ctx;
}
```

React 19 lets you render `<SomeContext value={...}>` directly; older code uses `<SomeContext.Provider value={...}>`.

```mermaid
flowchart TD
  P[ClaimsProvider useReducer] --> S[ClaimsStateContext]
  P --> D[ClaimsDispatchContext]
  S --> L[ClaimsList reads state]
  S --> DT[ClaimDetails reads selected claim]
  D --> F[FilterBar only dispatches]
```

**Limits:** every consumer of the state context re-renders on any change (no selectors). When that hurts, or when you need devtools, middleware and caching, move to Redux Toolkit (or Zustand). See the useContext & Context API page for the general pattern.

## 11. Testing Reducers as Plain Functions

Reducers need no React, no DOM and no mocks: call them and assert. This is one of the main reasons to use them.

```ts
// src/features/claims/claimsListReducer.test.ts
import { describe, it, expect } from 'vitest';
import { claimsListReducer, initialClaimsListState, selectVisibleClaims } from './claimsListReducer';
import { sampleClaims } from './sampleClaims';

describe('claimsListReducer', () => {
  const loaded = claimsListReducer(initialClaimsListState, { type: 'loadSucceeded', claims: sampleClaims });

  it('stores claims and marks success', () => {
    expect(loaded.status).toBe('succeeded');
    expect(loaded.claims).toHaveLength(7);
  });

  it('filters to pending claims', () => {
    const s = claimsListReducer(loaded, { type: 'filterChanged', filter: 'Pending' });
    expect(selectVisibleClaims(s).map((c) => c.claimId)).toEqual([1002, 1007]);
  });

  it('approves locally without mutating the previous state', () => {
    const s = claimsListReducer(loaded, { type: 'approvedLocally', claimId: 1007, approvedAmount: 15000 });
    expect(s.claims.find((c) => c.claimId === 1007)?.status).toBe('Approved');
    expect(loaded.claims.find((c) => c.claimId === 1007)?.status).toBe('Pending'); // old state untouched
    expect(s).not.toBe(loaded);
  });

  it('returns the same reference when selection does not change', () => {
    const a = claimsListReducer(loaded, { type: 'selected', claimId: 1001 });
    const b = claimsListReducer(a, { type: 'selected', claimId: 1001 });
    expect(b).toBe(a);
  });
});
```

```text
 ✓ claimsListReducer > stores claims and marks success
 ✓ claimsListReducer > filters to pending claims
 ✓ claimsListReducer > approves locally without mutating the previous state
 ✓ claimsListReducer > returns the same reference when selection does not change
```

Tip: `Object.freeze` the input state (or use `deepFreeze`) in tests to catch accidental mutation.

## 12. From useReducer to Redux

Redux is the same reducer idea, moved out of a component into a global store with middleware and devtools. If you understand this page, you already understand most of Redux (see Introduction to Redux).

| useReducer | Redux Toolkit |
| --- | --- |
| `useReducer(reducer, initial)` in a component | `configureStore({ reducer: { claims: claimsReducer } })` |
| `dispatch` from the hook | `useAppDispatch()` |
| Read `state` directly | `useAppSelector(selectVisibleClaims)` (subscribes to a slice) |
| `switch (action.type)` | `createSlice({ reducers: { filterChanged(state, action) {...} } })` |
| Hand-written action objects/creators | Auto-generated: `claimsSlice.actions.filterChanged('Pending')` |
| Spread operators | Immer built in: "mutate" the draft |
| Async in the event handler | `createAsyncThunk`, listener middleware, or RTK Query |
| Local to one component tree | Global, one store for the app |
| No devtools | Redux DevTools with time-travel |

Same logic as a slice, for comparison:

```ts
// src/features/claims/claimsSlice.ts (preview)
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

const claimsSlice = createSlice({
  name: 'claims',
  initialState: initialClaimsListState,
  reducers: {
    filterChanged(state, action: PayloadAction<StatusFilter>) {
      state.filter = action.payload;   // Immer: looks like mutation, is not
      state.selectedId = null;
    },
    approvedLocally(state, action: PayloadAction<{ claimId: number; approvedAmount: number }>) {
      const c = state.claims.find((x) => x.claimId === action.payload.claimId);
      if (c) { c.status = 'Approved'; c.approvedAmount = action.payload.approvedAmount; }
    },
  },
});
```

**Choosing:** keep component-local logic in `useReducer`; move it to Redux when many screens share it, when you need devtools/middleware, or when the team already standardises on Redux. Server data (claims from the API) usually belongs in RTK Query or TanStack Query, not a hand-written reducer.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A reducer is a pure `(state, action) => newState` function: no side effects, no mutation.
- `useReducer` returns `[state, dispatch]`; `dispatch` is stable across renders.
- Use it when several values change together or transitions are complex; `useState` for simple independent values.
- Type actions as a discriminated union on `type`; add a `never` default for exhaustiveness.
- Name actions as events (`filterChanged`), not setters (`setFilter`).
- Keep derived data (filtered list, totals) out of state; compute it with selector functions.
- Async work goes in handlers/effects; dispatch the start, success and failure.
- Pass an `init` function as the third argument for expensive or storage-based initial state.
- Return a new reference when something changes and the same reference when nothing does.
- Reducer + Context gives lightweight app-wide state; split state and dispatch contexts.
- Reducers are trivially unit-testable and map one-to-one onto Redux slices.

**Cheat sheet**

```tsx
type Action = { type: 'added'; claim: Claim } | { type: 'removed'; id: number } | { type: 'cleared' };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'added':   return { ...state, claims: [...state.claims, action.claim] };
    case 'removed': return { ...state, claims: state.claims.filter(c => c.claimId !== action.id) };
    case 'cleared': return { ...state, claims: [] };
    default: { const _exhaustive: never = action; return state; }
  }
}

const [state, dispatch] = useReducer(reducer, initialState);           // basic
const [state2, dispatch2] = useReducer(reducer, arg, initFn);          // lazy init (runs once)
dispatch({ type: 'removed', id: 1004 });                               // event -> new state

// Context: <StateCtx value={state}><DispatchCtx value={dispatch}>...</DispatchCtx></StateCtx>
// Test: expect(reducer(s0, action)).toEqual(expected)
```

**Checklist**

- [ ] Explain what makes a function a valid reducer
- [ ] Decide between `useState` and `useReducer` for a given component
- [ ] Write a discriminated-union `Action` type with an exhaustiveness check
- [ ] Write the claims-list reducer (load, select, filter, approve) without mutation
- [ ] Build a multi-step wizard reducer with validation in `next`
- [ ] Use lazy initialisation with the third argument
- [ ] Share a reducer through split state/dispatch contexts
- [ ] Unit-test a reducer with Vitest, including a no-mutation check
- [ ] Map each part of a `useReducer` setup onto a Redux Toolkit slice

**Interview questions (short answers)**

1. **What is a reducer?** A pure function `(state, action) => newState` that describes how state changes in response to an action.
2. **When would you choose `useReducer` over `useState`?** When multiple values change together, transitions are complex, or you want the logic testable and centralised.
3. **Why must reducers be pure?** React may call them more than once (Strict Mode) and relies on the result being predictable; side effects would run twice or out of order.
4. **Why must you not mutate state in a reducer?** React compares references; a mutated object is the same reference, so React may skip the re-render.
5. **Is `dispatch` stable?** Yes; its identity never changes, so it can be omitted from dependency arrays and passed to memoised children safely.
6. **What is a discriminated union and why use it for actions?** A union of types sharing a literal `type` field; TypeScript narrows the payload per case and can enforce exhaustiveness.
7. **What is the third argument to `useReducer`?** An `init` function called once with the second argument to compute initial state lazily.
8. **Where do you put an API call when using a reducer?** In the event handler or effect; dispatch actions for start, success and failure.
9. **Does the state update immediately after `dispatch`?** No; the new state is available on the next render.
10. **How do you share reducer state across a tree?** Put `useReducer` in a provider and expose `state` and `dispatch` through (ideally separate) contexts.
11. **Why split state and dispatch contexts?** Components that only dispatch will not re-render when state changes, since `dispatch` is stable.
12. **How do you test a reducer?** Call it directly with a state and action and assert on the returned state; no rendering needed.
13. **How does `useReducer` relate to Redux?** Same reducer/action model; Redux moves it to a global store and adds middleware, selectors, devtools, and RTK adds Immer and generated actions.
14. **What is the C# equivalent?** A state machine transition function or a command handler returning a new immutable record (`with` expression).
