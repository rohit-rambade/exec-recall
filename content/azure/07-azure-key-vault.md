# Azure Key Vault

A managed, access-controlled store for the secrets, keys and certificates your apps need. This page covers what to put in Key Vault, RBAC, creating `kv-claims-dev`, loading secrets into ASP.NET Core configuration, `SecretClient`, Key Vault references in App Service and Functions, keys for signing, soft delete, rotation, networking and cost.

## 1. What Key Vault Is and When to Use It

Key Vault is a central, audited place for things that must not live in source control, images or plain app settings. Access is controlled by Microsoft Entra ID, so an app with a **managed identity** can read secrets without holding any credential of its own.

| Object | What it is | Claims platform example |
| --- | --- | --- |
| **Secret** | Any small string value (up to about 25 KB) | Third-party SMS API key, SMTP password, a connection string for a service with no Entra support |
| **Key** | An RSA or EC cryptographic key; the private part never leaves the vault (you send data to Key Vault to sign/decrypt) | Key that signs internal JWTs, key-encryption key for data protection |
| **Certificate** | An X.509 certificate plus its policy (issuer, validity, auto-renewal); stored as a key + secret + certificate | TLS certificate for `api.claims.example.com`, client certificate for mTLS with a hospital partner |

**Use it when** you have a secret you cannot remove. **Better still**, remove the secret: Azure SQL, Storage, Service Bus, Cosmos DB and Key Vault itself all accept Entra tokens via managed identity (see "Managed Identities & Azure RBAC"). Key Vault is for what is left over.

**Tiers (check current Microsoft Learn docs and the pricing page)**

| Tier | Keys | Typical use |
| --- | --- | --- |
| **Standard** | Software-protected keys | Secrets, certificates, most app keys. Default choice |
| **Premium** | Adds HSM-protected keys (FIPS-validated hardware) | Compliance that requires HSM-backed keys |
| **Managed HSM** (separate service) | Dedicated, single-tenant HSM pool | Strict regulatory/key-custody requirements; much more expensive |

Secrets cost the same on Standard and Premium; the difference is HSM keys. Use one vault **per app per environment** (`kv-claims-dev`, `kv-claims-prod`) so dev identities can never read prod secrets.

## 2. Access Control: Azure RBAC vs Access Policies

Key Vault has two permission models for the **data plane** (reading secrets, using keys):

| | Azure RBAC (recommended) | Vault access policies (legacy) |
| --- | --- | --- |
| Where defined | Role assignments, same as every other Azure resource | A list stored on the vault |
| Granularity | Vault, or a single secret/key/certificate | Whole vault only |
| Managed by | Anyone with `Microsoft.Authorization/roleAssignments/write` (Owner, User Access Administrator, RBAC Administrator) | Anyone with Contributor on the vault, which means Contributors can grant themselves secret access |
| PIM, conditional, audited consistently | Yes | Limited |

New vaults created with recent CLI/portal versions default to RBAC (check the docs for your tool version). Prefer RBAC: it closes the "Contributor can read every secret" gap and keeps all permissions in one model.

**Built-in data-plane roles you will use most**

| Role | Allows | Give it to |
| --- | --- | --- |
| Key Vault Secrets User | Read secret values | The API's managed identity, the Function app |
| Key Vault Secrets Officer | Create/update/delete secrets | Pipeline identity, a developer in dev |
| Key Vault Crypto User | Sign, verify, encrypt, decrypt, wrap/unwrap with keys | An app that signs JWTs or wraps data-protection keys |
| Key Vault Certificate User | Read certificates (including private part via the secret) | App Service/Front Door importing a cert |
| Key Vault Certificates Officer | Manage certificates | Ops/pipeline |
| Key Vault Administrator | Everything in the data plane | Break-glass admins only |
| Key Vault Reader | Metadata only, no secret values | Auditors, dashboards |

Control-plane roles (Owner, Contributor) manage the vault resource itself but do **not** grant secret values under the RBAC model.

