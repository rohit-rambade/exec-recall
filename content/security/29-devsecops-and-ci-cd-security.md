# DevSecOps & CI/CD Security

Build security checks into the Claims platform's pipeline (dependency review, CodeQL, secret scanning, package audits, container and IaC scanning, DAST) and secure the pipeline itself, because a compromised build system can ship malicious code to production with a valid signature.

## 1. Shift Left: Security in Every Stage

DevSecOps means security is part of the normal delivery flow, owned by the team, automated where possible. "Shift left" means catching issues earlier (left on the timeline), where they are cheaper to fix: a SQL injection found by an analyzer in the IDE costs minutes; the same bug found in production costs an incident.

```mermaid
graph LR
  A["Commit<br/>pre-commit hooks<br/>secret scan"] --> B["Build<br/>analyzers as errors<br/>lock files"]
  B --> C["Test<br/>unit + authz tests"]
  C --> D["Scan<br/>CodeQL, SCA,<br/>container, IaC"]
  D --> E["Deploy to staging<br/>ZAP baseline"]
  E --> F["Approve<br/>environment rules"]
  F --> G["Deploy to prod<br/>signed artifact,<br/>monitoring"]
```

| Stage | Checks | Fails the build when |
| --- | --- | --- |
| Commit / push | Secret scanning push protection, pre-commit hooks | A secret pattern is pushed |
| PR | Dependency review, CodeQL, analyzers, unit and authorization tests | New High/Critical vulnerability, failing test |
| Build | `dotnet list package --vulnerable`, `npm audit`, container scan, IaC scan | High/Critical above agreed threshold |
| Staging | ZAP baseline, smoke tests | Any rule configured as `FAIL` |
| Release | Environment approval, signed artifacts, provenance | Missing approval or signature |
| Run | Monitoring, Defender alerts, dependency alerts on `main` | (Alerts, not gates) |

**Gate design**

- Start with **warn-only**, measure the noise, then turn the reliable checks into blocking gates.
- Block on **new** High/Critical findings; track existing ones as backlog with owners and dates. Otherwise the first scan fails forever and people learn to bypass it.
- Every exception needs a reason, an owner and an expiry date.

## 2. A Security Workflow for the Claims Platform

The repo contains `src/ClaimsApi` (.NET 10), `src/claims-portal` (Angular), a `Dockerfile` and `infra/` (Bicep or Terraform). Version numbers of actions and tools below are illustrative; check each project's current release, and pin by SHA (section 4).

```yaml
# .github/workflows/security.yml
name: security
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read                 # default for every job: read-only

jobs:
  dependency-review:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write       # to comment the summary on the PR
    steps:
      - uses: actions/checkout@v4
      - uses: actions/dependency-review-action@v4
        with:
          fail-on-severity: high
          deny-licenses: GPL-3.0, AGPL-3.0
          comment-summary-in-pr: on-failure

  codeql:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write     # upload SARIF results
    strategy:
      matrix:
        language: [csharp, javascript-typescript]
    steps:
      - uses: actions/checkout@v4
      - uses: github/codeql-action/init@v3
        with:
          languages: ${{ matrix.language }}
          queries: security-extended
      - uses: github/codeql-action/autobuild@v3
      - uses: github/codeql-action/analyze@v3

  dotnet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: '10.0.x'
      - run: dotnet restore src/ClaimsApi --locked-mode     # fail if lock file is out of date
      - run: dotnet build src/ClaimsApi -c Release --no-restore -warnaserror
      - run: dotnet test tests/ClaimsApi.Tests -c Release
      - name: Vulnerable NuGet packages
        run: |
          dotnet list src/ClaimsApi package --vulnerable --include-transitive | tee vuln.txt
          if grep -qE "High|Critical" vuln.txt; then echo "High/Critical vulnerable package"; exit 1; fi

  npm:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: src/claims-portal
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci --ignore-scripts          # reproducible, no install scripts
      - run: npm audit --audit-level=high --omit=dev

  container:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker build -t claims-api:${{ github.sha }} -f src/ClaimsApi/Dockerfile .
      - name: Trivy image scan
        uses: aquasecurity/trivy-action@0.28.0     # pin by SHA in real use
        with:
          image-ref: claims-api:${{ github.sha }}
          severity: CRITICAL,HIGH
          ignore-unfixed: true
          exit-code: '1'

  iac:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Checkov
        uses: bridgecrewio/checkov-action@v12
        with:
          directory: infra/
          soft_fail: false

  zap-baseline:
    if: github.ref == 'refs/heads/main'
    needs: [dotnet, npm, container]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: ZAP baseline against staging
        uses: zaproxy/action-baseline@v0.14.0
        with:
          target: https://claims-staging.example.test
          rules_file_name: .zap/rules.tsv     # WARN / FAIL / IGNORE per rule
          fail_action: true
```

