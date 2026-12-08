# Encryption in Transit & at Rest

How the Claims platform protects patient and claim data while it moves (TLS, HTTPS, HSTS, mTLS, encrypted SQL connections) and while it is stored (disk and storage encryption, SQL Server TDE, Always Encrypted, application-level column encryption, backups), plus key management with Key Vault and an honest look at what encryption at rest does and does not protect against.

## 1. The Big Picture

```mermaid
graph LR
    B["Browser (Claims Portal)"] -->|"HTTPS (TLS 1.2/1.3)"| G["Load balancer / ingress"]
    G -->|"TLS (re-encrypt)"| API["Claims API"]
    API -->|"TLS (Encrypt=True)"| SQL[("SQL Server: TDE + Always Encrypted")]
    API -->|"HTTPS + managed identity"| BLOB[("Blob storage: SSE + CMK")]
    API -->|"HTTPS"| KV["Key Vault (keys)"]
```

| Data state | Threat | Control |
| --- | --- | --- |
| **In transit** | Eavesdropping on networks, Wi-Fi, proxies; tampering; impersonating the server | TLS everywhere, certificate validation, HSTS, mTLS between services |
| **At rest** | Stolen disks/backups, storage-level access, mis-shared snapshots | Storage encryption, TDE, encrypted backups |
| **At rest, high sensitivity** | DBAs, cloud operators, anyone with database access seeing plaintext | Always Encrypted, application-level column encryption |
| **In use** | Memory scraping, compromised app process | Mostly out of scope for app devs; confidential computing / secure enclaves exist (check current docs) |

## 2. TLS Basics

**TLS** (Transport Layer Security; "SSL" is the obsolete predecessor) gives a connection three properties: **confidentiality** (encryption), **integrity** (tamper detection) and **server authentication** (certificate).

**Simplified TLS 1.3 handshake**

```mermaid
sequenceDiagram
    participant C as Client (portal / HttpClient)
    participant S as Server (api.claims.example)
    C->>S: ClientHello: TLS versions, cipher suites, key share (ECDHE), SNI
    S-->>C: ServerHello: chosen cipher, key share
    Note over C,S: Both derive session keys from the ECDHE exchange
    S-->>C: Certificate chain + CertificateVerify (signature) + Finished
    C->>C: Validate chain to trusted root, hostname, validity dates
    C->>S: Finished
    C->>S: Encrypted HTTP request (Authorization: Bearer ...)
```

- The **key exchange** (ephemeral ECDHE) creates fresh session keys, giving **forward secrecy**: stealing the server's private key later does not decrypt recorded past sessions.
- The **certificate** proves the server holds the private key for the name the client asked for.
- After the handshake, data is encrypted with a fast symmetric AEAD cipher (AES-GCM or ChaCha20-Poly1305).

**Chain of trust.** The server sends its leaf certificate plus intermediates. The client builds a chain to a root CA in its trust store and checks: signatures, validity dates, the hostname against the Subject Alternative Name (SAN), key usage, and revocation where supported. If any check fails, the connection must fail.

```csharp
// VULNERABLE: disables all server certificate checks (allows man-in-the-middle)
var handler = new HttpClientHandler
{
    ServerCertificateCustomValidationCallback = (_, _, _, _) => true
};

// FIXED: default validation. For a private CA, install/trust that CA, or validate
// against a pinned CA explicitly in code instead of returning true.
var client = new HttpClient();
```

## 3. TLS Versions: 1.2 and 1.3 Only

| Version | Status |
| --- | --- |
| SSL 2.0/3.0, TLS 1.0/1.1 | Deprecated (RFC 8996). Disable |
| TLS 1.2 | Acceptable with modern cipher suites (ECDHE + AES-GCM) |
| TLS 1.3 | Preferred: faster handshake, only strong ciphers, forward secrecy mandatory |

In .NET, the default is to let the OS choose, which picks the best supported version and lets OS patches add new versions. Restrict explicitly only if your policy requires it:

```csharp
builder.WebHost.ConfigureKestrel(k =>
{
    k.ConfigureHttpsDefaults(https =>
    {
        https.SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13;
    });
});
```

In Azure App Service, Azure SQL, Storage and Front Door, set the **minimum TLS version** to 1.2 (or higher) in the resource settings; check current Azure docs as defaults have been raised over time. Test your public endpoint with a TLS scanner (for example `testssl.sh` or SSL Labs) against hosts you own.