## 3. Creating `kv-claims-dev` and Adding Secrets

```bash
az group create -n rg-claims-dev -l centralindia      # any region works

az keyvault create \
  -n kv-claims-dev -g rg-claims-dev -l centralindia \
  --enable-rbac-authorization true \
  --enable-purge-protection true \
  --retention-days 90

KV_ID=$(az keyvault show -n kv-claims-dev --query id -o tsv)

# You need a data-plane role even if you are Owner of the subscription
az role assignment create --role "Key Vault Secrets Officer" \
  --assignee "$(az ad signed-in-user show --query id -o tsv)" --scope "$KV_ID"

# Add secrets. "--" in the name becomes ":" in .NET configuration
az keyvault secret set --vault-name kv-claims-dev --name "Sms--ApiKey" --value "<sms-api-key>"
az keyvault secret set --vault-name kv-claims-dev --name "Smtp--Password" --value "<smtp-password>" \
  --expires "2027-06-30T00:00:00Z" --tags owner=claims-team

az keyvault secret show --vault-name kv-claims-dev --name "Sms--ApiKey" --query value -o tsv
az keyvault secret list --vault-name kv-claims-dev -o table
```

Vault names are globally unique (they form `https://kv-claims-dev.vault.azure.net/`), 3–24 characters, letters, digits and hyphens. Secret names allow only letters, digits and hyphens, which is why `:` becomes `--`.

Role assignments can take a few minutes to propagate; a `403 Forbidden` straight after assigning a role is usually just that.

**Bicep**

```bicep
param location string = resourceGroup().location
param apiPrincipalId string            // principalId of id-claims-api

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-claims-dev'
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'     // 'Disabled' once you add a private endpoint
  }
}

// Key Vault Secrets User built-in role
var secretsUserRoleId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')

resource apiCanRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, apiPrincipalId, secretsUserRoleId)
  scope: kv
  properties: {
    roleDefinitionId: secretsUserRoleId
    principalId: apiPrincipalId
    principalType: 'ServicePrincipal'
  }
}
```

Do not put secret **values** in Bicep parameters files; set them from the pipeline or by the service that owns them.

## 4. Key Vault as an ASP.NET Core Configuration Source

The configuration provider loads every enabled secret at startup and maps `--` to `:`. The Claims API then reads `IConfiguration["Sms:ApiKey"]` or binds `IOptions<SmsOptions>` exactly as if the value came from `appsettings.json`.

```csharp
// dotnet add package Azure.Extensions.AspNetCore.Configuration.Secrets
// dotnet add package Azure.Identity
using Azure.Extensions.AspNetCore.Configuration.Secrets;
using Azure.Identity;

var builder = WebApplication.CreateBuilder(args);

var vaultName = builder.Configuration["KeyVault:Name"];          // "kv-claims-dev"
if (!string.IsNullOrEmpty(vaultName))
{
    builder.Configuration.AddAzureKeyVault(
        new Uri($"https://{vaultName}.vault.azure.net/"),
        new DefaultAzureCredential(),
        new AzureKeyVaultConfigurationOptions
        {
            ReloadInterval = TimeSpan.FromMinutes(30)            // poll for changes; null = load once
        });
}

builder.Services.AddOptions<SmsOptions>()
    .BindConfiguration("Sms")
    .ValidateDataAnnotations()
    .ValidateOnStart();

public sealed class SmsOptions
{
    [Required] public string ApiKey { get; init; } = "";
    public string Sender { get; init; } = "CLAIMS";
}
```

**How it behaves**

- `Sms--ApiKey` becomes `Sms:ApiKey`; `ConnectionStrings--Partner` becomes `ConnectionStrings:Partner`.
- Sources added later win, so Key Vault overrides `appsettings.json` and earlier environment variables (put it where you want it in the order).
- With `ReloadInterval`, changed secrets flow into `IOptionsMonitor<T>` / `IOptionsSnapshot<T>`. `IOptions<T>` is a singleton and never sees reloads.
- Every enabled secret in the vault is loaded. To load only some, or one prefix per app in a shared vault, subclass `KeyVaultSecretManager`:

```csharp
public sealed class PrefixSecretManager(string prefix) : KeyVaultSecretManager
{
    public override bool Load(SecretProperties secret) =>
        secret.Name.StartsWith($"{prefix}-", StringComparison.OrdinalIgnoreCase);

    public override string GetKey(KeyVaultSecret secret) =>
        secret.Name[(prefix.Length + 1)..].Replace("--", ConfigurationPath.KeyDelimiter);
}
// "ClaimsApi-Sms--ApiKey" -> "Sms:ApiKey"
// new AzureKeyVaultConfigurationOptions { Manager = new PrefixSecretManager("ClaimsApi") }
```

**`DefaultAzureCredential` locally and in Azure**

| Where it runs | Credential it ends up using |
| --- | --- |
| Your laptop | Visual Studio / Azure CLI / `azd` sign-in (your own user, which needs Key Vault Secrets User on `kv-claims-dev`) |
| App Service, Functions, Container Apps, AKS | Managed identity (set `AZURE_CLIENT_ID` to pick a user-assigned identity such as `id-claims-api`) |
| GitHub Actions | Federated workload identity via environment credential |

For faster, more predictable startup in production you can use `ManagedIdentityCredential` directly (or `DefaultAzureCredential` with `AZURE_TOKEN_CREDENTIALS=prod` on recent Azure.Identity versions; check the docs) so it does not try developer credentials first.

## 5. Reading Secrets with `SecretClient`

Use the SDK directly when you need a secret on demand, a specific version, or to write secrets.

```csharp
// dotnet add package Azure.Security.KeyVault.Secrets
// dotnet add package Microsoft.Extensions.Azure
using Azure.Security.KeyVault.Secrets;
using Microsoft.Extensions.Azure;

builder.Services.AddAzureClients(clients =>
{
    clients.AddSecretClient(new Uri("https://kv-claims-dev.vault.azure.net/"));
    clients.UseCredential(new DefaultAzureCredential());
});

public sealed class PartnerApiKeyProvider(SecretClient secrets, IMemoryCache cache)
{
    public async Task<string> GetAsync(CancellationToken ct)
    {
        return (await cache.GetOrCreateAsync("partner-api-key", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15);
            KeyVaultSecret secret = await secrets.GetSecretAsync("Partner--ApiKey", cancellationToken: ct);
            return secret.Value;
        }))!;
    }
}

// Write (needs Secrets Officer)
await secrets.SetSecretAsync(new KeyVaultSecret("Partner--ApiKey", "<new-value>")
{
    Properties = { ExpiresOn = DateTimeOffset.UtcNow.AddDays(90), ContentType = "text/plain" }
});
```

**Cache.** Key Vault is throttled per vault (thousands of operations per ~10 seconds; exact limits are in the service limits doc) and each call adds latency. Calling `GetSecretAsync` on every HTTP request is a classic way to get `429 Too Many Requests` under load.

## 6. Key Vault References in App Service and Functions

App Service, Azure Functions (and Logic Apps Standard) can resolve a secret for you and expose it as a normal app setting / environment variable. The app code does not reference Key Vault at all.

```bash
# Give the web app an identity and let it read secrets
az webapp identity assign -n app-claims-api-dev -g rg-claims-dev
PRINCIPAL=$(az webapp identity show -n app-claims-api-dev -g rg-claims-dev --query principalId -o tsv)
az role assignment create --role "Key Vault Secrets User" --assignee "$PRINCIPAL" --scope "$KV_ID"

# App setting whose value is a reference
az webapp config appsettings set -n app-claims-api-dev -g rg-claims-dev --settings \
  "Sms__ApiKey=@Microsoft.KeyVault(SecretUri=https://kv-claims-dev.vault.azure.net/secrets/Sms--ApiKey/)"

# Alternative syntax
#  @Microsoft.KeyVault(VaultName=kv-claims-dev;SecretName=Sms--ApiKey)
```

