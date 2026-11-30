# Server-Side Rendering & Next.js

Where and when React renders: client-side rendering, SSR, SSG, ISR and streaming, React Server Components and Server Actions, the Next.js App Router, data fetching and caching, calling the .NET Claims API from the server, deployment, and when a Next.js app beats a Vite SPA for something like the Claims Portal.

## 1. Rendering Strategies

Everything earlier in this section builds a **single-page application (SPA)**: the server sends an almost-empty `index.html` plus a JavaScript bundle, and React builds the page in the browser. Other strategies move rendering to the server or to build time.

| Strategy | When HTML is produced | Data freshness | First paint | SEO | Typical use |
| --- | --- | --- | --- | --- | --- |
| **CSR** (client-side rendering) | In the browser, after JS loads | Live (fetched by the client) | Slow on weak devices; blank until JS runs | Weak (crawlers may or may not run JS) | Dashboards behind login, internal tools |
| **SSR** (server-side rendering) | On the server, per request | Live per request | Fast HTML, then hydration | Strong | Personalised or frequently changing public pages |
| **SSG** (static site generation) | At build time | As old as the last build | Fastest (CDN) | Strong | Docs, marketing, blogs |
| **ISR** (incremental static regeneration) | At build, then regenerated in the background after N seconds or on demand | Near-live | Fastest (CDN) | Strong | Product catalogues, hospital directory |
| **Streaming SSR** | On the server, sent in chunks as data resolves | Live | Shell immediately, slow parts later | Strong | Pages with mixed fast/slow data |

**CSR flow (Vite SPA)**

```mermaid
sequenceDiagram
    participant B as Browser
    participant CDN as Static host
    participant API as .NET Claims API
    B->>CDN: GET /claims
    CDN-->>B: index.html (empty <div id="root">)
    B->>CDN: GET /assets/index-abc123.js
    B->>B: React renders shell + spinner
    B->>API: GET /api/claims
    API-->>B: JSON
    B->>B: React renders the table
```

**SSR / streaming flow (Next.js)**

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js server
    participant API as .NET Claims API
    B->>N: GET /claims
    N->>API: GET /api/claims (server to server)
    N-->>B: HTML shell + loading fallback (streamed)
    API-->>N: JSON
    N-->>B: Rest of HTML (table) streamed in
    B->>B: Hydrate client components only
```

**Hydration** is React attaching event handlers and state to server-rendered HTML so it becomes interactive. Until hydration finishes, buttons render but do nothing. **Hydration mismatch** errors happen when server and client render different output (for example `new Date()` or `Math.random()` in render, or reading `localStorage` during render).

**C# comparison:** CSR is like a Blazor WebAssembly app; SSR is like Razor Pages/MVC; streaming SSR resembles Blazor's streaming rendering in .NET 8+; React Server Components are closest to Razor components that render on the server and ship no interactivity unless you opt in.

## 2. SEO and Performance Trade-offs

| Concern | CSR (Vite SPA) | SSR/SSG (Next.js) |
| --- | --- | --- |
| Time to first meaningful content | After JS download + parse + API call | HTML arrives with content |
| JS shipped | Whole app (split by route) | Only client components' JS |
| SEO, link previews (Open Graph) | Needs workarounds | Works out of the box |
| Server cost | Static hosting only, cheap | Needs a Node (or edge) runtime for SSR |
| Complexity | Low: one runtime (browser) | Higher: two environments, caching, hydration |
| Auth-only pages | Fine | SSR adds little SEO value behind login |

**Core Web Vitals** (see Building & Deploying for monitoring): LCP (largest contentful paint), INP (interaction to next paint), CLS (layout shift). SSR usually improves LCP; INP depends on how much JS runs on the client in either model.

For the Claims Portal, almost every page sits behind login, so SEO is irrelevant. SSR would still help first load on slow devices and keep API tokens off the browser, but a SPA is a perfectly sound choice.

## 3. React Server Components

**React Server Components (RSC)** run only on the server (at request time or build time). Their code is never sent to the browser; only their rendered output is (as a serialised RSC payload). In the Next.js App Router, **every component is a Server Component by default**.

```tsx
// app/claims/page.tsx: a Server Component (default)
import { getClaims } from '@/lib/claims-api';
import { ClaimsTable } from './ClaimsTable';

