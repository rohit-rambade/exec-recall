# Indexing & Storage Engines

How a database lays out data on disk decides what is fast and what is slow. This page covers why indexes exist, B-tree/B+ tree structure, LSM trees with memtables, SSTables, compaction and Bloom filters, read/write/space amplification, a B-tree vs LSM comparison, row vs column stores, secondary indexes in distributed databases, and a preview of inverted indexes.

## 1. Why Indexes

Without an index, finding rows means a **full scan**: read every page of the table.

```text
Claims table: 50 million rows, ~400 bytes per row -> 20 GB
Full scan at ~500 MB/s sequential read  -> 20 GB / 0.5 GB/s = 40 s
B-tree lookup: ~4 levels, top levels cached -> 1 or 2 disk reads ~ well under 10 ms
```

An index is a **separate, sorted data structure** that maps key values to row locations. It trades:

- **Faster reads** (point lookups, range scans, sorting, joins) for
- **Slower writes** (every insert/update/delete also updates each index),
- **Extra storage**, and maintenance (fragmentation, statistics).

Rule of thumb: index for your **most frequent and most important queries**, not for every column. The "Indexes" page in the SQL section covers SQL Server syntax, clustered vs nonclustered, included columns and filtered indexes in depth.

## 2. B-Trees and B+ Trees

The B-tree family is the default index structure for relational databases (SQL Server, PostgreSQL, MySQL InnoDB, Oracle).

**B+ tree properties:**

- Balanced: every leaf is at the same depth, so every lookup costs the same number of page reads.
- **High fan-out**: each node is a disk page (8 KB in SQL Server, 16 KB in InnoDB) holding hundreds of keys, so the tree is shallow.
- Internal nodes hold only keys and child pointers; **leaves hold the data (or row pointers)** and are linked for fast range scans.

```mermaid
graph TD
    Root["Root: 1000 | 2000"]
    Root --> I1["Internal: 200 | 500"]
    Root --> I2["Internal: 1200 | 1600"]
    Root --> I3["Internal: 2400 | 3000"]
    I1 --> L1["Leaf: 1 to 199"]
    I1 --> L2["Leaf: 200 to 499"]
    I1 --> L3["Leaf: 500 to 999"]
    I2 --> L4["Leaf: 1000 to 1199"]
    L1 -.->|"next"| L2
    L2 -.->|"next"| L3
    L3 -.->|"next"| L4
```

```text
Why B+ trees are shallow:
  8 KB page, ~16-byte key + pointer entries -> ~500 entries per internal node
  Depth 1: 500 leaves
  Depth 2: 500 * 500       = 250,000 leaves
  Depth 3: 500^3           = 125 million leaves
  -> 3 to 4 levels cover billions of rows; root and internal levels stay in RAM
```

**Operations:**

- **Point lookup**: root to leaf, O(log n), typically 3 to 4 page reads (mostly cached).
- **Range scan**: find the first key, then follow leaf links sequentially.
- **Insert**: find the leaf, insert in place; if full, **split** the page and push a key up. Random keys (GUID v4) cause splits all over the tree and fragmentation; sequential keys append at the right edge.
- **Update in place**: B-trees overwrite pages, protected by a **write-ahead log (WAL)** for crash recovery.

**How SQL Server uses them:**

| Index type | Leaf level contains |
| --- | --- |
| Clustered index | The actual table rows, sorted by the clustering key (one per table) |
| Nonclustered index | Index key + row locator (the clustering key, or a RID for heaps) + `INCLUDE` columns |

A query using a nonclustered index that needs other columns performs a **key lookup** into the clustered index; a **covering index** (with `INCLUDE`) avoids that.

```sql
-- Hospital portal: pending claims for a hospital, newest first
CREATE NONCLUSTERED INDEX IX_Claims_Hospital_Status_Date
    ON dbo.Claims (HospitalId, Status, SubmittedAt DESC)
    INCLUDE (ClaimAmount, PolicyId);
```

**Composite index rule**: the index is sorted by the first column, then the second, and so on. It helps `WHERE HospitalId = @h AND Status = 'Pending'` but not `WHERE Status = 'Pending'` alone (leftmost-prefix rule).

## 3. LSM Trees (Log-Structured Merge Trees)

LSM trees optimise for **write throughput** by never updating data in place. Used by Cassandra, ScyllaDB, HBase, Bigtable, RocksDB, LevelDB, and many time-series databases.

**Write path:**

