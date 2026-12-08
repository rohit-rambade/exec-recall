# Secrets Management

Where the Claims platform's connection strings, API keys, JWT signing keys and certificates should live in development, CI and production; how to remove stored secrets altogether with managed identities and OIDC federation; how to rotate them; and what to do when one leaks.

## 1. What Counts as a Secret

A **secret** is any value that grants access or proves identity, so that anyone holding it can act as your app.

| Secret | Claims platform example | Impact if leaked |
| --- | --- | --- |
| Database connection string with password | `Server=...;User Id=claims_app;Password=...` | Read/modify all patient and claim data |
| JWT signing key (symmetric HS256) | `Jwt:SigningKey` | Attacker mints tokens as any user, including Admin |
| Private keys / certificates (`.pfx`) | TLS cert, mTLS client cert, token-signing cert | Impersonate the API or a trusted service |
| Cloud credentials | Storage account key, service principal client secret | Access to blob storage holding claim documents |
| Third-party API keys | SMS gateway, email provider, hospital directory API | Abuse billed to you, data access, spam |
| Webhook shared secrets | HMAC secret shared with a hospital system | Forged webhooks |
| Encryption keys | AES key for column encryption, Data Protection keys | Decrypt protected data |
| OAuth client secrets | Confidential client for the BFF | Impersonate the app to the identity provider |

**Not secrets:** public keys, the OIDC authority URL, the SPA's OAuth client id, Key Vault URI, feature flags. Keeping these in normal configuration is fine.

## 2. Why Not in Source, `appsettings.json` or Front-End Code

```json
// VULNERABLE: appsettings.json committed to git
{
  "ConnectionStrings": {
    "ClaimsDb": "Server=prod-sql01;Database=TechNotesDb;User Id=sa;Password=P@ssw0rd2024!"
  },
  "Jwt": { "SigningKey": "this-is-my-super-secret-signing-key-123" },
  "Sms": { "ApiKey": "sk_live_51Hxxxx" }
}
```

- **Git never forgets.** Deleting the line in the next commit leaves it in history, in every clone, fork, CI cache and backup.
- **Repositories get shared:** contractors, open-sourcing, a public fork, a leaked laptop, a misconfigured CI log.
- **Config files get copied** into Docker images, artifacts and support tickets.
- **Front-end code is public** (section 10).
- The same secret is often reused across environments, so a dev leak becomes a production incident.

```json
// FIXED: appsettings.json holds only non-secret settings and placeholders
{
  "ConnectionStrings": { "ClaimsDb": "" },
  "KeyVault": { "Uri": "https://kv-claims-prod.vault.azure.net/" },
  "Jwt": { "Issuer": "https://login.claims.example", "Audience": "claims-api" }
}
```

## 3. Leaked-Secret Incident Patterns

Common ways secrets escape (seen repeatedly in public incident reports and secret-scanning statistics):

| Pattern | Example |
| --- | --- |
| Committed config or `.env` file | `.env` not in `.gitignore`; `appsettings.Development.json` with a real cloud key |
| Hard-coded in code or tests | `const string ApiKey = "..."` in an integration test |
| Baked into images | `COPY . .` copies `.env` into a public container image; secrets in `ENV`/`ARG` layers visible via `docker history` |
| CI/CD logs | `echo $CONNECTION_STRING` for debugging; verbose tool output |
| Front-end bundles | `REACT_APP_`/`VITE_` variable holding a server-side API key |
| Chat, tickets, wikis | Connection string pasted into a support ticket or team chat |
| Public package or gist | Publishing a package that includes a local config file |
| Overly broad, long-lived keys | Storage account key with full access and no expiry |

Automated scanners crawl public repositories and package registries constantly, so assume a secret pushed to a public location is compromised within minutes.

## 4. Local Development

**User Secrets** (`dotnet user-secrets`) store values in your user profile, outside the project folder, and are loaded automatically in the `Development` environment.

