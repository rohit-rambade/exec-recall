# Dependency & Supply Chain Security

Most of the code in the Claims platform was written by someone else: NuGet packages, npm packages, base images and GitHub Actions. This page covers finding vulnerable packages, NuGet audit and `npm audit`, Dependabot and Renovate, lockfiles, typosquatting and dependency confusion, install scripts, SBOMs, signing and provenance, pinning Actions, evaluating a new dependency and responding when one turns out to be vulnerable.

Tooling in this area changes quickly; check current Microsoft, npm and GitHub docs for exact flags and defaults.

## 1. Why Dependencies Are a Major Risk

A small ASP.NET Core API references perhaps 15 packages directly; a React or Angular portal references 30-60. Each pulls in its own dependencies (**transitive** dependencies), so the real total is often hundreds to over a thousand packages, all running with your app's permissions.

```mermaid
graph TD
    App["ClaimsPortal (React)"] --> A["react-hook-form"]
    App --> B["date-picker-lib"]
    B --> C["moment-like-util"]
    C --> D["tiny-helper (1 maintainer)"]
    D -.->|"compromised update"| X["Malicious code runs in every portal build"]
```

| Risk | Example | Main defence |
| --- | --- | --- |
| Known vulnerability (CVE) | A JSON parser with a denial-of-service bug | Audit tools + fast updates |
| Malicious new version of a real package | Maintainer account phished, bad version published (e.g. the 2025 compromise of popular npm packages such as `chalk` and `debug`) | Lockfiles, delayed adoption, provenance, install-script controls |
| Long-term maintainer takeover | The 2024 `xz-utils` backdoor; `event-stream` (2018) | Evaluate maintainers, SBOM, monitoring |
| Typosquatting | `reqeusts`, `Newtonsoft.Jsonn` | Review new names, lockfiles |
| Dependency confusion | Public package with your internal package's name | Scoped/private feeds, source mapping |
| Compromised build tooling | A tag of a third-party GitHub Action is moved | Pin by SHA, least-privilege tokens |

OWASP Top 10 2021 calls this "Vulnerable and Outdated Components"; the 2025 edition broadens it to software supply chain failures (check the current OWASP list for exact naming).

## 2. Finding Vulnerable .NET Packages

```bash
dotnet list package --vulnerable --include-transitive
dotnet list package --outdated
dotnet list package --deprecated
```

```text
Project `ClaimsApi` has the following vulnerable packages
   [net10.0]:
   Transitive Package          Resolved   Severity   Advisory URL
   > Some.Json.Library         12.0.1     High       https://github.com/advisories/GHSA-xxxx
```

Newer SDKs also offer `dotnet package list --vulnerable` with the same meaning; check the current docs.

**NuGet Audit during restore.** Starting with the .NET 8 SDK (NuGet 6.8), `dotnet restore` checks packages against the GitHub Advisory Database and raises warnings `NU1901`-`NU1904` (low to critical). Later SDKs extended it to transitive packages by default (check current docs for your SDK).

```xml
<!-- Directory.Build.props: apply to every project -->
<Project>
  <PropertyGroup>
    <NuGetAudit>true</NuGetAudit>
    <NuGetAuditMode>all</NuGetAuditMode>          <!-- direct + transitive -->
    <NuGetAuditLevel>moderate</NuGetAuditLevel>   <!-- ignore "low" -->
    <WarningsAsErrors>$(WarningsAsErrors);NU1903;NU1904</WarningsAsErrors>  <!-- fail on high/critical -->
  </PropertyGroup>
</Project>
```

Fixing a vulnerable **transitive** package: update the direct package that brings it in, or, if no fix exists yet, reference the patched version directly (with Central Package Management you can use transitive pinning).

```xml
<!-- Directory.Packages.props -->
<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
    <CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />
    <PackageVersion Include="Some.Json.Library" Version="13.0.3" />  <!-- pinned: patched transitive -->
  </ItemGroup>
</Project>
```

## 3. Finding Vulnerable npm Packages

```bash
npm audit                      # all deps
npm audit --omit=dev           # only what ships to the browser/server at runtime
npm audit --audit-level=high   # non-zero exit only for high/critical (useful in CI)
npm audit fix                  # applies semver-compatible fixes
npm ls some-package            # why is this package here?
```