export default async function ClaimsPage() {
  const result = await getClaims({ page: 1, pageSize: 20 });   // await directly in the component
  return (
    <main>
      <h1>Claims</h1>
      <ClaimsTable claims={result.items} />
    </main>
  );
}
```

**Client Components** opt in with the `'use client'` directive at the top of the file. That file and everything it imports become part of the client bundle.

```tsx
// app/claims/[id]/ApproveButton.tsx
'use client';

import { useState } from 'react';

export function ApproveButton({ claimId }: { claimId: number }) {
  const [open, setOpen] = useState(false);
  return <button onClick={() => setOpen(true)}>Approve claim {claimId}</button>;
}
```

| | Server Component | Client Component (`'use client'`) |
| --- | --- | --- |
| Runs on | Server only | Server (for initial HTML) **and** browser |
| `async` component / `await` data | Yes | No (use `use()`, RTK Query or TanStack Query) |
| Access DB, secrets, file system | Yes | No |
| `useState`, `useEffect`, `useReducer`, context consumers | No | Yes |
| Event handlers (`onClick`) | No | Yes |
| Browser APIs (`window`, `localStorage`) | No | Yes (inside effects/handlers) |
| Adds JS to the bundle | No | Yes |

**Rules to remember**

- `'use client'` marks a **boundary**, not a single component: everything imported below it is client code.
- A Server Component can render a Client Component and pass **serialisable** props (strings, numbers, plain objects, arrays, Dates, Promises), not functions or class instances.
- A Client Component cannot import a Server Component, but it can receive one as `children` or another prop.
- Push `'use client'` to the leaves (buttons, forms, filters) to keep the bundle small.
- Redux and RTK Query are client-side state; the `<Provider>` must live in a Client Component (see section 7).
- Mark server-only modules with `import 'server-only'` so they fail to build if imported from the client.

## 4. Server Actions

A **Server Action** is an async function marked with `'use server'` that runs on the server but can be called from a form or a Client Component. React/Next.js handles the POST request for you. It pairs with the React 19 form features from React 19 Features (`useActionState`, `useFormStatus`, `useOptimistic`).

```ts
// app/claims/[id]/actions.ts
'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { apiFetch } from '@/lib/api';

const approveSchema = z.object({
  claimId: z.coerce.number().int().positive(),
  approvedAmount: z.coerce.number().positive(),
});

export type ApproveState = { error?: string; ok?: boolean };

export async function approveClaim(_prev: ApproveState, formData: FormData): Promise<ApproveState> {
  const parsed = approveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'Enter a valid amount' };

  const res = await apiFetch(`/api/claims/${parsed.data.claimId}/approve`, {
    method: 'POST',
    body: JSON.stringify({ approvedAmount: parsed.data.approvedAmount }),
  });
  if (!res.ok) {
    const problem = await res.json();          // ProblemDetails from the .NET API
    return { error: problem.detail ?? problem.title };
  }

  revalidatePath(`/claims/${parsed.data.claimId}`);   // refresh cached data for this page
  revalidatePath('/claims');
  return { ok: true };
}
```

```tsx
// app/claims/[id]/ApproveForm.tsx
'use client';

import { useActionState } from 'react';
import { approveClaim, type ApproveState } from './actions';