## 4. HTTPS Redirection and HSTS in ASP.NET Core

```csharp
builder.Services.AddHsts(o =>
{
    o.MaxAge = TimeSpan.FromDays(365);
    o.IncludeSubDomains = true;
});

var app = builder.Build();

if (!app.Environment.IsDevelopment())
    app.UseHsts();             // Strict-Transport-Security header on HTTPS responses
app.UseHttpsRedirection();     // HTTP -> HTTPS (307/308)
```

| Control | Protects | Limitation |
| --- | --- | --- |
| HTTPS redirection | Users typing `http://` | The first request (and any token in it) already went over HTTP |
| HSTS | Browsers remember "HTTPS only" for `max-age` | First visit is unprotected unless preloaded; browsers only |
| HSTS preload list | Browsers know before the first visit | Hard to undo; every subdomain must support HTTPS |
| No HTTP listener | API clients can't send tokens in cleartext | Health probes/legacy clients must use HTTPS |

For APIs (non-browser clients), prefer **not listening on HTTP at all** in production. Behind a proxy that terminates TLS, use `UseForwardedHeaders` so the app knows the original scheme. These basics also appear in API Security Essentials and Content Security Policy & Security Headers.

## 5. Certificate Management

| Option | How it works | Notes |
| --- | --- | --- |
| **Let's Encrypt** (ACME) | Free, automated, short-lived certificates (90 days or less; check current policy) | Automate renewal with certbot, cert-manager (Kubernetes) or your reverse proxy |
| **Azure-managed certificates** | App Service managed certificates, Front Door / Application Gateway managed TLS | Platform renews automatically; check feature limits (e.g. wildcard support) |
| **Key Vault certificates** | Key Vault issues/imports and renews with integrated CAs; services reference the secret | Central rotation and access control |
| Internal / private CA | Your PKI issues certs for internal services | Clients must trust the private root; automate issuance |
| `dotnet dev-certs https --trust` | Local development only | Never deploy dev certificates |

**Renewal is the usual failure mode.** Expired certificates cause outages, and teams "fix" them by disabling validation. Automate renewal, monitor expiry (alert at 30 and 7 days), and keep an inventory of every certificate and where it is installed. Certificate lifetimes across the industry are being shortened, which makes automation mandatory; check current CA/Browser Forum timelines.

Protect private keys: store them in Key Vault (or an HSM), grant access via managed identity, never commit `.pfx` files or their passwords (see Secrets Management).

## 6. Internal Service-to-Service TLS and mTLS

"It's inside our VNet" is not a reason to use plain HTTP. Internal networks get compromised, logged and mirrored. Encrypt internal hops too (zero trust).

**Mutual TLS (mTLS):** both sides present certificates. The server authenticates the client by its certificate, which suits service-to-service calls (for example, a hospital integration gateway calling the Claims API).

```csharp
// Server: require and validate client certificates
builder.WebHost.ConfigureKestrel(k => k.ConfigureHttpsDefaults(h =>
    h.ClientCertificateMode = ClientCertificateMode.RequireCertificate));

builder.Services.AddAuthentication(CertificateAuthenticationDefaults.AuthenticationScheme)
    .AddCertificate(o =>
    {
        o.AllowedCertificateTypes = CertificateTypes.Chained;
        o.RevocationMode = X509RevocationMode.Online;
        o.Events = new CertificateAuthenticationEvents
        {
            OnCertificateValidated = ctx =>
            {
                // Map known client thumbprints/subjects to identities; reject others
                if (!AllowedClients.Contains(ctx.ClientCertificate.Thumbprint)) ctx.Fail("Unknown client");
                return Task.CompletedTask;
            }
        };
    });
```

```csharp
// Client: present a certificate loaded from Key Vault or the platform certificate store
var handler = new SocketsHttpHandler();
handler.SslOptions.ClientCertificates = new X509CertificateCollection { clientCert };
var client = new HttpClient(handler) { BaseAddress = new Uri("https://api.claims.internal") };
```

| Approach | Where TLS/mTLS lives | Trade-off |
| --- | --- | --- |
| App-level (Kestrel + HttpClient) | Your code | Full control; you manage certificates |
| Service mesh (e.g. Istio, Linkerd) | Sidecars/ambient proxies | Automatic mTLS and rotation; more infrastructure |
| Platform (Azure Container Apps, App Service) | Managed environment | Easiest; check what is encrypted between which hops |