**Notes**

- **Dependency review** compares the PR's dependency changes with the advisory database and blocks a PR that *adds* a vulnerable or disallowed-licence package.
- **Secret scanning and push protection** are repository settings, not workflow steps: enable them under *Settings > Code security* (availability depends on public/private and your GitHub plan; check current docs). Push protection rejects a `git push` that contains a recognised secret pattern.
- `dotnet list package --vulnerable` prints severities; the `grep` gate is deliberately simple. You can also set `<NuGetAudit>true</NuGetAudit>` and `<NuGetAuditLevel>high</NuGetAuditLevel>` so `dotnet restore` warns (and with warnings-as-errors, fails) on vulnerable packages.
- **Trivy** scans OS packages and app dependencies in the image; Grype or Microsoft Defender for Containers are alternatives. Tool names, versions and ownership change; check before adopting.
- The ZAP baseline target must be an environment you own. The staging deployment job is omitted here for brevity.

## 3. Least-Privilege `GITHUB_TOKEN` and OIDC to Azure

### `GITHUB_TOKEN` permissions

Every workflow run gets a `GITHUB_TOKEN`. If an attacker gets code running in your job (a malicious dependency, a poisoned action), they get that token. Make it as weak as possible.

```yaml
permissions: {}                # top level: nothing

jobs:
  build:
    permissions:
      contents: read           # only what this job needs
  release:
    permissions:
      contents: write          # create a release
      id-token: write          # OIDC (next section)
```

Also set the organisation/repository default to **read-only** for the workflow token, and disable "Allow GitHub Actions to create and approve pull requests" unless needed.

### OIDC instead of stored cloud credentials

The old way stored an Azure service principal secret (`AZURE_CREDENTIALS`) in GitHub. That is a long-lived credential anyone with access to secrets, or any compromised step, can steal and reuse.

With **OpenID Connect (workload identity federation)** GitHub issues a short-lived signed token per job, and Microsoft Entra ID exchanges it for an Azure access token only if the token's subject matches a federated credential you configured (for example `repo:contoso/claims:environment:production`).

```mermaid
sequenceDiagram
  participant Job as GitHub Actions job
  participant GH as GitHub OIDC provider
  participant Entra as Microsoft Entra ID
  participant Azure as Azure (App Service)
  Job->>GH: Request ID token (id-token: write)
  GH-->>Job: Signed JWT (sub = repo + environment)
  Job->>Entra: Exchange JWT for access token
  Entra-->>Job: Short-lived Azure token (if sub matches)
  Job->>Azure: Deploy with that token
```

```yaml
deploy:
  runs-on: ubuntu-latest
  environment: production          # environment protection rules apply
  permissions:
    contents: read
    id-token: write
  steps:
    - uses: azure/login@v2
      with:
        client-id: ${{ vars.AZURE_CLIENT_ID }}        # not secrets: these are identifiers
        tenant-id: ${{ vars.AZURE_TENANT_ID }}
        subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
    - run: az webapp deploy --resource-group rg-claims-prod --name app-claims-api --src-path app.zip
```

