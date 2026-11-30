# Introduction to Redux

Why shared state gets hard in a React app, the core ideas of Redux (store, actions, reducers, dispatch, selectors), a tiny hand-written store to show how it works inside, classic Redux vs Redux Toolkit, and when you actually need it.

## 1. The Problem Redux Solves

React state lives inside components. That works well until several **distant** components need the same data. In the Claims Portal:

- The header shows the logged-in user and their roles.
- `ClaimsList` needs the current filters (status, hospital, page) and the token to call the API.
- `ClaimDetails` needs the selected claim and must update the list when a claim is approved.
- A sidebar shows "3 pending claims", which must change the moment a claim is approved.

**Option A: lift state up and pass props down (prop drilling)**

```mermaid
flowchart TD
    App["App (owns user, filters, claims)"] --> Layout
    Layout --> Header["Header (needs user)"]
    Layout --> Main
    Main --> Sidebar["Sidebar (needs pending count)"]
    Main --> ClaimsPage
    ClaimsPage --> ClaimsList["ClaimsList (needs filters, claims)"]
    ClaimsPage --> ClaimDetails["ClaimDetails (needs claim, approve())"]
```

`Layout`, `Main` and `ClaimsPage` do not care about `user` or `claims`, but they must accept and forward them. Every new piece of shared data means editing every component in the chain.

**Option B: each component fetches and keeps its own copy**

```tsx
// Sidebar.tsx keeps its own list...
const [claims, setClaims] = useState<Claim[]>([]);
// ...and ClaimDetails approves claim 1002. Sidebar still says "Pending: 2".
```

Two copies of the same data drift apart. This is the "inconsistent copies" bug: the UI shows two different truths.

**What we want**

| Need | Meaning |
| --- | --- |
| One source of truth | The claims, filters and user exist in one place |
| Access from anywhere | Any component can read what it needs without prop chains |
| Predictable updates | Changes happen in one well-defined way, so you can trace who changed what |
| Debuggability | You can see every change, in order, with before/after state |

React Context solves "access from anywhere" (see the useContext & Context API page). Redux adds predictable, traceable updates and tooling on top.

## 2. Core Ideas

Redux is a small library (a few KB) that holds application state **outside** the React tree in a single object called the **store**.

| Concept | What it is | C# / .NET analogy |
| --- | --- | --- |
| **Store** | One object holding the whole app state tree | A singleton service holding state |
| **State** | A plain, serialisable JS object: `{ auth, claimsUi, ... }` | An immutable record graph |
| **Action** | A plain object describing *what happened*: `{ type: 'claims/approved', payload: { id: 1002 } }` | A command/event message (MediatR request, domain event) |
| **Reducer** | A pure function `(state, action) => newState` | A pure `Apply(state, event)` method in event sourcing |
| **Dispatch** | `store.dispatch(action)`: the only way to trigger a change | `mediator.Send(command)` |
| **Subscribe** | `store.subscribe(listener)`: get notified after every change | Subscribing to an event |
| **Selector** | A function that reads a piece of state: `state => state.auth.user` | A LINQ projection over the state |

```ts
// An action
const action = { type: 'claimsUi/statusFilterChanged', payload: 'Pending' };

// A reducer
function claimsUiReducer(state = { status: 'All', page: 1 }, action: { type: string; payload?: any }) {
  switch (action.type) {
    case 'claimsUi/statusFilterChanged':
      return { ...state, status: action.payload, page: 1 };   // new object, never mutate
    default:
      return state;                                          // unknown action: return same state
  }
}

// A selector
const selectStatusFilter = (state: { claimsUi: { status: string } }) => state.claimsUi.status;
```

Naming convention: action types are written as **events** in the form `domain/eventName` (`claims/approved`, `auth/loggedOut`), not as setters (`SET_CLAIM_STATUS`).

## 3. The Three Principles

1. **Single source of truth.** The whole app state lives in one store. Easier to debug, persist, hydrate on the server and inspect.
2. **State is read-only.** The only way to change state is to dispatch an action. Views and callbacks never write to state directly, so every change is an explicit, loggable event.
3. **Changes are made with pure functions.** Reducers take the previous state and an action and return the next state. No API calls, no `Math.random()`, no `Date.now()`, no mutation of arguments. Same input gives the same output, which makes reducers trivial to test and enables time-travel debugging.

## 4. One-Way Data Flow

```mermaid
flowchart LR
    UI["UI (React components)"] -- "user clicks Approve" --> D["dispatch(action)"]
    D --> S["Store"]
    S -- "(state, action)" --> R["Reducers"]
    R -- "new state" --> S
    S -- "notify subscribers" --> SEL["Selectors (useSelector)"]
    SEL -- "changed data -> re-render" --> UI
```