**Points to know**

- Without a version in the URI, the platform picks up new versions periodically (documented as within about 24 hours) or on restart/config change. Pin a version only if you want to control rollout.
- By default the **system-assigned** identity is used. For a user-assigned identity such as `id-claims-api`, set the site's `keyVaultReferenceIdentity` to that identity's resource ID (`az webapp update ... --set keyVaultReferenceIdentity=<id>`).
- The portal's Environment variables blade shows a green tick or an error per reference. A failed reference leaves the literal `@Microsoft.KeyVault(...)` string in the variable, so validate options on startup.
- If the vault is behind a private endpoint, the app needs VNet integration and the reference must route through it (see "Networking Basics for Developers").
- Container Apps has an equivalent: secrets defined as `keyvaultref:<secret-uri>,identityref:<identity-id>` (see "Azure Container Apps").

**Which approach?**

| Approach | Good for |
| --- | --- |
| Key Vault references | App Service/Functions, zero code, ops-managed secrets, Functions trigger connection settings |
| Configuration provider | Any host (containers, AKS, local), reload interval, many secrets |
| `SecretClient` | On-demand, versioned reads, writing secrets |

## 7. Certificates

Key Vault can create self-signed certificates, issue them through integrated CAs (DigiCert, GlobalSign) with auto-renewal, or store certificates you import (PFX/PEM).

```bash
az keyvault certificate create --vault-name kv-claims-dev -n claims-partner-mtls \
  -p "$(az keyvault certificate get-default-policy)"

az keyvault certificate import --vault-name kv-claims-dev -n api-claims-example-com \
  -f ./api-claims-example-com.pfx --password "<pfx-password>"
```

- **Custom domains:** App Service and Front Door can import a certificate from Key Vault and pick up renewed versions automatically. For simple cases App Service **managed certificates** are free and need no Key Vault at all (see "Azure App Service").
- **mTLS client certificate** for calling a hospital partner API:

```csharp
// The private key is exposed via the secret with the same name (needs Secrets User / Certificate User)
var certClient = new CertificateClient(new Uri("https://kv-claims-dev.vault.azure.net/"), new DefaultAzureCredential());
X509Certificate2 clientCert = await certClient.DownloadCertificateAsync("claims-partner-mtls");

builder.Services.AddHttpClient("HospitalPartner")
    .ConfigurePrimaryHttpMessageHandler(() =>
    {
        var handler = new HttpClientHandler();
        handler.ClientCertificates.Add(clientCert);
        return handler;
    });
```

## 8. Keys: Encryption and Signing

With keys you do not download the private key; you ask Key Vault to perform the operation. That is ideal for a JWT signing key that must never appear in a config file.

```csharp
// dotnet add package Azure.Security.KeyVault.Keys
using Azure.Security.KeyVault.Keys;
using Azure.Security.KeyVault.Keys.Cryptography;

var keyClient = new KeyClient(new Uri("https://kv-claims-dev.vault.azure.net/"), credential);
KeyVaultKey key = await keyClient.CreateRsaKeyAsync(new CreateRsaKeyOptions("claims-jwt-signing") { KeySize = 3072 });

var crypto = new CryptographyClient(key.Id, credential);           // needs Key Vault Crypto User

// Sign a JWT: header.payload is hashed locally, the digest is signed in Key Vault
byte[] digest = SHA256.HashData(Encoding.ASCII.GetBytes($"{headerB64}.{payloadB64}"));
SignResult sig = await crypto.SignAsync(SignatureAlgorithm.RS256, digest);
string jwt = $"{headerB64}.{payloadB64}.{Base64UrlEncoder.Encode(sig.Signature)}";

// Verification only needs the public key; publish it in a JWKS endpoint with the key version as "kid"
```

