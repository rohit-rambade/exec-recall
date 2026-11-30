# Project Setup with Vite

Create the `claims-portal` project with Vite, React and TypeScript: install Node.js, understand every generated file, configure path aliases, environment variables and a dev proxy to the .NET Claims API, add ESLint and Prettier, and lay out a feature-based folder structure.

## 1. Install Node.js and a Package Manager

React tooling runs on **Node.js**. Install the current **LTS** version (Node 22 or 24 as of late 2026) from nodejs.org, or with a version manager.

```bash
# Windows (winget) or use nvm-windows / fnm
winget install OpenJS.NodeJS.LTS

# macOS / Linux with nvm
nvm install --lts
nvm use --lts

node -v      # v22.x or v24.x
npm -v       # npm ships with Node
```

**Package managers**

| Tool | Lock file | Notes |
| --- | --- | --- |
| **npm** | `package-lock.json` | Ships with Node; used in this section |
| **pnpm** | `pnpm-lock.yaml` | Faster, saves disk via a shared store; strict about undeclared deps |
| Yarn | `yarn.lock` | Older alternative |

```bash
# pnpm via Corepack (bundled with Node; may need enabling)
corepack enable pnpm
pnpm install
pnpm dev
```

**.NET comparison**

| .NET | Node/npm |
| --- | --- |
| NuGet | npm registry |
| `.csproj` `<PackageReference>` | `package.json` `dependencies` |
| `packages.lock.json` | `package-lock.json` (commit it) |
| `dotnet restore` | `npm install` (or `npm ci` in CI) |
| `dotnet run` / `dotnet watch` | `npm run dev` |
| `dotnet build -c Release` | `npm run build` |
| `~/.nuget/packages` | `node_modules/` (per project, never commit) |

## 2. Create the Project

```bash
npm create vite@latest claims-portal -- --template react-ts
cd claims-portal
npm install
npm run dev
```

The `--` passes `--template react-ts` through npm to the Vite scaffolder. Newer versions of the scaffolder may ask whether to install and start immediately; answering either way is fine.

```text
  VITE v7.x  ready in 300 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
  ➜  press h + enter to show help
```

Other templates: `react` (JavaScript), `react-swc-ts` (uses SWC instead of Babel for the React plugin). `react-ts` is the right default.

**Install the libraries used later in this section**

```bash
npm install react-router @reduxjs/toolkit react-redux axios react-hook-form zod @hookform/resolvers
npm install -D vitest @testing-library/react @testing-library/jest-dom @testing-library/user-event jsdom msw
```

`dependencies` ship in the app bundle; `devDependencies` (`-D`) are only for building and testing.

## 3. What Each File Does

```text
claims-portal/
├─ index.html              entry HTML; loads /src/main.tsx
├─ package.json            dependencies + scripts
├─ package-lock.json       exact resolved versions (commit it)
├─ vite.config.ts          Vite config: plugins, aliases, dev server, proxy
├─ tsconfig.json           references the two configs below
├─ tsconfig.app.json       TS settings for src/ (browser code)
├─ tsconfig.node.json      TS settings for vite.config.ts (Node code)
├─ eslint.config.js        ESLint flat config
├─ public/                 copied as-is to the build root (favicon, robots.txt)
└─ src/
   ├─ main.tsx             mounts React into #root
   ├─ App.tsx              root component
   ├─ App.css, index.css   styles
   ├─ assets/              imported assets (hashed in build)
   └─ vite-env.d.ts        Vite client types (import.meta.env, asset imports)
```

**index.html**: unlike most bundlers, Vite treats `index.html` as the entry point, not a template hidden in `public/`.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/vite.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Claims Portal</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

**src/main.tsx**: the composition root (like `Program.cs`).

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

Later pages wrap `<App />` with `<Provider store={store}>` (Redux) and replace it with `<RouterProvider router={router} />` (React Router).

**src/App.tsx**: the root component. Replace the demo counter with:

```tsx
export default function App() {
  return (
    <main>
      <h1>Claims Portal</h1>
      <p>API: {import.meta.env.VITE_API_URL}</p>
    </main>
  );
}
```