Give the deployment identity the smallest Azure role at the smallest scope (for example *Website Contributor* on the one App Service, not *Owner* on the subscription). Bind the federated credential to the `production` environment so only jobs that passed environment approval can deploy.

## 4. Securing the Pipeline Itself

### Pin actions by commit SHA

Tags like `@v4` are mutable: whoever controls the action's repo can move the tag to new code. In 2025 a widely used third-party action had its tags repointed to code that dumped CI secrets into logs, which hit every workflow referencing it by tag.

```yaml
# Mutable: trusts whatever v4 points to today
- uses: actions/checkout@v4

# Immutable: exact code you reviewed; comment records the version
- uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683  # v4.2.2
```

Dependabot (`package-ecosystem: github-actions`) updates SHA pins with PRs, so pinning does not mean freezing. Prefer actions from GitHub, Microsoft or well-known publishers; review the source of anything else. The SHA above is illustrative; take the real one from the release you review.

### Protected branches and required reviews

- Protect `main` with a ruleset: require PRs, at least one approving review (two for `infra/` and workflow files via CODEOWNERS), required status checks (the security workflow), dismiss stale approvals on new commits, block force pushes and deletions.
- Add `.github/workflows/` and `infra/` to `CODEOWNERS` with the platform/security team, since changing a workflow is changing what runs with production credentials.
- Require signed commits if your organisation supports it.

### Environment protection rules

GitHub **environments** (`staging`, `production`) can require named reviewers, a wait timer, and restrict which branches may deploy. Environment secrets are only released to jobs that pass these rules. Combine with OIDC subjects bound to the environment.

### `pull_request_target` pitfalls

`pull_request` runs a fork's PR with a read-only token and no secrets. `pull_request_target` runs in the context of the **base** repository, with secrets and a write token, so that it can label or comment on fork PRs.

```yaml
# DANGEROUS: privileged trigger + checking out and running the fork's code
on: pull_request_target
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.head.sha }}   # untrusted code
      - run: npm ci && npm test                             # runs attacker's scripts with your secrets
```

**Fix:** use `pull_request` for building and testing untrusted code. Use `pull_request_target` only for jobs that never check out or execute the PR's code (labelling, commenting), with minimal permissions. Similarly, never interpolate untrusted event fields (PR title, branch name, issue body) directly into `run:` scripts:

```yaml
# Vulnerable to script injection via a crafted PR title
- run: echo "Title: ${{ github.event.pull_request.title }}"

# Safe: pass through an environment variable; the shell treats it as data
- run: echo "Title: $PR_TITLE"
  env:
    PR_TITLE: ${{ github.event.pull_request.title }}
```

### Self-hosted runner risks

- A job on a self-hosted runner can read the machine, its network and anything left by earlier jobs. A public repository with self-hosted runners lets anyone who opens a PR run code inside your network.
- Use GitHub-hosted runners for untrusted code; never attach self-hosted runners to public repos.
- If you need self-hosted (private network access to deploy), use **ephemeral** runners (one job, then destroyed), dedicated runner groups per repo, no standing admin rights and locked-down egress.

### Artifact signing and provenance

You want to prove that the container running in production was built by *your* pipeline from *this* commit, unchanged.

