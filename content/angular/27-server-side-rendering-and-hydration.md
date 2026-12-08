# Server-Side Rendering & Hydration

How Angular renders pages on the server and then hydrates them in the browser: CSR vs SSR vs prerendering, setting up `@angular/ssr`, full and incremental hydration, event replay, route-level render modes, browser-only code, transfer state, SEO tags, deployment, and when SSR is worth it for a Claims Portal.

## 1. CSR vs SSR vs SSG (Prerendering)

| | CSR (client-side rendering) | SSR (server-side rendering) | SSG / prerendering |
| --- | --- | --- | --- |
| HTML sent | Empty shell (`<app-root></app-root>`) | Fully rendered page per request | Fully rendered page built at build time |
| First content visible | After JS downloads and runs | Immediately | Immediately |
| Server needed | Static host only | Node.js (or edge) server | Static host only |
| Data freshness | Live | Live per request | As of the last build |
| SEO / link previews | Weaker (crawlers must run JS) | Strong | Strong |
| Server cost | None | CPU per request | None at runtime |
| Good for | Logged-in dashboards, internal tools | Public pages with changing data | Marketing, docs, help pages, blog |

**Angular vs React:** Angular's `@angular/ssr` plays the role that Next.js plays for React, but it is part of the framework rather than a separate meta-framework. React's `hydrateRoot` is the equivalent of Angular's hydration.

**Coming from C#:** SSR is like a Razor Page rendering HTML on the server, except the same Angular components then "take over" in the browser and become interactive.

## 2. Adding SSR

```bash
# New project with SSR
ng new claims-portal-ng --ssr

# Add to an existing project (the Claims Portal was created with --ssr=false)
ng add @angular/ssr
```

`ng add @angular/ssr` creates or updates (file names for v19+/v20; hedge, older versions differ):

| File | Purpose |
| --- | --- |
| `src/main.server.ts` | Bootstraps the app on the server |
| `src/app/app.config.server.ts` | Server providers merged with `appConfig` (`provideServerRendering`) |
| `src/app/app.routes.server.ts` | Render mode per route (v19+) |
| `src/server.ts` | Node/Express server that serves static files and renders pages |
| `angular.json` | `server`, `ssr.entry`, `outputMode` options |
| `app.config.ts` | Adds `provideClientHydration(withEventReplay())` |

```ts
// src/app/app.config.server.ts (v20 shape; hedge)
import { mergeApplicationConfig, ApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';

const serverConfig: ApplicationConfig = {
  providers: [provideServerRendering(withRoutes(serverRoutes))],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
```

```bash
ng serve                          # dev server renders on the server too (v17+)
ng build                          # outputs dist/claims-portal-ng/browser and /server
node dist/claims-portal-ng/server/server.mjs   # run the production server (default port 4000)
```

## 3. How Angular SSR Works

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Node server
  participant A as Claims API
  B->>S: GET /help/claim-process
  S->>A: HTTP calls made during render
  A-->>S: JSON
  S-->>B: Full HTML + serialized state + script tags
  Note over B: User sees content (fast LCP)
  B->>B: Download and run JS bundles
  B->>B: Hydrate: reuse existing DOM, attach listeners
  Note over B: Page is interactive
