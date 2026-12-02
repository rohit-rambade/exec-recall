# Blob & Object Storage

Images, PDFs, videos, backups and logs do not belong in a relational database. This page covers object vs block vs file storage, how object stores work, keeping metadata in a database and bytes in blob storage, direct client uploads with presigned URLs or SAS tokens, multipart and resumable uploads, CDN downloads, lifecycle tiers, versioning and soft delete, a virus scanning pipeline, Azure Blob Storage vs S3, and the claims document (`bill.pdf`) example with C# SAS generation.

## 1. Object vs Block vs File Storage

| Aspect | Block storage | File storage | Object storage |
| --- | --- | --- | --- |
| Unit | Fixed-size blocks on a volume | Files in a hierarchical file system | Objects (bytes + metadata) addressed by a key |
| Access | Mounted as a disk by one VM (OS formats it) | Mounted share via SMB/NFS by many machines | HTTP API (`PUT`/`GET`/`DELETE`) |
| Update | In place, any byte | In place, file locking | Replace the whole object (append/block APIs as exceptions) |
| Latency | Lowest (sub-ms to ms) | Low | Higher (tens of ms to first byte) |
| Scale | Per disk (TBs) | Per share | Practically unlimited (exabytes, trillions of objects) |
| Cost | Highest per GB | Medium | Lowest per GB, with cold tiers even cheaper |
| Use for | Databases, VM OS disks | Lift-and-shift apps, shared config, home dirs | User uploads, media, backups, logs, data lakes, static sites |
| Azure | Managed Disks | Azure Files, Azure NetApp Files | Azure Blob Storage (ADLS Gen2 for analytics) |
| AWS | EBS | EFS, FSx | S3 |

**Rule:** if your application stores user-uploaded files, use object storage and keep only references in the database.

## 2. How Object Stores Work

```mermaid
graph TD
    Acc["Storage account / AWS account"] --> C1["Container / bucket: claim-documents"]
    Acc --> C2["Container / bucket: exports"]
    C1 --> O1["Object key: claims/1007/bill.pdf"]
    C1 --> O2["Object key: claims/1007/discharge-summary.pdf"]
    O1 --> M["Metadata: content-type, size, ETag, custom tags"]
```

- **Containers/buckets** group objects and carry policies (access, lifecycle, replication).
- **Keys** are flat strings. `claims/1007/bill.pdf` looks like a path, but the `/` is just a character; "folders" are a UI convenience (ADLS Gen2 adds a real hierarchical namespace).
- **Metadata**: system (content type, length, last modified, ETag/MD5) and user-defined key-value pairs and index tags.
- **Immutability of objects**: you generally replace an object rather than edit bytes in the middle. This makes caching, replication and CDNs simple. Policies can also make objects **WORM** (write once, read many) for compliance (Azure immutable blob storage, S3 Object Lock).
- **Strong consistency**: Azure Blob and S3 (since late 2020) give read-after-write consistency for objects.

**Durability** comes from storing multiple copies or erasure-coded fragments across disks, racks, zones or regions.

| Mechanism | Idea | Overhead |
| --- | --- | --- |
| Replication (3 copies) | Store full copies on 3 fault domains | 3x storage |
| Erasure coding (e.g. 6 data + 3 parity) | Split into fragments plus parity; any 6 of 9 rebuild the object | 1.5x storage, survives 3 lost fragments |

```text
Erasure coding vs replication for 1 PB of documents:
  3x replication  -> 3 PB raw, survives loss of 2 copies
  EC 6+3          -> 1 PB * 9/6 = 1.5 PB raw, survives loss of any 3 fragments
```

Azure redundancy options (check current docs for exact durability figures): **LRS** (3 copies in one datacenter), **ZRS** (across 3 availability zones), **GRS/RA-GRS** (LRS plus async copy to a paired region, readable with RA), **GZRS/RA-GZRS** (zones plus a secondary region). Providers advertise durability of "11 nines" or more per year for some options; treat these as design targets, not guarantees about your data model or accidental deletes.

## 3. Metadata in the Database, Bytes in Blob Storage

Storing PDFs in SQL Server `varbinary(max)` bloats the database, slows backups, wastes expensive storage, and pushes large payloads through the app and DB connection pool.

```mermaid
graph LR
    API["Claims API"] --> DB[("Azure SQL: ClaimDocuments row")]
    API --> BLOB[("Blob Storage: bytes")]
    DB -.->|"BlobPath"| BLOB
```