Even with mTLS, keep application authorization (tokens with audience and scopes); a certificate identifies a service, not which user's data it may access. Behind a TLS-terminating proxy, client certificates arrive in a header: configure certificate forwarding carefully and only trust the header from the proxy.

## 7. Encrypting SQL Server Connections

The connection between the Claims API and `TechNotesDb` carries every patient record. Encrypt it and **validate the server certificate**.

```json
// appsettings.Production.json (no password: managed identity)
"ConnectionStrings": {
  "ClaimsDb": "Server=tcp:claims-sql.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;TrustServerCertificate=False;"
}
```

| Setting | Meaning |
| --- | --- |
| `Encrypt=True` (or `Mandatory`) | TLS required. Default is `True` since Microsoft.Data.SqlClient 4.0 |
| `Encrypt=Strict` | TDS 8.0: TLS before any login packet, like HTTPS (SQL Server 2022+ / Azure SQL; check support) |
| `TrustServerCertificate=False` | Validate the server certificate chain and name (secure default) |
| `TrustServerCertificate=True` | **Encrypts but skips validation**: an attacker on the network can impersonate the server and read everything |
| `HostNameInCertificate=...` | Expected name when connecting via an alias/IP that differs from the certificate |

```text
VULNERABLE (common after the SqlClient 4.0 upgrade broke local dev):
Server=prod-sql01;Database=TechNotesDb;User Id=claims_app;Password=...;TrustServerCertificate=True

FIXED:
Server=prod-sql01.corp.example;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True
(server has a certificate from a CA the app trusts, matching prod-sql01.corp.example)
```

`TrustServerCertificate=True` is tolerable only against a local development instance with a self-signed certificate. Add a startup check or code review rule that fails if it appears in non-Development configuration.

## 8. At Rest: Disk and Storage Encryption

Major cloud providers encrypt managed disks, databases and storage **at rest by default** with provider-managed keys (Azure Storage Service Encryption, Azure SQL TDE, managed disk server-side encryption; check current docs per service). On-premises, use BitLocker/LUKS on servers and backup media.

This protects against physical theft of disks and decommissioned hardware. It does **not** protect against anyone who can query the data through the service (section 13).

## 9. SQL Server Transparent Data Encryption (TDE)

TDE encrypts database data and log files and backups at the page level. Applications need **no changes**: SQL Server decrypts pages when reading them into memory.

```sql
-- On-premises / SQL Server VM (Azure SQL Database has TDE on by default)
USE master;
CREATE MASTER KEY ENCRYPTION BY PASSWORD = '<strong password from your vault>';
CREATE CERTIFICATE TdeCert WITH SUBJECT = 'TDE certificate for TechNotesDb';

USE TechNotesDb;
CREATE DATABASE ENCRYPTION KEY
    WITH ALGORITHM = AES_256
    ENCRYPTION BY SERVER CERTIFICATE TdeCert;
ALTER DATABASE TechNotesDb SET ENCRYPTION ON;

-- Check status (encryption_state 3 = encrypted)
SELECT DB_NAME(database_id) AS db, encryption_state FROM sys.dm_database_encryption_keys;
```

**Back up the TDE certificate and private key** to a secure location immediately. Without it, encrypted backups cannot be restored anywhere, including after a disaster. In Azure SQL you can use service-managed keys or a customer-managed TDE protector in Key Vault ("bring your own key").

## 10. Always Encrypted for Sensitive Columns

TDE does not hide data from anyone who can query the database (DBAs, a compromised app login, a support engineer). **Always Encrypted** encrypts specific columns **in the client driver**, so SQL Server only ever sees ciphertext. Keys live outside the database (Key Vault or a certificate store).

Good candidates in `Patients`: `DateOfBirth`, a `NationalId` column (e.g. Aadhaar or another national identifier, if you must store it at all), diagnosis codes.

| Key | Where | Role |
| --- | --- | --- |
| Column Master Key (CMK) | Key Vault / certificate store | Protects CEKs; database stores only metadata pointing to it |
| Column Encryption Key (CEK) | Stored encrypted in the database | Encrypts the column data |

