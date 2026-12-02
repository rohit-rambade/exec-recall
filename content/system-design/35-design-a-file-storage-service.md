# Design a File Storage Service

A Dropbox or Google Drive style service: upload and download files, keep them in sync across a user's devices, share them, and keep old versions. The interesting parts are chunking and deduplication, separating metadata from block storage, the sync protocol, and conflict handling.

## 1. Requirements

**Functional requirements**

- Upload and download files of any size (from a few KB to tens of GB).
- Folders, rename, move, delete (with a trash that can be restored).
- **Sync:** a change on one device appears on the user's other devices within seconds.
- **Sharing:** share a file or folder with other users (viewer / editor), or with a link.
- **Versioning:** keep previous versions of a file and restore one.
- **Offline edits:** the desktop and mobile clients work offline and reconcile later.
- Resumable uploads over flaky networks.

**Non-functional requirements**

| Requirement | Target |
| --- | --- |
| Durability | Extremely high (the "eleven nines" class offered by object stores). Losing a file is the worst failure |
| Availability | High for reads and uploads (99.9%+); sync may lag briefly |
| Consistency | Strong for metadata of a single file (no lost updates); eventual across devices (seconds) |
| Latency | Metadata calls under ~200 ms; transfer speed limited by the user's network, not by us |
| Efficiency | Upload only changed blocks; never store the same block twice |
| Security | Encryption in transit and at rest, per-file access control, audit for shared access |

**Clarifying questions to ask**

- Do we need real-time collaborative editing (Google Docs style)? Usually **no**: that is a different problem (operational transforms / CRDTs). We sync whole files.
- Maximum file size? Assume 50 GB.
- How many versions, for how long? Assume 30 days of history (or the last 100 versions).
- Mobile clients too? Yes, but they usually download on demand instead of syncing everything.
- End-to-end encryption? Assume server-side encryption; E2E breaks dedup across users (see the trade-offs table).

## 2. Capacity Estimation

```text
Users and storage
  Registered users            50 M
  Average stored per user     10 GB
  Logical data                50 M x 10 GB = 500 M GB = 500 PB

  Dedup + compression saving  assume 30%  -> 500 PB x 0.7 = 350 PB unique bytes
  Erasure coding overhead     ~1.5x       -> 350 PB x 1.5 = 525 PB raw disk
  (3x full replication instead would be 350 PB x 3 = 1,050 PB)

Blocks (4 MB chunks)
  350 PB / 4 MB = 350 x 10^15 / 4 x 10^6 = 87.5 x 10^9  ~ 87.5 billion unique blocks
  Block index row ~100 bytes  -> 87.5 B x 100 B = 8.75 TB of block metadata

Traffic
  Daily active users          20% of 50 M = 10 M
  Uploads per DAU per day     2 files, average 2 MB
  Uploads per day             10 M x 2 = 20 M      -> 20 M / 86,400 ~ 231 per second
  Peak (3x)                   ~700 uploads per second
  Upload bytes per day        20 M x 2 MB = 40 TB/day
  New data per year           40 TB x 365 = 14,600 TB ~ 14.6 PB/year (before dedup)
  Downloads                   assume 2x uploads -> ~80 TB/day out

File metadata
  Files per user              2,000 average
  Total file rows             50 M x 2,000 = 100 B rows
  Row size                    ~500 bytes -> 100 B x 500 B = 50 TB (must be sharded)

Sync connections
  Online devices at peak      10 M DAU x 2 devices = 20 M long-poll / WebSocket connections
  At 50 K connections per notification server -> 20 M / 50 K = 400 servers
```

What this tells you: **block storage is the bulk** (hundreds of petabytes, so object storage plus cold tiers), **metadata is large but small per row** (tens of terabytes, so a sharded database), and **notifications are a connection-count problem**, not a bandwidth problem.

## 3. API Design

Clients talk to a **metadata API** and send bytes straight to **block storage** using presigned URLs, so file bytes never pass through the API servers.

**1. Start an upload: send the block hashes first**