```sql
CREATE TABLE dbo.ClaimDocuments (
    DocumentId     uniqueidentifier NOT NULL PRIMARY KEY,
    ClaimId        bigint           NOT NULL REFERENCES dbo.Claims(ClaimId),
    FileName       nvarchar(255)    NOT NULL,   -- original name shown to users: bill.pdf
    BlobPath       nvarchar(400)    NOT NULL,   -- claims/1007/7f3c...-bill.pdf
    ContentType    nvarchar(100)    NOT NULL,
    SizeBytes      bigint           NULL,
    Sha256         char(64)         NULL,
    Status         varchar(20)      NOT NULL,   -- PendingUpload, Scanning, Clean, Infected
    UploadedBy     nvarchar(100)    NOT NULL,
    CreatedAt      datetime2        NOT NULL DEFAULT sysutcdatetime()
);
```

Guidelines:

- **Never trust the client's file name as the key**: generate a key (`claims/{claimId}/{documentId}`) to avoid collisions, path tricks and leaking names.
- Store **status** so the app knows if the upload finished and passed scanning.
- The database row and the blob can drift (row without blob, orphan blob). Write the row first as `PendingUpload`, confirm on upload completion, and run a periodic cleanup job for orphans.
- Prefix keys to spread load if your store partitions by key range (S3 now scales prefixes automatically; Azure partitions by account + container + blob name; check current guidance).

## 4. Direct Uploads with Presigned URLs / SAS Tokens

Proxying uploads through the API wastes API bandwidth, memory and threads. Instead, the API **authorises** the upload and hands the client a short-lived, narrowly scoped URL; the client uploads **directly** to storage.

- **Azure**: Shared Access Signature (SAS). Prefer a **user delegation SAS** signed with an Entra ID credential over an account-key SAS.
- **AWS S3**: presigned URL (or presigned POST with conditions such as max size).

```mermaid
sequenceDiagram
    participant U as Hospital portal
    participant API as Claims API
    participant DB as Azure SQL
    participant B as Blob Storage
    participant EG as Event Grid
    U->>API: POST /claims/1007/documents (fileName bill.pdf, size)
    API->>API: authorise user for claim 1007, validate type and size
    API->>DB: insert ClaimDocuments (PendingUpload)
    API-->>U: 201 uploadUrl (SAS, write-only, 10 min), documentId
    U->>B: PUT bill.pdf directly with SAS URL
    B-->>U: 201 Created
    B->>EG: BlobCreated event
    EG->>API: notify (or a queue to the scanner)
    API->>DB: Status = Scanning
```

```http
POST /api/claims/1007/documents
Content-Type: application/json

{ "fileName": "bill.pdf", "contentType": "application/pdf", "sizeBytes": 845123 }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{
  "documentId": "7f3c2a1e-0d4b-4e7a-9a51-2f1b8c6d9e00",
  "uploadUrl": "https://claimsdocs.blob.core.windows.net/claim-documents/claims/1007/7f3c2a1e-...?sv=...&se=...&sp=cw&sig=...",
  "expiresAt": "2026-12-02T10:10:00Z"
}
```

SAS / presigned URL rules:

- **Minimal permissions**: create/write only for uploads, read only for downloads; never list or delete.
- **Short expiry** (minutes), and scoped to **one blob**, not a container.
- HTTPS only; optionally restrict IP ranges.
- Validate size and content type at the API; enforce again after upload (the client could lie).
- Treat URLs as secrets: do not log them in full.

## 5. Multipart, Chunked and Resumable Uploads

Large files (videos, big scanned bundles) over unreliable mobile networks need chunking.

| Platform | Mechanism |
| --- | --- |
| Azure Blob (block blobs) | Upload blocks with `Put Block` (each with a block ID), then `Put Block List` commits them in order. Uncommitted blocks are discarded after a period |
| S3 | Multipart upload: initiate, upload parts (each has an ETag), complete with the part list; abort or lifecycle-clean incomplete uploads |
| Protocol level | **tus** open protocol for resumable uploads over HTTP |

Benefits: parallel part uploads (faster), retry only failed parts, resume after disconnect (client asks which parts exist), and files larger than a single-request limit.

```text
Uploading a 2 GB video in 8 MB chunks:
  2,048 MB / 8 MB = 256 parts
  4 parallel uploads at ~5 MB/s each = ~20 MB/s -> ~2,048 / 20 ~ 102 s
  A dropped connection costs one 8 MB part, not the whole 2 GB
```