export function ApproveForm({ claimId, amount }: { claimId: number; amount: number }) {
  const [state, formAction, pending] = useActionState<ApproveState, FormData>(approveClaim, {});
  return (
    <form action={formAction}>
      <input type="hidden" name="claimId" value={claimId} />
      <label htmlFor="approvedAmount">Approved amount</label>
      <input id="approvedAmount" name="approvedAmount" type="number" defaultValue={amount} />
      <button disabled={pending}>{pending ? 'Approving...' : 'Approve'}</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
```

**Security:** a Server Action is a public HTTP endpoint. Always validate input (Zod) and check authentication/authorisation inside it, exactly as you would in a .NET controller. The .NET API still enforces its own `[Authorize(Roles = "ClaimsOfficer")]`.

## 5. Next.js App Router Basics

```bash
npx create-next-app@latest claims-portal-next --ts --tailwind --eslint --app --src-dir
npm run dev     # http://localhost:3000
```

**File-based routing:** folders under `app/` define URL segments; special files define what renders.

```text
src/app/
├── layout.tsx              # root layout (<html>, <body>), required
├── page.tsx                # "/"  (dashboard)
├── loading.tsx             # Suspense fallback for this segment
├── error.tsx               # error boundary for this segment ('use client')
├── not-found.tsx           # 404 UI
├── login/
│   └── page.tsx            # "/login"
├── (portal)/               # route group: shares a layout, not part of URL
│   ├── layout.tsx          # sidebar + header for signed-in pages
│   └── claims/
│       ├── page.tsx        # "/claims"
│       ├── new/page.tsx    # "/claims/new"
│       └── [id]/
│           ├── page.tsx    # "/claims/1002"
│           └── loading.tsx
└── api/
    └── health/route.ts     # route handler: GET /api/health
```

| File | Purpose | React Router equivalent |
| --- | --- | --- |
| `page.tsx` | The UI for a route; makes the route public | Route `element` |
| `layout.tsx` | Wraps child routes, persists across navigation | Layout route with `<Outlet/>` |
| `loading.tsx` | Automatic `<Suspense>` fallback | `HydrateFallback` / pending UI |
| `error.tsx` | Error boundary (must be a Client Component) | `errorElement` |
| `not-found.tsx` | UI for `notFound()` calls | Catch-all `*` route |
| `route.ts` | HTTP handler (`GET`, `POST`, ...) | None (a backend endpoint) |
| `[id]` folder | Dynamic segment | `:id` |
| `(group)` folder | Organise without affecting URL | Pathless layout route |

**Layout**

```tsx
// src/app/(portal)/layout.tsx
import Link from 'next/link';

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <nav aria-label="Main" className="w-56 border-r p-4">
        <Link href="/">Dashboard</Link>
        <Link href="/claims">Claims</Link>
        <Link href="/claims/new">New claim</Link>
      </nav>
      <main className="flex-1 p-6">{children}</main>
    </div>
  );
}
```

**Dynamic route with params.** In Next.js 15+, `params` and `searchParams` are **Promises** that you `await` (earlier versions passed plain objects).

```tsx
// src/app/(portal)/claims/[id]/page.tsx
import { notFound } from 'next/navigation';
import { getClaim } from '@/lib/claims-api';
import { ApproveForm } from './ApproveForm';

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const claim = await getClaim(Number(id));
  if (!claim) notFound();

  return (
    <article>
      <h1>Claim {claim.claimId}</h1>
      <p>{claim.patientName} at {claim.hospitalName}</p>
      {claim.status === 'Pending' && <ApproveForm claimId={claim.claimId} amount={claim.amount} />}
    </article>
  );
}
```

**Error file**

```tsx
// src/app/(portal)/claims/error.tsx
'use client';

export default function ClaimsError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert">
      <p>Could not load claims: {error.message}</p>
      <button onClick={reset}>Try again</button>
    </div>
  );
}
```

**Route handler** (a small backend-for-frontend endpoint):

```ts
// src/app/api/health/route.ts
export async function GET() {
  return Response.json({ status: 'ok', time: new Date().toISOString() });
}
```

**Metadata API** (replaces `react-helmet`; React 19's `<title>` tags also work):

```tsx
// static
export const metadata = { title: 'Claims | Claims Portal', description: 'Search and review claims' };

// dynamic
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: `Claim ${id} | Claims Portal` };
}
```

**Navigation:** `<Link href>` for links, `useRouter()` / `usePathname()` / `useSearchParams()` from `next/navigation` in Client Components, `redirect()` and `notFound()` in Server Components and actions.

## 6. Data Fetching and Caching

In the App Router you fetch in Server Components with `fetch` (or any library, ORM or SDK). Next.js layers caching on top.

```ts
// src/lib/claims-api.ts
import 'server-only';
import type { Claim, PagedResult } from '@/features/claims/types';

