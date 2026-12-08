# Tooling: npm, Bundlers & Linting

The toolchain around a modern JavaScript project: npm and `package.json`, semantic versioning and lockfiles, pnpm and Yarn, bundlers (Vite, webpack, esbuild), tree shaking, transpiling and source maps, ESLint, Prettier, EditorConfig, pre-commit hooks, and a recommended setup for a new project.

## 1. npm Basics

npm (Node Package Manager) ships with Node. It installs packages from the npm registry into `node_modules`, records them in `package.json` and pins exact versions in `package-lock.json`.

**Coming from C#:** npm is NuGet + `dotnet` CLI scripts; `package.json` is roughly the `.csproj` package references; `package-lock.json` is like `packages.lock.json`; `node_modules` is the local equivalent of the NuGet package cache (but per project).

```bash
npm init -y                      # create package.json with defaults
npm install dompurify            # runtime dependency → "dependencies"   (alias: npm i)
npm install -D vitest eslint     # dev-only tool → "devDependencies"      (--save-dev)
npm install                      # install everything listed in package.json
npm uninstall dompurify          # remove
npm update                       # update within allowed ranges
npm outdated                     # show newer versions available
npm ls --depth=0                 # top-level installed packages
npm run build                    # run a script from package.json
npm test                         # shortcut for npm run test (also start, stop)
```

**dependencies vs devDependencies**

| | `dependencies` | `devDependencies` |
| --- | --- | --- |
| Needed at runtime? | Yes (React, DOMPurify, date libs) | No (Vite, ESLint, Vitest, TypeScript) |
| Installed by consumers of your library? | Yes | No |
| For front-end apps | Matters less (the bundler includes whatever you import), but keep the split for clarity | |
| Production server install | `npm ci --omit=dev` skips them | |