The .NET `BlobClient.UploadAsync` with `StorageTransferOptions` (`MaximumTransferSize`, `MaximumConcurrency`) chunks and parallelises for you on the server side; browser clients can use the JavaScript SDK with the SAS URL.

## 6. Downloads via CDN

- **Public, cacheable content** (product images, static assets, public videos): serve via a CDN (Azure Front Door, CloudFront) with the storage account as origin. Use versioned keys (`logo.v3.png`) or content hashes for cache busting (see Content Delivery Networks (CDN)).
- **Private content** (medical bills): never public. Options:
  - API checks authorisation, then returns a **short-lived read SAS** (or 302 redirect to it). Set `Content-Disposition: attachment; filename="bill.pdf"` via SAS response headers.
  - CDN with signed URLs/tokens, if the CDN supports private origin auth.
  - Stream through the API only when you must transform or audit every byte.
- Support **range requests** (`Range: bytes=...`) for video seeking and resumable downloads; object stores support them natively.

## 7. Lifecycle Tiers

| Tier (Azure) | AWS S3 roughly | Storage cost | Access cost / latency | Use |
| --- | --- | --- | --- | --- |
| Hot | S3 Standard | Highest | Lowest, instant | Active claims, recent uploads |
| Cool | S3 Standard-IA | Lower | Higher per access, instant; minimum retention period applies | Claims closed in the last year |
| Cold | S3 Glacier Instant Retrieval (roughly) | Lower still | Higher per access, instant; longer minimum period | Rarely read, kept for audit |
| Archive | S3 Glacier Flexible / Deep Archive | Lowest | Offline: must **rehydrate** (hours) before reading | Regulatory retention (e.g. 7 to 10 years) |

Check current docs for exact minimum retention days, early-deletion fees and rehydration times.

**Lifecycle policies** move or delete blobs automatically by age or last access:

```json
{
  "rules": [
    {
      "name": "claim-docs-aging",
      "enabled": true,
      "type": "Lifecycle",
      "definition": {
        "filters": { "blobTypes": [ "blockBlob" ], "prefixMatch": [ "claim-documents/claims/" ] },
        "actions": {
          "baseBlob": {
            "tierToCool":    { "daysAfterModificationGreaterThan": 90 },
            "tierToArchive": { "daysAfterModificationGreaterThan": 365 },
            "delete":        { "daysAfterModificationGreaterThan": 3650 }
          }
        }
      }
    }
  ]
}
```

```text
Storage estimate for claim documents:
  10 million claims/year * 3 documents * 1 MB avg = 30 TB/year
  10-year retention = 300 TB total
  Hot:     latest 90 days  ~ 30 TB * 90/365 ~ 7.4 TB
  Cool:    days 90-365     ~ 30 TB * 275/365 ~ 22.6 TB
  Archive: older           ~ 300 - 30 = 270 TB
  Most data sits in the cheapest tier.
```

## 8. Versioning, Soft Delete and Protection

- **Versioning**: every overwrite keeps the previous version; restore after accidental overwrite or ransomware.
- **Soft delete** (blobs and containers): deleted data is retained for N days and can be undeleted.
- **Point-in-time restore** (Azure, block blobs) and **object replication** to another account/region.
- **Immutability policies / legal hold**: time-based retention so nobody, including admins, can delete (S3 Object Lock compliance mode similar).
- **Resource locks** on the storage account to prevent deleting the whole account.
- Access: disable shared key access where possible, use **managed identities + Azure RBAC**, private endpoints, and encryption at rest (Microsoft-managed or customer-managed keys). More in Security in System Design.

## 9. Virus Scanning Pipeline

User uploads are untrusted. Do not make a file available to other users (adjusters, hospital staff) until it is scanned.

```mermaid
graph LR
    U["Client upload via SAS"] --> Q["Quarantine container"]
    Q -->|"BlobCreated event"| EG["Event Grid / queue"]
    EG --> S["Scanner worker (ClamAV or Defender for Storage)"]
    S -->|"clean"| C["Clean container"]
    S -->|"infected"| X["Infected container + alert"]
    C --> DB["Update ClaimDocuments: Clean"]
    C --> OCR["OCR / extraction worker"]
```

Steps:

1. Upload to a **quarantine** container that only the scanner can read.
2. A `BlobCreated` event (Event Grid, S3 event notifications) triggers the scanner via a queue (retries, DLQ; see Message Queues & Event Streaming).
3. Scan (Microsoft Defender for Storage malware scanning, ClamAV in a container, or a third-party API). Also verify **magic bytes** match the claimed type (a `.pdf` that is really an `.exe`), file size limits, and optionally strip active content.
4. Copy clean files to the main container (or tag them `scan=clean`), update the database status, trigger downstream processing (OCR, thumbnailing).
5. Move infected files to an isolated container, alert, and mark the document rejected.

## 10. Azure Blob Storage vs Amazon S3

| Aspect | Azure Blob Storage | Amazon S3 |
| --- | --- | --- |
| Namespace | Storage account > container > blob | Bucket (globally unique name) > object |
| Object types | Block blobs (files), append blobs (logs), page blobs (VM disks) | Objects (single type) |
| Temporary access | SAS (user delegation, service, account) | Presigned URLs, presigned POST |
| Identity | Entra ID + RBAC, managed identities | IAM policies, bucket policies, roles |
| Tiers | Hot, Cool, Cold, Archive | Standard, Intelligent-Tiering, Standard-IA, One Zone-IA, Glacier classes |
| Redundancy | LRS, ZRS, GRS, GZRS (RA variants) | Multi-AZ by default (except One Zone), Cross-Region Replication |
| Events | Event Grid | S3 Event Notifications, EventBridge |
| Analytics | ADLS Gen2 hierarchical namespace | S3 + Lake Formation / Athena |
| WORM | Immutable storage policies | Object Lock |

Both are strongly consistent, massively scalable and broadly equivalent for system design; pick the one matching your cloud. Check current docs for limits (max object size, request rates per partition/prefix).

## 11. Claims Example: Generating an Upload SAS in C#

Uses `Azure.Storage.Blobs` and `Azure.Identity` with a **user delegation SAS** (no account keys in config). The API's managed identity needs a role such as *Storage Blob Delegator* plus data permissions.

```csharp
using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Sas;

public sealed class ClaimDocumentService(BlobServiceClient blobService, ClaimsDbContext db)
{
    private const string Container = "claim-quarantine";
    private static readonly string[] AllowedTypes = ["application/pdf", "image/jpeg", "image/png"];
    private const long MaxBytes = 20 * 1024 * 1024;   // 20 MB

    public async Task<UploadTicket> CreateUploadAsync(long claimId, string fileName, string contentType,
                                                      long sizeBytes, string userId, CancellationToken ct)
    {
        if (!AllowedTypes.Contains(contentType)) throw new ValidationException("Unsupported file type");
        if (sizeBytes <= 0 || sizeBytes > MaxBytes) throw new ValidationException("File too large");

        var documentId = Guid.NewGuid();
        var blobPath = $"claims/{claimId}/{documentId}{Path.GetExtension(fileName).ToLowerInvariant()}";

        db.ClaimDocuments.Add(new ClaimDocument
        {
            DocumentId = documentId, ClaimId = claimId, FileName = Path.GetFileName(fileName),
            BlobPath = blobPath, ContentType = contentType, SizeBytes = sizeBytes,
            Status = "PendingUpload", UploadedBy = userId
        });
        await db.SaveChangesAsync(ct);

        var startsOn = DateTimeOffset.UtcNow.AddMinutes(-2);     // tolerate clock skew
        var expiresOn = DateTimeOffset.UtcNow.AddMinutes(10);

        // Delegation key is obtained with Entra ID; in production request a longer-lived key
        // (max 7 days) once and cache it instead of calling this per upload
        var key = await blobService.GetUserDelegationKeyAsync(startsOn, expiresOn, ct);

        var sas = new BlobSasBuilder
        {
            BlobContainerName = Container,
            BlobName = blobPath,
            Resource = "b",                                       // a single blob
            StartsOn = startsOn,
            ExpiresOn = expiresOn,
            Protocol = SasProtocol.Https
        };
        sas.SetPermissions(BlobSasPermissions.Create | BlobSasPermissions.Write);

        var blobClient = blobService.GetBlobContainerClient(Container).GetBlobClient(blobPath);
        var uri = new BlobUriBuilder(blobClient.Uri)
        {
            Sas = sas.ToSasQueryParameters(key.Value, blobService.AccountName)
        }.ToUri();

        return new UploadTicket(documentId, uri, expiresOn);
    }
}

public record UploadTicket(Guid DocumentId, Uri UploadUrl, DateTimeOffset ExpiresAt);
```