const API = process.env.CLAIMS_API_URL!;   // server-only env var, no NEXT_PUBLIC_ prefix

export async function getClaims(q: { page: number; pageSize: number; status?: string }) {
  const qs = new URLSearchParams({ page: String(q.page), pageSize: String(q.pageSize), ...(q.status && { status: q.status }) });
  const res = await apiFetch(`/api/claims?${qs}`, { next: { revalidate: 30, tags: ['claims'] } });
  if (!res.ok) throw new Error(`Claims API returned ${res.status}`);
  return (await res.json()) as PagedResult<Claim>;
}

export async function getClaim(id: number): Promise<Claim | null> {
  const res = await apiFetch(`/api/claims/${id}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Claims API returned ${res.status}`);
  return res.json();
}
```

| Option | Meaning |
| --- | --- |
| `cache: 'no-store'` | Always fetch fresh (dynamic rendering) |
| `cache: 'force-cache'` | Cache indefinitely until revalidated |
| `next: { revalidate: 30 }` | Time-based ISR: refresh at most every 30 s |
| `next: { tags: ['claims'] }` + `revalidateTag('claims')` | On-demand invalidation (like RTK Query tags, on the server) |
| `revalidatePath('/claims')` | Invalidate a route's cached output |
| `export const dynamic = 'force-dynamic'` | Opt a route out of static rendering |

**Caching defaults have changed between versions, so check the docs for your version.** Next.js 14 cached `fetch` by default; Next.js 15 changed `fetch` and GET route handlers to **not** cache by default. Newer releases add an explicit opt-in model (`'use cache'` directive, `cacheLife`, `cacheTag`, "Cache Components"/`dynamicIO` flags) that has been moving from experimental to stable around Next.js 16. The concepts stay the same: decide per data source whether it is static, time-revalidated or always fresh, and invalidate by tag or path after mutations.

**Parallel fetching and streaming.** Start independent requests together, and wrap slow parts in `<Suspense>` so the rest streams first:

```tsx
export default async function DashboardPage() {
  const hospitalsPromise = getHospitals();            // start, don't await yet
  return (
    <>
      <h1>Dashboard</h1>
      <Suspense fallback={<StatsSkeleton />}>
        <ClaimStats />                                  {/* async server component, awaits its own data */}
      </Suspense>
      <Suspense fallback={<p>Loading hospitals...</p>}>
        <HospitalList hospitalsPromise={hospitalsPromise} />   {/* client component can use(promise) */}
      </Suspense>
    </>
  );
}
```

**Still need client-side fetching?** For highly interactive screens (filters, polling, optimistic updates) use RTK Query or TanStack Query in Client Components, optionally seeded with server-fetched data.

## 7. Calling the .NET Claims API and Auth Considerations

**Server-to-server calls.** Server Components and Server Actions call `https://claims-api.internal/...` directly. The browser never sees the API URL or the token, and CORS does not apply (CORS is a browser rule).

```ts
// src/lib/api.ts
import 'server-only';
import { cookies } from 'next/headers';

export async function apiFetch(path: string, init: RequestInit & { next?: NextFetchRequestConfig } = {}) {
  const token = (await cookies()).get('access_token')?.value;   // cookies() is async in Next 15+
  return fetch(`${process.env.CLAIMS_API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...init.headers,
    },
  });
}
```

**Auth patterns**

| Approach | How | Notes |
| --- | --- | --- |
| Token in `httpOnly` cookie (BFF) | Login Server Action calls `POST /api/auth/login`, stores `accessToken`/`refreshToken` in `httpOnly`, `Secure`, `SameSite=Lax` cookies | Tokens never reachable by JS (XSS-safe); Next.js server forwards them as Bearer |
| Auth library | Auth.js (NextAuth), Clerk, or Microsoft Entra ID via MSAL/OIDC | Handles refresh, sessions, providers |
| Middleware gate | `middleware.ts` (renamed `proxy.ts` in newer Next.js versions) redirects to `/login` when no session cookie | Fast check only; still verify in pages/actions and in the .NET API |

```ts
// src/middleware.ts (or proxy.ts, depending on version)
import { NextResponse, type NextRequest } from 'next/server';