### Scripts

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "test": "vitest",
    "lint": "eslint .",
    "format": "prettier --write .",
    "check": "npm run lint && npm run test -- --run"
  }
}
```

- `npm run <name>` puts `node_modules/.bin` on the PATH, so locally installed CLIs work without global installs.
- `pre<name>` / `post<name>` scripts run automatically around `<name>` (e.g. `prebuild`).
- Pass extra arguments after `--`: `npm test -- --coverage`.
- Node 22+ also has `node --run build`, a faster script runner (no lifecycle hooks).

### npx

```bash
npx eslint --init                # run a locally installed binary
npx create-vite@latest claims-ui # download and run a package once without installing globally
npx serve dist                   # quick static server
```

`npx` runs a package binary: from `node_modules/.bin` if installed, otherwise it downloads it temporarily. Be careful with typos: `npx` will happily run a typosquatted package (see "Security in JavaScript").

## 2. `package.json` Fields

```json
{
  "name": "claims-ui",
  "version": "1.2.0",
  "description": "Claims dashboard",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "scripts": { "dev": "vite", "build": "vite build", "test": "vitest" },
  "dependencies": { "dompurify": "^3.2.4" },
  "devDependencies": { "vite": "^7.0.0", "vitest": "^3.2.0", "eslint": "^9.30.0" },
  "browserslist": ["defaults"]
}
```

| Field | Meaning |
| --- | --- |
| `name`, `version` | Identity; required to publish |
| `private: true` | Prevents accidental `npm publish` (use for apps) |
| `type` | `"module"` makes `.js` files ESM |
| `main` | Entry point for CommonJS consumers (libraries) |
| `exports` | Modern entry map: which paths can be imported, separate `import`/`require` targets |
| `bin` | CLI commands the package provides |
| `scripts` | Commands for `npm run` |
| `dependencies` / `devDependencies` / `peerDependencies` | Runtime / tooling / "the host app must provide this" (e.g. a React component library peers on `react`) |
| `engines` | Supported Node versions |
| `files` | What gets published to the registry |
| `browserslist` | Target browsers for transpilers and CSS tools |
| `overrides` | Force a transitive dependency version (e.g. a security fix) |
| `workspaces` | Monorepo packages |

(Version numbers above are illustrative; check the current versions when you set up a project.)

## 3. Semantic Versioning and Ranges

Versions are `MAJOR.MINOR.PATCH`:

| Part | Bump when | Example |
| --- | --- | --- |
| MAJOR | Breaking change | `2.4.1` → `3.0.0` |
| MINOR | New feature, backwards compatible | `2.4.1` → `2.5.0` |
| PATCH | Bug fix | `2.4.1` → `2.4.2` |

Pre-releases: `3.0.0-beta.2`. Versions `0.x` are treated as unstable: a minor bump may break.

**Ranges in `package.json`**

| Range | Allows | Example `^1.4.2` / `~1.4.2` |
| --- | --- | --- |
| `^1.4.2` (caret, npm default) | Same MAJOR: `>=1.4.2 <2.0.0` | 1.4.3, 1.9.0 OK; 2.0.0 no |
| `~1.4.2` (tilde) | Same MINOR: `>=1.4.2 <1.5.0` | 1.4.9 OK; 1.5.0 no |
| `1.4.2` | Exactly this | Only 1.4.2 |
| `>=1.4.0 <2` | Explicit range | |
| `*` / `latest` | Anything | Avoid |
| `^0.4.2` | `>=0.4.2 <0.5.0` (caret is stricter below 1.0) | |

**Coming from C#:** NuGet's `Version="1.4.2"` means `>= 1.4.2` (minimum), resolving to the lowest match; npm's caret resolves to the **highest** match in range. That is why the lockfile matters.

## 4. Lockfiles and `npm ci`

`package-lock.json` records the **exact** resolved version, download URL and integrity hash of every package in the tree (including transitive ones).

| Command | Reads | Writes lockfile? | Use |
| --- | --- | --- | --- |
| `npm install` | `package.json` + lockfile | Yes, may update | Local development, adding packages |
| `npm ci` | Lockfile only (must match `package.json`) | No; deletes `node_modules` first | CI servers, Docker builds, reproducible installs |

**Rules**

- **Commit the lockfile** for apps and libraries alike. Never add it to `.gitignore`.
- Use `npm ci` in CI: fast, clean, fails if lockfile and `package.json` disagree.
- Review lockfile changes in pull requests (unexpected new packages are a supply-chain warning sign).
- Do not commit `node_modules`.
- Use one package manager per repo; mixing creates conflicting lockfiles.

## 5. pnpm and Yarn

| | npm | pnpm | Yarn (Berry, v4) |
| --- | --- | --- | --- |
| Ships with Node | Yes | Via Corepack or install | Via Corepack or install |
| `node_modules` | Flat, hoisted copies | Content-addressable store + symlinks: fast, saves disk | Plug'n'Play (no `node_modules`) or node_modules linker |
| Strictness | Can import undeclared (hoisted) deps | Only declared deps importable | Strict with PnP |
| Lockfile | `package-lock.json` | `pnpm-lock.yaml` | `yarn.lock` |
| Monorepos | Workspaces | Workspaces (very popular) | Workspaces |
| Install scripts | Run by default | Blocked by default unless approved (pnpm 10+) | Configurable |

```bash
pnpm add dompurify          # = npm install dompurify
pnpm add -D vitest
pnpm install --frozen-lockfile   # = npm ci
```

Pick what the team uses; the concepts are identical.

## 6. Why Bundlers Exist

Browsers support ES modules natively, so why bundle?

- **Bare imports**: `import DOMPurify from 'dompurify'` means nothing to a browser without import maps; the bundler resolves it from `node_modules`.
- **Hundreds of files**: many small module requests are slower than a few optimised chunks.
- **Non-JS assets**: importing CSS, images, JSON, `.vue`/`.jsx`/`.ts` files.
- **Transforms**: JSX, TypeScript, newer syntax for older browsers.
- **Optimisation**: minification, tree shaking, code splitting, content hashes in file names for caching (`index-3f9a1c.js`).
- **Dev experience**: dev server, Hot Module Replacement (HMR), environment variables.

```mermaid
flowchart LR
  A["src/*.js, *.css, node_modules"] --> B["Bundler: resolve, transform, tree shake, minify"]
  B --> C["dist/index.html"]
  B --> D["dist/assets/index-abc123.js"]
  B --> E["dist/assets/index-def456.css"]