- **Signing:** Sigstore `cosign` (keyless, using the job's OIDC identity) or Notation with Azure Key Vault keys can sign images in the registry; deployment verifies the signature.
- **Provenance:** an attestation describing how the artifact was built (repo, commit, workflow, builder). GitHub's `actions/attest-build-provenance` produces provenance attestations you verify with `gh attestation verify`.
- **SLSA** (Supply-chain Levels for Software Artifacts) is a framework that grades build integrity in levels; hosted builders with signed, non-forgeable provenance reach the higher build levels. The spec has been revised (v1.0 onwards); check the current levels at slsa.dev.
- **SBOM:** generate a software bill of materials (CycloneDX or SPDX) per build so you can answer "are we affected?" when the next big CVE lands. See Dependency & Supply Chain Security.

```yaml
- uses: actions/attest-build-provenance@v2    # needs id-token: write, attestations: write
  with:
    subject-name: claimsacr.azurecr.io/claims-api
    subject-digest: ${{ steps.push.outputs.digest }}
    push-to-registry: true
```

## 5. Infrastructure as Code Scanning and Policy as Code

### IaC scanning

Misconfigurations in Bicep/Terraform become misconfigurations in Azure. Scan them before they are applied.

| Tool | Scans | Notes |
| --- | --- | --- |
| Checkov | Terraform, Bicep, ARM, Kubernetes, Dockerfiles | Large built-in policy set; custom policies in Python/YAML |
| tfsec | Terraform | Now folded into Trivy (`trivy config`); check current status |
| Trivy `config` | Terraform, Kubernetes, Dockerfiles | One tool for images and IaC |
| PSRule for Azure | Bicep/ARM | Rules based on the Azure Well-Architected Framework |

```hcl
# Flagged: SQL Server open to the internet, no TLS minimum
resource "azurerm_mssql_server" "claims" {
  public_network_access_enabled = true
  minimum_tls_version           = "1.0"
}

# Fixed
resource "azurerm_mssql_server" "claims" {
  public_network_access_enabled = false      # use a private endpoint
  minimum_tls_version           = "1.2"
  azuread_administrator { azuread_authentication_only = true }
}
```

### Policy as code

Rules written as code and enforced automatically, versioned and reviewed like everything else.

- **Azure Policy:** deny or audit resources at deployment (for example "storage accounts must disable public blob access", "SQL must not allow public network access"). Assign at management group or subscription scope so no pipeline can skip it.
- **OPA / Conftest:** Rego policies run against Terraform plans or Kubernetes manifests in CI.
- **Kubernetes admission control:** Pod Security Admission, Kyverno or Gatekeeper reject non-compliant pods.
- **Repository rulesets:** branch protections defined centrally for all repos in the organisation.

CI scanning catches problems early; platform policy (Azure Policy) is the backstop when someone deploys from a laptop.

## 6. Practice

1. **Spot the problem.**
   ```yaml
   on: pull_request_target
   permissions: write-all
   steps:
     - uses: actions/checkout@v4
       with: { ref: "${{ github.event.pull_request.head.ref }}" }
     - run: ./build.sh
   ```
   *Answer:* privileged trigger runs a fork's `build.sh` with a write-all token and secrets. Use `pull_request`, `permissions: contents: read`, and keep privileged jobs away from PR code.

2. **Remove the stored secret.** A workflow uses `secrets.AZURE_CREDENTIALS` (a client secret JSON). What do you change?
   *Answer:* create a federated credential for the repo's `production` environment, add `id-token: write`, use `azure/login` with client/tenant/subscription IDs, delete the client secret.

3. **Gate design.** The first Trivy run reports 140 High findings in the base image. The team wants to switch scanning off. What do you propose?
   *Answer:* switch to a minimal/chiseled base image, use `ignore-unfixed`, block only on new High/Critical, track the remainder with owners.

4. **Script injection.** Why is `run: echo "${{ github.event.issue.title }}"` dangerous, and how do you fix it?
   *Answer:* the expression is expanded into the script before the shell runs, so a title containing shell syntax executes. Pass it via `env:` and use `"$TITLE"`.

5. **Pin it.** Why pin `aquasecurity/trivy-action` by SHA rather than a tag, and how do you keep it updated?
   *Answer:* tags can be moved to malicious code; a SHA is immutable. Dependabot for `github-actions` raises PRs to bump pins.

## 7. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DevSecOps puts automated security checks in every stage; gates block new High/Critical issues, not the whole backlog.
- Run dependency review, CodeQL, package audits, container scans and IaC scans on PRs; ZAP baseline after deploying to staging.
- Enable secret scanning with push protection at repository or organisation level.
- Default `GITHUB_TOKEN` to read-only and grant per-job permissions.
- Use OIDC federation to Azure; delete long-lived cloud secrets from CI.
- Pin third-party actions by SHA and let Dependabot update the pins.
- Never run untrusted PR code under `pull_request_target`; pass event fields to scripts via `env:`.
- Protect branches, require reviews and CODEOWNERS for workflows and infra, use environment approvals for production.
- Sign artifacts and produce provenance and SBOMs; SLSA describes the target maturity (check current spec).
- Policy as code (Azure Policy, OPA) enforces rules even outside the pipeline.

**Cheat sheet**

```text
permissions: {} at top, per-job minimum (contents: read; security-events: write for CodeQL; id-token: write for OIDC)
PR:     dependency-review (fail-on-severity: high) | codeql (security-extended) | build -warnaserror | tests
Build:  dotnet restore --locked-mode | dotnet list package --vulnerable --include-transitive
        npm ci --ignore-scripts | npm audit --audit-level=high --omit=dev
        trivy image (CRITICAL,HIGH, ignore-unfixed, exit-code 1) | checkov -d infra/
Stage:  zaproxy/action-baseline with rules file (WARN/FAIL/IGNORE)
Prod:   environment: production (reviewers) + azure/login via OIDC + signed image + provenance
Never:  pull_request_target + checkout PR head | ${{ untrusted }} inside run: | self-hosted runners on public repos
Pin:    uses: owner/action@<full-sha>  # vX.Y.Z  + Dependabot github-actions
```

**Checklist**

- [ ] Workflow token defaults to read-only; each job declares minimal permissions
- [ ] Azure deployments use OIDC; no client secrets stored in GitHub
- [ ] Third-party actions pinned by SHA and updated by Dependabot
- [ ] Secret scanning and push protection enabled
- [ ] Dependency review, CodeQL, package audits, container and IaC scans run on PRs
- [ ] Gates block new High/Critical; exceptions have owner and expiry
- [ ] `main` protected; CODEOWNERS on workflows and infra; production environment requires approval
- [ ] No `pull_request_target` job executes PR code
- [ ] Images signed with provenance and SBOM; deployment verifies them
- [ ] Azure Policy denies public databases and public storage

**Interview questions (short answers)**

1. **What is DevSecOps?** Integrating security into the DevOps lifecycle, automated and owned by the delivery team rather than a final gate.
2. **What does "shift left" mean?** Finding security issues earlier (IDE, PR) where they are cheaper to fix.
3. **Why restrict `GITHUB_TOKEN` permissions?** Any compromised step gets the token; read-only limits the damage.
4. **Why OIDC instead of a stored service principal secret?** No long-lived secret to leak; tokens are short-lived and bound to repo, branch or environment.
5. **Why pin actions by SHA?** Tags are mutable and can be repointed to malicious code; SHAs are immutable.
6. **What's dangerous about `pull_request_target`?** It runs with base-repo secrets and write token; checking out and running fork code hands those to an attacker.
7. **What is script injection in GitHub Actions?** Untrusted event data interpolated with `${{ }}` into a `run:` script and executed by the shell.
8. **Risks of self-hosted runners?** Persistent machines inside your network can be compromised by untrusted jobs; use ephemeral runners, never on public repos.
9. **What is dependency review?** A PR check that blocks newly added vulnerable or disallowed-licence dependencies.
10. **What does Trivy scan?** Container images (OS and app packages), filesystems and IaC configs for vulnerabilities and misconfigurations.
11. **What is SLSA?** A framework of levels for build integrity and provenance in the software supply chain.
12. **What is build provenance?** A signed statement of how, where and from what source an artifact was built.
13. **What is policy as code?** Security and compliance rules defined in code and enforced automatically (Azure Policy, OPA).
14. **How do you avoid scanners that block every build?** Start in warn mode, block only new High/Critical, track existing findings with owners.