export function middleware(req: NextRequest) {
  if (!req.cookies.has('access_token')) {
    return NextResponse.redirect(new URL(`/login?returnUrl=${req.nextUrl.pathname}`, req.url));
  }
}
export const config = { matcher: ['/claims/:path*', '/'] };
```

- Do authorisation checks close to the data (in the page, action or API), not only in middleware.
- Role-based UI (show Approve only to `ClaimsOfficer`/`Admin`) is a convenience; the .NET API is the real gate.
- Using Redux in Next.js: create the store **per request** in a Client Component provider (`useRef(makeStore())`), never as a module-level singleton on the server, or one user's state can leak into another's render.

## 8. Deploying Next.js

**Vercel** (made by the Next.js team) supports every feature with zero config: push to GitHub, import the repo, set env vars (`CLAIMS_API_URL`), and each PR gets a preview URL. Server Components and actions run as serverless/edge functions; static output goes to the CDN.

**Other options**

| Target | How |
| --- | --- |
| Docker / any Node host | `output: 'standalone'` in `next.config.ts`, then `node .next/standalone/server.js` |
| Azure | Azure App Service or Container Apps with the standalone build; Azure Static Web Apps has hybrid Next.js support (check current limits) |
| Static export | `output: 'export'`: no SSR, Server Actions or route handlers; effectively an SPA |
| Netlify, AWS (Amplify, OpenNext), Cloudflare | Adapters; feature support varies |

```ts
// next.config.ts
import type { NextConfig } from 'next';
const nextConfig: NextConfig = { output: 'standalone' };
export default nextConfig;
```

Remember that the Next.js server must reach the .NET API: same VNet or a public HTTPS URL, and the API should accept calls from the Next.js server (no CORS needed for server-to-server, but you still need auth).

## 9. Next.js vs Vite SPA

| Question | Vite SPA (this section) | Next.js App Router |
| --- | --- | --- |
| Public pages needing SEO? | Poor fit | Strong fit |
| App entirely behind login? | Strong fit | Works, more complexity |
| Hosting | Any static host, CDN, ASP.NET `wwwroot` | Node/serverless runtime (or static export) |
| Backend | Separate .NET API | Separate .NET API, plus optional BFF in Next.js |
| Mental model | One environment (browser) | Two (server + client), caching layers |
| Redux/RTK Query | Natural fit | Works in client components; often less needed |
| Team skills | React only | React + Next.js conventions + server concerns |
| Build/deploy | `vite build` → `dist/` | `next build` → server + static output |

**Rule of thumb:** an internal line-of-business app with a .NET backend (like the Claims Portal) is well served by a Vite SPA. Choose Next.js when you need SEO, fast first loads for public users, a backend-for-frontend to hide tokens, or want to fetch data on the server close to the API.

**The Claims Portal in Next.js would look like:**

- `/` dashboard: Server Component fetching stats, streaming the charts in `<Suspense>`.
- `/claims`: Server Component reads `searchParams` (status, page, sortBy) and renders the table server-side; a small Client Component holds the filter controls and updates the URL with `router.push`.
- `/claims/[id]`: Server Component for details; `ApproveForm` / `RejectForm` Client Components calling Server Actions with `useActionState`; `revalidateTag('claims')` after mutations.
- `/claims/new`: Client Component with React Hook Form + Zod for instant validation, submitting through a Server Action that revalidates with the same Zod schema.
- Login: Server Action that calls `/api/auth/login` and sets `httpOnly` cookies; middleware/proxy protects portal routes.
- Redux is optional: server data comes from Server Components; small UI state uses `useState`/Zustand.

**Alternatives (hedged; both are evolving quickly):**

- **React Router framework mode** (the successor to Remix): the same React Router 7 you used in React Router, plus Vite-based SSR, loaders/actions running on the server, and file or config routes. A natural upgrade path from the SPA in this section.
- **TanStack Start**: a full-stack framework built on TanStack Router with type-safe routing, server functions and SSR/streaming.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- CSR renders in the browser; SSR per request on the server; SSG at build; ISR rebuilds static pages in the background; streaming sends HTML in chunks.
- Hydration makes server HTML interactive; mismatches come from non-deterministic render output.
- In the App Router, components are Server Components by default; `'use client'` creates a client boundary.
- Server Components can `await` data and use secrets but cannot use state, effects or event handlers.
- Server Actions (`'use server'`) are public endpoints: validate and authorise inside them.
- `page`, `layout`, `loading`, `error`, `not-found` and `route` files define routing behaviour.
- Next.js caching defaults changed between 14, 15 and 16; be explicit with `cache`, `revalidate` and tags.
- Server-to-server calls to the .NET API avoid CORS and keep tokens out of the browser.
- A Vite SPA is the simpler choice for login-only internal apps; Next.js wins for SEO and server-first data.

**Cheat sheet**

```tsx
// Server Component with data
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const claim = await fetch(`${process.env.CLAIMS_API_URL}/api/claims/${id}`, { cache: 'no-store' }).then(r => r.json());
  return <ClaimView claim={claim} />;
}