| Encryption type | Behaviour | Queries allowed |
| --- | --- | --- |
| **Deterministic** | Same plaintext = same ciphertext | Equality (`WHERE NationalId = @id`), joins, grouping. Leaks which rows share values |
| **Randomized** | Same plaintext = different ciphertext | None on the server (read and write only) unless using secure enclaves |

**Connection string and driver**

```text
Server=...;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;Column Encryption Setting=Enabled
```

```csharp
// Register the Azure Key Vault key store provider once at startup
// (package Microsoft.Data.SqlClient.AlwaysEncrypted.AzureKeyVaultProvider)
var akv = new SqlColumnEncryptionAzureKeyVaultProvider(new DefaultAzureCredential());
SqlConnection.RegisterColumnEncryptionKeyStoreProviders(
    new Dictionary<string, SqlColumnEncryptionKeyStoreProvider>
    {
        [SqlColumnEncryptionAzureKeyVaultProvider.ProviderName] = akv
    });
```

**EF Core considerations**

- EF Core does not create Always Encrypted columns in migrations; configure encryption with SSMS, PowerShell or T-SQL scripts, and keep migrations from altering those columns.
- Parameters must match the column type exactly (type, length, precision). Configure the model precisely (`HasColumnType("date")`, `HasMaxLength(20)`, `IsUnicode(false)` as appropriate) so EF sends correctly typed parameters.
- Only equality on deterministic columns; no `LIKE`, `ORDER BY`, ranges (`Dob < @date`) or functions on encrypted columns. Filter in memory after narrowing by other columns, or use secure enclaves (SQL Server 2019+/Azure SQL; check current support).
- Literals in LINQ (`Where(p => p.NationalId == "1234")`) can become SQL literals that cannot be encrypted; use variables so they become parameters.
- The app identity needs Key Vault permissions to unwrap/verify with the CMK; anyone without key access sees only ciphertext, which is the point.
- Performance: extra round trips for encryption metadata and client-side crypto; measure.

## 11. Application-Managed Column Encryption

When Always Encrypted doesn't fit (other databases, data that must be encrypted before reaching any store, blob metadata), encrypt in the app with AES-GCM or the Data Protection API (see Cryptography for Developers) via an EF Core value converter.

```csharp
public sealed class EncryptedStringConverter(IFieldEncryptor enc)
    : ValueConverter<string, string>(
        v => enc.EncryptToBase64(v),          // includes key version + nonce + tag
        v => enc.DecryptFromBase64(v));

protected override void OnModelCreating(ModelBuilder mb)
{
    mb.Entity<Patient>()
      .Property(p => p.NationalId)
      .HasConversion(new EncryptedStringConverter(_encryptor))
      .HasMaxLength(256);                     // ciphertext is longer than plaintext
}
```

Trade-offs: you own key management and rotation; randomized ciphertext can't be searched (add a separate keyed HMAC "blind index" column if you need exact-match lookups); and the app process can always decrypt, so app compromise still exposes data.

## 12. Azure Storage, Customer-Managed Keys and Key Rotation

Claim documents uploaded via `POST /api/claims/{id}/documents` go to Blob Storage.

| Option | What you get |
| --- | --- |
| Microsoft-managed keys (default) | Encrypted at rest, zero effort |
| **Customer-managed keys (CMK)** in Key Vault | You control the key; can rotate or revoke it (revoking makes data unreadable); key usage is logged |
| Infrastructure (double) encryption | A second layer at the infrastructure level for compliance needs |
| Client-side encryption | Data encrypted before upload; the cloud never sees plaintext; you manage keys |

Other storage rules: disable anonymous blob access, use private endpoints, use managed identity instead of account keys, and hand out short-lived, narrowly scoped SAS URLs (user delegation SAS) for downloads.

**Key management with Key Vault**

- Keys for TDE protectors, CMKs, Always Encrypted CMKs and Data Protection key wrapping all live in Key Vault (Managed HSM for stricter requirements).
- Enable **soft delete and purge protection**: deleting a key that encrypts data is equivalent to deleting the data.
- Access via managed identity with least privilege (RBAC roles such as Key Vault Crypto User; check current role names).
- **Rotation:** set a rotation policy; services that reference a versionless key URI pick up new versions. For your own envelope encryption, store a **key version id** with each ciphertext, decrypt with the old version, re-encrypt with the new one in a background job, and retire old versions only when nothing uses them.
- Log and alert on key operations and on Key Vault access failures.