**vite.config.ts**

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],      // JSX transform + Fast Refresh (HMR for components)
});
```

**package.json scripts**

```json
{
  "name": "claims-portal",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "lint": "eslint .",
    "preview": "vite preview"
  }
}
```

| Script | Does |
| --- | --- |
| `npm run dev` | Dev server with HMR on port 5173 |
| `npm run build` | Type-check (`tsc -b`) then bundle to `dist/` |
| `npm run preview` | Serve `dist/` locally to test the production build (port 4173) |
| `npm run lint` | Run ESLint |

`"type": "module"` makes `.js` files ES modules (so `eslint.config.js` uses `import`).

**tsconfig files**: `tsconfig.app.json` holds the strict settings shown on the TypeScript for React page; `tsconfig.node.json` covers `vite.config.ts`, which runs in Node, not the browser. Splitting them stops DOM types leaking into Node code and vice versa.

## 4. Dev Server and HMR

- Vite serves source files as **native ES modules**; it does not bundle in dev, so startup is near-instant regardless of app size.
- Dependencies in `node_modules` are pre-bundled once with esbuild (cached in `node_modules/.vite`).
- **HMR (Hot Module Replacement)**: on save, only the changed module is swapped. With `@vitejs/plugin-react`, **Fast Refresh** keeps component state (a half-typed form survives an edit).
- Fast Refresh only works when a file exports **only components**. Exporting a constant or hook alongside a component forces a full reload (the `react-refresh/only-export-components` lint rule warns about this).
- Production build uses **Rollup** (Vite 7 also offers the Rust-based **Rolldown**, which is becoming the default bundler; hedge: check your Vite version) for tree-shaking, code splitting and minification.

```mermaid
flowchart LR
    subgraph Dev["npm run dev"]
        Src[src/*.tsx] -->|transform on request<br/>esbuild strips types| Browser[Browser ESM]
        Save[Save file] -->|HMR over WebSocket| Browser
    end
    subgraph Prod["npm run build"]
        Src2[src/*.tsx] --> TSC[tsc -b type-check] --> Bundle[Rollup/Rolldown bundle] --> Dist[dist/ hashed assets]
    end
```

**.NET comparison:** `npm run dev` is like `dotnet watch` with hot reload, but much faster because nothing is compiled ahead of time.

## 5. Path Aliases (`@/`)

Avoid `../../../components/StatusBadge`. Map `@/` to `src/` in **both** TypeScript (for the editor/type-checker) and Vite (for the bundler).

```bash
npm install -D @types/node      # for 'node:path' in vite.config.ts
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
});
```

```json
// tsconfig.app.json (compilerOptions)
{
  "baseUrl": ".",
  "paths": { "@/*": ["src/*"] }
}
```

```tsx
import { StatusBadge } from '@/components/StatusBadge';
import type { Claim } from '@/features/claims/types';
```

Alternative: the `vite-tsconfig-paths` plugin reads `paths` from tsconfig so you define aliases once. In ESM config files `__dirname` is provided by Vite's config loader; if it is ever undefined, use `fileURLToPath(new URL('./src', import.meta.url))`.

## 6. Environment Variables

Vite loads `.env` files and exposes variables prefixed with **`VITE_`** on `import.meta.env`. Unprefixed variables are **not** exposed (a safety net against leaking secrets).

| File | Loaded when | Commit? |
| --- | --- | --- |
| `.env` | Always | Yes (non-secret defaults) |
| `.env.local` | Always, overrides `.env` | No (gitignored) |
| `.env.development` | `vite` (dev mode) | Yes |
| `.env.production` | `vite build` | Yes |
| `.env.[mode].local` | That mode, local overrides | No |

```bash
# .env.development
VITE_API_URL=https://localhost:7080
VITE_APP_TITLE=Claims Portal (Dev)

# .env.production
VITE_API_URL=https://claims-api.example.com
VITE_APP_TITLE=Claims Portal
```

```ts
const apiUrl = import.meta.env.VITE_API_URL;     // string
import.meta.env.MODE;   // 'development' | 'production' | custom --mode
import.meta.env.DEV;    // boolean
import.meta.env.PROD;   // boolean
import.meta.env.BASE_URL;
```

**Typing them** in `src/vite-env.d.ts`:

```ts
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_APP_TITLE: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

**Critical points**

- Values are **inlined at build time** into the JavaScript. Changing `.env.production` needs a rebuild; you cannot change them on the server after deployment without extra work (e.g. a runtime `config.json`, see the Building & Deploying page).
- **Everything in the bundle is public.** Never put API secrets, connection strings or client secrets in `VITE_` variables. The front end only needs the API's public URL.
- Restart the dev server after editing `.env` files.

**.NET comparison:** like `appsettings.Development.json`, except the values are baked into the static files and visible to anyone.

## 7. Dev Proxy to the .NET API (Avoiding CORS)

The React dev server runs on `http://localhost:5173`; the Claims API runs on `https://localhost:7080`. Different origins, so the browser enforces **CORS**. Two options:

**Option A: Vite proxy (recommended for dev)**. The browser calls `/api/...` on its own origin; Vite forwards it to the API server-side, so no CORS is involved.

```ts
// vite.config.ts
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'https://localhost:7080',
        changeOrigin: true,
        secure: false,          // accept the ASP.NET Core dev certificate
      },
    },
  },
});
```

```mermaid
sequenceDiagram
    participant B as Browser (localhost:5173)
    participant V as Vite dev server
    participant A as ClaimsApi (localhost:7080)
    B->>V: GET /api/claims?page=1 (same origin)
    V->>A: GET https://localhost:7080/api/claims?page=1
    A-->>V: 200 JSON
    V-->>B: 200 JSON (no CORS check needed)
```

With the proxy, set `VITE_API_URL=` (empty) in `.env.development` so calls are relative (`/api/claims`), and the full URL in `.env.production`.

**Option B: enable CORS in the API** (needed anyway when front end and API are on different domains in production):

```csharp
// ClaimsApi Program.cs
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins("http://localhost:5173", "https://claims.example.com")
    .AllowAnyHeader()
    .AllowAnyMethod()));
// ...
app.UseCors("ClaimsPortal");
```

| | Vite proxy | CORS in API |
| --- | --- | --- |
| Works in | Dev only | Dev and prod |
| API changes | None | Policy per environment |
| Cookies/auth | Same-origin, simple | Needs `AllowCredentials` for cookies |
| Production equivalent | Reverse proxy (Nginx, YARP, Azure Front Door) or same-origin hosting | Required for cross-origin hosting |

## 8. ESLint and Prettier

The Vite template ships ESLint 9 with the **flat config** (`eslint.config.js`), including `typescript-eslint`, `eslint-plugin-react-hooks` and `eslint-plugin-react-refresh`.

```js
// eslint.config.js (roughly what the template generates)
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
]);
```

The exact preset names (`recommended-latest` vs `flat.recommended`) vary by plugin version; keep what your template generated. The **rules of hooks** lint (`react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps`) is the most valuable one: it catches hooks called conditionally and missing effect dependencies.

**Prettier** formats; ESLint finds bugs. Turn off ESLint's formatting rules so they do not fight:

```bash
npm install -D prettier eslint-config-prettier
```

```json
// .prettierrc
{
  "singleQuote": true,
  "semi": true,
  "trailingComma": "all",
  "printWidth": 100
}
```

```js
// eslint.config.js: add last
import prettier from 'eslint-config-prettier';
export default defineConfig([/* ...existing... */, prettier]);
```

```json
// package.json scripts
"format": "prettier --write .",
"format:check": "prettier --check ."
```

**.NET comparison:** ESLint = Roslyn analyzers; Prettier = `dotnet format` / `.editorconfig` whitespace rules.

## 9. Recommended VS Code Extensions

| Extension | Why |
| --- | --- |
| ESLint (Microsoft) | Inline lint errors, fix on save |
| Prettier - Code formatter | Format on save |
| Error Lens | Shows errors inline on the line |
| Pretty TypeScript Errors | Readable type errors |
| Tailwind CSS IntelliSense | Class autocomplete (Tailwind page) |
| Vitest | Run/debug tests from the editor |
| Playwright Test for VS Code | E2E tests |
| REST Client or the `.http` support | Hit the Claims API directly |
| React Developer Tools (browser extension) | Inspect components, props, state, profiler |
| Redux DevTools (browser extension) | Inspect actions and state (Redux pages) |

```json
// .vscode/settings.json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode",
  "editor.codeActionsOnSave": { "source.fixAll.eslint": "explicit" },
  "typescript.tsdk": "node_modules/typescript/lib"
}
```

## 10. Claims Portal Folder Structure (Feature-Based)

Group by **feature** (what the code is about), not by **type** (all components in one folder, all hooks in another). Each feature owns its UI, state, API calls and types.

```text
claims-portal/
├─ .env.development
├─ .env.production
├─ vite.config.ts
└─ src/
   ├─ main.tsx                     providers + RouterProvider
   ├─ index.css
   ├─ app/
   │  ├─ store.ts                  configureStore, RootState, AppDispatch
   │  ├─ hooks.ts                  useAppDispatch, useAppSelector
   │  └─ router.tsx                createBrowserRouter routes
   ├─ features/
   │  ├─ claims/
   │  │  ├─ ClaimsList.tsx         list page
   │  │  ├─ ClaimDetails.tsx       details page
   │  │  ├─ ClaimForm.tsx          create/edit form
   │  │  ├─ claimsSlice.ts         UI state (filters, selection)
   │  │  ├─ claimsApi.ts           RTK Query endpoints
   │  │  └─ types.ts               Claim, ClaimStatus, PagedResult<T>
   │  └─ auth/
   │     ├─ authSlice.ts           token, user, roles
   │     └─ LoginPage.tsx
   ├─ components/                  shared, feature-agnostic UI
   │  ├─ StatusBadge.tsx
   │  ├─ Card.tsx
   │  └─ PageLayout.tsx
   ├─ hooks/                       shared custom hooks (useDebounce)
   ├─ lib/
   │  ├─ apiClient.ts              fetch/axios wrapper, auth header, ProblemDetails
   │  └─ format.ts                 formatInr, formatDate
   └─ test/                        test setup, MSW handlers