// Client Component
'use client';
export function Filters() { const router = useRouter(); /* useState, onClick ... */ }

// Server Action
'use server';
export async function approveClaim(prev: State, fd: FormData) { /* validate, call API */ revalidateTag('claims'); return { ok: true }; }

// Caching
fetch(url, { next: { revalidate: 60, tags: ['claims'] } });
export const metadata = { title: 'Claims' };
```

**Checklist**

- [ ] Explain CSR, SSR, SSG, ISR and streaming with one use case each
- [ ] Explain hydration and a cause of hydration mismatch
- [ ] List what Server Components can and cannot do
- [ ] Place `'use client'` at the leaves and pass serialisable props
- [ ] Write a Server Action with Zod validation and `revalidatePath`
- [ ] Sketch an App Router folder with layout, page, loading and error files
- [ ] Describe how Next.js calls the .NET API and keeps tokens in `httpOnly` cookies
- [ ] Justify Vite SPA vs Next.js for a given project

**Interview questions (short answers)**

1. **CSR vs SSR?** CSR builds HTML in the browser after JS loads; SSR sends ready HTML from the server per request, then hydrates.
2. **What is hydration?** React attaching event handlers and state to server-rendered HTML to make it interactive.
3. **SSG vs ISR?** SSG builds pages once at build time; ISR regenerates static pages after a revalidate interval or on demand.
4. **What are React Server Components?** Components that run only on the server, can await data and use secrets, and send no JS to the client.
5. **What does `'use client'` do?** Marks a module (and its imports) as client code, creating a boundary where interactivity is allowed.
6. **Can a Client Component render a Server Component?** Not by importing it, but it can receive one as `children` or a prop.
7. **What is a Server Action?** An async function marked `'use server'` that the client can call (often via a form), running on the server.
8. **Why must Server Actions validate input?** They are public HTTP endpoints anyone can call.
9. **What does `loading.tsx` do?** Provides an automatic Suspense fallback for that route segment.
10. **How do you invalidate cached data after a mutation?** `revalidatePath` or `revalidateTag` in a Server Action or route handler.
11. **What is streaming SSR?** Sending the HTML shell immediately and streaming slower Suspense sections as their data resolves.
12. **Why use Redux carefully in Next.js?** Server modules are shared across requests; create the store per request in a client provider.
13. **When would you pick Next.js over a Vite SPA?** Public pages needing SEO or fast first load, server-side data access, or a BFF to hide tokens.
14. **Does CORS apply to Server Component fetches?** No; CORS is enforced by browsers, and these calls are server to server.
15. **Alternatives to Next.js for SSR React?** React Router framework mode (ex-Remix) and TanStack Start.