```

## 7. Vite

Vite is the default choice for new front-end projects (React, Vue, Svelte, vanilla).

- **Dev**: serves your source as **native ES modules**; the browser requests only the modules it needs, and Vite transforms each on demand. Dependencies are pre-bundled once (historically with esbuild). Startup is near-instant and HMR is fast regardless of app size.
- **Build**: produces an optimised production bundle. Vite has historically used **Rollup** for builds; recent versions are moving to **Rolldown** (a Rust Rollup-compatible bundler) as the default. Check the Vite docs for the version you use.

```bash
npm create vite@latest claims-ui -- --template vanilla   # or react, react-ts, vue ...
cd claims-ui
npm install
npm run dev        # http://localhost:5173
npm run build      # → dist/
npm run preview    # serve the production build locally
```

```js
// vite.config.js
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'https://localhost:7080', changeOrigin: true, secure: false },   // avoids CORS in dev
    },
  },
  build: { sourcemap: true },
});
```

**Environment variables:** `.env` files; only variables prefixed `VITE_` are exposed to client code via `import.meta.env.VITE_API_URL`. They are inlined into the bundle, so never put secrets there. `import.meta.env.DEV` / `PROD` / `MODE` are built in.

## 8. webpack and esbuild

| Tool | Strengths | Notes |
| --- | --- | --- |
| **webpack** | Most configurable, huge plugin/loader ecosystem, Module Federation | Bundles everything in dev, so slower on large apps; common in older and enterprise projects (CRA, older Angular) |
| **esbuild** | Extremely fast (Go), simple API, bundling + minification + TS/JSX stripping | Fewer advanced features (less control over chunking); used inside other tools |
| **Rollup** | Clean ESM output, best for libraries | Vite's historical production bundler |
| **Rolldown** | Rust port of Rollup's API | Vite's newer bundler |
| **Rspack** | Rust, webpack-compatible config | Migration path for webpack apps |
| **Parcel** | Zero config | Smaller community |

```js
// webpack.config.js (minimal)
export default {
  mode: 'production',
  entry: './src/main.js',
  output: { filename: '[name].[contenthash].js', path: new URL('./dist', import.meta.url).pathname, clean: true },
  module: { rules: [{ test: /\.css$/, use: ['style-loader', 'css-loader'] }] },
  devtool: 'source-map',
};
```

```bash
npx esbuild src/main.js --bundle --minify --sourcemap --outfile=dist/app.js
```

## 9. Tree Shaking and Code Splitting

**Tree shaking** removes exports that are never imported. It needs ES modules (static `import`/`export`), because the bundler can see exactly what is used at build time.

```js
// utils.js
export const formatInr = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n);
export const heavyChartHelper = () => { /* 50 KB of code */ };

// main.js
import { formatInr } from './utils.js';   // heavyChartHelper is dropped from the bundle
```

What prevents tree shaking:

- CommonJS (`require`, `module.exports`) is dynamic.
- Side effects at module top level (the bundler must keep code that might run). Libraries declare `"sideEffects": false` in `package.json` to allow aggressive removal.
- Importing everything: `import _ from 'lodash'` vs `import debounce from 'lodash-es/debounce'`.

**Code splitting** breaks the bundle into chunks loaded on demand with dynamic `import()`:

```js
reportButton.addEventListener('click', async () => {
  const { renderReport } = await import('./report.js');   // separate chunk, loaded on first click
  renderReport(claims);
});
```

Routes, heavy charts and admin screens are typical split points (React's `lazy()` uses the same mechanism).

## 10. Transpiling and browserslist

**Transpiling** rewrites newer syntax into older syntax that target browsers understand (e.g. `??=` into an `if`). **Polyfilling** adds missing runtime APIs (e.g. `Array.prototype.findLast`) with code; syntax cannot be polyfilled, APIs can.

| Tool | Role |
| --- | --- |
| Babel | The classic transpiler, plugin-based; still used by some React/Jest setups |
| SWC, esbuild, Oxc | Fast Rust/Go transpilers used inside Vite, Next.js, Rspack |
| TypeScript `tsc` | Type checks; can also emit JS |
| core-js | Polyfill library |

**browserslist** is a shared config that tells Babel, Autoprefixer, and other tools which browsers to support:

```json
{ "browserslist": ["defaults", "not dead"] }
```

```bash
npx browserslist "defaults"     # show the resolved browser list
```

Vite uses its own `build.target` (modern "baseline widely available" browsers by default); `@vitejs/plugin-legacy` adds support for old browsers. Most apps today target evergreen browsers and need little transpiling.

## 11. Source Maps

Production code is bundled and minified (`a.b(c)`), so stack traces are unreadable. A **source map** (`app.js.map`) maps generated code back to original files, lines and names. DevTools loads it automatically when the bundle ends with `//# sourceMappingURL=app.js.map`.