```

| By type (avoid for growing apps) | By feature (use) |
| --- | --- |
| `components/`, `hooks/`, `reducers/`, `services/` with everything mixed | `features/claims/`, `features/auth/` |
| A change touches 4 folders | A change stays in one folder |
| Hard to delete a feature | Delete the folder |

**.NET comparison:** like vertical slice architecture (feature folders) vs layered folders (`Controllers/`, `Services/`, `Repositories/`).

**Shared lib file** used by later pages:

```ts
// src/lib/format.ts
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = (amount: number) => inr.format(amount);

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const formatDate = (iso: string) => dateFmt.format(new Date(iso));
```

## 11. Why Not Create React App

Create React App (CRA, `npx create-react-app`) was the standard starter from 2016 to about 2022. The React team **deprecated it in February 2025**.

| | Create React App | Vite |
| --- | --- | --- |
| Status | Deprecated, unmaintained | Actively maintained |
| Dev server start | Bundles everything with webpack (slow on big apps) | Native ESM, near-instant |
| HMR | Slower | Fast |
| Config | Hidden; `eject` to customise | `vite.config.ts`, plugins |
| Env prefix | `REACT_APP_` + `process.env` | `VITE_` + `import.meta.env` |
| Tests | Jest | Vitest (same API, Vite-powered) |

**Migrating** an old CRA app: move `public/index.html` to the root and add the `<script type="module" src="/src/main.tsx">`, rename `REACT_APP_*` to `VITE_*` and `process.env` to `import.meta.env`, swap `react-scripts` for `vite` + `@vitejs/plugin-react`, and Jest for Vitest.

Alternatives for new projects: **Vite** (SPA, this section), **Next.js** or **React Router framework mode** (full-stack, SSR).

## 12. Build and Preview

```bash
npm run build
```

```text
> claims-portal@0.0.0 build
> tsc -b && vite build