```

1. The server runs the same Angular app in Node, renders the requested route to an HTML string and waits for the app to become **stable** (pending HTTP requests and pending tasks done).
2. The HTML includes the rendered markup, inline critical CSS, and a JSON script with cached HTTP responses (transfer state).
3. The browser shows the HTML immediately.
4. The JS bundles load, Angular bootstraps and **hydrates**: it walks the existing DOM, matches it to the component tree and attaches event listeners, instead of destroying and re-creating the DOM.

**Without hydration** (the old pre-v16 behaviour) Angular threw away the server DOM and rendered again, which caused a visible flicker and wasted work.

## 4. Full Hydration

```ts
// src/app/app.config.ts
import { ApplicationConfig } from '@angular/core';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),   // withFetch recommended for SSR
    provideClientHydration(withEventReplay()),
  ],
};
```

**Hydration requirements**

- The DOM produced on the server must match what the client would render. Avoid direct DOM manipulation (`element.innerHTML = ...`, `appendChild`) that Angular does not know about.
- Valid HTML structure: browsers "fix" invalid nesting (a `<div>` inside a `<p>`, a `<tr>` without `<tbody>`), which then mismatches. Angular reports hydration errors such as NG0500 in the console.
- Skip a component that cannot hydrate with the `ngSkipHydration` attribute: `<app-legacy-widget ngSkipHydration />`. It renders fresh on the client instead. Treat it as a temporary workaround.

In dev mode, Angular logs a hydration summary and Angular DevTools can show which components were hydrated.

## 5. Event Replay

Between the HTML appearing and hydration finishing, a user may click a button. Without event replay that click is lost.

`withEventReplay()` (developer preview in v18, stable in v19; default in new projects) installs a tiny inline script that records events on the server-rendered DOM and replays them on the right handlers once hydration completes. It uses the same library (`jsaction`) that Google uses in Search.

## 6. Incremental Hydration with `@defer (hydrate ...)`

Full hydration still downloads and runs the JavaScript for the whole page. **Incremental hydration** (developer preview in v19, stable in v20; hedge) leaves parts of the server-rendered HTML "dehydrated" until a trigger fires. The content is visible immediately (it is real server HTML), but its code is loaded and hydrated later.

```ts
provideClientHydration(withIncrementalHydration())   // includes event replay
```

```html
<!-- Help page: FAQ is visible immediately, its JS loads only when scrolled to -->
<app-help-hero />

@defer (hydrate on viewport) {
  <app-faq-accordion [items]="faqs()" />
}

@defer (hydrate on interaction) {
  <app-contact-form />
}

@defer (hydrate never) {
  <app-static-footer />          <!-- never hydrated: pure HTML forever -->
}
```

| Hydrate trigger | Hydrates when |
| --- | --- |
| `hydrate on idle` | Browser is idle |
| `hydrate on viewport` | Block scrolls into view |
| `hydrate on interaction` / `on hover` | User interacts (the event is replayed) |
| `hydrate on immediate` / `on timer(2s)` | Right away / after a delay |
| `hydrate when cond()` | Condition becomes true (only checked from an already hydrated parent) |
| `hydrate never` | Never: stays static HTML |

- On the server the deferred block's **main content** is rendered (not the placeholder), unlike a normal `@defer`.
- On client-side navigation (not the first load), the block behaves like a normal `@defer` using its regular triggers.
- You can combine: `@defer (on viewport; hydrate on interaction)`.

## 7. Route-Level Render Modes

From v19 (developer preview, stable in v20; hedge) you choose per route whether it is server-rendered, prerendered or client-only.

```ts
// src/app/app.routes.server.ts
import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },                 // landing page: built once
  { path: 'help/**', renderMode: RenderMode.Prerender },          // static help pages
  { path: 'hospitals', renderMode: RenderMode.Server },           // public, data changes daily
  { path: 'login', renderMode: RenderMode.Client },               // no benefit from SSR
  { path: 'claims/**', renderMode: RenderMode.Client },           // behind login: plain CSR
  {
    path: 'hospitals/:id',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {                                  // which ids to prerender
      const ids = await inject(HospitalService).getIdsForPrerender();
      return ids.map((id) => ({ id: String(id) }));
    },
  },
  { path: '**', renderMode: RenderMode.Server },
];
```

| Mode | Rendered | Output |
| --- | --- | --- |
| `RenderMode.Prerender` | At build time | Static `.html` files |
| `RenderMode.Server` | Per request on the server | Dynamic HTML |
| `RenderMode.Client` | In the browser | App shell, like CSR |

Server routes can also set `headers` and `status` (for example a 404 for the `**` route). In `angular.json`, `"outputMode": "server"` builds a server; `"outputMode": "static"` builds only prerendered/client files for a static host.

## 8. Browser-Only APIs and `isPlatformBrowser`

On the server there is no `window`, `document` (only Angular's server DOM), `localStorage`, `navigator`, `matchMedia` or `IntersectionObserver`. Code that touches them during render will crash or behave wrongly.

**Option 1: lifecycle hooks that only run in the browser (preferred)**

```ts
import { Component, afterNextRender, signal } from '@angular/core';

