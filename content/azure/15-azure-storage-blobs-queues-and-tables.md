# Azure Storage: Blobs, Queues & Tables

Azure Storage is the cheap, durable, massively scalable store behind files, simple queues and key-value tables. This page covers storage accounts and redundancy, blob types and access tiers, uploading and downloading claim documents from ASP.NET Core with managed identity and user delegation SAS, data protection, Storage Queues vs Service Bus, Table Storage, Azurite, private endpoints and cost drivers.

## 1. What It Is and When to Use It

A **storage account** is a container for several data services that share one name, endpoint family, redundancy setting and network rules:

| Service | Endpoint | Use for |
| --- | --- | --- |
| **Blob Storage** | `https://stclaimsdocsdev.blob.core.windows.net` | Files: claim PDFs, images, exports, backups, static assets, data lake (with hierarchical namespace) |
| **Queue Storage** | `...queue.core.windows.net` | Simple, cheap work queues between components |
| **Table Storage** | `...table.core.windows.net` | Cheap key-value / wide-column NoSQL |
| **Azure Files** | `...file.core.windows.net` | SMB/NFS file shares (lift-and-shift apps) |

For the Claims platform, `stclaimsdocsdev` holds the `claim-documents` container: discharge summaries, bills and ID proofs that patients and hospitals upload through the Claims Portal.

Storage account names are globally unique, 3–24 lowercase letters and digits, no hyphens.

## 2. Account Kinds and Redundancy

**Kinds** (check current docs for the full list)

| Kind | Notes |
| --- | --- |
| **Standard general-purpose v2** | Default for almost everything: blobs, queues, tables, files |
| Premium block blobs | Low-latency SSD for high transaction rates |
| Premium file shares / page blobs | Azure Files premium, VM disks |
| Legacy (GPv1, BlobStorage) | Upgrade to GPv2 |

**Redundancy**

| Option | Copies | Survives | Read access in secondary |
| --- | --- | --- | --- |
| **LRS** (locally redundant) | 3 in one datacenter | Disk/rack failure | No |
| **ZRS** (zone redundant) | 3 across availability zones in one region | Datacenter/zone failure | No |
| **GRS** (geo redundant) | LRS in primary + LRS in paired region | Regional disaster (after failover) | No (RA-GRS: yes) |
| **GZRS** (geo-zone redundant) | ZRS in primary + LRS in secondary | Zone and region failure | No (RA-GZRS: yes) |

Rule of thumb: LRS for dev and re-creatable data, ZRS for production in a single region, GZRS/RA-GZRS for critical documents like claims evidence. Not every region supports ZRS/GZRS; check availability.

## 3. Create the Account and Container

```bash
RG=rg-claims-dev
ST=stclaimsdocsdev

az storage account create -n $ST -g $RG -l centralindia \
  --sku Standard_ZRS --kind StorageV2 \
  --min-tls-version TLS1_2 \
  --allow-blob-public-access false \
  --allow-shared-key-access false      # Entra ID only (Azurite and some tools need keys; see section 13)

# Data-plane commands with your Entra login
az storage container create --account-name $ST -n claim-documents --auth-mode login
```

```bicep
resource st 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaimsdocsdev'
  location: resourceGroup().location
  sku: { name: 'Standard_ZRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
    accessTier: 'Hot'
  }
}

resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: st
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 14 }
    containerDeleteRetentionPolicy: { enabled: true, days: 14 }
    isVersioningEnabled: true
  }
}

resource docs 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobSvc
  name: 'claim-documents'
  properties: { publicAccess: 'None' }
}
```

## 4. Blobs: Containers, Blob Types, Access Tiers

A **container** groups blobs (like a top-level folder). Blob names can contain `/` to simulate folders: `1002/discharge-summary.pdf`. With **hierarchical namespace** (Data Lake Storage Gen2) folders are real and renames are atomic.

| Blob type | Use |
| --- | --- |
| **Block blob** | Files of any kind; uploaded in blocks (default for uploads) |
| **Append blob** | Append-only logs |
| **Page blob** | Random read/write 512-byte pages; VM disks |

**Access tiers (block blobs)**

| Tier | Storage cost | Access cost | Minimum retention (check docs) | Use |
| --- | --- | --- | --- | --- |
| **Hot** | Highest | Lowest | None | Active claims |
| **Cool** | Lower | Higher | ~30 days | Claims settled recently |
| **Cold** | Lower still | Higher | ~90 days | Rarely read, still online |
| **Archive** | Lowest | Highest; offline, rehydrate takes hours | ~180 days | Long-term regulatory retention |