```bash
cd src/ClaimsApi
dotnet user-secrets init                                     # adds <UserSecretsId> to the .csproj
dotnet user-secrets set "ConnectionStrings:ClaimsDb" "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;Encrypt=True;TrustServerCertificate=True"
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"
dotnet user-secrets list
```

- Stored as plain JSON under `%APPDATA%\Microsoft\UserSecrets\<id>\secrets.json` (Windows) or `~/.microsoft/usersecrets/<id>/secrets.json`. **Not encrypted**; it only keeps secrets out of the repo.
- Use development-only values (local SQL, test API keys). Never copy production secrets to laptops.

**Environment variables** are read by the default configuration (`__` maps to `:`):

```bash
export ConnectionStrings__ClaimsDb="Server=localhost;Database=TechNotesDb;..."
export Jwt__SigningKey="dev-only-key"
```

**`.env` files** (Node, Docker Compose, front-end tooling) must be git-ignored, with a committed template:

```text
# .gitignore
.env
.env.*
!.env.example
appsettings.*.local.json
*.pfx
secrets.json
```

```text
# .env.example (committed, no real values)
SMS_API_KEY=
DB_PASSWORD=
```

Pre-commit secret scanning (section 8) catches the cases where `.gitignore` is forgotten.

## 5. Production: Azure Key Vault and Managed Identities

**Key Vault as a configuration provider** loads secrets into `IConfiguration` so code reads `builder.Configuration["Jwt:SigningKey"]` as usual.

```csharp
// Packages: Azure.Extensions.AspNetCore.Configuration.Secrets, Azure.Identity
var builder = WebApplication.CreateBuilder(args);

if (!builder.Environment.IsDevelopment())
{
    builder.Configuration.AddAzureKeyVault(
        new Uri(builder.Configuration["KeyVault:Uri"]!),
        new DefaultAzureCredential(),
        new AzureKeyVaultConfigurationOptions
        {
            ReloadInterval = TimeSpan.FromMinutes(30)    // pick up rotated values
        });
}
```

Key Vault secret names can't contain `:`, so use `--`: a secret named `Jwt--SigningKey` maps to `Jwt:SigningKey`, and `ConnectionStrings--ClaimsDb` to `ConnectionStrings:ClaimsDb`.

**Managed identity: no secret to store.** The best secret is the one that doesn't exist. Azure gives your App Service / Container App / VM an identity; `DefaultAzureCredential` gets tokens for it automatically. Grant that identity access to Key Vault, SQL and Storage, and there's no password anywhere.

```mermaid
sequenceDiagram
    participant App as Claims API (managed identity)
    participant IMDS as Azure identity endpoint
    participant EntraID as Microsoft Entra ID
    participant SQL as Azure SQL
    App->>IMDS: Request token for database.windows.net
    IMDS->>EntraID: (platform-managed credential)
    EntraID-->>App: Short-lived access token
    App->>SQL: Connect with token (no password)
```

```text
Passwordless connection strings:
SQL:     Server=tcp:claims-sql.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True
Storage: new BlobServiceClient(new Uri("https://claimsdocs.blob.core.windows.net"), new DefaultAzureCredential())
```

| Practice | Why |
| --- | --- |
| One vault per app per environment | Blast radius; dev can't read prod |
| Azure RBAC on the vault, least privilege (e.g. "Key Vault Secrets User" for read; check current role names) | App can read, not delete or list everything |
| Soft delete + purge protection | Recover from accidental deletion |
| Private endpoint / firewall | Vault not reachable from the internet |
| Diagnostic logs to your SIEM | Detect unusual secret reads |
| Expiry dates on secrets | Forces rotation |

`DefaultAzureCredential` tries several sources in order (environment, workload identity, managed identity, developer tools). In production consider `ManagedIdentityCredential` explicitly so it can't silently fall back to something unexpected.

Other clouds have equivalents (AWS Secrets Manager / IAM roles, Google Secret Manager / service accounts, HashiCorp Vault).

