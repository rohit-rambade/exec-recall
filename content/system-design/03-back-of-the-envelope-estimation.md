# Back-of-the-Envelope Estimation

Back-of-the-envelope estimation is quick, approximate arithmetic that tells you whether a design will fit: how many requests per second, how much storage, how much bandwidth and memory, and roughly how many servers. This page covers the reference numbers to memorise, the standard formulas, and three fully worked examples: a Twitter-like service, a photo-sharing service and a health insurance claims platform.

## 1. Why Estimate and How Precise to Be

Estimation answers questions that change the design:

- Does the data fit on one database server, or do we need to shard?
- Is the system read-heavy (cache it) or write-heavy (partition, queue, batch)?
- Can a single Redis instance hold the hot set?
- Is bandwidth a cost problem that needs a CDN?

**Precision rules**

- Round aggressively: 86,400 seconds/day ≈ 100,000 (10^5) for mental maths; then refine if the answer is borderline.
- Keep one or two significant figures. "~3.5K QPS" is enough.
- State assumptions out loud and write them down.
- Label units on every line (B, KB, MB, GB, TB, PB; /s, /day, /year).
- Finish every calculation with a conclusion: "so a single primary handles writes, but reads need a cache".

## 2. Powers of Two and Data Sizes

| Power of 2 | Exact value | Approx. | Name | Short |
| --- | --- | --- | --- | --- |
| 2^10 | 1,024 | 1 thousand (10^3) | Kilobyte | KB |
| 2^20 | 1,048,576 | 1 million (10^6) | Megabyte | MB |
| 2^30 | 1,073,741,824 | 1 billion (10^9) | Gigabyte | GB |
| 2^40 | ~1.1 x 10^12 | 1 trillion (10^12) | Terabyte | TB |
| 2^50 | ~1.13 x 10^15 | 1 quadrillion (10^15) | Petabyte | PB |

For estimation, treat 1 KB = 1,000 B, 1 MB = 1,000 KB and so on. The ~2.4% (KB) to ~12.6% (PB) error of decimal vs binary does not change any design decision.

**Typical sizes**

| Item | Approx. size |
| --- | --- |
| ASCII character | 1 byte |
| UTF-8 character (non-Latin) | 2–4 bytes |
| int / long / GUID | 4 / 8 / 16 bytes |
| Timestamp | 8 bytes |
| Short text post (280 chars) + metadata | ~0.5–1 KB |
| Typical DB row (claim, order) | ~0.5–2 KB |
| JSON API response (small) | 1–10 KB |
| Thumbnail image | 10–50 KB |
| Compressed phone photo | 1–3 MB |
| Scanned PDF page / medical document | 0.5–2 MB |
| 1 minute of 1080p video (streaming) | ~40–100 MB |

**Time conversions**

```text
1 day    = 86,400 s          ~ 10^5 s
1 month  ~ 2.6 million s     ~ 2.5 x 10^6 s
1 year   ~ 31.5 million s    ~ 3 x 10^7 s

1 million requests/day   ~ 11.6 req/s   (~12/s)
100 million requests/day ~ 1,157 req/s  (~1.2K/s)
1 billion requests/day   ~ 11,574 req/s (~12K/s)
```

## 3. Latency Numbers Every Engineer Should Know

These are **orders of magnitude**, not benchmarks. Hardware changes; the ratios between them are what matter. Figures are adapted from the widely circulated list (Jeff Dean, Peter Norvig) and updated loosely for modern hardware.