vite v7.x building for production...
✓ 142 modules transformed.
dist/index.html                   0.46 kB │ gzip:  0.30 kB
dist/assets/index-BX3a9k2Q.css    3.21 kB │ gzip:  1.15 kB
dist/assets/index-D8fK2pLm.js   238.40 kB │ gzip: 76.10 kB
✓ built in 1.9s
```

```bash
npm run preview          # serves dist/ on http://localhost:4173
npm run build -- --mode staging   # uses .env.staging
```

- `dist/` is plain static files: host on any static server, CDN, Azure Static Web Apps, or in the API's `wwwroot`.
- File names contain **content hashes**, so they can be cached forever; only `index.html` must not be cached long.
- The server must fall back to `index.html` for unknown paths so client-side routes like `/claims/1002` work on refresh (see the Building & Deploying page).
- `preview` is for checking the build locally, not a production server.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Install Node LTS; npm comes with it. Commit `package-lock.json`, never `node_modules`.
- Create the app with `npm create vite@latest claims-portal -- --template react-ts`.
- `index.html` is Vite's entry; `main.tsx` mounts `<App />` into `#root`.
- Dev uses native ESM + HMR (Fast Refresh keeps state); build uses Rollup/Rolldown after `tsc -b`.
- Configure `@/` aliases in both `vite.config.ts` and `tsconfig.app.json`.
- Only `VITE_`-prefixed variables reach the client; they are inlined at build time and public.
- Use `server.proxy` to reach the .NET API in dev without CORS; configure CORS (or a reverse proxy) for production.
- ESLint (flat config) finds bugs, especially hooks rules; Prettier formats.
- Organise code by feature (`features/claims`, `features/auth`).
- CRA is deprecated; Vite or a framework replaces it.