## 6. Kubernetes Secrets Caveats

| Myth | Reality |
| --- | --- |
| "Kubernetes Secrets are encrypted" | Values are only **Base64-encoded** in the manifest. Encryption at rest in etcd must be configured (managed clusters often enable it; check) |
| "Only my pod can read it" | Anyone with `get secrets` RBAC in the namespace, or who can create a pod there, can read it |
| "Committing the YAML is fine" | A `Secret` manifest in git is a plaintext secret in git |

Better options:

- **Secrets Store CSI Driver** with the Azure Key Vault provider: mounts Key Vault secrets into pods; source of truth stays in Key Vault.
- **Workload identity** (federated identity for pods) so pods get Azure tokens with no stored credentials.
- If secrets must be in git for GitOps, encrypt them (Sealed Secrets, SOPS) and keep the decryption key out of git.
- Tight RBAC on secrets; avoid passing secrets as environment variables when files are an option (env vars leak into crash dumps and child processes).

See Cloud & Container Security Basics.

## 7. CI/CD: GitHub Actions Secrets and OIDC Federation

**Repository/environment secrets** are encrypted, masked in logs, and not passed to workflows triggered from forks. Scope production secrets to a protected **environment** with required reviewers.

Even better: **don't store long-lived cloud credentials at all.** With **OIDC federation**, GitHub issues a short-lived token per workflow run; Azure trusts it via a federated credential on an app registration or user-assigned managed identity, scoped to your repo and branch/environment.

```yaml
name: deploy-claims-api
on:
  push:
    branches: [main]

permissions:
  id-token: write      # allow requesting the OIDC token
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production          # protection rules + environment-scoped federated credential
    steps:
      - uses: actions/checkout@v4
      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}          # identifiers, not secrets
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - run: az webapp deploy --resource-group rg-claims --name claims-api --src-path ./publish.zip
```

| Approach | Secret stored in GitHub? | Lifetime | Leak impact |
| --- | --- | --- | --- |
| Service principal client secret in `secrets.AZURE_CREDENTIALS` | Yes | Months/years | Usable from anywhere until rotated |
| **OIDC federation** | No | Minutes, per run | Token only valid for that run; trust limited to repo + branch/environment |

Other CI rules: never `echo` secrets; pin third-party actions to a commit SHA; avoid `pull_request_target` workflows that check out untrusted code with secrets available; restrict who can edit workflows. Action versions shown here change; check current releases. More in DevSecOps & CI/CD Security.

## 8. Detecting Leaks

| Tool | Where it runs | What it does |
| --- | --- | --- |
| **GitHub secret scanning** | GitHub (public repos free; private via GitHub Advanced Security / Secret Protection; check current plans) | Detects known token formats in history; many providers are notified and may revoke automatically |
| **Push protection** | GitHub, on `git push` | Blocks pushes containing detected secrets before they land |
| **gitleaks** | Local pre-commit, CI | Regex/entropy scanning of commits and files |
| Other scanners | trufflehog, detect-secrets, Azure DevOps / cloud-native scanners | Similar; some verify whether found keys are live |

```bash
# Scan the repository history (command names vary by gitleaks version; check `gitleaks --help`)
gitleaks git -v .
# Older versions:
gitleaks detect --source . -v

# Scan staged changes in a pre-commit hook (older versions: gitleaks protect --staged)
gitleaks git --pre-commit --staged -v .
```