| Operation | Approx. latency | Relative feel |
| --- | --- | --- |
| L1 cache reference | ~1 ns | |
| Branch mispredict | ~3–5 ns | |
| L2 cache reference | ~4–7 ns | |
| Mutex lock/unlock (uncontended) | ~20–25 ns | |
| Main memory reference | ~100 ns | 100x L1 |
| Compress 1 KB (fast codec) | ~2–3 µs | |
| Send 1 KB over 1 Gbps network | ~10 µs | |
| Read 4 KB randomly from NVMe SSD | ~20–100 µs | |
| Read 1 MB sequentially from memory | ~50–250 µs | |
| Round trip within same datacenter / availability zone | ~0.5 ms | |
| Redis GET over the network (same region) | ~0.5–1 ms | |
| Read 1 MB sequentially from SSD | ~0.5–1 ms | |
| Simple indexed DB query (same region) | ~1–5 ms | |
| HDD disk seek | ~5–10 ms | |
| Read 1 MB sequentially from HDD | ~5–20 ms | |
| Round trip between nearby regions (e.g. same continent) | ~10–40 ms | |
| Round trip across continents (e.g. US to Europe) | ~80–150 ms | |
| Round trip US to India / Australia | ~150–250 ms | |
| TLS handshake to a distant server | 1–2 round trips | can add 100–400 ms |

**Takeaways**

- A memory reference is thousands of times faster than a network round trip (~100 ns vs ~0.5 ms); a network round trip in a datacenter is ~10–100x faster than a cross-continent one.
- Avoid chatty designs: 20 sequential DB calls at 2 ms each is 40 ms before any work.
- Disk seeks are expensive; SSDs made random reads cheap, but sequential IO still wins.
- Cross-region calls are expensive; keep synchronous paths inside one region, replicate asynchronously.
- Compress before sending over the network; it is cheap compared with transfer time.
- The speed of light sets a hard floor: ~5 µs per km one way in fibre, so ~100 ms round trip for ~10,000 km each way.

## 4. Availability Numbers

Availability is covered fully in "Functional vs Non-Functional Requirements". The quick reference:

| Availability | Downtime per year | Downtime per month (30 days) | Downtime per day |
| --- | --- | --- | --- |
| 99% (two nines) | ~3.65 days | ~7.2 hours | ~14.4 min |
| 99.9% (three nines) | ~8.76 hours | ~43.2 min | ~1.44 min |
| 99.99% (four nines) | ~52.6 min | ~4.32 min | ~8.6 s |
| 99.999% (five nines) | ~5.26 min | ~25.9 s | ~0.86 s |

```text
Downtime/year = (1 - availability) x 365 x 24 h
99.9%:  0.001  x 8,760 h = 8.76 h
99.99%: 0.0001 x 8,760 h = 0.876 h = 52.56 min
```

Cloud services publish SLAs (often 99.9%–99.99% for a single region deployment, higher with zone or region redundancy); check current docs for exact figures.

## 5. The Standard Formulas

```mermaid
graph LR
    DAU["DAU x actions/day"] --> RPD["Requests/day"]
    RPD --> AVG["Average QPS = / 86,400"]
    AVG --> PEAK["Peak QPS = x2 to x5"]
    PEAK --> SRV["Servers"]
    RPD --> STO["Storage/day = writes x size"]
    STO --> TOT["Total = x365 x years x replicas"]
    PEAK --> BW["Bandwidth = QPS x payload"]
    STO --> CACHE["Cache = 20% of hot data"]
```

### 5.1 Traffic: DAU to QPS

```text
Requests/day   = DAU x actions per user per day
Average QPS    = Requests/day / 86,400
Peak QPS       = Average QPS x peak factor (2x to 5x; higher for spiky events)
Read QPS       = Write QPS x read:write ratio
```

Peak factors depend on the domain: consumer apps see evening peaks (2–3x), B2B and insurance see business-hours concentration plus month-end spikes, ticketing and flash sales can be 10–100x.

**Business-hours shortcut:** if most traffic arrives in an 8–10 hour window, divide by that window, not by 86,400.

### 5.2 Storage

```text
Storage/day    = new items/day x size per item
Storage/year   = Storage/day x 365
Total          = Storage/year x years retained x replication factor
                 (+ indexes and overhead, often +20-50% for databases)
```