@Component({ selector: 'app-recent-claims', template: `...` })
export class RecentClaimsComponent {
  recentIds = signal<number[]>([]);

  constructor() {
    afterNextRender(() => {
      // Browser only, after the first render
      const raw = localStorage.getItem('recentClaims');
      this.recentIds.set(raw ? JSON.parse(raw) : []);
    });
  }
}
```

**Option 2: check the platform**

```ts
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

@Injectable({ providedIn: 'root' })
export class TokenStorage {
  private isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  get(): string | null {
    return this.isBrowser ? sessionStorage.getItem('accessToken') : null;
  }
}
```

**Option 3: inject `DOCUMENT`** instead of using the global `document`; it works on both platforms for basic DOM reads.

**Other gotchas**

- Long-running timers or intervals (polling every 30 s) keep the server render from becoming stable. Start them in `afterNextRender`, or only in the browser.
- Auth: the server does not have the user's token in `sessionStorage`. Either render logged-in pages on the client (`RenderMode.Client`) or use cookie-based auth that the server can read. For the Claims Portal, client rendering for `claims/**` is simplest.
- `ngOnInit` and `constructor` run on both platforms; `afterNextRender`/`afterEveryRender` run only in the browser.

## 9. Transfer State and HTTP Caching During Hydration

If the server fetched `/api/hospitals` during render, the browser should not fetch it again on hydration. Angular does this automatically: `provideClientHydration()` enables **HTTP transfer cache**. `GET` and `HEAD` responses made during SSR are serialised into the page and reused by `HttpClient` on the client until the app becomes stable.

```ts
provideClientHydration(
  withHttpTransferCacheOptions({
    includePostRequests: false,                 // default
    includeRequestsWithAuthHeaders: false,      // default: don't cache authenticated responses in the HTML
    filter: (req) => !req.url.includes('/api/auth'),
  }),
)
```

**Manual `TransferState`** for data not fetched through `HttpClient`:

```ts
import { TransferState, makeStateKey } from '@angular/core';

const STATS_KEY = makeStateKey<{ total: number; pending: number }>('claimStats');

export class StatsService {
  private ts = inject(TransferState);
  private isServer = isPlatformServer(inject(PLATFORM_ID));

  async getStats() {
    const cached = this.ts.get(STATS_KEY, null);
    if (cached) return cached;                         // browser: reuse server value
    const stats = await computeStatsSomehow();          // e.g. { total: 605000, pending: 135000 }
    if (this.isServer) this.ts.set(STATS_KEY, stats);   // server: embed in page
    return stats;
  }
}
```

**Security note:** transfer state is visible in the page source. Never put secrets or another user's data in it. That is why authenticated requests are excluded by default.

## 10. SEO Meta with `Meta` and `Title`

SSR only helps SEO if the right tags are in the server HTML.

```ts
import { Component, inject, input, effect } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

@Component({ selector: 'app-hospital-page', template: `<h1>{{ hospital().name }}</h1>` })
export class HospitalPageComponent {
  hospital = input.required<Hospital>();              // from a resolver + withComponentInputBinding
  private title = inject(Title);
  private meta = inject(Meta);

  constructor() {
    effect(() => {
      const h = this.hospital();
      this.title.setTitle(`${h.name} | Network Hospitals | Claims Portal`);
      this.meta.updateTag({ name: 'description', content: `Cashless claim details for ${h.name}.` });
      this.meta.updateTag({ property: 'og:title', content: h.name });
    });
  }
}
```

- Static titles: use the route `title` property (`{ path: 'help', title: 'Help', ... }`) or a custom `TitleStrategy`.
- Add a canonical link with `DOCUMENT` (`link rel="canonical"`) for pages reachable by several URLs.
- Return a real 404 status for unknown routes via the server route `status: 404`.

## 11. Deploying SSR

| Target | How (hedge: check each platform's current Angular docs) |
| --- | --- |
| Node server / container | `node dist/claims-portal-ng/server/server.mjs`; put behind Nginx or a cloud load balancer; set `PORT` |
| Azure App Service / AWS / GCP | Deploy as a Node app or Docker image |
| Vercel / Netlify | Detect Angular SSR and use their adapters or functions; the server entry may need `AngularAppEngine` / `createRequestHandler` exports |
| Firebase App Hosting / Cloudflare | Supported via their Angular integrations / `AngularAppEngine` on edge runtimes |
| Static host only | Use `outputMode: "static"` with only `Prerender` and `Client` routes |

```ts
// src/server.ts (v20 shape, simplified; hedge)
import { AngularNodeAppEngine, createNodeRequestHandler, isMainModule, writeResponseToNodeResponse } from '@angular/ssr/node';
import express from 'express';

const app = express();
const angularApp = new AngularNodeAppEngine();

app.use(express.static(browserDistFolder, { maxAge: '1y', index: false }));
app.use((req, res, next) => {
  angularApp.handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

if (isMainModule(import.meta.url)) {
  app.listen(process.env['PORT'] || 4000);
}
export const reqHandler = createNodeRequestHandler(app);   // used by hosting adapters
```

**Operational notes:** the server makes API calls, so it needs network access to `environment.apiUrl` (an internal URL may differ from the browser one); add caching headers for static assets; monitor render time and memory; the v20 engine validates allowed hosts, so configure them (hedge: `allowedHosts` option, check your version).

## 12. Is SSR Worth It for a Claims Portal?

| Page | Audience | Recommendation |
| --- | --- | --- |
| Landing, "how to file a claim", FAQ | Public, search engines | **Prerender** |
| Network hospital directory | Public, changes occasionally | **Server** or prerender with periodic rebuilds |
| Login | Anyone | Client |
| Claims list, details, approve/reject | Logged-in officers | **Client** (CSR) |
| Reports dashboard | Logged-in | Client |

**Why mostly not for the logged-in part**

- No SEO value behind a login.
- Data is per-user and needs a token the server would have to handle securely (cookies, CSRF).
- Officers use the app all day on desktops: first-load time matters less than interaction speed.
- SSR adds a Node server to run, monitor and secure.

**Why yes for public pages:** fast first paint on phones, search visibility, and link previews in WhatsApp/Teams. Hybrid rendering (section 7) lets one Angular app do both.

## 13. Practice

**1. A component calls `window.scrollTo(0, 0)` in `ngOnInit` and SSR crashes. Fix it.**

```ts
constructor() {
  afterNextRender(() => window.scrollTo(0, 0));
}
```

**2. Make `/help/**` prerendered and `/claims/**` client-only.**

```ts
export const serverRoutes: ServerRoute[] = [
  { path: 'help/**', renderMode: RenderMode.Prerender },
  { path: 'claims/**', renderMode: RenderMode.Client },
  { path: '**', renderMode: RenderMode.Server },
];
```

**3. The hospital list is fetched twice (server and client). What is missing?** `provideClientHydration()` in `app.config.ts`, which enables the HTTP transfer cache. Also check the request has no auth header (excluded by default).

**4. Make a below-the-fold FAQ hydrate only when visible.**

```html
@defer (hydrate on viewport) { <app-faq-accordion [items]="faqs()" /> }
```

With `provideClientHydration(withIncrementalHydration())`.

**5. Set a page title and description for `/hospitals`.**

```ts
{ path: 'hospitals', title: 'Network Hospitals | Claims Portal', loadComponent: () => import('./hospitals.component').then(m => m.HospitalsComponent) }
// in the component: inject(Meta).updateTag({ name: 'description', content: 'Cashless network hospitals' });
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- CSR sends an empty shell; SSR renders per request; prerendering renders at build time.
- `ng add @angular/ssr` adds server bootstrap, server config, server routes and an Express server.
- Hydration reuses server DOM instead of re-rendering; enable with `provideClientHydration()`.
- `withEventReplay()` replays clicks made before hydration finishes.
- Incremental hydration uses `@defer (hydrate on ...)` with `withIncrementalHydration()` (v19+ preview, stable v20).
- `app.routes.server.ts` sets `RenderMode.Prerender`, `Server` or `Client` per route.
- Browser APIs belong in `afterNextRender` or behind `isPlatformBrowser`.
- HTTP transfer cache avoids double-fetching; authenticated requests are excluded by default.
- Set titles and meta tags so they appear in the server HTML.
- For a login-only claims workflow, CSR is usually right; prerender the public pages.

**Cheat sheet**

```ts
// ng add @angular/ssr   |   ng new app --ssr
provideClientHydration(withEventReplay());                 // full hydration + replay
provideClientHydration(withIncrementalHydration());        // + @defer (hydrate on viewport)
provideHttpClient(withFetch());
provideServerRendering(withRoutes(serverRoutes));          // app.config.server.ts (v20)
export const serverRoutes: ServerRoute[] = [
  { path: 'help/**', renderMode: RenderMode.Prerender },
  { path: 'claims/**', renderMode: RenderMode.Client },
  { path: '**', renderMode: RenderMode.Server },
];
afterNextRender(() => localStorage.getItem('x'));          // browser only
const isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
const KEY = makeStateKey<T>('k'); inject(TransferState).get(KEY, null);
inject(Title).setTitle('...'); inject(Meta).updateTag({ name: 'description', content: '...' });
// <app-widget ngSkipHydration />   @defer (hydrate never) { ... }
```

**Checklist**

- [ ] Explain CSR, SSR and prerendering and pick one per Claims Portal page
- [ ] Add SSR with `ng add @angular/ssr` and run the server build
- [ ] Enable hydration with event replay
- [ ] Configure server routes with render modes
- [ ] Move `localStorage`/`window` code into `afterNextRender`
- [ ] Verify no duplicate API calls thanks to the transfer cache
- [ ] Set route titles and meta description tags
- [ ] Try incremental hydration on a below-the-fold block
- [ ] Fix a hydration mismatch caused by invalid HTML nesting

**Interview questions (short answers)**

1. **What is hydration?** Reusing server-rendered DOM on the client by attaching Angular's component tree and listeners instead of re-rendering.
2. **SSR vs prerendering?** SSR renders on each request; prerendering renders at build time into static files.
3. **How do you add SSR to an existing app?** `ng add @angular/ssr`.
4. **What does event replay solve?** Clicks before hydration completes are recorded and replayed instead of lost.
5. **What is incremental hydration?** Hydrating `@defer` blocks only when a trigger fires, while their HTML is shown immediately.
6. **What does `hydrate never` do?** Keeps the block as static server HTML; its code never loads.
7. **How do you set render mode per route?** `ServerRoute[]` in `app.routes.server.ts` with `RenderMode.Server`, `Client` or `Prerender`.
8. **How do you run browser-only code?** In `afterNextRender`/`afterEveryRender`, or guarded by `isPlatformBrowser(PLATFORM_ID)`.
9. **Why does the server render hang?** Pending timers, intervals or never-completing observables keep the app from becoming stable.
10. **What is the HTTP transfer cache?** Server `GET` responses embedded in the HTML and reused by `HttpClient` during hydration.
11. **Why are authenticated requests excluded from transfer cache?** The data would be embedded in HTML that could be cached or shared.
12. **What causes hydration mismatch errors?** Direct DOM manipulation, invalid HTML nesting, or different output on server vs client.
13. **What is `ngSkipHydration`?** An attribute that makes a component render fresh on the client instead of hydrating.
14. **Does SSR help SEO?** Yes, crawlers and link previews get full HTML with titles and meta tags.
15. **Should a logged-in claims workflow use SSR?** Usually not; it adds complexity with no SEO benefit. Use CSR there and SSR/prerendering for public pages.