Step by step when an officer approves claim 1002:

1. `ClaimDetails` calls `dispatch({ type: 'claims/approved', payload: { id: 1002, approvedAmount: 100000 } })`.
2. The store calls the root reducer with the current state and the action.
3. The claims reducer returns a new state where claim 1002 has `status: 'Approved'`.
4. The store saves the new state and notifies subscribers.
5. Every component that selected data re-runs its selector. `Sidebar` sees the pending count drop from 2 to 1 and re-renders; `Header` selected `auth.user`, which did not change, so it does not re-render.

Data always flows in one direction. There is no two-way binding and no component writing into another component's state.

## 5. A Tiny Redux Store by Hand

Redux's core is small enough to write yourself. This is a simplified `createStore` in plain TypeScript (no React) to demystify it.

```ts
// mini-redux.ts
type Reducer<S, A> = (state: S | undefined, action: A) => S;
type Listener = () => void;

export function createStore<S, A extends { type: string }>(reducer: Reducer<S, A>) {
  let state: S = reducer(undefined, { type: '@@INIT' } as A);  // let reducers set initial state
  let listeners: Listener[] = [];
  let isDispatching = false;

  function getState(): S {
    return state;
  }

  function dispatch(action: A): A {
    if (isDispatching) throw new Error('Reducers may not dispatch actions.');
    try {
      isDispatching = true;
      state = reducer(state, action);   // the ONLY place state changes
    } finally {
      isDispatching = false;
    }
    listeners.forEach((l) => l());      // notify after every change
    return action;
  }

  function subscribe(listener: Listener): () => void {
    listeners.push(listener);
    return () => { listeners = listeners.filter((l) => l !== listener); };  // unsubscribe
  }

  return { getState, dispatch, subscribe };
}
```

And `combineReducers`, which builds one root reducer from slice reducers:

```ts
export function combineReducers<M extends Record<string, Reducer<any, any>>>(reducers: M) {
  return (state: any = {}, action: { type: string }) => {
    const next: any = {};
    let changed = false;
    for (const key in reducers) {
      next[key] = reducers[key](state[key], action);   // each slice only sees its own part
      changed ||= next[key] !== state[key];
    }
    return changed ? next : state;                     // keep the same reference if nothing changed
  };
}
```

Using it:

```ts
type Action = { type: 'counter/incremented' } | { type: 'counter/reset' };

const counter = (state = 0, action: Action) => {
  switch (action.type) {
    case 'counter/incremented': return state + 1;
    case 'counter/reset': return 0;
    default: return state;
  }
};

const store = createStore(combineReducers({ counter }));
const unsubscribe = store.subscribe(() => console.log('state:', store.getState()));

store.dispatch({ type: 'counter/incremented' });
store.dispatch({ type: 'counter/incremented' });
store.dispatch({ type: 'counter/reset' });
unsubscribe();
```

```text
state: { counter: 1 }
state: { counter: 2 }
state: { counter: 0 }
```

What the real library adds: middleware (`applyMiddleware`, used for thunks and logging), enhancers (DevTools), `replaceReducer`, and a lot of dev checks. React-Redux adds `<Provider>`, `useSelector` (subscribe + compare + re-render) and `useDispatch`.

**Why the "same reference if nothing changed" rule matters:** React-Redux decides whether to re-render by comparing selector results with `===`. If reducers returned a new object for every action, every component would re-render on every dispatch.

## 6. Classic Redux vs Redux Toolkit

Classic Redux (2015 to about 2019) needed a lot of hand-written code. You will still see it in older codebases and interviews.

**Classic Redux: claims UI filters**

```ts
// actionTypes.ts
export const STATUS_FILTER_CHANGED = 'claimsUi/statusFilterChanged';
export const PAGE_CHANGED = 'claimsUi/pageChanged';

// actions.ts (action creators)
export const statusFilterChanged = (status: string) => ({ type: STATUS_FILTER_CHANGED, payload: status });
export const pageChanged = (page: number) => ({ type: PAGE_CHANGED, payload: page });

// reducer.ts
const initialState = { status: 'All', page: 1 };
export function claimsUiReducer(state = initialState, action: any) {
  switch (action.type) {
    case STATUS_FILTER_CHANGED:
      return { ...state, status: action.payload, page: 1 };
    case PAGE_CHANGED:
      return { ...state, page: action.payload };
    default:
      return state;
  }
}

// store.ts
import { createStore, combineReducers, applyMiddleware, compose } from 'redux';
import { thunk } from 'redux-thunk';
const rootReducer = combineReducers({ claimsUi: claimsUiReducer, auth: authReducer });
const composeEnhancers = (window as any).__REDUX_DEVTOOLS_EXTENSION_COMPOSE__ || compose;
export const store = createStore(rootReducer, composeEnhancers(applyMiddleware(thunk)));
```