```http
POST /api/v1/files/upload-sessions
Authorization: Bearer <token>
Idempotency-Key: 7f1c2a9e-...

{
  "path": "/Reports/claims-2026.xlsx",
  "size": 10485760,
  "blockSize": 4194304,
  "blocks": ["sha256:9a1f...", "sha256:c42b...", "sha256:77de..."],
  "baseRevision": 41
}
```

```http
HTTP/1.1 201 Created

{
  "sessionId": "us_8812",
  "missingBlocks": [
    { "hash": "sha256:c42b...", "uploadUrl": "https://blobs.example.com/b/c42b...?sig=...&exp=..." }
  ],
  "expiresAt": "2026-12-02T12:00:00Z"
}
```

The server answers with **only the blocks it does not already have** (dedup), each with a short-lived presigned PUT URL.

**2. Upload missing blocks directly to object storage**

```http
PUT https://blobs.example.com/b/c42b...?sig=...&exp=...
Content-Length: 4194304

<4 MB of bytes>
```

**3. Commit the new file version**

```http
POST /api/v1/files/upload-sessions/us_8812/commit

{ "baseRevision": 41 }
```

```http
HTTP/1.1 200 OK
{ "fileId": "f_5521", "revision": 42, "path": "/Reports/claims-2026.xlsx" }

HTTP/1.1 409 Conflict
{ "error": "revision_conflict", "currentRevision": 43 }
```

**Other endpoints**

```http
GET  /api/v1/files/f_5521                       -> metadata + block list (+ presigned GET URLs)
GET  /api/v1/files/f_5521/versions              -> version history
POST /api/v1/files/f_5521/versions/40/restore   -> restore an old version
GET  /api/v1/changes?cursor=c_99812             -> changes since cursor (the sync feed)
GET  /api/v1/changes/longpoll?cursor=c_99812    -> blocks until something changes or ~60 s pass
POST /api/v1/shares   { "fileId": "f_5521", "grantee": "user_77", "role": "viewer" }
POST /api/v1/links    { "fileId": "f_5521", "expiresAt": "...", "password": false }
```

## 4. Data Model

Split into **metadata** (relational or a sharded NewSQL / key-value store) and **blocks** (object storage, addressed by hash).

```sql
CREATE TABLE namespaces (            -- a user's root, or a shared folder root
    namespace_id   BIGINT PRIMARY KEY,
    owner_id       BIGINT NOT NULL,
    journal_seq    BIGINT NOT NULL    -- latest change sequence number in this namespace
);

CREATE TABLE files (
    file_id        BIGINT PRIMARY KEY,
    namespace_id   BIGINT NOT NULL,
    parent_id      BIGINT NULL,        -- folder
    name           NVARCHAR(255) NOT NULL,
    is_folder      BIT NOT NULL,
    current_rev    INT NOT NULL,
    is_deleted     BIT NOT NULL DEFAULT 0,
    updated_at     DATETIME2 NOT NULL,
    UNIQUE (namespace_id, parent_id, name)
);

CREATE TABLE file_versions (
    file_id        BIGINT NOT NULL,
    revision       INT NOT NULL,
    size_bytes     BIGINT NOT NULL,
    block_list     VARBINARY(MAX) NOT NULL,   -- ordered list of block hashes
    created_by     BIGINT NOT NULL,
    device_id      VARCHAR(64) NOT NULL,
    created_at     DATETIME2 NOT NULL,
    PRIMARY KEY (file_id, revision)
);

CREATE TABLE blocks (                 -- content-addressed, global
    block_hash     BINARY(32) PRIMARY KEY,    -- SHA-256 of the plain bytes
    size_bytes     INT NOT NULL,
    storage_key    VARCHAR(200) NOT NULL,
    ref_count      BIGINT NOT NULL,           -- or computed by a GC sweep
    tier           VARCHAR(10) NOT NULL        -- hot / cool / archive
);

CREATE TABLE journal (                -- the change log that drives sync
    namespace_id   BIGINT NOT NULL,
    seq            BIGINT NOT NULL,
    file_id        BIGINT NOT NULL,
    revision       INT NOT NULL,
    op             VARCHAR(10) NOT NULL,       -- create / modify / move / delete
    PRIMARY KEY (namespace_id, seq)
);

CREATE TABLE shares (
    namespace_id   BIGINT NOT NULL,
    user_id        BIGINT NOT NULL,
    role           VARCHAR(10) NOT NULL,       -- owner / editor / viewer
    PRIMARY KEY (namespace_id, user_id)
);
```

