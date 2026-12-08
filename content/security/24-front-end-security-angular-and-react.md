# Front-End Security (Angular & React)

How to think about security in the React and Angular Claims Portals: the browser is untrusted territory, framework escaping and its escape hatches, token storage and the BFF pattern, CSP for single-page apps, third-party scripts and SRI, npm risks, leaked config, route guards, clickjacking, `postMessage`, `localStorage` and open redirects in login flows.

The framework-specific pages "Security in Angular" (Angular section), "Authentication & Authorization" and "Accessibility & Best Practices" (React section, which has the React security practices) and "Security in JavaScript" go deeper into each framework; this page ties them to the Claims platform. Only test apps you own or are authorised to test.

## 1. The Front End Is Untrusted

Everything you ship to the browser is **public and modifiable**: JavaScript bundles, source maps, environment config, route definitions, hidden buttons, feature flags and client-side validation.

```mermaid
graph LR
    U["User's browser (untrusted)"] -->|"HTTPS + token"| API["Claims API (trust boundary)"]
    API --> DB[("TechNotesDb")]
    A["Attacker with DevTools / curl"] -->|"same requests, any values"| API
```

Consequences:

| Front-end feature | Is it a security control? | Real control |
| --- | --- | --- |
| Hiding the Approve button for Viewers | No (UX) | `[Authorize(Policy = "CanApproveClaims")]` on the API |
| Route guard on `/admin` | No (UX) | API authorization on every admin endpoint |
| Zod / reactive form validation | No (UX) | Server-side validation |
| Minified/obfuscated code | No | Nothing secret in the bundle |
| API keys in `environment.ts` | No, they are public | Keys stay on the server; the BFF calls third parties |

The front end's real security job is to **not make things worse**: avoid XSS, store tokens sensibly, set a good CSP, not leak data, and not create open redirects.

## 2. XSS-Safe Rendering and the Escape Hatches

Both frameworks escape interpolated values by default. Problems start when you opt out. See "Cross-Site Scripting (XSS)" for the full theory.

**React**

```tsx
// SAFE: JSX escapes text; <script>alert(1)</script> renders as text
<td>{claim.description}</td>

// VULNERABLE: raw HTML from the API (hospital notes are user-entered)
<div dangerouslySetInnerHTML={{ __html: claim.hospitalNotes }} />

// FIXED: sanitize with a maintained library, and only if you really need HTML
import DOMPurify from 'dompurify';
<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(claim.hospitalNotes) }} />
```

Other React escape hatches:

```tsx
// VULNERABLE: javascript: URLs in href (user-controlled website field)
<a href={hospital.website}>Website</a>

// FIXED: allow only http(s)
const safeUrl = (u: string) => {
  try { return ['https:', 'http:'].includes(new URL(u).protocol) ? u : '#'; }
  catch { return '#'; }
};
<a href={safeUrl(hospital.website)} rel="noopener noreferrer" target="_blank">Website</a>

// VULNERABLE: bypassing React entirely
ref.current!.innerHTML = claim.description;
```

Recent React versions warn about or block `javascript:` URLs; do not rely on that, validate anyway.

**Angular**

```ts
// SAFE: {{ }} interpolation escapes; [innerHTML] is sanitized automatically
template: `<td>{{ claim.description }}</td>
           <div [innerHTML]="claim.hospitalNotes"></div>`

// VULNERABLE: bypassing the sanitizer on untrusted data
this.notes = this.sanitizer.bypassSecurityTrustHtml(claim.hospitalNotes);

// VULNERABLE: direct DOM access
this.el.nativeElement.innerHTML = claim.hospitalNotes;
```

| Framework | Safe default | Escape hatch to review |
| --- | --- | --- |
| React | `{value}` in JSX | `dangerouslySetInnerHTML`, `ref.current.innerHTML`, `href={userUrl}`, `eval`/`new Function` |
| Angular | `{{ }}`, `[innerHTML]` sanitized | `bypassSecurityTrust*`, `ElementRef.nativeElement.innerHTML`, `Renderer2` with raw HTML, building templates at run time |
| Both | Framework escaping | Third-party components that take HTML strings (rich text, markdown, charts with HTML tooltips) |