**Classic React binding: `connect` (higher-order component)**

```tsx
import { connect } from 'react-redux';

function StatusFilter({ status, onChange }: { status: string; onChange: (s: string) => void }) {
  return (
    <select value={status} onChange={(e) => onChange(e.target.value)}>
      <option>All</option><option>Pending</option><option>Approved</option>
    </select>
  );
}

const mapStateToProps = (state: RootState) => ({ status: state.claimsUi.status });
const mapDispatchToProps = { onChange: statusFilterChanged };
export default connect(mapStateToProps, mapDispatchToProps)(StatusFilter);
```

**The same with Redux Toolkit** (details on the Redux Toolkit Basics page)

```ts
const claimsUiSlice = createSlice({
  name: 'claimsUi',
  initialState: { status: 'All', page: 1 },
  reducers: {
    statusFilterChanged(state, action: PayloadAction<string>) {
      state.status = action.payload;   // Immer turns this into an immutable update
      state.page = 1;
    },
    pageChanged(state, action: PayloadAction<number>) {
      state.page = action.payload;
    },
  },
});
export const { statusFilterChanged, pageChanged } = claimsUiSlice.actions;
```

| Concern | Classic Redux | Redux Toolkit (RTK 2.x) |
| --- | --- | --- |
| Action types | Hand-written string constants | Generated from slice name + reducer name |
| Action creators | Hand-written functions | Generated (`slice.actions`) |
| Reducers | `switch` statements, manual spreading | Object of case reducers, "mutating" syntax via Immer |
| Immutability bugs | Easy to mutate by accident | Immer + dev-mode mutation check |
| Store setup | `createStore` + `applyMiddleware` + compose DevTools by hand | `configureStore` does it all |
| Async | Add `redux-thunk` yourself | Thunk included; `createAsyncThunk` |
| Data fetching/caching | Write it all yourself | RTK Query built in |
| TypeScript | Lots of manual typing | Types inferred from slices |
| React binding | `connect(mapState, mapDispatch)` HOC | `useSelector` / `useDispatch` hooks |
| Status | `createStore` is marked deprecated (still works) | Official, recommended way to write Redux |

Redux Toolkit is **not** a different library: it is Redux with good defaults. The store, actions, reducers and one-way flow are exactly the same.

## 7. When You Need Redux (and When You Don't)

**Good fit**

- Lots of **client state** shared by many components far apart (user/session, filters, multi-step wizards, UI preferences, drafts).
- State that changes often and in complex ways, where you want a log of every change.
- Medium to large apps with several developers who benefit from a fixed pattern.
- You want strong DevTools: action history, diffing, time travel.
- You want server data caching (RTK Query) in the same tool as client state.

**Not needed**

- Small apps or mostly static pages.
- State used by one component or a small subtree: use `useState` / `useReducer`.
- Rarely-changing values like theme or locale: Context is enough.
- Server data only: TanStack Query or RTK Query alone handles it; you may not need slices at all.
- Form state: React Hook Form owns it.
- Data that belongs in the URL (filters you want shareable): search params.

A useful rule from the Redux docs: put data in Redux if other parts of the app care about it, if you need to restore it later, if it is cached, or if you want to debug its changes. Everything else can stay local. See the State Management Choices page for the full decision table.

## 8. Redux DevTools Overview

Install the **Redux DevTools** browser extension (Chrome, Edge, Firefox). `configureStore` connects to it automatically in development.

| Panel | What you see |
| --- | --- |
| Action list | Every dispatched action in order, with timestamps |
| Action | The action object (`type`, `payload`, `meta`) |
| State | The full state tree after the selected action |
| Diff | Exactly which fields changed (e.g. `claims.entities.1002.status: "Pending" -> "Approved"`) |
| Trace | The stack trace of the code that dispatched it (when enabled) |
| Slider / Jump | Time travel: replay the UI at any earlier state |
| Dispatch | Type an action and dispatch it by hand |

Typical debugging question it answers in seconds: "Why did the pending count go to zero?" Find the action that changed it, read the payload, check the trace. The Redux Advanced Patterns page has a deeper tour.

## 9. The Redux Style Guide (Key Recommendations)

The official Style Guide groups rules by priority. The essentials:

**Essential (follow always)**

- Do not mutate state outside Immer-powered reducers.
- Reducers must not have side effects (no API calls, timers, random values).
- Do not put non-serialisable values in state or actions (Promises, class instances, functions, `Date` objects; store ISO strings instead).
- Only one Redux store per app.

**Strongly recommended**