```yaml
# CI: fail the build on new secrets
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- uses: gitleaks/gitleaks-action@v2
  env:
    GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

Also scan container images and build artifacts, and review CI logs. Only scan repositories you own or are authorised to scan.

## 9. Rotation and What To Do When a Secret Leaks

**Rotation strategies**

| Strategy | How | Use for |
| --- | --- | --- |
| **Two-secret overlap** | Keep two valid credentials (primary/secondary); move clients to the new one, then revoke the old | Storage keys, API keys, DB passwords |
| **Key ring with ids** | Publish multiple signing keys with `kid`; sign with new, accept old until tokens expire | JWT signing keys (JWKS), Data Protection |
| **Versioned secrets** | Key Vault versions; apps reload via `ReloadInterval` or restart | Connection strings, third-party keys |
| **Dynamic/short-lived credentials** | Managed identity tokens, OIDC, Vault dynamic DB users | Everything possible |
| **Automated rotation** | Key Vault rotation policies / Event Grid near-expiry events triggering a function | Keys and secrets with expiry |

Rotation you have never practised will fail during an incident. Rehearse it.

**When a secret leaks: rotate first, then clean history.**

```mermaid
graph TD
    A["Secret found in a commit, log or bundle"] --> B["1. Revoke / rotate immediately"]
    B --> C["2. Deploy the new secret; confirm the old one no longer works"]
    C --> D["3. Investigate: provider and Key Vault logs for use of the old secret"]
    D --> E["4. Remove from code; move to vault / managed identity"]
    E --> F["5. Optionally rewrite history (git filter-repo / BFG) and purge caches"]
    F --> G["6. Post-incident: add scanning, push protection, fix root cause"]
```

- Rewriting history alone is **not** a fix: the secret is already in clones, forks, CI caches and possibly scanners' databases. Treat it as compromised.
- Making a public repo private does not un-leak it.
- If patient data may have been accessed, follow your incident response and breach notification process (see Logging, Monitoring & Incident Response and Protecting Sensitive Data (PII & PHI)).

## 10. Front-End "Secrets" Are Public

Everything shipped to the browser (React/Angular bundles, `environment.ts`, `VITE_*`/`NG_*`/`REACT_APP_*` variables, source maps, mobile app packages) can be read by any user.

```ts
// VULNERABLE: environment.prod.ts in the Angular Claims Portal
export const environment = {
  apiUrl: 'https://api.claims.example',
  smsApiKey: 'sk_live_51Hxxxx',            // visible in main.js to everyone
};
```

```ts
// FIXED: the browser calls your API; your API holds the key and calls the SMS provider
await http.post('/api/notifications/sms', { claimId: 1007 });
```

| Value | OK in front end? |
| --- | --- |
| API base URL, OAuth client id, OIDC authority, public analytics/site keys designed to be public | Yes |
| Third-party API keys with server privileges, client secrets, signing keys, DB credentials | **No**; keep them server-side (BFF or API proxy) |

If a provider issues "publishable" browser keys, restrict them by origin/referrer and scope, and assume they are public. See Front-End Security (Angular & React).

## 11. Practice

1. **Spot the problem.** A Dockerfile has `ENV Jwt__SigningKey=abc123...`. **Answer:** The key is baked into the image metadata and visible to anyone who can pull it. Inject at runtime from Key Vault / the platform.
2. **Spot the problem.** A developer leaked a storage key in a public commit, then force-pushed to remove it. **Answer:** The key is compromised regardless. Rotate it first, check storage logs for misuse, then clean history; move to managed identity.
3. **Choose.** The GitHub workflow deploying the Claims API uses a client secret in `AZURE_CREDENTIALS` that expires in 2 years. **Answer:** Switch to OIDC federation with a federated credential scoped to the repo and `production` environment.
4. **Spot the problem.** The React portal's `.env.production` contains `VITE_HOSPITAL_API_KEY=...` for a partner API with full read access. **Answer:** It ends up in the bundle. Call the partner API from the backend.
5. **Design.** Rotate the HS256 JWT signing key without logging everyone out. **Answer:** Move to a key ring: add the new key, sign new tokens with it, accept both until old tokens expire, then remove the old one (or move to asymmetric RS256/ES256 with JWKS).

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Secrets are anything that grants access: connection strings, signing keys, API keys, certificates, cloud credentials.
- Never commit secrets; git history, forks and caches keep them forever.
- Local: user secrets or env vars, git-ignored `.env` with a committed `.env.example`, dev-only values.
- Production: Key Vault via the configuration provider, accessed by managed identity; best of all, passwordless connections with no secret.
- Kubernetes Secrets are Base64, not encryption; prefer CSI driver + Key Vault and workload identity.
- CI: environment-scoped secrets, OIDC federation instead of long-lived cloud keys, never echo secrets.
- Scan for leaks with push protection, GitHub secret scanning and gitleaks.
- On a leak: rotate first, verify, investigate, then clean history.
- Anything in a front-end bundle is public.

**Cheat sheet**

```bash
dotnet user-secrets init
dotnet user-secrets set "Jwt:SigningKey" "<dev value>"
export ConnectionStrings__ClaimsDb="..."          # env var: __ = :
gitleaks git -v .                                  # or: gitleaks detect --source . (older)
git filter-repo --path appsettings.Production.json --invert-paths   # AFTER rotating
```

```csharp
builder.Configuration.AddAzureKeyVault(new Uri(kvUri), new DefaultAzureCredential(),
    new AzureKeyVaultConfigurationOptions { ReloadInterval = TimeSpan.FromMinutes(30) });