- `npm audit fix --force` can apply breaking major upgrades; review and test, don't run it blindly in CI.
- Many advisories are for dev-only tools (build, test) that never ship; prioritise runtime dependencies but don't ignore dev ones entirely, since they run on developer machines and CI.
- When a transitive fix is not yet released upstream, `overrides` in `package.json` can force a patched version:

```json
{
  "overrides": {
    "vulnerable-transitive": "2.4.1"
  }
}
```

## 4. Automated Updates: Dependabot and Renovate

Small, frequent updates are far easier to review and roll back than a yearly upgrade.

```yaml
# .github/dependabot.yml
version: 2
updates:
  - package-ecosystem: "nuget"
    directory: "/"
    schedule: { interval: "weekly" }
    groups:
      microsoft:
        patterns: ["Microsoft.*", "System.*"]
    open-pull-requests-limit: 10

  - package-ecosystem: "npm"
    directory: "/portal"
    schedule: { interval: "weekly" }
    groups:
      dev-dependencies:
        dependency-type: "development"

  - package-ecosystem: "github-actions"
    directory: "/"
    schedule: { interval: "weekly" }
```

Dependabot **security updates** (enabled in repository settings) open PRs as soon as an advisory affects you, independent of this schedule.

```json
// renovate.json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": ["config:recommended", "helpers:pinGitHubActionDigests"],
  "minimumReleaseAge": "3 days",
  "packageRules": [
    { "matchUpdateTypes": ["patch"], "matchDepTypes": ["devDependencies"], "automerge": true },
    { "matchPackageNames": ["/^Microsoft\\./"], "groupName": "Microsoft packages" }
  ],
  "vulnerabilityAlerts": { "labels": ["security"] }
}
```

A **minimum release age** (a few days) means most malicious versions are found and removed from the registry before you adopt them. Security fixes can bypass the delay.

## 5. Lockfiles and Reproducible Installs

Without a lockfile, `^4.2.0` resolves to whatever is newest at install time, so CI can build with a version nobody reviewed.

| Ecosystem | Lockfile | Install exactly as locked |
| --- | --- | --- |
| NuGet | `packages.lock.json` (opt-in) | `dotnet restore --locked-mode` |
| npm | `package-lock.json` | `npm ci` |
| pnpm | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` |
| Yarn | `yarn.lock` | `yarn install --immutable` |

```xml
<!-- Directory.Build.props -->
<PropertyGroup>
  <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
  <RestoreLockedMode Condition="'$(CI)' == 'true'">true</RestoreLockedMode>
</PropertyGroup>
```

- Commit lockfiles. Review lockfile diffs in PRs: a new transitive package or a changed `resolved` URL is worth a look.
- In CI use `npm ci` (fails if `package.json` and the lockfile disagree), never `npm install`.

## 6. Typosquatting and Dependency Confusion

**Typosquatting:** a malicious package with a name close to a popular one. Defence: copy names from official docs, review every new dependency in PRs, watch for low download counts and recent creation dates.

**Dependency confusion:** your company has a private package `Claims.Shared` on an internal feed. An attacker publishes `Claims.Shared` version 99.0.0 to nuget.org. If restore checks both feeds and picks the highest version, you get the attacker's package.

**NuGet fix: package source mapping**

```xml
<!-- nuget.config -->
<configuration>
  <packageSources>
    <clear />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
    <add key="claims-internal" value="https://pkgs.dev.azure.com/claims/_packaging/internal/nuget/v3/index.json" />
  </packageSources>
  <packageSourceMapping>
    <packageSource key="claims-internal">
      <package pattern="Claims.*" />          <!-- internal names ONLY from the internal feed -->
    </packageSource>
    <packageSource key="nuget.org">
      <package pattern="*" />
    </packageSource>
  </packageSourceMapping>