| Option | Use |
| --- | --- |
| Dev | Always on (fast, inline maps) |
| Production public maps | Easier debugging, but exposes original source |
| Production "hidden" maps | Generated but not referenced; uploaded to error tracking (Sentry etc.) only |
| None | Smallest exposure, hardest debugging |

**Coming from C#:** source maps play the role of `.pdb` files.

## 12. ESLint

ESLint statically analyses code for bugs and bad patterns. **ESLint 9+ uses "flat config"** in `eslint.config.js` (the old `.eslintrc` format is deprecated).

```bash
npm install -D eslint @eslint/js globals
```

```js
// eslint.config.js
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'coverage/'] },
  js.configs.recommended,                            // the recommended rule set
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-implied-eval': 'error',
    },
  },
];
```

```bash
npx eslint .            # report
npx eslint . --fix      # auto-fix what can be fixed
```

**Common rules worth knowing**

| Rule | Catches |
| --- | --- |
| `no-undef` | Typos in variable names, missing imports |
| `no-unused-vars` | Dead variables and imports |
| `eqeqeq` | `==` coercion surprises |
| `prefer-const`, `no-var` | Accidental reassignment, function-scoped `var` |
| `no-implicit-coercion` | `+str`, `!!x` (style choice) |
| `no-await-in-loop` | Serial awaits that could be parallel |
| `no-shadow` | Inner variable hides outer one |
| `require-await` | `async` function that never awaits |

Add plugin configs as needed: `eslint-plugin-react-hooks` (rules of hooks), `typescript-eslint`, `eslint-plugin-import`. Each severity is `"off"`, `"warn"` or `"error"`. **Coming from C#:** ESLint is Roslyn analyzers + `.editorconfig` rule severities.

## 13. Prettier and EditorConfig

**Prettier** is an opinionated formatter: it reprints code in one consistent style so code reviews never discuss formatting. Let Prettier own formatting and ESLint own code quality (do not enable ESLint stylistic rules that fight Prettier; `eslint-config-prettier` turns them off).

```bash
npm install -D prettier eslint-config-prettier
```

```json
// .prettierrc
{
  "singleQuote": true,
  "semi": true,
  "printWidth": 100,
  "trailingComma": "all"
}
```

```bash
npx prettier --write .       # format
npx prettier --check .       # CI: fail if unformatted
```

**EditorConfig** (`.editorconfig`) sets basic editor behaviour across all editors and languages (also understood by Visual Studio and Rider, so it can be shared with a .NET repo):

```text
root = true

[*]
indent_style = space
indent_size = 2
end_of_line = lf
charset = utf-8
insert_final_newline = true
trim_trailing_whitespace = true

[*.cs]
indent_size = 4
```

Enable "format on save" in VS Code with the Prettier and ESLint extensions.

## 14. Husky and lint-staged (Pre-commit Hooks)

Run lint and format only on the files being committed, so bad code never reaches the repo.

```bash
npm install -D husky lint-staged
npx husky init               # creates .husky/pre-commit and adds "prepare": "husky" script
```

```text
# .husky/pre-commit
npx lint-staged
```