1. Append the write to a **commit log / WAL** (sequential, for durability).
2. Insert into the **memtable**, an in-memory sorted structure (skip list or balanced tree).
3. When the memtable reaches a size threshold, **flush** it to disk as an immutable, sorted **SSTable** (Sorted String Table).
4. Background **compaction** merges SSTables, keeps the newest version of each key, and drops deleted keys (**tombstones**).

```mermaid
graph TD
    W["Write"] --> WAL["Commit log (append only)"]
    W --> MT["Memtable (sorted, in memory)"]
    MT -->|"flush when full"| L0["Level 0 SSTables"]
    L0 -->|"compaction"| L1["Level 1 SSTables"]
    L1 -->|"compaction"| L2["Level 2 SSTables (larger)"]
```

**Read path:**

1. Check the memtable.
2. Check SSTables from **newest to oldest** until the key is found.
3. For each SSTable, first consult its **Bloom filter**: if it says "definitely not here", skip the file.
4. Use the SSTable's sparse index to jump to the right block.

```mermaid
graph LR
    R["Read key"] --> M["Memtable?"]
    M -->|"miss"| BF1["Bloom filter SST 3"]
    BF1 -->|"maybe"| S3["Read SST 3 block"]
    BF1 -->|"no"| BF2["Bloom filter SST 2"]
    BF2 -->|"maybe"| S2["Read SST 2 block"]
```

**Bloom filter**: a compact bit array plus k hash functions. It answers "possibly in set" or "definitely not in set". No false negatives; false positives at a tunable rate.

```text
Bloom filter sizing (rule of thumb):
  ~10 bits per key gives ~1% false positive rate (with ~7 hash functions)
  1 billion keys * 10 bits = 10e9 bits = 1.25 GB of filters
  -> 99% of SSTables that don't contain a key are skipped without disk I/O
```

**Compaction strategies:**

| Strategy | Idea | Good for |
| --- | --- | --- |
| Size-tiered | Merge several similar-sized SSTables into a bigger one | Write-heavy; uses more temporary space; reads may touch more files |
| Leveled | Each level is ~10x the previous, non-overlapping key ranges per level | Read-heavy; lower space amplification; more write amplification |
| Time-window | Group SSTables by time; drop whole windows on TTL expiry | Time-series, logs, data with TTL |

**Deletes** write a tombstone; data is physically removed only when compaction processes it. Lots of deletes plus range reads can be slow ("tombstone hell" in Cassandra).

## 4. Read, Write and Space Amplification

| Term | Definition | B-tree | LSM tree |
| --- | --- | --- | --- |
| **Write amplification** | Bytes written to disk / bytes written by the app | Rewrites a whole page (8 KB) for a small row change, plus WAL | Data rewritten at every compaction level (often 10x to 30x with leveled) |
| **Read amplification** | Disk reads per logical read | Low: one path down the tree | Higher: may check memtable + several SSTables (Bloom filters help) |
| **Space amplification** | Disk used / live data size | Page fragmentation, fill factor | Obsolete versions and tombstones until compaction |

You cannot minimise all three at once (the RUM conjecture: Read, Update, Memory). Every engine picks a balance.

## 5. B-Tree vs LSM Tree

| Aspect | B-tree / B+ tree | LSM tree |
| --- | --- | --- |
| Write pattern | Random in-place page writes | Sequential appends and merges |
| Write throughput | Good | Excellent, especially on HDD and for high ingest |
| Point reads | Excellent, predictable | Good with Bloom filters and caching |
| Range scans | Excellent (linked leaves) | Good, but merges across SSTables |
| Latency predictability | Very predictable | Compaction can cause latency spikes |
| Space | Fragmentation | Better compression; temporary bloat before compaction |
| Transactions / locking | Natural fit (each key in one place) | Possible, but more complex |
| Typical databases | SQL Server, PostgreSQL, MySQL InnoDB, Oracle, MongoDB WiredTiger (default B-tree), LMDB | Cassandra, ScyllaDB, HBase, Bigtable, RocksDB, LevelDB, InfluxDB, ClickHouse MergeTree (LSM-like), CockroachDB/TiDB/YugabyteDB (RocksDB/Pebble underneath) |

Choose **B-tree** for read-heavy OLTP with transactions and predictable latency (a claims system on SQL Server). Choose **LSM** for write-heavy workloads: event logs, IoT telemetry, audit trails, messaging, time series.

## 6. Row Stores vs Column Stores

**Row store**: all columns of a row stored together. Great for "fetch claim 1007 with all its fields" and for inserting single rows. This is **OLTP**.

**Column store**: each column stored separately (and compressed). Great for "sum ClaimAmount by month for 3 years" which reads 2 of 30 columns across millions of rows. This is **OLAP**.