**Shard key:** `namespace_id`. Everything a sync client needs (files, versions, journal) for one namespace lives on one shard, so a commit is a single-shard transaction. The `blocks` table is global and sharded by `block_hash` (uniform by construction).

## 5. High-Level Design

```mermaid
graph LR
    C["Desktop / mobile client"] --> GW["API gateway"]
    GW --> MS["Metadata service"]
    GW --> NS["Notification service"]
    MS --> MDB[("Metadata DB - sharded")]
    MS --> BI[("Block index")]
    MS --> Q["Change events queue"]
    Q --> NS
    Q --> IDX["Search indexer"]
    Q --> TH["Thumbnail / preview workers"]
    C -- "presigned PUT/GET" --> OBJ[("Object storage - blocks")]
    OBJ --> TIER["Lifecycle: hot to cool to archive"]
    CDN["CDN for shared links"] --> OBJ
```

**Walkthrough of an upload**

1. The client watches the local folder. When a file changes, it splits it into 4 MB blocks and computes SHA-256 per block.
2. It sends the block hashes to the **metadata service**, which checks the **block index** and returns presigned URLs only for missing blocks.
3. The client PUTs missing blocks directly to **object storage** (S3, Azure Blob Storage, GCS). Blocks can go in parallel, and a failed block is retried alone.
4. The client calls **commit**. The metadata service, in one transaction on the namespace shard, verifies all blocks exist, checks `baseRevision` matches `current_rev`, inserts the new `file_versions` row, bumps `current_rev`, and appends a `journal` row.
5. A change event goes on the queue (via an outbox, see Distributed Transactions: Saga & Outbox). The **notification service** wakes every device subscribed to that namespace.
6. Other devices call `GET /changes?cursor=...`, receive the new revision and its block list, and download only the blocks they do not already have locally.

## 6. Deep Dives

### 6.1 Chunking, content hashing and deduplication

**Why chunk?** A 2 GB video edited at the end should not be re-uploaded. Blocks also allow parallel transfer, resume after failure, and dedup.

**Fixed-size vs content-defined chunking**

| Approach | How | Pros | Cons |
| --- | --- | --- | --- |
| Fixed size (e.g. 4 MB) | Cut every 4 MB | Simple, fast | Inserting one byte near the start shifts every block, so every hash changes |
| Content-defined (rolling hash, e.g. Rabin / FastCDC) | Cut where a rolling hash of the last N bytes matches a pattern | Insertions only change nearby blocks | More CPU, variable block sizes |

Dropbox-style systems are often described as using fixed 4 MB blocks; backup tools usually use content-defined chunking. Either is acceptable in an interview if you explain the trade-off.

**Deduplication levels**

- **Within a file / across versions:** version 42 shares most blocks with version 41. Each version is just a list of hashes.
- **Across a user's files:** copies of the same file cost nothing.
- **Across users:** the same popular PDF uploaded by 1 million users is stored once. Big saving, but it leaks information ("does anyone already have this file?") if the client can observe that the upload was skipped. Mitigations: dedup only within a user or tenant, or always require the client to prove possession.

```csharp
// Client-side: split a file into 4 MB blocks and hash each one
public static async Task<List<string>> HashBlocksAsync(string path, CancellationToken ct)
{
    const int BlockSize = 4 * 1024 * 1024;
    var hashes = new List<string>();
    var buffer = new byte[BlockSize];
    await using var fs = File.OpenRead(path);
    int read;
    while ((read = await fs.ReadAtLeastAsync(buffer, BlockSize, throwOnEndOfStream: false, ct)) > 0)
    {
        var hash = SHA256.HashData(buffer.AsSpan(0, read));
        hashes.Add("sha256:" + Convert.ToHexString(hash).ToLowerInvariant());
    }
    return hashes;
}
```