Deleting or moving a blob before the minimum period incurs an early-deletion charge. Archive blobs must be rehydrated (standard or high priority) before reading.

### Lifecycle management

Automate tiering and deletion with a policy:

```json
{
  "rules": [
    {
      "enabled": true,
      "name": "claim-docs-tiering",
      "type": "Lifecycle",
      "definition": {
        "filters": { "blobTypes": [ "blockBlob" ], "prefixMatch": [ "claim-documents/" ] },
        "actions": {
          "baseBlob": {
            "tierToCool":    { "daysAfterModificationGreaterThan": 30 },
            "tierToCold":    { "daysAfterModificationGreaterThan": 180 },
            "tierToArchive": { "daysAfterModificationGreaterThan": 365 },
            "delete":        { "daysAfterModificationGreaterThan": 3650 }
          },
          "version": { "delete": { "daysAfterCreationGreaterThan": 90 } }
        }
      }
    }
  ]
}
```

```bash
az storage account management-policy create --account-name stclaimsdocsdev -g rg-claims-dev --policy @policy.json
```

Retention periods for claims evidence are a legal decision; check your regulator's rules before you configure delete actions.

## 5. Uploading Claim Documents from ASP.NET Core

### Register clients with managed identity

```csharp
// dotnet add package Azure.Storage.Blobs
// dotnet add package Microsoft.Extensions.Azure
// dotnet add package Azure.Identity
builder.Services.AddAzureClients(clients =>
{
    clients.AddBlobServiceClient(new Uri(builder.Configuration["Storage:BlobEndpoint"]!));
    // e.g. https://stclaimsdocsdev.blob.core.windows.net
    clients.UseCredential(new DefaultAzureCredential());
});
```

`BlobServiceClient` and `BlobContainerClient` are thread-safe; register once and reuse.

### Upload endpoint (streaming, content type, metadata)

```csharp
app.MapPost("/api/claims/{claimId:int}/documents", async (
        int claimId,
        IFormFile file,
        BlobServiceClient blobs,
        IClaimsRepository claims,
        IMalwareScanQueue scanQueue,
        CancellationToken ct) =>
{
    string[] allowed = ["application/pdf", "image/jpeg", "image/png"];
    if (file.Length is 0 or > 20 * 1024 * 1024) return Results.BadRequest("File must be 1 byte to 20 MB.");
    if (!allowed.Contains(file.ContentType)) return Results.BadRequest("Only PDF, JPEG or PNG.");
    if (await claims.FindAsync(claimId, ct) is null) return Results.NotFound();

    var container = blobs.GetBlobContainerClient("claim-documents");
    var safeName  = Path.GetFileName(file.FileName);              // never trust client paths
    var blobName  = $"{claimId}/{Guid.NewGuid():N}-{safeName}";
    var blob      = container.GetBlobClient(blobName);

    await using var stream = file.OpenReadStream();               // stream, do not buffer to byte[]
    await blob.UploadAsync(stream, new BlobUploadOptions
    {
        HttpHeaders = new BlobHttpHeaders { ContentType = file.ContentType },
        Metadata = new Dictionary<string, string>
        {
            ["claimId"]    = claimId.ToString(),
            ["uploadedBy"] = "portal",
            ["scanStatus"] = "pending"
        },
        Conditions = new BlobRequestConditions { IfNoneMatch = ETag.All }   // never overwrite
    }, ct);

    await claims.AddDocumentAsync(claimId, blobName, safeName, ct);
    await scanQueue.EnqueueAsync(blobName, ct);                   // virus-scan hook
    return Results.Accepted($"/api/claims/{claimId}/documents", new { blobName });
})
.DisableAntiforgery()       // API with JWT auth; keep antiforgery for cookie-auth forms
.RequireAuthorization();
```

Notes:

- Request size limits (Kestrel `MaxRequestBodySize`, form limits) must allow your maximum file size.
- Check file signatures ("magic bytes") too; content type and extension are client-controlled.
- **Virus scanning**: Microsoft Defender for Storage has on-upload malware scanning (paid, results via blob index tags or Event Grid). Alternatively, upload to a `quarantine` container and promote after your own scan. Never serve a file whose `scanStatus` is not `clean`.
- For large files from browsers, let the client upload **directly to Blob Storage** with a short-lived write-only SAS for one blob name, so the bytes never pass through your API.