**How to test your app:** grep for the escape hatches (`dangerouslySetInnerHTML|bypassSecurityTrust|innerHTML|eval\(`) in code review and CI; write a component test that renders a claim whose description is `<img src=x onerror=alert(1)>` and assert no `img` element exists; enable Trusted Types in a CSP report-only header to find sinks.

## 3. Token Storage and the BFF Pattern

| Option | XSS can steal it? | CSRF risk | Survives refresh | Notes |
| --- | --- | --- | --- | --- |
| `localStorage` | **Yes**, any script reads it | No | Yes | Simple, common, the riskiest |
| `sessionStorage` | Yes | No | Per tab | Slightly smaller window |
| In memory (JS variable) | Harder (XSS can still use it while running) | No | No, re-auth via refresh | Pair with refresh token in HttpOnly cookie |
| HttpOnly cookie (set by API) | No, script can't read it | Yes, needs SameSite + antiforgery | Yes | Cookie must be scoped to the API |
| **BFF** (Backend for Frontend) | Tokens never reach the browser | Yes, mitigated with SameSite + antiforgery header | Yes | Recommended by current OAuth browser-app guidance |

Note: XSS is game over in every option, because the attacker's script can make requests as the user while the page is open. Storage choice only decides whether tokens can be **exfiltrated and reused elsewhere**.

```mermaid
sequenceDiagram
    participant B as Browser (SPA)
    participant F as BFF (same origin)
    participant I as Identity provider
    participant A as Claims API
    B->>F: GET /bff/login
    F->>I: OIDC authorization code + PKCE
    I-->>F: tokens (kept server-side)
    F-->>B: Set-Cookie __Host-session (HttpOnly, Secure, SameSite=Strict)
    B->>F: GET /api/claims (cookie + X-CSRF header)
    F->>A: GET /api/claims (Bearer access token)
    A-->>F: claims JSON
    F-->>B: claims JSON
```

See "OAuth 2.0 & OpenID Connect" and "JWT Security" for token lifetimes and refresh token rotation.

## 4. CSP for Single-Page Apps

A Content Security Policy is the strongest XSS mitigation you can add from the outside. For a SPA served as static files the main issues are inline scripts and API origins.

```http
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'sha256-Bu8...base64hash...=';
  style-src 'self';
  img-src 'self' data:;
  connect-src 'self' https://api.claims.example https://login.claims.example;
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'self';
  object-src 'none'
```

| Directive | SPA concern |
| --- | --- |
| `script-src` | Vite production builds emit external `<script type="module" src>` files, so `'self'` usually works. Any inline bootstrap (config injected into `index.html`, theme scripts) needs a **hash** or a **nonce**, never `'unsafe-inline'` |
| `style-src` | Angular's critical CSS inlining and some UI libraries add inline styles; use nonces (`ngCspNonce` / `CSP_NONCE` in Angular) or disable inlining |
| `connect-src` | Must list the API and identity provider origins, or `fetch`/`HttpClient` calls fail |
| `frame-ancestors` | Clickjacking protection (section 9) |
| `report-to` / `report-uri` | Start with `Content-Security-Policy-Report-Only` to find breakage |

Static hosts cannot generate per-request nonces, so prefer hashes for a fixed inline script. Recent Angular versions can generate hash-based CSP at build time (an `autoCsp` option; check the current Angular docs). Full details in "Content Security Policy & Security Headers".

```bash
# compute a hash for an inline script exactly as it appears between the tags
echo -n 'window.__CONFIG__={"api":"https://api.claims.example"};' \
  | openssl dgst -sha256 -binary | openssl base64
```

## 5. Third-Party Scripts and Subresource Integrity

Every third-party script (analytics, chat widget, CDN library) runs with **full access** to the page: it can read the DOM (patient names), call the API with the user's session and change what users see.

- Prefer bundling dependencies over loading them from a CDN.
- Load as few third-party scripts as possible on PHI pages; analytics rarely needs to be on the claim detail page.
- If you must load from a CDN, pin an exact version and use **Subresource Integrity**:

```html
<script
  src="https://cdn.example.com/chart-lib/4.4.1/chart.umd.min.js"
  integrity="sha384-REPLACE_WITH_REAL_HASH"
  crossorigin="anonymous"></script>
```

The browser refuses to run the file if its hash differs (for example, if the CDN is compromised). SRI cannot be used for scripts that change on every request (many tag managers), which is a reason to avoid them on sensitive pages.

## 6. npm Dependency Risks