Other uses:

- **Envelope encryption:** generate a data key locally, encrypt data with it, then `WrapKeyAsync` the data key with the Key Vault key and store the wrapped key next to the data.
- **ASP.NET Core Data Protection:** `ProtectKeysWithAzureKeyVault(keyUri, credential)` wraps the key ring (see "Deployment" in the Web API section).
- **Customer-managed keys (CMK)** for Storage, SQL TDE and Cosmos DB use Key Vault keys; the services call the vault for you.

For most apps, user tokens come from Entra ID, so you only sign your own JWTs for internal or legacy scenarios. Every sign call is a billable, throttled operation, so this suits low-to-moderate token issuance rates.

## 9. Soft Delete, Purge Protection and Recovery

- **Soft delete** is always on for new vaults. A deleted vault, secret, key or certificate is kept for the retention period (7–90 days, default 90) and can be recovered.
- **Purge protection** prevents anyone (even an Owner) from permanently purging during the retention period. Once enabled it cannot be turned off. Required by several services for customer-managed keys. Turn it on for prod; in throwaway dev vaults it means you cannot reuse the name until retention ends.

```bash
az keyvault secret delete  --vault-name kv-claims-dev -n Sms--ApiKey
az keyvault secret list-deleted --vault-name kv-claims-dev -o table
az keyvault secret recover --vault-name kv-claims-dev -n Sms--ApiKey
az keyvault list-deleted -o table                       # deleted vaults
az keyvault recover -n kv-claims-dev                    # recover a whole vault
```

Recreating a vault with the same name fails while the old one is soft-deleted; recover it or (without purge protection) purge it. Also put a `CanNotDelete` **resource lock** on production vaults.

## 10. Rotation

Every secret has versions. Updating a secret creates a new version; readers that ask for "latest" get it.

**Rotation pattern for a third-party API key**

1. Create the new key at the provider (most support two active keys).
2. `az keyvault secret set` the new value (new version).
3. Apps pick it up: reload interval, Key Vault reference refresh, or restart.
4. After all instances use it, revoke the old key at the provider.

**Automation**

- Set `--expires` on secrets and alert on the **SecretNearExpiry** Event Grid event (see "Event Grid & Event Hubs"); a Function can rotate on that event.
- **Keys** support a rotation policy with automatic rotation (`az keyvault key rotation-policy update`).
- **Certificates** from integrated CAs auto-renew per policy.
- Best rotation of all: no secret. Replace SQL passwords and storage keys with managed identity.

## 11. Networking

| Option | Effect |
| --- | --- |
| Public endpoint, all networks | Default. Protected by Entra auth only |
| Firewall: selected networks/IPs | Only listed public IPs and VNets; enable "Allow trusted Microsoft services" if platform services need access |
| **Private endpoint** + public access disabled | Vault reachable only from your VNet via a private IP and `privatelink.vaultcore.azure.net` DNS zone |

```bash
az keyvault update -n kv-claims-dev --default-action Deny --bypass AzureServices
az keyvault network-rule add -n kv-claims-dev --ip-address <your-public-ip>/32
```

With private endpoints, your laptop and build agents also lose access unless they are on the VNet (VPN, self-hosted runner). Plan that before locking down. Details in "Networking Basics for Developers".

**Monitoring:** send `AuditEvent` diagnostic logs to `log-claims-dev` so you can see who read which secret:

```kusto
AzureDiagnostics
| where ResourceProvider == "MICROSOFT.KEYVAULT" and OperationName == "SecretGet"
| summarize count() by identity_claim_appid_g, ResultSignature, bin(TimeGenerated, 1h)
```

## 12. Cost

Key Vault is billed mostly **per operation** (per 10,000 transactions), with extra charges for HSM keys, certificate renewals from CAs and Managed HSM. Prices are illustrative and change; use the pricing calculator.