## 6. Downloading: User Delegation SAS vs Account SAS vs Public Access

| Option | Signed with | Revocable | Recommendation |
| --- | --- | --- | --- |
| **Public container access** | Nothing | No | Disabled (`allowBlobPublicAccess: false`); never for claim documents |
| **Account SAS / service SAS** | Storage account key | Only by rotating the key (or via a stored access policy for service SAS) | Avoid; requires shared key access |
| **User delegation SAS** | Entra credentials (a user delegation key) | Revoke the delegation keys; expires with the key (max 7 days) | Preferred when a SAS is needed |
| **Stream through the API** | Managed identity | Per request | Good for small files and strict auditing |

### Short-lived user delegation SAS

```csharp
app.MapGet("/api/claims/{claimId:int}/documents/{docId:int}/link", async (
        int claimId, int docId, BlobServiceClient blobs, IClaimsRepository claims,
        ClaimsPrincipal user, CancellationToken ct) =>
{
    var doc = await claims.GetDocumentAsync(claimId, docId, ct);
    if (doc is null) return Results.NotFound();
    if (!await claims.CanViewAsync(user, claimId, ct)) return Results.Forbid();   // authorise first

    var start  = DateTimeOffset.UtcNow.AddMinutes(-5);   // tolerate clock skew
    var expiry = DateTimeOffset.UtcNow.AddMinutes(10);

    // Cache this key for its lifetime in real apps; getting it on every request is wasteful
    UserDelegationKey key = await blobs.GetUserDelegationKeyAsync(start, expiry, ct);

    var sas = new BlobSasBuilder
    {
        BlobContainerName = "claim-documents",
        BlobName = doc.BlobName,
        Resource = "b",                           // a single blob
        StartsOn = start,
        ExpiresOn = expiry,
        Protocol = SasProtocol.Https,
        ContentDisposition = $"attachment; filename=\"{doc.FileName}\""
    };
    sas.SetPermissions(BlobSasPermissions.Read);  // read only

    var uri = new BlobUriBuilder(blobs.Uri)
    {
        BlobContainerName = "claim-documents",
        BlobName = doc.BlobName,
        Sas = sas.ToSasQueryParameters(key, blobs.AccountName)
    }.ToUri();

    return Results.Ok(new { url = uri, expiresAt = expiry });
}).RequireAuthorization();
```

The identity creating the key needs **Storage Blob Delegator** (or a data role that includes `generateUserDelegationKey`, such as Storage Blob Data Contributor), and the SAS only grants what the identity itself can do. Treat a SAS URL like a password: short expiry, minimum permissions, HTTPS only, never log it.

## 7. Managed Identity Data Roles

Control-plane roles (Owner, Contributor) manage the account; they do **not** read blobs when shared key access is disabled. Assign data roles at the narrowest scope (container where possible):

| Role | Allows |
| --- | --- |
| Storage Blob Data Reader | Read/list blobs |
| Storage Blob Data Contributor | Read/write/delete blobs |
| Storage Blob Data Owner | Contributor + POSIX ACL management (Data Lake) |
| Storage Blob Delegator | Get a user delegation key |
| Storage Queue Data Message Sender / Processor / Contributor | Send / receive+delete / full queue access |
| Storage Table Data Reader / Contributor | Table entities |

```bash
API_ID=$(az webapp identity show -n app-claims-api-dev -g rg-claims-dev --query principalId -o tsv)
SCOPE=$(az storage account show -n stclaimsdocsdev -g rg-claims-dev --query id -o tsv)/blobServices/default/containers/claim-documents

az role assignment create --assignee-object-id $API_ID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" --scope $SCOPE
```

Role assignments can take a few minutes to apply; a 403 `AuthorizationPermissionMismatch` right after assigning usually just needs a short wait. See "Managed Identities & Azure RBAC".

## 8. Data Protection: Soft Delete, Versioning, Immutability

| Feature | Protects against | Notes |
| --- | --- | --- |
| **Blob soft delete** | Accidental delete/overwrite | Deleted blobs recoverable for N days |
| **Container soft delete** | Deleted containers | Separate setting |
| **Versioning** | Overwrites | Each write keeps the previous version; costs storage (clean up with lifecycle rules) |
| **Point-in-time restore** | Bulk corruption | Needs versioning, change feed and soft delete |
| **Immutability (WORM)** | Tampering, ransomware, regulatory retention | Time-based retention or legal hold, container or version level; a locked policy cannot be shortened or removed |
| **Resource lock** (`CanNotDelete`) | Deleting the whole account | Management-plane only |