```json
// package.json
{
  "lint-staged": {
    "*.js": ["eslint --fix", "prettier --write"],
    "*.{css,md,json}": "prettier --write"
  }
}
```

Hooks can be skipped locally (`git commit --no-verify`), so **CI must run the same checks** (`npm run lint`, `prettier --check`, tests).

## 15. TypeScript as the Next Step

TypeScript adds static types on top of JavaScript and compiles away to plain JS. For a C# developer it is the most natural next step: interfaces, generics, union types, and compile-time errors for the bugs JavaScript only shows at run time.

```ts
interface Claim {
  id: number;
  patient: string;
  amount: number;
  approved: number | null;
  status: 'Settled' | 'Pending' | 'Approved' | 'Rejected';
}

const pendingTotal = (claims: Claim[]): number =>
  claims.filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0);
```

Vite, Vitest and ESLint (via `typescript-eslint`) all support TypeScript out of the box; type checking runs with `tsc --noEmit`. See "TypeScript for React" in the React section for a full guide.

## 16. Recommended Setup for a New Project

```bash
npm create vite@latest claims-ui -- --template vanilla     # or react-ts for React + TypeScript
cd claims-ui
npm install
npm install -D eslint @eslint/js globals prettier eslint-config-prettier vitest husky lint-staged
npx husky init
echo "24" > .nvmrc
```

| Concern | Choice |
| --- | --- |
| Node | Current LTS (24), pinned in `.nvmrc` and `engines` |
| Package manager | npm (or pnpm), lockfile committed, `npm ci` in CI |
| Dev server and build | Vite |
| Language | JavaScript with `"type": "module"`, or TypeScript |
| Lint | ESLint flat config + recommended + framework plugins |
| Format | Prettier + `eslint-config-prettier`, EditorConfig |
| Tests | Vitest (+ Testing Library, Playwright for E2E) |
| Hooks | Husky + lint-staged |
| CI | `npm ci`, `npm run lint`, `npx prettier --check .`, `npm test -- --run`, `npm run build`, `npm audit` |

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "lint": "eslint .",
    "format": "prettier --write .",
    "format:check": "prettier --check .",
    "test": "vitest",
    "ci": "npm run lint && npm run format:check && vitest --run && npm run build",
    "prepare": "husky"
  }
}
```

## 17. Practice

**1. Which versions does each range accept?** `^2.3.1`, `~2.3.1`, `^0.3.1` against 2.3.9, 2.4.0, 3.0.0, 0.3.5, 0.4.0.

```js
// ^2.3.1 → 2.3.9 yes, 2.4.0 yes, 3.0.0 no
// ~2.3.1 → 2.3.9 yes, 2.4.0 no,  3.0.0 no
// ^0.3.1 → 0.3.5 yes, 0.4.0 no   (caret locks the first non-zero part)
```

**2. Add a `check` script** that lints, then runs tests once, and fails fast.

```json
{ "scripts": { "check": "eslint . && vitest --run" } }
```

**3. Make this tree-shakeable** so only `formatInr` is bundled.

```js
// Before (CommonJS + object export)
module.exports = { formatInr, heavyChartHelper };