- A dev vault with a few secrets loaded at startup costs very little.
- Costs and throttling grow when code reads secrets per request; cache them or load once via configuration.
- Premium HSM keys and advanced (3072/4096-bit RSA) operations cost more per operation.

## 13. What NOT to Put in Key Vault

| Don't store | Why / use instead |
| --- | --- |
| Non-secret config (URLs, feature flags, timeouts) | Clutters the vault, costs operations; use app settings or Azure App Configuration (see "Configuration: App Configuration & Feature Flags") |
| Credentials you can eliminate | SQL passwords, storage keys, Service Bus SAS: use managed identity |
| Large blobs/files | Secrets are limited to about 25 KB; use Blob Storage with encryption |
| User data / PII per customer | Not a database; use SQL/Cosmos DB with encryption |
| High-frequency per-request lookups | Throttling; cache or load at startup |
| Prod and dev secrets in one vault | One vault per app per environment |

For the general practice of handling secrets (scanning, rotation policy, developer workflow with user secrets), see "Secrets Management" in the Security section.

## 14. Common Mistakes

- Assigning **Contributor** or **Owner** and expecting secret access: with RBAC you need a data-plane role such as Key Vault Secrets User.
- Granting **Key Vault Administrator** to the app. Read-only Secrets User is enough.
- Using `IOptions<T>` and expecting reloaded secrets; use `IOptionsMonitor<T>`.
- Naming secrets `Sms:ApiKey` (invalid) instead of `Sms--ApiKey`.
- Fetching secrets on every request and hitting throttling.
- Deleting and recreating a vault in a script and failing on the soft-deleted name.
- A broken Key Vault reference silently leaving `@Microsoft.KeyVault(...)` as the value; validate options on start.
- Locking the vault behind a private endpoint without VNet integration on the app or a path for the pipeline.

## 15. Practice

1. **Create and read.** Create `kv-claims-dev` with RBAC, give yourself Secrets Officer, add `Sms--ApiKey`, and read it back with the CLI.
   *Hint:* `az keyvault create --enable-rbac-authorization true`, `az role assignment create --scope <vault id>`.
2. **Configuration provider.** Load the vault into the Claims API and bind `SmsOptions` with `ValidateOnStart`. Change the secret and observe the new value via `IOptionsMonitor<SmsOptions>` after the reload interval.
   *Hint:* Set `ReloadInterval = TimeSpan.FromMinutes(1)` in dev only; `IOptions<T>` will not change.
3. **Key Vault reference.** Deploy the API to `app-claims-api-dev`, assign its identity Key Vault Secrets User, and set `Sms__ApiKey` as a Key Vault reference. Confirm the green status in the portal.
   *Hint:* If it shows an error, check the role assignment scope and identity (system vs user-assigned `keyVaultReferenceIdentity`).
4. **Soft delete drill.** Delete a secret, list deleted secrets, recover it. Explain what changes if purge protection is enabled.
   *Solution:* With purge protection, `az keyvault secret purge` fails until the retention period ends.
5. **Sign a token.** Create an RSA key `claims-jwt-signing`, sign a JWT with `CryptographyClient.SignAsync`, and validate it with the public key exported via `KeyVaultKey.Key.ToRSA()`.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Key Vault stores secrets, keys (operations happen inside the vault) and certificates (with renewal policies).
- Prefer Azure RBAC; apps get **Key Vault Secrets User**, never admin. Control-plane roles do not grant secret values.
- One vault per app per environment; prefer removing secrets entirely with managed identity.
- `AddAzureKeyVault` + `DefaultAzureCredential` loads secrets into configuration; `--` maps to `:`; use `ReloadInterval` with `IOptionsMonitor<T>`.
- App Service/Functions **Key Vault references** (`@Microsoft.KeyVault(SecretUri=...)`) need no code.
- Soft delete is always on; purge protection is irreversible and recommended for prod.
- Cache secrets; Key Vault is billed and throttled per operation.
- Lock down with firewall or private endpoint once apps have VNet integration.