Claims evidence is a good candidate for a time-based immutability policy after the claim is settled. Test in a non-production account first; locked policies are irreversible.

## 9. Storage Queues vs Service Bus

```csharp
// dotnet add package Azure.Storage.Queues
var queue = new QueueClient(
    new Uri("https://stclaimsdocsdev.queue.core.windows.net/malware-scan"),
    new DefaultAzureCredential(),
    new QueueClientOptions { MessageEncoding = QueueMessageEncoding.Base64 }); // Functions trigger expects Base64

await queue.CreateIfNotExistsAsync();
await queue.SendMessageAsync(JsonSerializer.Serialize(new { blobName = "1002/abc-bill.pdf" }));

// Worker: receive, process, delete (visibility timeout hides it meanwhile)
QueueMessage[] msgs = await queue.ReceiveMessagesAsync(maxMessages: 16, visibilityTimeout: TimeSpan.FromMinutes(2));
foreach (var m in msgs)
{
    // process...
    await queue.DeleteMessageAsync(m.MessageId, m.PopReceipt);
}
```

| Feature | Storage Queues | Service Bus |
| --- | --- | --- |
| Max message size | 64 KB | 256 KB Standard, up to 100 MB Premium (check docs) |
| Queue size | Up to account capacity (huge) | Bounded by tier |
| Ordering | No guarantee | FIFO with sessions |
| Pub/sub (topics) | No | Yes |
| Dead-letter queue | No (track `DequeueCount` yourself, poison queue in Functions) | Built in |
| Duplicate detection, scheduled messages, transactions | No | Yes |
| Max TTL | Configurable, can be infinite | Configurable |
| Price | Very cheap | Higher (Premium is per messaging unit) |
| Protocol | HTTP/REST | AMQP (and HTTP) |

Use Storage Queues for simple internal background jobs (thumbnailing, scan requests). Use Service Bus for business events like `ClaimApproved` that need ordering, pub/sub, DLQ and duplicate detection. See "Azure Service Bus".

## 10. Table Storage (Briefly)

Key-value storage: each entity has `PartitionKey` + `RowKey` (unique together) and up to a fixed number of properties. Cheap and fast for lookups by key; weak for anything else (no secondary indexes, limited queries).

```csharp
// dotnet add package Azure.Data.Tables
var table = new TableClient(new Uri("https://stclaimsdocsdev.table.core.windows.net"), "ClaimAudit",
                            new DefaultAzureCredential());
await table.CreateIfNotExistsAsync();
await table.AddEntityAsync(new TableEntity(partitionKey: "1002", rowKey: DateTime.UtcNow.Ticks.ToString("D19"))
{
    ["Action"] = "Approved",
    ["By"] = "rohit"
});
await foreach (var e in table.QueryAsync<TableEntity>(e => e.PartitionKey == "1002")) { /* ... */ }
```

**Azure Cosmos DB for Table** uses the same `Azure.Data.Tables` SDK with global distribution, automatic indexing on all properties and SLAs, at higher cost. Switch by changing the endpoint.

## 11. Local Development with Azurite

**Azurite** emulates Blob, Queue and Table locally.

```bash
docker run -d -p 10000:10000 -p 10001:10001 -p 10002:10002 --name azurite \
  mcr.microsoft.com/azure-storage/azurite
# or: npm install -g azurite && azurite --location ./.azurite
```

```json
{
  "Storage": {
    "ConnectionString": "UseDevelopmentStorage=true"
  }
}
```

Azurite uses a well-known development key (not a secret), not Entra ID. Switch registration by environment:

```csharp
builder.Services.AddAzureClients(c =>
{
    if (builder.Environment.IsDevelopment())
        c.AddBlobServiceClient(builder.Configuration["Storage:ConnectionString"]);
    else
        c.AddBlobServiceClient(new Uri(builder.Configuration["Storage:BlobEndpoint"]!));
    c.UseCredential(new DefaultAzureCredential());
});
```

With .NET Aspire: `builder.AddAzureStorage("storage").RunAsEmulator().AddBlobs("blobs")`. Azure Functions local runs use `AzureWebJobsStorage=UseDevelopmentStorage=true`.