```text
Row store pages:     [1007, POL-1001, H-12, 2026-03-01, 25000, Pending, ...] [1008, ...]
Column store files:  ClaimId:  1007, 1008, 1009, ...
                     Amount:   25000, 4000, 12000, ...
                     Status:   Pending, Approved, Pending, ...   -> compresses very well
```

| Aspect | Row store (OLTP) | Column store (OLAP) |
| --- | --- | --- |
| Best query | Point lookups, single-row writes | Aggregations over many rows, few columns |
| Compression | Moderate | High (similar values together, run-length/dictionary encoding) |
| Writes | Fast single-row | Batched/bulk loads preferred |
| Execution | Row by row | Vectorised batch processing |
| Examples | SQL Server rowstore, PostgreSQL, MySQL | SQL Server columnstore indexes, Azure Synapse, Microsoft Fabric warehouse, Snowflake, BigQuery, Redshift, ClickHouse, Parquet files |

```text
Why columnar wins for analytics:
  500 million claims, 30 columns, 400 bytes/row -> 200 GB as rows
  Query reads Amount (8 B) + SubmittedAt (8 B) = 16 B/row -> 8 GB raw
  With ~5x compression -> ~1.6 GB scanned instead of 200 GB
```

**SQL Server columnstore indexes**: a **clustered columnstore** stores the whole table in columnar format (fact tables, warehouses); a **nonclustered columnstore** on a rowstore table enables real-time operational analytics (HTAP) on the OLTP database. New rows land in a rowstore "delta store" and are compressed into column segments in the background, which is an LSM-like idea.

Common architecture: OLTP in a row store, data copied (CDC or ETL) into a columnar warehouse for reporting, so heavy reports never slow down claim submission.

```mermaid
graph LR
    API["Claims API"] --> OLTP["Azure SQL (rowstore)"]
    OLTP -->|"CDC / ETL"| WH["Warehouse (columnar)"]
    WH --> BI["Power BI reports"]
```

## 7. Secondary Indexes in Distributed Databases

When data is sharded by one key (see Database Sharding & Partitioning), indexes on other columns are harder.

```mermaid
graph TD
    subgraph Local["Local index: each shard indexes its own rows"]
        Q1["WHERE HospitalId = 42"] --> SA["Shard A index"]
        Q1 --> SB["Shard B index"]
        Q1 --> SC["Shard C index"]
    end
    subgraph Global["Global index: partitioned by indexed value"]
        Q2["WHERE HospitalId = 42"] --> GI["Index partition for 40 to 49"]
        GI --> DA["Shard A rows"]
        GI --> DC["Shard C rows"]
    end
```

| | Local (document-partitioned) | Global (term-partitioned) |
| --- | --- | --- |
| Write | Same shard, same transaction | Updates a remote index partition, usually asynchronously |
| Read by indexed column | Scatter-gather to all shards | One index partition, then targeted fetches |
| Consistency | Consistent with the data | Often eventually consistent |
| Examples | Cassandra secondary indexes, MongoDB, Elasticsearch | DynamoDB GSIs, Cassandra materialized views (similar idea), CockroachDB/Spanner global indexes (transactional) |

In Cosmos DB, every property is indexed by default **within each partition**; a query without the partition key fans out across partitions (cross-partition query), which costs more RUs. Tune the indexing policy to exclude paths you never query (check current docs).

## 8. Other Index Types (Quick Tour)

| Index | Used for | Examples |
| --- | --- | --- |
| Hash index | Exact-match lookups only, no ranges | In-memory tables, Redis hashes, Bitcask |
| Bitmap index | Low-cardinality columns in analytics | Oracle, warehouses (columnstore segments use similar ideas) |
| Inverted index | Full-text search: term -> list of documents | Elasticsearch/OpenSearch, Azure AI Search, SQL Server Full-Text |
| Geospatial (R-tree, geohash, S2, H3) | "Nearby" queries | PostGIS, SQL Server spatial, Redis GEO |
| Vector index (HNSW, IVF) | Nearest-neighbour similarity search | Azure AI Search vectors, pgvector, Cosmos DB vector search |
| Covering / filtered / partial | Smaller, targeted B-trees | SQL Server `INCLUDE` and `WHERE`, PostgreSQL partial indexes |

**Inverted index preview**: instead of document -> words, store word -> documents. Searching "fracture" returns the posting list of claims whose notes contain "fracture", instantly. Full details in Search Systems.

```text
"fracture" -> [1007, 1042, 2001]
"knee"     -> [1007, 1550]
"fracture AND knee" -> intersect -> [1007]
```