</configuration>
```

The most specific pattern wins, so `Claims.*` can never come from nuget.org. Also reserve your ID prefix on nuget.org if you publish publicly.

**npm fix: scopes**

```text
# .npmrc (committed; credentials come from CI secrets or the user's own config)
@claims:registry=https://pkgs.dev.azure.com/claims/_packaging/internal/npm/registry/
```

Name internal packages `@claims/shared-ui`; register the `@claims` scope on the public registry so nobody else can.

## 7. Malicious Install Scripts

npm runs `preinstall`, `install` and `postinstall` scripts of **every** dependency during install, on developer laptops and CI runners, with access to environment variables (tokens), SSH keys and the file system.

```json
{
  "name": "innocent-looking-helper",
  "scripts": { "postinstall": "node setup.js" }
}
```

Defences:

```bash
npm ci --ignore-scripts                # CI: skip lifecycle scripts
npm config set ignore-scripts true     # or in .npmrc
npm rebuild some-native-package        # then explicitly run scripts only for packages that need them
```

- Some package managers have moved toward not running dependency scripts by default and using an allow-list (for example recent pnpm versions); check current docs.
- Keep CI secrets out of the install step: give the install job no deploy credentials, and use short-lived OIDC tokens for deployment.
- NuGet packages do not run arbitrary install scripts in SDK-style projects, but they can ship MSBuild `.targets` files and analyzers that run during build. Review unfamiliar packages that include `build/` folders.

## 8. SBOMs: Know What You Ship

A **Software Bill of Materials** lists every component (name, version, license, hashes) in a build artifact. It lets you answer "are we affected by the new CVE in X?" in minutes instead of days, and many customers and regulators now ask for one.

| Format | Maintained by | Notes |
| --- | --- | --- |
| CycloneDX | OWASP | Security-focused; JSON/XML |
| SPDX | Linux Foundation | ISO standard; strong licensing support |

```bash
# .NET: CycloneDX tool (check the current tool name and flags)
dotnet tool install --global CycloneDX
dotnet CycloneDX ClaimsApi.sln -o ./sbom -F Json

# npm 10+: built-in
npm sbom --sbom-format cyclonedx > portal-sbom.json

# Microsoft's SBOM tool produces SPDX for any build output
sbom-tool generate -b ./publish -bc . -pn ClaimsApi -pv 1.4.0 -ps Claims
```

Generate the SBOM in CI for every release, store it with the artifact, and feed it to a tool (Dependency-Track, GitHub dependency graph) that alerts on new CVEs.

## 9. Signing and Provenance

Signing proves **who** published a package; provenance proves **how and from what source** it was built.

| Mechanism | What it gives you | How to use it |
| --- | --- | --- |
| NuGet repository signatures | nuget.org signs every package | `dotnet nuget verify --all package.nupkg` |
| NuGet author signing + trusted signers | Only accept packages signed by listed authors/repos | `<trustedSigners>` and `signatureValidationMode="require"` in `nuget.config` |
| npm registry signatures | Packages unchanged since publish | `npm audit signatures` |
| npm provenance | Links a package version to the CI run and commit that built it | Publish with `npm publish --provenance` from GitHub Actions |
| Sigstore (cosign, keyless) | Signs artifacts/containers using short-lived OIDC identities | `cosign sign` / `cosign verify` |
| GitHub artifact attestations | Signed build provenance for your own artifacts | `actions/attest-build-provenance` |

```xml
<!-- nuget.config: require signed packages from nuget.org -->
<config>
  <add key="signatureValidationMode" value="require" />
</config>
<trustedSigners>
  <repository name="nuget.org" serviceIndex="https://api.nuget.org/v3/index.json">
    <certificate fingerprint="REPLACE_WITH_CURRENT_NUGET_ORG_FINGERPRINT" hashAlgorithm="SHA256" allowUntrustedRoot="false" />
  </repository>
</trustedSigners>
```

Signing does not mean a package is **safe**: a compromised maintainer account produces validly signed malicious packages. Provenance helps detect builds that did not come from the expected repository.

## 10. Pinning GitHub Actions to Commit SHAs

A tag like `@v4` can be moved by whoever controls that repository. If a third-party action is compromised, every workflow using the tag runs the new code with your repository token and secrets.

```yaml
# .github/workflows/build.yml
permissions:
  contents: read                                   # least privilege by default

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      # BAD: mutable tag
      # - uses: some-org/setup-tool@v2

      # GOOD: full-length commit SHA, with the version as a comment for humans and Dependabot
      - uses: actions/checkout@<full-40-char-commit-sha>   # v4.x.y
        with: { persist-credentials: false }
      - uses: actions/setup-dotnet@<full-40-char-commit-sha>   # v4.x.y
        with: { dotnet-version: "10.0.x" }
      - run: dotnet restore --locked-mode
      - run: dotnet list package --vulnerable --include-transitive
      - run: dotnet build -c Release --no-restore