## 12. Networking: Private Endpoints and Firewall

- Storage firewall: allow selected VNets/IPs; default action `Deny`.
- **Private endpoints** are per sub-service: `blob`, `queue`, `table`, `file`, `dfs` each need their own endpoint and DNS zone (`privatelink.blob.core.windows.net`, ...).
- If browsers download via SAS URLs, they need a route to the account: either keep the public endpoint with firewall + SAS, or serve through the API / Front Door with Private Link. Decide early.
- "Allow trusted Microsoft services" lets some Azure services (Backup, Event Grid, etc.) through the firewall.

See "Networking Basics for Developers".

## 13. Scaling, Reliability and Cost Drivers

- A single account handles very high request rates (tens of thousands of requests per second; check scalability targets). Spread hot blobs across prefixes and use multiple accounts only for extreme scale.
- Use the SDK's parallel upload options (`StorageTransferOptions`) for large files.
- Client retries are built into the SDK (exponential by default); RA-GRS lets reads fall back to the secondary (`GeoRedundantSecondaryUri`).

**Cost drivers** (prices illustrative; use the pricing calculator):

| Driver | Notes |
| --- | --- |
| Capacity per GB per tier | Hot > Cool > Cold > Archive |
| **Transactions** | Per 10,000 operations; writes and list operations cost more; cooler tiers charge more per read |
| Data retrieval | Cool/Cold/Archive charge per GB read; Archive rehydration |
| **Egress** | Data leaving the region / to the internet is billed; inbound is free |
| Redundancy | GZRS > GRS > ZRS > LRS |
| Versions and soft-deleted data | Billed as normal capacity |
| Early deletion | Moving out of Cool/Cold/Archive too soon |
| Defender for Storage | Per account plus per-GB scanning |

A CDN or Front Door in front of public static content reduces egress and latency.

## 14. Event Grid on Blob Created

Storage publishes events like `Microsoft.Storage.BlobCreated` to **Event Grid**. Subscribe a Function to start a malware scan or OCR when a claim document arrives, instead of polling. Details in "Event Grid & Event Hubs".

```mermaid
graph LR
  P["Claims Portal"] -->|"SAS upload"| B["stclaimsdocsdev / claim-documents"]
  B -->|"BlobCreated"| EG["Event Grid"]
  EG --> F["func-claims-dev: ScanDocument"]
  F -->|"metadata scanStatus=clean"| B
```

## 15. Common Mistakes

- Leaving public blob access or shared key access enabled.
- Generating long-lived account SAS tokens and storing them in a database.
- Buffering whole uploads into memory (`byte[]`) instead of streaming.
- Trusting the client's file name and content type.
- Assigning Contributor and expecting blob data access.
- Creating `BlobServiceClient` per request with a new credential every time.
- Moving data to Archive without accounting for rehydration time and early-deletion fees.
- Using Storage Queues for workflows that need ordering, DLQ or pub/sub.

## 16. Practice

1. **Secure account.** Create `stclaimsdocsdev` with ZRS, public blob access off, shared key access off, soft delete 14 days and versioning. Create `claim-documents` with `--auth-mode login`. *Hint:* you need Storage Blob Data Contributor on your own user to create the container with `login`.
2. **Upload endpoint.** Implement `POST /api/claims/{id}/documents` that streams the file to `claim-documents/{id}/...` with content type and `claimId` metadata, rejecting files over 20 MB. Test it with claim 1002 against Azurite.
3. **User delegation SAS.** Implement the `link` endpoint returning a 10-minute read-only URL. Confirm the URL works, then fails after expiry. *Hint:* Storage Blob Delegator or Data Contributor on the API identity.
4. **Lifecycle rule.** Write a policy that moves blobs to Cool after 30 days and Archive after 365 days, and deletes old versions after 90 days. Apply it with `az storage account management-policy create`.
5. **Queue worker.** Send a `malware-scan` message after each upload and write a `BackgroundService` (or queue-triggered Function) that receives it, sets blob metadata `scanStatus=clean`, and deletes the message. Simulate a failure and watch `DequeueCount` increase.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A storage account bundles Blob, Queue, Table and Files with one redundancy and network setting; StorageV2 is the default kind.
- Redundancy: LRS (one datacenter), ZRS (zones), GRS/GZRS (paired region), RA-* for readable secondary.
- Access tiers Hot/Cool/Cold/Archive trade storage cost against access cost; lifecycle rules automate moves.
- Use managed identity and data roles; disable public access and shared keys.
- Prefer user delegation SAS (short, read-only, one blob) over account SAS; never public containers for documents.
- Stream uploads, validate type and size, never trust file names, scan for malware.
- Soft delete, versioning and immutability protect documents; locked immutability is irreversible.
- Storage Queues are simple and cheap; Service Bus is for business messaging.
- Azurite for local dev; private endpoints per sub-service in production.
- Transactions and egress often cost more than capacity.