Replication factor: 3 is typical for distributed databases. Managed object stores replicate internally (e.g. Azure LRS keeps 3 copies in one datacenter; GRS adds 3 more in a paired region); you are billed for logical bytes at the chosen redundancy tier.

### 5.3 Bandwidth

```text
Ingress (bytes/s) = write QPS x average request size
Egress  (bytes/s) = read QPS x average response size
Bits/s = bytes/s x 8   (network links are quoted in bits: 1 Gbps = 125 MB/s)
```

### 5.4 Cache memory (80/20 rule)

Traffic is skewed: roughly 20% of items receive 80% of reads. Cache that hot 20%.

```text
Cache memory ~ 0.2 x (items read per day, or distinct hot items) x item size
```

This is an upper bound when reads repeat the same items; the distinct hot set is often smaller. Add overhead for keys and data structures (Redis can add tens of bytes per key).

### 5.5 Number of servers

```text
Servers = Peak QPS / QPS per server, then add headroom (target ~50-70% utilisation)
          and at least N+1 (or N+2) for failures and deployments
```

Rough per-instance capacity (highly workload dependent, measure yours):

| Component | Rough capacity per instance |
| --- | --- |
| Stateless API server (simple JSON, DB-backed) | ~500–5,000 req/s |
| Redis (single node, simple GET/SET) | ~50,000–100,000+ ops/s |
| Relational DB primary (indexed point lookups) | ~thousands to tens of thousands of simple queries/s |
| Relational DB writes (with durable commit) | ~hundreds to a few thousand transactions/s, depending on hardware |
| Kafka / Event Hubs partition | ~MBs/s per partition; scale by partitions |

## 6. Worked Example 1: A Twitter-Like Service

**Assumptions**

- 300M monthly active users, 150M daily active users (DAU).
- Each DAU posts 2 tweets/day on average.
- Each DAU opens their timeline 10 times/day; each load returns 20 tweets.
- Tweet text + metadata: ~500 bytes.
- 10% of tweets include one image of ~500 KB (after compression).
- Retain everything for 5 years. Peak factor 2x.

**Traffic**

```text
Tweets/day       = 150M x 2                = 300M tweets/day
Write QPS (avg)  = 300,000,000 / 86,400    ~ 3,472/s     ~ 3.5K/s
Write QPS (peak) = 3,472 x 2               ~ 6,944/s     ~ 7K/s

Timeline loads/day = 150M x 10             = 1.5B/day
Read QPS (avg)     = 1,500,000,000 / 86,400 ~ 17,361/s   ~ 17K/s
Read QPS (peak)    = 17,361 x 2            ~ 34,722/s    ~ 35K/s

Read:write (requests) ~ 17,361 / 3,472 = 5:1
Read:write (tweets)   = 1.5B loads x 20 tweets = 30B tweet reads/day vs 300M writes = 100:1
```

**Storage**

```text
Text/day   = 300M x 500 B              = 150 GB/day
Text/year  = 150 GB x 365              = 54,750 GB ~ 54.75 TB/year
Text 5y    = 54.75 TB x 5              ~ 274 TB
x3 replicas                            ~ 821 TB   (~0.8 PB of database storage)

Images/day = 300M x 10% = 30M images x 500 KB = 15,000,000 MB = 15 TB/day
Images/yr  = 15 TB x 365               = 5,475 TB ~ 5.5 PB/year (logical, in object storage)
Images 5y  = 5.475 PB x 5              ~ 27.4 PB
```

**Bandwidth**

```text
Ingress (images) = 15 TB/day / 86,400 s     ~ 173.6 MB/s ~ 1.4 Gbps
Egress (text)    = 17,361 loads/s x 20 x 500 B = 173.6 MB/s ~ 1.4 Gbps
Egress (images)  assume 2 images per timeline load x 500 KB = 1 MB per load
                 = 17,361 x 1 MB            ~ 17.4 GB/s ~ 139 Gbps average
```