## 9. Practical Indexing Guidance

- Index columns used in `WHERE`, `JOIN`, `ORDER BY` and `GROUP BY` of frequent queries; put equality columns first, then range columns.
- Prefer narrow, ever-increasing clustering keys (`bigint IDENTITY`, sequential GUID/UUID v7) to avoid page splits.
- Use covering indexes for hot queries; avoid many overlapping indexes on write-heavy tables.
- Watch for functions on indexed columns (`WHERE YEAR(SubmittedAt) = 2026`) which prevent seeks; rewrite as ranges.
- Keep statistics up to date; read execution plans (see "Query Performance & Execution Plans" in the SQL section).
- In NoSQL, **design tables around queries** (one table per access pattern in Cassandra) rather than adding indexes later.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Indexes trade write cost and storage for read speed; index for real query patterns.
- B+ trees are shallow (3 to 4 levels for billions of rows), update in place, and give predictable reads and fast range scans.
- LSM trees turn random writes into sequential appends: WAL + memtable + immutable SSTables + compaction.
- Bloom filters let LSM reads skip SSTables that definitely lack a key.
- Write, read and space amplification cannot all be minimised together.
- Row stores serve OLTP; column stores serve analytics with huge compression and scan gains.
- In sharded systems, local indexes need scatter-gather reads; global indexes need cross-shard (often async) writes.

**Cheat sheet**

```text
No index      -> full scan, O(n)
B+ tree       -> O(log n), 3-4 levels, leaves linked for ranges, in-place + WAL
Clustered     -> leaf = rows (1 per table); Nonclustered -> key + locator (+INCLUDE)
Composite     -> leftmost prefix; equality cols first, then range
LSM           -> WAL + memtable -> flush SSTable -> compaction; tombstones for deletes
Bloom filter  -> no false negatives; ~10 bits/key ~ 1% false positives
Amplification -> B-tree: low read amp; LSM: low write cost, higher read/space amp
Row store = OLTP; Column store = OLAP (read few columns, compress well)
Local index = scatter reads; Global index = async writes, targeted reads
B-tree DBs: SQL Server, Postgres, MySQL   LSM DBs: Cassandra, RocksDB, HBase
```

**Checklist**

- [ ] Explain why a full scan is slow with numbers
- [ ] Draw a B+ tree and explain why it is shallow
- [ ] Explain clustered vs nonclustered and covering indexes
- [ ] Describe the LSM write path and read path
- [ ] Explain what a Bloom filter guarantees
- [ ] Define write, read and space amplification
- [ ] Compare B-tree and LSM and name databases using each
- [ ] Explain row vs column stores and SQL Server columnstore
- [ ] Compare local vs global secondary indexes

**Interview questions (short answers)**

1. **What is the cost of adding an index?** Slower inserts/updates/deletes, more storage, and maintenance; reads using it get faster.
2. **Why are B+ trees good for databases?** High fan-out keeps them shallow, lookups are predictable O(log n), and linked leaves make range scans fast.
3. **B-tree vs B+ tree?** B+ trees store data only in leaves and link the leaves; B-trees can store data in internal nodes too.
4. **What is an LSM tree?** A write-optimised structure: writes go to a log and in-memory memtable, are flushed as immutable sorted SSTables, and are merged by compaction.
5. **What is compaction and why is it needed?** Merging SSTables to remove overwritten and deleted data and keep reads efficient.
6. **What does a Bloom filter do in an LSM tree?** Tells the reader an SSTable definitely does not contain a key, avoiding a disk read; it may give false positives but never false negatives.
7. **What is write amplification?** The ratio of bytes physically written to bytes the application wrote; LSM compaction and B-tree page rewrites both cause it.
8. **When would you choose an LSM-based database?** Write-heavy workloads: logs, telemetry, time series, messaging, high-ingest event data.
9. **What is a covering index?** An index containing every column a query needs, so no lookup into the base table is required.
10. **Why are random GUID primary keys bad for clustered indexes?** Inserts land all over the B-tree, causing page splits and fragmentation; use sequential keys.
11. **Row store vs column store?** Row stores keep rows together for OLTP; column stores keep columns together for compressed, fast analytic scans.
12. **What is a SQL Server columnstore index?** A columnar index (clustered or nonclustered) that compresses data by column for analytics, with a delta store for new rows.
13. **Local vs global secondary index?** Local indexes live with each shard (cheap writes, scatter reads); global indexes are partitioned by the indexed value (targeted reads, cross-shard async writes).
14. **What is an inverted index?** A map from terms to the documents containing them; the basis of full-text search.