**Garbage collection:** blocks are shared, so deleting a file cannot delete its blocks directly. Either keep a `ref_count` (updated transactionally with versions, risky at scale) or run a periodic **mark and sweep**: mark all hashes referenced by live versions, delete unmarked blocks older than a grace period (so in-flight uploads are not collected).

### 6.2 Metadata service vs block storage

| | Metadata service | Block storage |
| --- | --- | --- |
| Data | Names, folders, revisions, block lists, permissions, journal | Opaque immutable 4 MB blobs |
| Size | Tens of TB | Hundreds of PB |
| Access | Many small transactional reads/writes | Large sequential PUT/GET |
| Consistency | Strong per namespace (transactions, conditional updates) | Immutable, content-addressed, so caching is trivial |
| Tech | Sharded MySQL/PostgreSQL, Azure SQL Hyperscale, Spanner/CockroachDB, Cosmos DB | S3, Azure Blob Storage, GCS, or a custom store |

Because blocks are **immutable and named by their hash**, they can be cached forever at the CDN and on clients, replicated lazily, and verified on download (recompute the hash). All the hard consistency work is concentrated in the much smaller metadata store.

### 6.3 Sync protocol: change journal and notifications

Every namespace has a monotonically increasing **journal sequence**. Each client stores a **cursor** (the last sequence it applied).

```mermaid
sequenceDiagram
    participant A as Laptop
    participant M as Metadata service
    participant N as Notification service
    participant B as Phone
    B->>N: long poll (namespace 7, cursor 120)
    A->>M: commit file X, base rev 41
    M->>M: txn: version 42, journal seq 121
    M-->>A: 200 OK rev 42
    M->>N: namespace 7 changed (seq 121)
    N-->>B: changes available
    B->>M: GET /changes?cursor=120
    M-->>B: [seq 121: file X rev 42, blocks...]
    B->>B: download missing blocks, apply, cursor = 121
```

**Why a cursor + journal and not "push the change itself"?**

- Notifications can be lost or duplicated; the journal is the source of truth. The notification only says "something changed, come and look".
- A device offline for a week just pages through the journal from its cursor. If the cursor is too old (journal compacted), the client does a full rescan of the namespace.
- The same API serves the first sync and incremental sync.

**Notification transport options**

| Option | Notes |
| --- | --- |
| Long polling | Simple, works through proxies; request is held ~60 s then re-issued. Classic Dropbox approach |
| WebSocket / SignalR | Lower overhead per event, bidirectional; needs sticky connections and a backplane (Redis, Azure SignalR Service) |
| Mobile push (APNs / FCM) | For phones that are not running; wakes the app or just shows a badge |

The notification servers keep a map `namespace_id -> connections`. With 20 million connections across ~400 servers, a change event is published to a pub/sub channel per namespace (Redis pub/sub, Kafka partition by namespace) so the right servers hear about it.

### 6.4 Conflict resolution and offline edits

Commits use **optimistic concurrency**: the client sends `baseRevision`, and the commit succeeds only if it still equals `current_rev` (a conditional update, like an ETag or rowversion check).

```sql
UPDATE files
SET current_rev = @newRev, updated_at = SYSUTCDATETIME()
WHERE file_id = @fileId AND current_rev = @baseRev;   -- 0 rows -> conflict
```

When two devices edit the same file offline:

1. The laptop reconnects first and commits rev 42 (base 41): success.
2. The phone reconnects and commits with base 41: **409 Conflict**.
3. The phone does not overwrite. It keeps both: the server version stays `claims-2026.xlsx`, and the phone's copy is saved as `claims-2026 (Rohit's phone conflicted copy 2026-12-02).xlsx`.

**Why not last-writer-wins?** Silent data loss. For a file service, a "conflicted copy" is the accepted answer: the user merges. Folder-level conflicts (rename on one device, delete on another) follow rules such as "edit beats delete" so data is not lost.

The client keeps a **local database** (e.g. SQLite) of the synced state: path, revision, block hashes. On reconnect it diffs local files against this state to find local edits, and pages the server journal to find remote edits, then reconciles.

### 6.5 Resumable uploads, presigned URLs and large files

- **Presigned URLs** (S3 presigned URLs, Azure Blob SAS tokens): the metadata service signs a URL that allows one PUT of one block for a few minutes. The API servers never stream file bytes, which keeps them cheap and stateless.
- **Resumable:** the upload session records which blocks arrived. After a network drop the client asks the session for missing blocks and continues. Object stores also offer multipart uploads (S3 multipart, Azure block blobs with Put Block / Put Block List) for single large objects.
- **Verification:** the commit checks every hash in the block list exists in the block index; the storage write path verifies the hash of the uploaded bytes (or a checksum header) so a corrupted block is never recorded.
- **Session expiry:** abandoned sessions are cleaned up; their uploaded blocks are collected by GC if nothing references them.

## 7. Scaling & Bottlenecks

- **Metadata DB:** shard by `namespace_id` (see Database Sharding & Partitioning). Very large shared namespaces (a whole company's shared drive) can become hot; split them by sub-folder or give them a dedicated shard.
- **Block index:** a key-value lookup by hash; sharded by hash prefix, cached heavily (Redis) with a Bloom filter to answer "definitely not present" quickly.
- **Object storage:** practically unlimited, but per-prefix request limits exist on some stores; hashes as keys spread load naturally.
- **Notification fan-out:** a shared folder with 10,000 members means one change wakes 10,000 devices. Batch and coalesce notifications ("namespace changed" once per second at most).
- **Cold storage tiers:** most data is rarely read after a few weeks. Lifecycle rules move blocks from hot to cool to archive (S3 Standard / Infrequent Access / Glacier; Azure Blob Hot / Cool / Cold / Archive). Archive tiers have retrieval delays of hours, so only use them for old versions and trash, not for current files. Check current docs for minimum storage durations and retrieval fees.
- **Downloads:** shared public links go through a CDN; blocks are immutable so cache hit ratios are high.
- **Thumbnails, previews, search indexing, virus scanning:** asynchronous workers off the change queue, never in the commit path.
- **Multi-region:** metadata shards have a home region per namespace; blocks are replicated across regions asynchronously (geo-redundant storage).

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Choose |
| --- | --- | --- | --- |
| Chunking | Fixed 4 MB | Content-defined (FastCDC) | Fixed for simplicity; CDC if insert-heavy files dominate |
| Block size | Small (256 KB): finer dedup, more metadata | Large (8 MB+): less metadata, more re-upload | ~4 MB is the usual middle ground |
| Dedup scope | Global across users | Per user / tenant | Per tenant if privacy matters; global saves most |
| Encryption | Server-side keys (dedup works, server can scan) | End-to-end (client keys) | E2E kills cross-user dedup, previews and search; offer only as a premium "vault" |
| Sync notification | Long polling | WebSocket | Long polling is simpler; WebSocket for lower overhead at very high scale |
| Conflict policy | Last writer wins | Conflicted copy | Conflicted copy: never lose user data |
| Metadata store | Sharded relational | Distributed SQL (Spanner/CockroachDB) or Cosmos DB | Sharded relational is proven; distributed SQL removes manual resharding |
| Storage redundancy | 3x replication | Erasure coding (~1.5x) | Erasure coding for cold/warm data, replication for hot |
| GC | Reference counting | Mark and sweep | Mark and sweep with a grace period is safer |

## 9. How to Present This in an Interview

| Time | What to do |
| --- | --- |
| 0 to 5 min | Requirements: upload/download, sync, share, versions, offline. State "no real-time co-editing" |
| 5 to 10 min | Estimation: 500 PB logical, ~231 uploads/s average, 20 M connections. Conclude: object storage + sharded metadata + connection-heavy notifications |
| 10 to 15 min | API: upload session with block hashes, presigned PUTs, commit with base revision, changes feed |
| 15 to 25 min | High-level diagram: client, metadata service, block index, object storage, journal, notification service |
| 25 to 38 min | Deep dives: chunking + dedup, sync journal + cursor, conflicts with optimistic concurrency |
| 38 to 43 min | Scaling: sharding by namespace, hot shared folders, storage tiers, GC |
| 43 to 45 min | Trade-offs summary and what you would build next (E2E vault, LAN sync, smarter chunking) |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Separate **metadata** (small, transactional, strongly consistent) from **blocks** (huge, immutable, content-addressed).
- Chunk files and hash blocks: enables delta upload, dedup, parallel and resumable transfers.
- File bytes go directly to object storage through **presigned URLs**; API servers handle only metadata.
- Sync is driven by a per-namespace **journal + cursor**; notifications only say "something changed".
- Commits use **optimistic concurrency** on revision; conflicts produce a conflicted copy, never silent overwrite.
- Shard metadata by namespace so a commit is a single-shard transaction.
- Move old versions and trash to cool and archive tiers; GC blocks with mark and sweep.

**Cheat sheet**

```text
Upload      : hash blocks -> ask "which are missing?" -> PUT missing via presigned URL -> commit(baseRev)
Download    : GET changes since cursor -> block list -> fetch blocks you lack -> verify hash
Block size  : ~4 MB fixed (or content-defined for insert-heavy data)
Dedup       : content hash = storage key; per tenant if privacy matters
Consistency : strong per file (conditional update on rev), eventual across devices
Notify      : long poll / WebSocket per device; coalesce; journal is source of truth
Conflicts   : 409 -> conflicted copy; edit beats delete
Storage     : object store + erasure coding; lifecycle hot -> cool -> archive
Shard key   : namespace_id (metadata), block_hash (block index)
Numbers     : 50 M users x 10 GB = 500 PB logical
```

**Checklist**

- [ ] I can explain why files are split into blocks and what the block size trades off.
- [ ] I can draw metadata service, block index, object storage and notification service.
- [ ] I can walk through the upload-session API with presigned URLs and commit.
- [ ] I can explain the journal + cursor sync model and why notifications are only hints.
- [ ] I can describe conflict detection with base revisions and the conflicted-copy policy.
- [ ] I can compute total storage for 50 M users at 10 GB each, and with redundancy overhead.
- [ ] I know when cross-user dedup is a privacy problem.
- [ ] I can explain storage tiers and block garbage collection.

**Interview questions (short answers)**

1. **Why not store files as single blobs?** A small edit would re-upload the whole file, there is no dedup, and a failed upload restarts from zero.
2. **How does the client know which blocks to upload?** It sends the hash list; the server checks the block index and returns only missing hashes.
3. **Why use presigned URLs?** Bytes bypass the API tier, which stays stateless and cheap; the URL is scoped to one object and expires quickly.
4. **How do other devices learn about a change?** They hold a long poll or WebSocket to the notification service; on a hint they read the journal from their cursor.
5. **What if a notification is lost?** Nothing breaks: the next poll or periodic check reads the journal, which is the source of truth.
6. **How do you avoid lost updates when two devices edit?** Conditional commit on `baseRevision`; the loser gets 409 and saves a conflicted copy.
7. **How do you delete blocks safely when they are shared?** Mark and sweep from live versions, with a grace period for in-flight uploads; or careful reference counts.
8. **How do you support versioning cheaply?** Each version is a list of block hashes; unchanged blocks are shared, so a version costs only its changed blocks.
9. **What is the shard key for metadata and why?** `namespace_id`, so a commit and its journal append are one single-shard transaction and a device syncs from one shard.
10. **How do you handle a 50 GB upload on mobile data?** Blocks with per-block retry, a resumable upload session, background transfer, and Wi-Fi-only settings.
11. **Does end-to-end encryption change the design?** Yes: the server cannot dedup across users, generate previews or index content; keys live on clients.
12. **How would you make public shared links fast?** Serve immutable blocks through a CDN with long cache lifetimes and signed, expiring link tokens.
13. **What about a shared folder with 10,000 members?** Coalesce notifications, fan out asynchronously, and possibly give the namespace its own shard.
14. **How do cold tiers affect the design?** Only old versions and trash go to archive; restoring them may take hours, so the UI must show "restoring".