**Cache**

```text
Hot tweets: 20% of one day's tweets = 0.2 x 150 GB = 30 GB  -> fits in a small Redis cluster
Precomputed timelines: 150M users x 800 tweet IDs x 8 B = 960 GB -> a sharded Redis cluster
```

**Servers**

```text
Peak read QPS 35K; assume 2,000 req/s per API instance at 60% target utilisation
API instances = 35,000 / (2,000 x 0.6)  ~ 29 -> ~30 instances, plus N+2 for failures/deploys
```

**Conclusions**

- Reads dominate at the tweet level (100:1): precompute timelines (fan-out on write) and cache heavily.
- ~0.8 PB of replicated text over 5 years: a single database cannot hold it; shard by user or tweet ID.
- Image egress of ~139 Gbps must be served by a CDN, not the origin.
- Images go to object storage; the database only stores the URL.

## 7. Worked Example 2: A Photo-Sharing Service

**Assumptions**

- 50M DAU. 10% of DAU upload 1 photo per day.
- Original photo after compression: 2 MB. Three resized variants (thumbnail, small, medium) total 500 KB. So 2.5 MB stored per photo.
- Metadata per photo: 1 KB.
- Each DAU views 50 photos per day, served as the medium variant (~200 KB).
- Peak factor 3x for uploads (events and holidays), 2x for views.

**Traffic**

```text
Uploads/day        = 50M x 10%          = 5M photos/day
Upload QPS (avg)   = 5,000,000 / 86,400 ~ 57.9/s  ~ 58/s
Upload QPS (peak)  = 58 x 3             ~ 174/s

Views/day          = 50M x 50           = 2.5B views/day
View QPS (avg)     = 2,500,000,000 / 86,400 ~ 28,935/s ~ 29K/s
View QPS (peak)    = 28,935 x 2         ~ 57,870/s  ~ 58K/s
Read:write         = 2.5B / 5M          = 500:1
```

**Storage**

```text
Photos/day    = 5M x 2.5 MB          = 12.5M MB = 12.5 TB/day
Photos/year   = 12.5 TB x 365        = 4,562.5 TB ~ 4.56 PB/year (logical)
Metadata/day  = 5M x 1 KB            = 5 GB/day
Metadata/year = 5 GB x 365           = 1,825 GB ~ 1.8 TB/year; x3 replicas ~ 5.5 TB
```

**Bandwidth**

```text
Ingress (originals) = 58 uploads/s x 2 MB    = 116 MB/s  ~ 0.93 Gbps average
Egress (views)      = 28,935/s x 200 KB      = 5,787,000 KB/s ~ 5.8 GB/s ~ 46 Gbps average
Egress (peak)       = 5.8 GB/s x 2           ~ 11.6 GB/s ~ 93 Gbps
```

**Cache**

```text
Hot set: 20% of today's photos, medium variant only
         = 0.2 x 5M x 200 KB = 200,000,000 KB = 200 GB   -> belongs in the CDN edge cache
Metadata hot set: 0.2 x 2.5B views/day is mostly repeats; distinct hot photos ~ 1M x 1 KB = 1 GB in Redis
```

**Conclusions**

- 500:1 read:write and ~46 Gbps egress: a CDN is mandatory; origin serves mainly cache misses.
- ~4.6 PB/year of images: object storage with lifecycle tiering (hot → cool → archive) for old photos.
- Metadata (~1.8 TB/year) fits comfortably in a sharded or even a single large database for the first year or two.
- Resizing is async: upload original, enqueue a job, workers produce variants.

## 8. Worked Example 3: Health Insurance Claims Platform

**Assumptions**