**Cheat sheet**

```bash
npm create vite@latest claims-portal -- --template react-ts
cd claims-portal && npm install && npm run dev     # http://localhost:5173
npm install -D @types/node prettier eslint-config-prettier
npm run build && npm run preview                   # dist/ on :4173
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: {
    proxy: { '/api': { target: 'https://localhost:7080', changeOrigin: true, secure: false } },
  },
});

// src/vite-env.d.ts
interface ImportMetaEnv { readonly VITE_API_URL: string }
// usage
const base = import.meta.env.VITE_API_URL;
```

**Checklist**

- [ ] Install Node LTS and check `node -v`
- [ ] Scaffold `claims-portal` with the `react-ts` template and run it
- [ ] Explain the role of `index.html`, `main.tsx`, `vite.config.ts` and each tsconfig
- [ ] Add the `@/` alias in Vite and TypeScript
- [ ] Add `.env.development` with `VITE_API_URL` and type it
- [ ] Configure the `/api` proxy to `https://localhost:7080`
- [ ] Add Prettier and `eslint-config-prettier`
- [ ] Create the feature-based folder structure
- [ ] Build and preview the production bundle

**Interview questions (short answers)**

1. **Why Vite over Create React App?** CRA is deprecated; Vite starts instantly using native ES modules, has fast HMR and simple config.
2. **How does Vite's dev server differ from its build?** Dev serves unbundled ES modules transformed on demand; build bundles, tree-shakes and minifies with Rollup (or Rolldown).
3. **What is HMR / Fast Refresh?** Replacing changed modules in the running page without a full reload; Fast Refresh keeps React component state.
4. **How are environment variables exposed in Vite?** Only `VITE_`-prefixed vars, via `import.meta.env`, inlined at build time.
5. **Can you store an API secret in `.env`?** Not for the client: anything in the bundle is public. Keep secrets on the server.
6. **How do you avoid CORS issues in development?** Use Vite's `server.proxy` so the browser calls the same origin, or enable a CORS policy in the API.
7. **Does Vite type-check?** Not in dev (it strips types with esbuild); run `tsc` (the `build` script does `tsc -b` first) or rely on the editor.
8. **Why is `index.html` in the project root?** Vite uses it as the entry point and processes the scripts it references.
9. **What is `package-lock.json` for?** Records exact dependency versions for reproducible installs; commit it and use `npm ci` in CI.
10. **dependencies vs devDependencies?** Runtime packages that go into the app vs tools for building, linting and testing.
11. **Why feature-based folders?** Related code stays together, changes are localised, and features are easy to find and remove.
12. **ESLint vs Prettier?** ESLint finds code-quality bugs (e.g. hooks rules); Prettier only formats.
13. **How do path aliases work?** `resolve.alias` tells Vite how to resolve `@/`; tsconfig `paths` tells TypeScript and the editor.
14. **What does `npm run preview` do?** Serves the built `dist/` folder locally to test the production build.