```

- Use the full 40-character SHA, not a short one.
- Dependabot and Renovate (`helpers:pinGitHubActionDigests`) update SHA-pinned actions and keep the comment in sync.
- Organisation settings can restrict which actions are allowed and can require SHA pinning (check current GitHub docs).
- Set `permissions:` explicitly; the default token should be read-only. More in "DevSecOps & CI/CD Security".

## 11. Evaluating a New Dependency

Before `dotnet add package` or `npm install` on the Claims platform:

| Question | Green flag | Red flag |
| --- | --- | --- |
| Do we need it? | Saves real effort, hard to write correctly (crypto, parsing) | A 10-line helper (`left-pad`) |
| Is it maintained? | Recent releases, issues answered | No commits for years, archived |
| Who maintains it? | Organisation or several maintainers, MFA | Single anonymous maintainer, recent ownership transfer |
| Popularity | Widely used, consistent download history | Very new, name similar to a popular package |
| Security history | Advisories handled quickly; security policy (`SECURITY.md`) | Ignored reports |
| Dependencies | Few, well known | Huge transitive tree for a small feature |
| Install behaviour | No install scripts (npm); no unexpected `build/` targets (NuGet) | `postinstall` that downloads binaries |
| Provenance | Signed / provenance attested, source repo linked | Published from an unknown machine, no repo |
| License | Compatible (MIT, Apache-2.0) | Unclear or incompatible |
| Signals | Good OpenSSF Scorecard score | Low score, no branch protection |

Record the decision in the PR description. A dependency is a long-term commitment.

## 12. Responding to a Vulnerable Dependency

```mermaid
graph LR
    A["Alert: Dependabot / NuGet audit / npm audit / SBOM monitor"] --> B["Triage: are we affected?"]
    B -->|"No: code path not used"| C["Document and suppress with expiry"]
    B -->|"Yes"| D["Patch: update or pin fixed version"]
    D --> E["Test and deploy"]
    E --> F["Check for exploitation in logs"]
    F --> G["Close and record"]
```

1. **Triage:** which apps and versions include it (SBOM search)? Is the vulnerable function reachable? What is the severity and is it being exploited in the wild (check the advisory and the CISA KEV catalogue)?
2. **Patch:** update the direct dependency, or pin the patched transitive version (CPM transitive pinning, npm `overrides`). If no patch exists: mitigate (disable the feature, WAF rule, input restriction) and track it.
3. **Test and deploy** through the normal pipeline, quickly. Your ability to ship a one-line version bump in hours is itself a security control.
4. **Investigate:** if it was exploitable and exposed, look for signs of exploitation in logs (see "Logging, Monitoring & Incident Response").
5. **Malicious package (not just vulnerable):** treat it as an incident: remove it, rotate every secret available to machines that installed it (developer laptops, CI), check for persistence, and rebuild from clean.
6. **Suppress responsibly:** if not affected, document why and set an expiry date for re-review; never blanket-ignore an advisory.

## 13. Practice

1. **Spot the problem.**
   ```yaml
   - run: npm install
   - uses: third-party/deploy-action@main
     with:
       token: ${{ secrets.PROD_DEPLOY_TOKEN }}
   ```
   *Answer:* `npm install` ignores the lockfile's guarantees (use `npm ci`), install scripts run with secrets potentially in the environment, and the action is pinned to a moving branch while receiving a production token. Use `npm ci --ignore-scripts`, pin the action by SHA, and use OIDC short-lived credentials.

2. **Your internal feed has `Claims.Auth` 1.2.0. A build suddenly restores `Claims.Auth` 99.0.0. What happened and how do you prevent it?** *Answer:* Dependency confusion from a public feed. Use package source mapping so `Claims.*` resolves only from the internal feed, and reserve the prefix publicly.

3. **`dotnet list package --vulnerable` reports nothing, but the GitHub advisory names a package in your app. Why?** *Answer:* It's transitive; add `--include-transitive` (and enable `NuGetAuditMode=all`).

4. **A new advisory affects a library in the portal. How do you find every affected app in an hour?** *Answer:* Query stored SBOMs (or the dependency graph) for the package and version range.

5. **Evaluate:** a PR adds `react-fancy-date` (2 weeks old, one maintainer, `postinstall` downloads a binary, 120 weekly downloads) to format dates. *Answer:* Reject: high risk for little value. Use `Intl.DateTimeFormat` or an established library.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Most of your code is dependencies, mostly transitive; their vulnerabilities and compromises are yours.
- Audit continuously: NuGet audit on restore, `dotnet list package --vulnerable --include-transitive`, `npm audit`.
- Automate small updates (Dependabot/Renovate) and use a minimum release age for non-security updates.
- Commit lockfiles; use `dotnet restore --locked-mode` and `npm ci` in CI.
- Prevent dependency confusion with package source mapping and npm scopes.
- Install scripts run arbitrary code; disable them in CI where possible and keep secrets out of install steps.
- Generate SBOMs per release; verify signatures and provenance.
- Pin GitHub Actions to full commit SHAs and restrict token permissions.
- Evaluate new dependencies deliberately; respond to advisories with a practised process.

**Cheat sheet**

```text
.NET  dotnet list package --vulnerable --include-transitive
      <NuGetAudit>true</NuGetAudit> <NuGetAuditMode>all</NuGetAuditMode> WarningsAsErrors NU1903;NU1904
      <RestorePackagesWithLockFile>true</...>   dotnet restore --locked-mode
      nuget.config <packageSourceMapping>: Claims.* -> internal feed only
      CPM: CentralPackageTransitivePinningEnabled to pin patched transitive versions