- 2M active policies (members), ~400 network hospitals.
- 50,000 claims submitted per day.
- Each claim has 3 documents (bills, discharge summary, prescriptions) of 2 MB each.
- Claim record + line items: ~2 KB. Status history and audit events: ~10 events x 500 B = 5 KB. So ~7 KB of database data per claim.
- Policy record with members and coverage: ~5 KB.
- 80% of claims arrive during a 10-hour business window. Month-end peak factor 3x on top.
- Status reads: ~10 reads per claim across member app, hospital portal and adjudicators = 500K reads/day.
- Documents and claims must be retained for 7 years (typical regulatory requirement; check local rules).

**Traffic**

```text
Claims/day              = 50,000
Average over 24 h       = 50,000 / 86,400            ~ 0.58 claims/s
Business-hours rate     = 50,000 x 80% / 36,000 s    = 40,000 / 36,000 ~ 1.11 claims/s
Peak (month-end x3)     = 1.11 x 3                   ~ 3.3 claims/s

Document uploads/day    = 50,000 x 3                 = 150,000 documents/day
Peak document uploads   = 3.3 x 3                    ~ 10 documents/s

Status reads/day        = 50,000 x 10                = 500,000/day
Business-hours rate     = 500,000 x 80% / 36,000     ~ 11.1 reads/s
Peak                    = 11.1 x 3                   ~ 33 reads/s
```

**Storage**

```text
Documents/day   = 150,000 x 2 MB             = 300,000 MB = 300 GB/day
Documents/year  = 300 GB x 365               = 109,500 GB = 109.5 TB/year
7-year total    = 109.5 TB x 7               = 766.5 TB (~0.77 PB logical, in Blob Storage)

Claim data/day  = 50,000 x 7 KB              = 350,000 KB = 350 MB/day
Claim data/year = 350 MB x 365               = 127,750 MB ~ 128 GB/year
7-year total    = 128 GB x 7                 ~ 894 GB (~0.9 TB) + indexes (~+50%) ~ 1.3 TB

Policies        = 2M x 5 KB                  = 10 GB
```

**Bandwidth**

```text
Peak upload ingress = 10 documents/s x 2 MB  = 20 MB/s ~ 160 Mbps
Average ingress     = 300 GB / 86,400 s      ~ 3.47 MB/s
Document viewing    : adjudicators open each document ~once -> ~300 GB/day egress ~ 3.47 MB/s average
API egress (status) : 33 reads/s x 5 KB      = 165 KB/s (negligible)
```

**Cache**

```text
All policies:     10 GB -> the entire policy set fits in one Redis instance
Open claims:      ~50,000/day x ~10 days to settle = 500,000 open claims x 2 KB = 1 GB
Hospital/reference data: a few MB
```

**Servers**

```text
Peak API load ~ 3.3 submissions + 10 uploads + 33 reads ~ 50 req/s
One API instance can handle this; run 2-3 instances across availability zones for availability.
```

**Conclusions**

- This is **not a QPS problem**. Peak load is tens of requests per second; a single Azure SQL database or PostgreSQL instance handles the transactional data for years (~1.3 TB after 7 years including indexes).
- It **is a storage and workflow problem**: ~110 TB/year of documents belongs in Blob Storage (or S3) with lifecycle policies (hot for the first ~90 days, then cool/cold, then archive), immutability (WORM) for compliance, and encryption.
- Uploads should go **directly from the client to Blob Storage** via short-lived SAS / pre-signed URLs, not through the API servers.
- The design focus is correctness (claim state machine, idempotent submission, audit trail), security of health data, integrations, and month-end spikes, which a queue (Azure Service Bus) absorbs.
- See "Design a Health Insurance Claims Platform" for the full design.

## 9. Common Estimation Mistakes