A typical React or Angular portal pulls in hundreds of transitive packages. Summary here; full detail in "Dependency & Supply Chain Security".

```bash
npm ci                       # install exactly what package-lock.json says
npm audit --omit=dev         # known vulnerabilities in runtime deps
npm audit signatures         # verify registry signatures / provenance
npm ci --ignore-scripts      # in CI, if your deps don't need install scripts
```

- Commit `package-lock.json`; use `npm ci` in CI, not `npm install`.
- Review new packages: maintenance, downloads, owner, install scripts, typosquat-like names (`reactt-router`).
- Use Dependabot or Renovate to keep updates small and frequent.

## 7. Environment Config Leaks

```ts
// React (Vite): every VITE_ variable is compiled into the bundle and readable by anyone
const apiUrl = import.meta.env.VITE_API_URL;           // fine: public anyway
const mapsKey = import.meta.env.VITE_MAPS_SECRET;      // LEAKED: shipped to every browser

// Angular: environment.ts is compiled into main-*.js
export const environment = {
  production: true,
  apiUrl: 'https://api.claims.example',               // fine
  paymentApiSecret: 'sk_live_...'                      // LEAKED
};
```

Rules:

- Treat `environment.ts`, `VITE_*`, `NG_APP_*` and similar as **public configuration**, never secrets.
- Anything secret (third-party API keys, signing keys) belongs on the server or BFF; the browser calls your server, which calls the third party. See "Secrets Management".
- Disable or restrict public **source maps** in production builds (or upload them only to your error tracker).
- Check built output: `grep -r "sk_live\|password\|secret" dist/`.

## 8. Route Guards Are UX, Not Security

```ts
// Angular
export const adminGuard: CanActivateFn = () =>
  inject(AuthService).hasRole('Admin') || inject(Router).createUrlTree(['/forbidden']);
```

```tsx
// React Router
function RequireRole({ role, children }: { role: string; children: ReactNode }) {
  const { user } = useAuth();
  return user?.roles.includes(role) ? children : <Navigate to="/forbidden" replace />;
}
```

These are good UX: they stop users wandering into screens they can't use. But anyone can edit the decoded token in memory, call the route's API directly, or read the lazy-loaded admin chunk. The Claims API must check `AdminOnly` on `GET /api/admin/employees` regardless.

**How to test your app:** sign in as a Viewer, copy the token, and call every admin and approve endpoint with curl against your local API. Every one must return 403.

## 9. Clickjacking

An attacker's page loads your portal in an invisible iframe and tricks the user into clicking "Approve" on claim 1007.

```http
Content-Security-Policy: frame-ancestors 'none'
X-Frame-Options: DENY
```

- `frame-ancestors` is the modern control; `X-Frame-Options` covers old browsers.
- These are **response headers** from whatever serves `index.html` (nginx, Azure Static Web Apps config, the BFF). A `<meta>` CSP tag cannot set `frame-ancestors`.
- If the portal must be embedded by a partner, list that origin: `frame-ancestors https://partner.example`.

## 10. Secure postMessage Usage

Used for embedded widgets, OIDC silent renew iframes and popups.

```ts
// VULNERABLE: accepts messages from any window, sends to any origin
window.addEventListener('message', (e) => {
  store.dispatch(setToken(e.data.token));
});
popup.postMessage({ claimId: 1007 }, '*');

// FIXED
const TRUSTED_ORIGIN = 'https://login.claims.example';

window.addEventListener('message', (e: MessageEvent) => {
  if (e.origin !== TRUSTED_ORIGIN) return;                 // exact match, not includes/startsWith
  if (typeof e.data !== 'object' || e.data?.type !== 'auth-result') return;  // validate shape
  handleAuthResult(e.data);
});
popup.postMessage({ claimId: 1007 }, 'https://docs.claims.example');   // explicit target origin
```

Checks: exact `origin` comparison, validate the message shape, never `eval` or `innerHTML` message data, and always pass a specific `targetOrigin`.

## 11. localStorage Risks

`localStorage` is convenient but:

- any script on the origin (yours, a dependency's, an injected one) can read all of it;
- it persists after logout and browser close unless you clear it, which matters on shared hospital workstations;
- it is per-origin, so every app on the same origin shares it.

```ts
// BAD: caching PHI for "faster loading"
localStorage.setItem('claims', JSON.stringify(claims));          // names, diagnoses, amounts

// BETTER: keep PHI in memory (Redux / signals / RTK Query / HttpClient cache) and clear on logout
function logout() {
  store.dispatch(api.util.resetApiState());
  sessionStorage.clear();
  window.location.assign('/bff/logout');
}
```

Store only non-sensitive preferences (theme, page size) in `localStorage`. See "Protecting Sensitive Data (PII & PHI)".

## 12. Open Redirects in Login Flows

After login, portals redirect to `returnUrl`. If it is not validated, a phishing link like `https://portal.claims.example/login?returnUrl=https://evil.example/fake-login` sends users to an attacker's page that looks like part of your app.

```ts
// VULNERABLE
const returnUrl = new URLSearchParams(location.search).get('returnUrl') ?? '/';
window.location.href = returnUrl;          // https://evil.example, //evil.example, javascript:...

// FIXED: allow only same-origin relative paths
export function safeReturnUrl(raw: string | null): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  const url = new URL(raw, window.location.origin);
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : '/';
}
router.navigateByUrl(safeReturnUrl(returnUrl));       // Angular
navigate(safeReturnUrl(returnUrl), { replace: true }); // React Router
```

The same rule applies on the server: in ASP.NET Core use `Url.IsLocalUrl(returnUrl)` or `LocalRedirect(returnUrl)` in the BFF, and register exact redirect URIs with the identity provider.

```ts
// unit test
it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)'])(
  'rejects %s', (u) => expect(safeReturnUrl(u)).toBe('/'));
it('keeps local paths', () => expect(safeReturnUrl('/claims/1007?tab=docs')).toBe('/claims/1007?tab=docs'));
```

## 13. Front-End Security Checklist

| Area | Check |
| --- | --- |
| Trust | No authorization decision relies only on the front end |
| Rendering | No `dangerouslySetInnerHTML` / `bypassSecurityTrust*` on untrusted data without sanitizing |
| URLs | User-supplied URLs restricted to `http(s)`; `rel="noopener noreferrer"` on external links |
| Tokens | BFF or in-memory access token + HttpOnly refresh cookie; no tokens in `localStorage` for PHI apps |
| CSP | Enforced, no `'unsafe-inline'` scripts, `connect-src` lists API/IdP only |
| Framing | `frame-ancestors 'none'` header |
| Third parties | Minimal; SRI on CDN scripts; none on PHI pages if possible |
| Dependencies | Lockfile, `npm ci`, `npm audit`, Dependabot/Renovate |
| Config | No secrets in `environment.ts` / `VITE_*`; source maps not public |
| Messaging | `postMessage` origin checked and target origin explicit |
| Redirects | `returnUrl` validated as local |
| Storage | No PHI in `localStorage`; storage cleared on logout |

## 14. Practice

1. **Spot the vulnerability.**
   ```tsx
   function Notes({ html }: { html: string }) {
     return <div dangerouslySetInnerHTML={{ __html: html }} />;
   }
   ```
   *Answer:* Unsanitized HTML from the API is rendered, so stored XSS in hospital notes runs in officers' browsers. Render as text, or sanitize with DOMPurify and add a CSP.

2. **A teammate puts `VITE_SENDGRID_KEY` in `.env.production` "so it's not in git". Is it safe?** *Answer:* No. Vite inlines every `VITE_` variable into the bundle; anyone can read it in DevTools. Move email sending to the API or BFF.

3. **Spot the vulnerability.**
   ```ts
   window.addEventListener('message', e => {
     if (e.origin.includes('claims.example')) this.token = e.data.token;
   });
   ```
   *Answer:* `includes` matches `https://claims.example.evil.example`. Compare to an exact origin and validate the data shape.

4. **The Angular portal hides "Approve" for Viewers with `*ngIf="isOfficer"`. A Viewer approves claim 1007 using curl. Where is the bug?** *Answer:* In the API: `POST /api/claims/{id}/approve` lacks a `CanApproveClaims` policy. The `*ngIf` is UX only.

5. **Write a test list for `safeReturnUrl`.** *Answer:* Reject absolute URLs, protocol-relative `//host`, backslash variants, `javascript:`; accept `/claims/1007` with query and hash.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Everything shipped to the browser is public and can be modified; security lives on the server.
- JSX and Angular templates escape by default; `dangerouslySetInnerHTML`, `bypassSecurityTrust*` and direct `innerHTML` are the risks.
- XSS defeats any token storage; HttpOnly cookies or a BFF stop token exfiltration, not misuse during the session.
- A strict CSP with hashes/nonces, `connect-src` and `frame-ancestors` limits XSS and clickjacking.
- Third-party scripts have full page access; minimise them and use SRI for CDN files.
- `environment.ts` and `VITE_*` values are public.
- Route guards and hidden buttons are UX, not authorization.
- Check `postMessage` origins exactly; validate `returnUrl` as a local path.

**Cheat sheet**

```text
React XSS sinks:   dangerouslySetInnerHTML, ref.innerHTML, href={userUrl}, eval
Angular XSS sinks: bypassSecurityTrust*, nativeElement.innerHTML, runtime templates
Sanitize:          DOMPurify.sanitize(html)  (only when HTML is required)
Tokens:            BFF > memory + HttpOnly refresh cookie > sessionStorage > localStorage
CSP (SPA):         default-src 'self'; script-src 'self' 'sha256-...'; connect-src 'self' https://api...;
                   frame-ancestors 'none'; object-src 'none'; base-uri 'self'
SRI:               <script src=... integrity="sha384-..." crossorigin="anonymous">
npm:               npm ci; npm audit --omit=dev; npm audit signatures
Public config:     environment.ts, import.meta.env.VITE_*  -> never secrets
postMessage:       if (e.origin !== TRUSTED) return;  target.postMessage(msg, TRUSTED)
returnUrl:         must start with "/" but not "//" or "/\"; same origin after parsing
```

**Checklist**

- [ ] Explain why front-end checks are UX and the API must enforce authorization
- [ ] Find and justify every escape hatch (`dangerouslySetInnerHTML`, `bypassSecurityTrust*`, `innerHTML`)
- [ ] Choose a token storage approach and explain the BFF pattern
- [ ] Ship an enforced CSP with `connect-src` and `frame-ancestors`
- [ ] Use SRI for any CDN script and minimise third-party scripts
- [ ] Keep secrets out of `environment.ts` and `VITE_*`; restrict source maps
- [ ] Use lockfiles, `npm ci` and `npm audit` in CI
- [ ] Validate `postMessage` origins and `returnUrl` values with unit tests

**Interview questions (short answers)**

1. **Why is the front end untrusted?** The user controls the browser: they can read and modify code, state and requests, so the server must re-check everything.
2. **Does React prevent XSS?** It escapes values in JSX, which prevents most XSS, but `dangerouslySetInnerHTML`, direct DOM access and `javascript:` URLs bypass it.
3. **What does Angular's sanitizer do?** It strips dangerous content when binding to `[innerHTML]`, `[href]`, `[src]` etc.; `bypassSecurityTrust*` disables it.
4. **Where should a SPA store tokens?** Ideally nowhere in the browser (BFF with HttpOnly cookie); otherwise an in-memory access token with a refresh token in an HttpOnly cookie.
5. **Does an HttpOnly cookie stop XSS?** No. It stops scripts reading the cookie, but XSS can still send requests as the user.
6. **What is the BFF pattern?** A server-side component on the SPA's origin that does the OIDC flow, keeps tokens, and proxies API calls using a secure session cookie.
7. **Why is `'unsafe-inline'` bad in `script-src`?** It allows injected inline scripts, removing most of CSP's XSS protection.
8. **What does `connect-src` control?** Which origins `fetch`, XHR, WebSocket and EventSource may connect to.
9. **What is SRI?** A hash in the `integrity` attribute; the browser refuses to execute the file if its content doesn't match.
10. **Are `VITE_` variables secret?** No, they're embedded in the bundle at build time.
11. **Are route guards a security control?** No; they improve UX. The API must enforce access.
12. **How do you prevent clickjacking?** `Content-Security-Policy: frame-ancestors 'none'` (and `X-Frame-Options: DENY`) as response headers.
13. **How do you use `postMessage` safely?** Check `event.origin` exactly, validate the data, and specify a target origin when sending.
14. **What is an open redirect and how do you prevent it?** Redirecting to an unvalidated URL from input; allow only local paths (or an allow-list), e.g. `Url.IsLocalUrl` on the server.
15. **Why not cache claims in `localStorage`?** Any script can read it, it persists on shared machines after logout, and it holds PHI.