```mermaid
graph LR
    KEK["Key encryption key (Key Vault, never leaves)"] -->|"wraps"| DEK["Data encryption key (stored wrapped)"]
    DEK -->|"encrypts"| D[("Claim documents / columns")]
```

This **envelope encryption** pattern lets you rotate the KEK by re-wrapping small DEKs instead of re-encrypting terabytes.

## 13. Backup Encryption

Backups are often the weakest copy: copied to other storage accounts, kept for years, restored to test environments.

```sql
-- Native backup encryption (needs a certificate or asymmetric key in master)
BACKUP DATABASE TechNotesDb
TO DISK = N'D:\Backups\TechNotesDb.bak'
WITH ENCRYPTION (ALGORITHM = AES_256, SERVER CERTIFICATE = BackupCert), COMPRESSION;
```

- TDE-encrypted databases produce encrypted backups automatically.
- Store backup certificates/keys separately from the backups and test restores regularly.
- **Never restore production PHI into dev/test** without masking or synthetic data (see Protecting Sensitive Data (PII & PHI)).
- Restrict and log access to backup storage; use immutable/soft-deleted storage against ransomware.

## 14. What Encryption at Rest Does and Does Not Protect Against

| Scenario | Storage encryption / TDE | Always Encrypted / app-level column encryption |
| --- | --- | --- |
| Stolen physical disk or backup file | Protects | Protects |
| Leaked storage snapshot or `.bak` copied elsewhere (without keys) | Protects | Protects |
| DBA or support engineer runs `SELECT * FROM Patients` | **Does not** protect | Protects (sees ciphertext) |
| SQL injection in the Claims API | **Does not** protect (DB decrypts for the query) | Partly: encrypted columns return ciphertext to the injected query, but the app may decrypt results it renders |
| IDOR: officer reads another hospital's claim through the API | **Does not** protect | **Does not** protect (the app decrypts for authorised-looking requests) |
| Stolen app credentials / compromised app server | **Does not** protect | **Does not** protect if the app identity can use the keys |
| Key Vault key deleted or revoked | Data unreadable (availability risk) | Data unreadable |
| Data exfiltrated over the network | N/A: needs TLS | N/A: needs TLS |

Encryption at rest is a baseline (and usually a compliance requirement), not a substitute for access control, injection prevention and logging.

**How to test your own app**

- Check connection strings in every environment for `Encrypt=True` and no `TrustServerCertificate=True` (configuration tests or a SAST rule).
- Scan your own endpoints' TLS configuration; confirm TLS 1.0/1.1 are refused and HSTS is present.
- Query `sys.dm_database_encryption_keys` and `sys.columns` (`encryption_type`) to verify TDE and Always Encrypted.
- Confirm storage accounts deny anonymous access and enforce minimum TLS.
- Run a restore drill with the backup certificate.
- Only scan systems you own or are authorised to test.

## 15. Practice

1. **Spot the problem.** `"Server=sql-prod;Database=TechNotesDb;Encrypt=True;TrustServerCertificate=True"`. **Answer:** Traffic is encrypted but the server isn't authenticated, so a man-in-the-middle can read everything. Use a trusted certificate and `TrustServerCertificate=False`.
2. **Spot the problem.** An internal `HttpClient` uses `ServerCertificateCustomValidationCallback = (_, _, _, _) => true` "because the internal CA isn't trusted". **Answer:** Trust the internal root CA on the host (or validate the chain against it in code); never accept every certificate.
3. **Choose the control.** Auditors require that DBAs cannot see patient DOB and national ID. TDE is already on. **Answer:** TDE doesn't meet this; use Always Encrypted (or app-level encryption) with keys the DBAs can't access.
4. **Explain.** A developer says "We have TDE, so SQL injection can't leak patient data." **Answer:** Wrong; TDE decrypts transparently for any query the database executes.
5. **Design.** Rotate the key protecting claim documents without re-encrypting 2 TB of blobs. **Answer:** Envelope encryption: rotate the Key Vault KEK and re-wrap the per-container/per-blob DEKs.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Encrypt every hop, including internal ones; validate certificates every time.
- TLS 1.2/1.3 only; ECDHE gives forward secrecy; let the OS pick the best version.
- HTTPS redirection helps browsers; HSTS makes it sticky; APIs should not listen on HTTP.
- Automate certificate renewal and monitor expiry; never "fix" expired certs by disabling validation.
- mTLS authenticates services, but keep token-based authorization for data access.
- `Encrypt=True` with `TrustServerCertificate=False` for SQL connections.
- Storage encryption and TDE protect media and backups, not data accessed through the database or API.
- Always Encrypted hides columns from the database side; deterministic allows equality, randomized allows none.
- Key Vault with soft delete, purge protection, managed identity, rotation and key versioning; use envelope encryption.
- Encrypt and protect backups, and keep their keys recoverable.