npm   npm ci   npm audit --omit=dev --audit-level=high   npm audit signatures
      npm ci --ignore-scripts      "overrides": { "pkg": "x.y.z" }      @claims:registry=...
      npm publish --provenance     npm sbom --sbom-format cyclonedx
SBOM  CycloneDX (OWASP) / SPDX (ISO); dotnet CycloneDX; sbom-tool
Actions  uses: owner/action@<40-char SHA>  # vX.Y.Z    permissions: contents: read
Bots  Dependabot (nuget, npm, github-actions)  Renovate minimumReleaseAge
```

**Checklist**

- [ ] NuGet audit enabled for direct and transitive packages; high/critical fail the build
- [ ] `npm audit` runs in CI with a sensible threshold
- [ ] Dependabot or Renovate configured for NuGet, npm and GitHub Actions
- [ ] Lockfiles committed; CI uses locked/frozen installs
- [ ] Package source mapping and npm scopes protect internal package names
- [ ] Install scripts disabled in CI or limited to an allow-list
- [ ] SBOM generated and stored for every release
- [ ] GitHub Actions pinned to SHAs with least-privilege `permissions`
- [ ] New-dependency review checklist used in PRs
- [ ] Documented process for vulnerable and malicious dependency response

**Interview questions (short answers)**

1. **What is a transitive dependency?** A package your dependencies depend on; you didn't choose it directly but it runs in your app.
2. **How do you list vulnerable NuGet packages including transitive ones?** `dotnet list package --vulnerable --include-transitive`, or NuGet audit during restore with `NuGetAuditMode=all`.
3. **What does `npm ci` do differently from `npm install`?** Installs exactly from the lockfile, fails if it disagrees with `package.json`, and starts from a clean `node_modules`.
4. **What is dependency confusion?** A public package published with the same name as an internal one, chosen by the resolver (often by higher version).
5. **How does NuGet package source mapping help?** It restricts which feed each package name pattern may come from.
6. **What is typosquatting?** Publishing a malicious package with a name similar to a popular one to catch typos.
7. **Why are npm install scripts dangerous?** They run arbitrary code on install, with access to the machine's secrets and files.
8. **What is an SBOM?** A machine-readable inventory of all components in a build, in CycloneDX or SPDX format.
9. **Signing vs provenance?** Signing shows who published; provenance shows which source and build process produced the artifact.
10. **Why pin GitHub Actions by SHA?** Tags and branches can be moved to malicious code; a commit SHA is immutable.
11. **What is a minimum release age?** Waiting a few days before adopting a new version so malicious or broken releases are caught first.
12. **How do you fix a vulnerable transitive package with no direct update?** Pin the patched version directly (CPM transitive pinning or npm `overrides`), test, and track upstream.
13. **What do you do if a malicious package was installed?** Treat it as an incident: remove it, rotate all secrets on affected machines and CI, investigate, rebuild clean.
14. **What makes a dependency risky to adopt?** Single or new maintainer, little use, install scripts, large dependency tree, no provenance, poor maintenance.
15. **Which OWASP Top 10 category covers this?** "Vulnerable and Outdated Components" (2021), broadened to software supply chain failures in the 2025 edition (check current naming).