// Key Vault secret "Jwt--SigningKey" -> configuration key "Jwt:SigningKey"
// SQL: Authentication=Active Directory Default (managed identity, no password)
```

```yaml
permissions: { id-token: write, contents: read }
- uses: azure/login@v2
  with: { client-id: ..., tenant-id: ..., subscription-id: ... }   # OIDC, no stored secret
```

**Checklist**

- [ ] No secrets in source, `appsettings*.json`, Dockerfiles, front-end code or CI logs
- [ ] `.gitignore` covers `.env`, local settings, `*.pfx`; `.env.example` committed
- [ ] Developers use user secrets with dev-only values
- [ ] Production reads secrets from Key Vault using managed identity
- [ ] SQL and Storage use passwordless (managed identity) connections where possible
- [ ] CI deploys via OIDC federation; production secrets scoped to protected environments
- [ ] Push protection and secret scanning enabled; gitleaks in pre-commit or CI
- [ ] Every secret has an owner, expiry and a rehearsed rotation procedure
- [ ] Leak runbook: rotate, verify, investigate, clean, improve

**Interview questions (short answers)**

1. **What is a secret?** Any value that grants access or proves identity, such as passwords, keys, tokens and certificates.
2. **Why not store secrets in `appsettings.json`?** It's committed to source control and copied into builds; history keeps it forever.
3. **What are user secrets?** A dev-time store outside the project folder, loaded in Development; not encrypted.
4. **How does ASP.NET Core read Key Vault secrets?** Via `AddAzureKeyVault` as a configuration provider; `--` in names maps to `:`.
5. **What is a managed identity?** A cloud-managed identity for your app that gets tokens automatically, removing stored credentials.
6. **What is passwordless database access?** Connecting with a managed identity token (`Authentication=Active Directory Default`) instead of a password.
7. **Are Kubernetes Secrets encrypted?** Only Base64-encoded by default; etcd encryption at rest and RBAC must be configured.
8. **What is OIDC federation in GitHub Actions?** The workflow exchanges a short-lived GitHub-issued token for cloud access, so no long-lived cloud secret is stored.
9. **What is push protection?** GitHub blocking a push that contains a detected secret.
10. **First step when a secret leaks?** Revoke or rotate it, then investigate and clean up.
11. **Why isn't rewriting git history enough?** Copies exist in clones, forks, caches and scanners; the secret must be treated as compromised.
12. **How do you rotate a JWT signing key safely?** Use multiple keys identified by `kid`: sign with the new, accept the old until its tokens expire.
13. **Can a front end keep an API key secret?** No; everything in the bundle is public. Keep secrets on the server.
14. **Why avoid secrets in environment variables in containers when possible?** They leak via `docker inspect`, crash dumps, child processes and logs; mounted files from a vault are safer.
15. **What is the most secure secret?** One that doesn't exist: replace it with managed identity or short-lived federated tokens.