**Cheat sheet**

```bash
az storage account create -n stclaimsdocsdev -g rg-claims-dev --sku Standard_ZRS --kind StorageV2 \
  --allow-blob-public-access false --allow-shared-key-access false --min-tls-version TLS1_2
az storage container create --account-name stclaimsdocsdev -n claim-documents --auth-mode login
az storage blob upload --account-name stclaimsdocsdev -c claim-documents -n 1002/bill.pdf -f bill.pdf --auth-mode login
az role assignment create --assignee-object-id <id> --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" --scope <account-id>/blobServices/default/containers/claim-documents
az storage account management-policy create --account-name stclaimsdocsdev -g rg-claims-dev --policy @policy.json
```

```csharp
var svc = new BlobServiceClient(new Uri("https://stclaimsdocsdev.blob.core.windows.net"), new DefaultAzureCredential());
var blob = svc.GetBlobContainerClient("claim-documents").GetBlobClient("1002/bill.pdf");
await blob.UploadAsync(stream, new BlobUploadOptions { HttpHeaders = new() { ContentType = "application/pdf" } });
var key = await svc.GetUserDelegationKeyAsync(DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddMinutes(10));
var sas = new BlobSasBuilder(BlobSasPermissions.Read, DateTimeOffset.UtcNow.AddMinutes(10))
          { BlobContainerName = "claim-documents", BlobName = "1002/bill.pdf" };
var url = new BlobUriBuilder(blob.Uri) { Sas = sas.ToSasQueryParameters(key, svc.AccountName) }.ToUri();
```

**Checklist**

- [ ] StorageV2 with redundancy chosen per environment (LRS dev, ZRS/GZRS prod)
- [ ] Public blob access and shared key access disabled
- [ ] App uses managed identity with container-scoped data roles
- [ ] Uploads streamed, size/type validated, names generated server-side
- [ ] Malware scanning in place before documents are served
- [ ] Downloads via short-lived user delegation SAS or streamed through the API
- [ ] Soft delete and versioning on; immutability considered for settled claims
- [ ] Lifecycle rules for tiering and version cleanup
- [ ] Azurite for local development
- [ ] Private endpoints (blob, queue, ...) and DNS zones in production

**Interview questions (short answers)**

1. **LRS vs ZRS vs GRS vs GZRS?** Three copies in one datacenter; across zones; plus a copy in the paired region; zones plus paired region.
2. **What does RA- add?** Read access to the secondary region without failover.
3. **Hot vs Cool vs Cold vs Archive?** Decreasing storage cost and increasing access cost and minimum retention; Archive is offline and needs rehydration.
4. **Block vs append vs page blob?** General files; append-only logs; random-access pages for disks.
5. **What is a user delegation SAS?** A SAS signed with an Entra-issued key instead of the account key; preferred because no account key is involved.
6. **Why disable shared key access?** Keys grant full account access and are hard to rotate safely; Entra ID gives auditable, scoped access.
7. **Does Contributor let you read blobs?** Not with Entra auth; you need a data role like Storage Blob Data Reader.
8. **How do you upload large files efficiently?** Stream them, use the SDK's parallel block upload, or let the browser upload directly with a write-only SAS.
9. **Soft delete vs versioning?** Soft delete keeps deleted blobs for N days; versioning keeps prior versions on every overwrite.
10. **What is immutable storage?** WORM policies (time-based retention or legal hold) that prevent modification or deletion.
11. **Storage Queue vs Service Bus?** Queues are simple, cheap, 64 KB, no ordering or DLQ; Service Bus adds topics, sessions, DLQ, duplicate detection.
12. **What is Azurite?** A local emulator for Blob, Queue and Table storage.
13. **What drives storage cost besides GB?** Transactions, data retrieval in cool tiers, egress, redundancy level, versions and early deletion.
14. **How do you react to new blobs without polling?** Subscribe to `BlobCreated` events via Event Grid.