// After (named ESM exports, no top-level side effects)
export function formatInr(n) { /* ... */ }
export function heavyChartHelper() { /* ... */ }
// consumer: import { formatInr } from './utils.js';
```

**4. Lazy-load an export module** only when the user clicks "Export CSV".

```js
exportBtn.addEventListener('click', async () => {
  const { toCsv } = await import('./export-csv.js');
  const blob = new Blob([toCsv(claims)], { type: 'text/csv' });
  window.open(URL.createObjectURL(blob));
});
```

**5. Write an ESLint flat config** that ignores `dist/`, uses the recommended rules, and makes `==` an error.

```js
import js from '@eslint/js';
export default [
  { ignores: ['dist/'] },
  js.configs.recommended,
  { rules: { eqeqeq: 'error' } },
];
```

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `dependencies` are needed at runtime; `devDependencies` are build and test tools.
- `^` allows minor and patch updates, `~` allows patch only; below 1.0 caret is stricter.
- Commit `package-lock.json`; use `npm ci` in CI for exact, clean installs.
- npm, pnpm and Yarn solve the same problem; pnpm is faster and stricter. Use one per repo.
- Bundlers resolve bare imports, transform JSX/TS, tree shake, split code, minify and hash file names.
- Vite serves native ESM in dev and bundles for production; webpack is the configurable veteran; esbuild is the fast engine underneath many tools.
- Tree shaking needs ES modules and side-effect-free code; code splitting uses dynamic `import()`.
- Source maps map minified code back to sources; decide deliberately whether to publish them.
- ESLint finds bugs (flat config in `eslint.config.js`); Prettier formats; EditorConfig sets editor basics.
- Pre-commit hooks are convenience; CI is the real gate.

**Cheat sheet**

```js
// npm init -y | npm i pkg | npm i -D tool | npm ci | npm run build | npx tool
// "^1.4.2" = >=1.4.2 <2.0.0     "~1.4.2" = >=1.4.2 <1.5.0
// npm create vite@latest app -- --template react-ts
import { defineConfig } from 'vite';
export default defineConfig({ server: { proxy: { '/api': 'https://localhost:7080' } } });

const { renderReport } = await import('./report.js');    // code splitting
import.meta.env.VITE_API_URL;                             // public build-time env var

// eslint.config.js
import js from '@eslint/js';
export const config = [{ ignores: ['dist/'] }, js.configs.recommended, { rules: { eqeqeq: 'error' } }];
// npx eslint . --fix | npx prettier --write . | npx husky init
```

**Checklist**

- [ ] Use `npm init`, `install`, `install -D`, `run`, `ci` and `npx` correctly
- [ ] Explain the main `package.json` fields including `type`, `exports`, `engines`
- [ ] Read caret and tilde ranges, including 0.x versions
- [ ] Explain why the lockfile is committed and when to use `npm ci`
- [ ] Explain what a bundler does and why Vite is fast in development
- [ ] Demonstrate tree shaking and code splitting with dynamic `import()`
- [ ] Explain transpiling vs polyfilling, browserslist and source maps
- [ ] Set up ESLint flat config, Prettier and EditorConfig
- [ ] Add Husky + lint-staged and mirror the checks in CI

**Interview questions (short answers)**

1. **What is `package.json`?** The project manifest: name, version, scripts, dependencies, module type and tool config.
2. **What is `package-lock.json` for?** It pins the exact resolved version and integrity hash of every package so installs are reproducible.
3. **`npm install` vs `npm ci`?** `install` resolves ranges and may update the lockfile; `ci` installs exactly from the lockfile, cleans `node_modules` first and fails on mismatch.
4. **`^` vs `~`?** Caret allows minor and patch updates within the same major; tilde allows only patch updates.
5. **dependencies vs devDependencies?** Runtime packages vs build/test tooling; consumers of a library install only `dependencies`.
6. **What does `npx` do?** Runs a package binary, from local `node_modules/.bin` or downloaded on the fly.
7. **Why do we need bundlers if browsers support ES modules?** To resolve bare imports, transform JSX/TS/CSS, reduce requests, tree shake, minify, split code and add cache-busting hashes.
8. **Why is Vite's dev server fast?** It serves source files as native ES modules on demand instead of bundling the whole app first, and pre-bundles dependencies once.
9. **What is tree shaking?** Removing unused exports at build time; it relies on static ES module imports and no side effects.
10. **What is code splitting?** Splitting the bundle into chunks loaded on demand, typically with dynamic `import()`.
11. **Transpiling vs polyfilling?** Transpiling rewrites new syntax into old syntax; polyfilling adds missing APIs at runtime.
12. **What is a source map?** A file mapping generated/minified code to original sources for debugging.
13. **ESLint vs Prettier?** ESLint finds code-quality problems and bugs; Prettier only formats code.
14. **What is ESLint flat config?** The ESLint 9+ configuration format: an array of config objects exported from `eslint.config.js`.
15. **Why use lint-staged?** It runs linters only on staged files, keeping pre-commit hooks fast.