| Mistake | Fix |
| --- | --- |
| Mixing bits and bytes | Network = bits (Gbps), storage = bytes (GB); 1 Gbps = 125 MB/s |
| Forgetting peak | Size for peak, not average |
| Forgetting replication and indexes | Multiply DB storage by replicas; add 20–50% for indexes |
| Dividing B2B traffic by 24 hours | Use the business-hours window |
| Estimating without a conclusion | Every number should support or kill a design choice |
| Too much precision | 3,472.2 QPS → "~3.5K" |
| Counting media in the database | Media goes to object storage; DB stores references |
| Ignoring retention | Storage = rate x retention period |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Estimation exists to drive design decisions, not to be exact.
- Memorise a small set of numbers: seconds per day, powers of ten, latency orders of magnitude, nines.
- Always compute average and peak, and separate reads from writes.
- Storage = items x size x retention x replication (+ index overhead).
- Bandwidth: watch bits vs bytes; large egress means CDN.
- Cache roughly the hot 20%; check whether it fits in one node.
- Server count = peak / per-server capacity, with headroom and N+1.
- Some systems (like claims platforms) are storage- and correctness-bound, not traffic-bound; say so.

**Cheat sheet**

```text
86,400 s/day ~ 10^5      1M/day ~ 12/s      1B/day ~ 12K/s
1 KB=10^3 B  1 MB=10^6  1 GB=10^9  1 TB=10^12  1 PB=10^15
1 Gbps = 125 MB/s
Memory ~100 ns | SSD random 4 KB ~20-100 us | DC round trip ~0.5 ms
Cross-continent round trip ~100-150 ms | HDD seek ~5-10 ms
QPS     = DAU x actions / 86,400 ; peak = x2..x5 (B2B: divide by business hours)
Storage = items/day x size x 365 x years x replicas (+20-50% indexes)
Egress  = read QPS x response size (x8 for bits)
Cache   = 0.2 x daily hot data
Servers = peak QPS / (per-server QPS x 0.6) + N+1
99.9% = 8.76 h/yr | 99.99% = 52.6 min/yr | 99.999% = 5.26 min/yr
```

**Checklist**

- [ ] Convert requests/day to average and peak QPS without a calculator
- [ ] Recite the latency table orders of magnitude
- [ ] Compute storage per year including replication and retention
- [ ] Convert bytes/s to Gbps correctly
- [ ] Size a cache with the 80/20 rule and decide if it fits in one node
- [ ] Estimate the number of API servers with headroom
- [ ] Redo the Twitter-like, photo-sharing and claims examples from memory
- [ ] State a design conclusion after every estimate

**Interview questions (short answers)**

1. **How many seconds are in a day?** 86,400; use ~10^5 for quick maths.
2. **1 million requests per day is how many per second?** About 12/s on average.
3. **How do you get peak QPS?** Multiply average QPS by a peak factor (2–5x), or divide by the busy window for business traffic.
4. **How do you estimate storage?** Items per day x size x 365 x years retained x replication factor, plus index overhead.
5. **What is the 80/20 rule in caching?** About 20% of items get 80% of reads, so caching the hot 20% handles most traffic.
6. **How fast is memory vs a datacenter round trip?** ~100 ns vs ~0.5 ms, about 5,000x.
7. **What is a cross-continent round trip?** Roughly 80–150 ms; limited by the speed of light in fibre.
8. **Why convert to bits for bandwidth?** Network capacity is quoted in bits per second; 1 Gbps = 125 MB/s.
9. **How many API servers for 35K peak QPS?** At ~2K req/s per server and 60% target utilisation, about 30, plus spares.
10. **Where do photos and documents go?** Object storage (Blob Storage, S3) with a CDN for delivery; the database stores metadata and paths.
11. **Is the claims platform (50K claims/day) a high-QPS system?** No; peak is tens of requests per second. It is driven by document storage (~110 TB/year), workflow correctness and compliance.
12. **How much downtime does 99.99% allow per year?** About 52.6 minutes.
13. **Why is precision not important?** Decisions change at order-of-magnitude boundaries; a 20% error rarely changes the design.
14. **What is a common mistake with B2B traffic estimates?** Spreading traffic over 24 hours instead of the business-hours window and ignoring month-end peaks.