```csharp
// Program.cs
builder.Services.AddSingleton(_ => new BlobServiceClient(
    new Uri("https://claimsdocs.blob.core.windows.net"), new DefaultAzureCredential()));
```

The browser then uploads with `PUT {uploadUrl}` and header `x-ms-blob-type: BlockBlob`. A download endpoint does the same with `BlobSasPermissions.Read`, the clean container, a 5-minute expiry, and `ContentDisposition = "attachment; filename=\"bill.pdf\""`, after checking the caller may see claim 1007. Remember to configure **CORS** on the storage account for browser uploads.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use object storage for files; keep metadata and the blob key in the database.
- Let clients upload and download directly with short-lived, single-blob, least-privilege SAS / presigned URLs.
- Chunked/multipart uploads give parallelism, retries per part and resumability.
- Durability comes from replication or erasure coding across fault domains; choose redundancy (LRS/ZRS/GRS) by risk.
- Lifecycle policies move data to cool/cold/archive tiers and delete it after retention.
- Protect against mistakes and attacks with versioning, soft delete, immutability and RBAC.
- Quarantine and scan uploads before anyone else can open them.

**Cheat sheet**

```text
Block = disks (DBs, VMs) | File = SMB/NFS shares | Object = HTTP, key + bytes + metadata
DB row: DocumentId, ClaimId, FileName, BlobPath, ContentType, Size, Hash, Status
Upload: API authorises -> SAS (create/write, 1 blob, ~10 min, HTTPS) -> client PUT -> event -> scan
Download: authorise -> read SAS (~5 min) or CDN for public content
Large files: blocks/multipart (e.g. 8 MB parts), parallel, resumable
Durability: 3x replication vs erasure coding (6+3 = 1.5x)
Tiers: Hot -> Cool -> Cold -> Archive (rehydrate hours); lifecycle rules by age
Protection: versioning, soft delete, immutability, managed identity + RBAC, private endpoints
Keys: generated (claims/{id}/{guid}.pdf), never raw user file names
```

**Checklist**

- [ ] Compare block, file and object storage
- [ ] Explain buckets, keys, metadata and object immutability
- [ ] Design a documents table that references blobs
- [ ] Draw the direct-upload sequence with a SAS / presigned URL
- [ ] List SAS safety rules
- [ ] Explain multipart/resumable uploads
- [ ] Describe hot/cool/archive tiers and a lifecycle policy
- [ ] Explain versioning, soft delete and immutability
- [ ] Design a virus scanning pipeline
- [ ] Generate a user delegation SAS in C#

**Interview questions (short answers)**

1. **Why not store files in the database?** It bloats the DB and backups, costs more per GB, and pushes large payloads through the app; object storage is cheaper and scales further.
2. **Object vs block storage?** Object storage is accessed over HTTP by key with whole-object writes; block storage is a raw disk mounted by a machine with in-place updates.
3. **How do clients upload large files without going through your API?** The API authorises and returns a presigned URL / SAS; the client uploads directly to storage.
4. **How do you secure a SAS?** Single blob, minimal permissions, short expiry, HTTPS only, user delegation key, never logged.
5. **How do multipart uploads help?** Parallel parts, retry only failed parts, resume after disconnect, and support very large files.
6. **How do object stores achieve high durability?** Multiple replicas or erasure-coded fragments across disks, racks, zones and optionally regions, plus integrity checks and repair.
7. **Erasure coding vs replication?** Erasure coding uses less storage (e.g. 1.5x vs 3x) for similar durability, at the cost of more CPU and slower rebuilds.
8. **What are access tiers?** Price/performance classes (hot, cool, cold, archive) trading storage cost against access cost and latency.
9. **What does archive tier imply?** Very cheap storage, but blobs must be rehydrated (hours) before reading and have minimum retention periods.
10. **How do you protect against accidental deletion?** Soft delete, versioning, immutability policies, resource locks and least-privilege RBAC.
11. **How do you serve private documents fast?** Authorise in the API, then issue a short-lived read SAS or signed CDN URL.
12. **How do you keep the DB and blob store consistent?** Write the DB row as pending, confirm on the blob-created event, and run an orphan cleanup job.
13. **How do you handle malware in uploads?** Upload to quarantine, scan via an event-driven worker, verify file type, and only then promote to the clean container.
14. **Azure Blob vs S3?** Functionally similar: SAS vs presigned URLs, Entra RBAC vs IAM, similar tiers and redundancy options; choose by cloud platform.