**Cheat sheet**

```bash
az keyvault create -n kv-claims-dev -g rg-claims-dev --enable-rbac-authorization true --enable-purge-protection true
az role assignment create --role "Key Vault Secrets User" --assignee <principalId> --scope <vaultId>
az keyvault secret set  --vault-name kv-claims-dev -n Sms--ApiKey --value "<value>"
az keyvault secret show --vault-name kv-claims-dev -n Sms--ApiKey --query value -o tsv
az keyvault secret list-versions --vault-name kv-claims-dev -n Sms--ApiKey -o table
az keyvault secret recover --vault-name kv-claims-dev -n Sms--ApiKey
az webapp config appsettings set -n app-claims-api-dev -g rg-claims-dev \
  --settings "Sms__ApiKey=@Microsoft.KeyVault(SecretUri=https://kv-claims-dev.vault.azure.net/secrets/Sms--ApiKey/)"
```

```csharp
builder.Configuration.AddAzureKeyVault(new Uri("https://kv-claims-dev.vault.azure.net/"),
    new DefaultAzureCredential(), new AzureKeyVaultConfigurationOptions { ReloadInterval = TimeSpan.FromMinutes(30) });
var client = new SecretClient(new Uri("https://kv-claims-dev.vault.azure.net/"), new DefaultAzureCredential());
string apiKey = (await client.GetSecretAsync("Sms--ApiKey")).Value.Value;
```

**Checklist**

- [ ] Vault per app per environment, RBAC enabled, purge protection on for prod
- [ ] App identity has only Key Vault Secrets User (or Crypto User for keys)
- [ ] No secret values in source, Bicep parameter files or pipeline logs
- [ ] Secrets loaded via configuration provider or Key Vault references, and validated on start
- [ ] Secrets cached; no per-request vault calls
- [ ] Expiry dates set and near-expiry alerts or rotation in place
- [ ] Diagnostic `AuditEvent` logs sent to Log Analytics
- [ ] Firewall or private endpoint with a working path for apps and pipelines
- [ ] Resource lock on production vaults

**Interview questions (short answers)**

1. **What three object types does Key Vault store?** Secrets (strings), keys (crypto operations performed in the vault) and certificates (X.509 with lifecycle policy).
2. **Standard vs Premium?** Premium adds HSM-protected keys; secrets and software keys are the same.
3. **RBAC vs access policies?** RBAC uses Azure role assignments with per-object scope and separates control and data planes; access policies are vault-wide and editable by Contributors. Prefer RBAC.
4. **Which role should an app get to read secrets?** Key Vault Secrets User.
5. **How does a secret name map to configuration?** `--` becomes `:`; `ConnectionStrings--Partner` maps to `ConnectionStrings:Partner`.
6. **How do you pick up changed secrets without restarting?** `ReloadInterval` on the provider plus `IOptionsMonitor<T>`; Key Vault references refresh periodically.
7. **What is a Key Vault reference?** An app setting value `@Microsoft.KeyVault(SecretUri=...)` that App Service/Functions resolve using the app's managed identity.
8. **Why use a Key Vault key instead of a secret for JWT signing?** The private key never leaves the vault; you send a digest and get a signature back.
9. **What is soft delete?** Deleted objects and vaults are retained (7–90 days) and recoverable.
10. **What does purge protection do?** Prevents permanent deletion during retention; cannot be disabled once on.
11. **Why cache secrets?** Key Vault is throttled and billed per operation and adds latency.
12. **How do you restrict network access?** Firewall rules or a private endpoint with public access disabled; apps need VNet integration.
13. **What should not go in Key Vault?** Non-secret config, large data, credentials you can replace with managed identity, per-user data.
14. **How do you rotate a secret?** Add a new version, let apps reload, then revoke the old credential; automate with expiry events or key rotation policies.