**Cheat sheet**

```csharp
k.ConfigureHttpsDefaults(h => h.SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13);
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseHttpsRedirection();

h.ClientCertificateMode = ClientCertificateMode.RequireCertificate;          // mTLS server
builder.Services.AddAuthentication(CertificateAuthenticationDefaults.AuthenticationScheme).AddCertificate();
handler.SslOptions.ClientCertificates = new X509CertificateCollection { cert }; // mTLS client
```

```text
SQL:     Encrypt=True;TrustServerCertificate=False;Authentication=Active Directory Default
AE:      Column Encryption Setting=Enabled   (deterministic = equality only; randomized = no server queries)
TDE:     CREATE DATABASE ENCRYPTION KEY ... ; ALTER DATABASE TechNotesDb SET ENCRYPTION ON;  back up the cert!
Backup:  BACKUP DATABASE ... WITH ENCRYPTION (ALGORITHM = AES_256, SERVER CERTIFICATE = BackupCert)
Storage: SSE default; CMK in Key Vault; no anonymous access; managed identity; user delegation SAS
Keys:    Key Vault + soft delete + purge protection + rotation policy + key version stored with ciphertext
```

**Checklist**

- [ ] All public endpoints HTTPS-only with TLS 1.2+ and HSTS
- [ ] No disabled certificate validation anywhere (HttpClient, SQL, gRPC)
- [ ] Certificates auto-renew and expiry is monitored
- [ ] Internal service calls use TLS (mTLS or mesh where appropriate)
- [ ] SQL connections use `Encrypt=True` and validate the server certificate
- [ ] TDE / storage encryption enabled and TDE certificate backed up
- [ ] DOB, national ID and diagnosis columns protected with Always Encrypted or app-level encryption
- [ ] Keys in Key Vault with purge protection, managed identity access and a rotation plan
- [ ] Backups encrypted, restore tested, never restored unmasked into test

**Interview questions (short answers)**

1. **What does TLS provide?** Confidentiality, integrity and server authentication for data in transit.
2. **What is forward secrecy?** Session keys come from ephemeral key exchange, so a later private-key compromise can't decrypt past traffic.
3. **How does a client trust a server certificate?** It builds a chain to a trusted root CA and checks signatures, validity, hostname and revocation.
4. **Why disable TLS 1.0/1.1?** They are deprecated and rely on weaker algorithms; TLS 1.2/1.3 are the current minimum.
5. **HTTPS redirection vs HSTS?** Redirection moves one request to HTTPS; HSTS tells the browser to use only HTTPS for future requests.
6. **What is mTLS?** Mutual TLS: the client also presents a certificate so the server can authenticate it.
7. **What does `TrustServerCertificate=True` do?** Keeps encryption but skips server certificate validation, allowing man-in-the-middle attacks.
8. **What is TDE?** Transparent Data Encryption: SQL Server encrypts data/log files and backups at rest without app changes.
9. **Does TDE stop a DBA reading data?** No; queries see plaintext. Use Always Encrypted for that.
10. **Deterministic vs randomized Always Encrypted?** Deterministic allows equality searches but reveals duplicates; randomized is stronger but not queryable server-side.
11. **What is envelope encryption?** Data encrypted with a DEK, which is encrypted by a KEK in a key vault; rotation re-wraps DEKs.
12. **What are customer-managed keys?** Keys you control in Key Vault used by a cloud service to encrypt your data, allowing rotation and revocation.
13. **Why enable purge protection on Key Vault?** Permanently deleting a key makes all data encrypted with it unrecoverable.
14. **What does encryption at rest not protect against?** Application-level attacks such as SQL injection, IDOR or stolen app credentials.
15. **Why encrypt internal traffic?** Internal networks can be compromised or monitored; zero trust assumes no network is safe.