- Use Redux Toolkit for all Redux logic.
- Use Immer ("mutating" syntax in `createSlice`).
- Structure files as **feature folders** with single-file slices (`src/features/claims/claimsSlice.ts`).
- Put as much logic as possible in reducers, not in components.
- Reducers own the shape of their state.
- Name state slices by the data they hold (`claims`, `auth`), not by component.
- Model actions as **events**, not setters (`claimApproved`, not `setClaimStatus`).
- Use the React-Redux hooks API (`useSelector`, `useDispatch`) by default.
- Connect more components to the store, each reading small pieces of data.
- Keep state minimal and derive values with selectors (do not store `pendingCount`; compute it).
- Use RTK Query (or another caching library) for server data rather than hand-written fetching.

**Recommended**

- Write action types as `domain/eventName`.
- Use thunks for async logic.
- Use the listener middleware for reactive side effects.
- Move complex logic outside components (thunks, selectors).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Redux keeps app state in one external store; components read with selectors and change it only by dispatching actions.
- Reducers are pure `(state, action) => newState` functions; they never mutate and never do side effects.
- Unchanged parts of state keep the same reference; that is how React-Redux skips re-renders.
- Data flows one way: UI -> dispatch -> reducers -> store -> selectors -> UI.
- Redux Toolkit is the official way to write Redux; classic `createStore`, `switch` reducers and `connect` are legacy.
- Do not use Redux for everything: local, form, URL and server-cache state usually belong elsewhere.
- Redux DevTools gives an action log, state diffs and time travel.

**Cheat sheet**

```ts
// Concepts
const action = { type: 'claims/approved', payload: { id: 1002, approvedAmount: 100000 } };
const reducer = (state = initial, action) => /* pure */ newStateOrSameState;
store.dispatch(action);                    // the only way to change state
store.getState();                          // read current state
const unsub = store.subscribe(() => {});   // listen to changes
const selectUser = (s: RootState) => s.auth.user;   // selector

// Classic (legacy)
createStore(combineReducers({ a, b }), applyMiddleware(thunk));
connect(mapStateToProps, mapDispatchToProps)(Component);

// Modern (RTK)
const slice = createSlice({ name, initialState, reducers: { evt(state, a) { state.x = a.payload; } } });
const store = configureStore({ reducer: { claimsUi: slice.reducer } });
const value = useAppSelector(selectUser);
const dispatch = useAppDispatch();
```

**Checklist**

- [ ] Explain prop drilling and the "inconsistent copies" problem
- [ ] Name the three principles of Redux
- [ ] Draw the one-way data flow from click to re-render
- [ ] Write `createStore` with `getState`, `dispatch`, `subscribe` from memory
- [ ] Write a `switch` reducer that returns the same state for unknown actions
- [ ] Explain why reducers must be pure and must not mutate
- [ ] Compare classic Redux and Redux Toolkit in five points
- [ ] Give three cases where you would not use Redux
- [ ] Use Redux DevTools to find which action changed a value

**Interview questions (short answers)**

1. **What is Redux?** A predictable state container: one store holds the state, actions describe changes, pure reducers compute the next state.
2. **What are the three principles?** Single source of truth, state is read-only (change only via actions), changes are made with pure functions.
3. **What is an action?** A plain serialisable object with a `type` (and usually a `payload`) that describes something that happened.
4. **What is a reducer?** A pure function `(state, action) => newState` that must not mutate inputs or cause side effects.
5. **Why must reducers be pure?** Predictability, easy testing, time-travel debugging and reliable change detection by reference.
6. **What does `dispatch` do?** Sends an action to the store, which runs the root reducer, saves the result and notifies subscribers.
7. **What is a selector?** A function that reads or derives data from state, e.g. `state => state.auth.user`.
8. **What is `combineReducers`?** A helper that builds a root reducer where each key's reducer manages only its own slice of state.
9. **Why return the same state object for unknown actions?** So reference checks see "no change" and components do not re-render.
10. **What is Redux Toolkit?** The official toolset for Redux: `configureStore`, `createSlice`, Immer, thunks, RTK Query, good defaults.
11. **What was `connect`?** A higher-order component that mapped state and dispatch to props; replaced by `useSelector`/`useDispatch` hooks.
12. **Redux vs Context?** Context passes a value down the tree; Redux adds a structured update pattern, middleware, selective subscriptions and DevTools.
13. **When would you not use Redux?** Small apps, local component state, form state, URL state, or server data handled by a query library.
14. **What is middleware in Redux?** A function that wraps `dispatch` to intercept actions, used for async logic, logging and analytics.
15. **Can you put a `Date` or a Promise in Redux state?** You should not; state must be serialisable. Store ISO strings or numbers.
