# Design a Video Streaming Platform

A YouTube or Netflix style platform: creators upload videos, the system transcodes them into many resolutions, and viewers stream them smoothly on any network through a CDN. The hard parts are the upload and transcoding pipeline, adaptive bitrate streaming, CDN economics, and counting views at scale.

## 1. Requirements

**Functional requirements**

- Upload a video (up to several GB), with title, description, tags, thumbnail.
- Process it into multiple resolutions and codecs; publish when ready.
- Stream on web, mobile and TV with **adaptive bitrate** (quality adjusts to bandwidth), seek, resume.
- Video page: metadata, view count, likes, comments.
- Search and a home feed of recommendations (high level only).
- Optional: live streaming, DRM-protected premium content.

**Non-functional requirements**

| Requirement | Target |
| --- | --- |
| Playback start time | Under ~2 s; rebuffering ratio as close to 0 as possible |
| Availability | Very high for playback (99.99%); upload processing can be slower |
| Durability | Uploaded originals must never be lost |
| Scale | Hundreds of millions of daily viewers, tens of Tbps egress |
| Consistency | Eventual is fine for view counts, likes, recommendations |
| Cost | Storage and egress dominate: design to minimise both |

**Clarifying questions**

- User-generated (YouTube, huge long tail) or curated catalogue (Netflix, small catalogue, very popular titles)? This changes caching strategy. Assume YouTube-style.
- Maximum upload size and length? Assume 10 GB / 12 hours.
- Is live streaming in scope? Mention briefly.
- Which devices? Web, iOS, Android, smart TVs, so we need HLS and DASH.

## 2. Capacity Estimation

```text
Viewing
  Daily active users            500 M
  Videos watched per DAU        5
  Views per day                 500 M x 5 = 2.5 B
  Views per second (avg)        2.5 B / 86,400 ~ 28,935  (~29 K/s)
  Peak (3x)                     ~87 K views/s

Egress (bandwidth out)
  Average watch time per view   5 min = 300 s
  Average bitrate delivered     3 Mbps
  Bits per view                 300 s x 3 Mb = 900 Mb = 112.5 MB
  Bytes per day                 2.5 B x 112.5 MB = 281.25 PB/day
  Average bandwidth             281.25 x 10^15 B x 8 / 86,400 s
                                = 2.25 x 10^18 bits / 86,400 ~ 2.6 x 10^13 bps = 26 Tbps
  Cross-check (concurrency)     2.5 B views x 300 s / 86,400 s ~ 8.68 M concurrent viewers
                                8.68 M x 3 Mbps ~ 26 Tbps  (matches)
  Peak (2x)                     ~52 Tbps
  With 95% CDN hit ratio        origin serves 5% -> 26 Tbps x 0.05 = 1.3 Tbps average

Uploads
  Videos uploaded per day       500 K
  Uploads per second            500 K / 86,400 ~ 5.8/s
  Average length                10 min
  Raw original average          500 MB  -> 500 K x 500 MB = 250 TB/day of originals

Transcoded storage (H.264 ladder)
  240p 0.4 + 360p 0.8 + 480p 1.5 + 720p 3 + 1080p 6 (Mbps) = 11.7 Mbps ~ 12 Mbps total
  Per video                     600 s x 12 Mb = 7,200 Mb = 900 MB
  Per day                       500 K x 900 MB = 450 TB/day
  Per year                      450 TB x 365 = 164,250 TB ~ 164 PB/year (+ originals 91 PB/year)
  Adding a second codec (AV1, ~half the bitrate) adds ~50%: ~675 TB/day

Transcoding compute
  Video minutes per day         500 K x 10 = 5 M minutes
  Assume 4 CPU-core-minutes per video-minute for the full ladder
  Core-minutes per day          5 M x 4 = 20 M  -> 20 M / 1,440 min ~ 13,900 cores busy on average
```

Conclusions: **egress is the biggest cost and must come from CDN edges**, storage grows by hundreds of PB a year so **tiering and dropping unpopular renditions matter**, and transcoding needs a **large elastic worker fleet** fed by a queue.

## 3. API Design

```http
POST /api/v1/uploads
Authorization: Bearer <token>
{ "fileName": "trip.mp4", "size": 524288000, "contentType": "video/mp4" }

201 Created
{ "uploadId": "up_771", "videoId": "v_9Qx2", "chunkSize": 8388608,
  "uploadUrl": "https://upload.example.com/up_771" }
```

```http
PUT https://upload.example.com/up_771?chunk=12
Content-Range: bytes 100663296-109051903/524288000

<8 MB>
```

```http
POST /api/v1/uploads/up_771/complete
{ "title": "Goa trip", "description": "...", "visibility": "public", "tags": ["travel"] }

202 Accepted
{ "videoId": "v_9Qx2", "status": "processing" }
```

```http
GET /api/v1/videos/v_9Qx2
200 OK
{ "id": "v_9Qx2", "title": "Goa trip", "status": "ready", "durationSec": 612,
  "views": 10432, "likes": 812,
  "playback": {
    "hls":  "https://cdn.example.com/v/v_9Qx2/master.m3u8",
    "dash": "https://cdn.example.com/v/v_9Qx2/manifest.mpd"
  } }

POST /api/v1/videos/v_9Qx2/views     { "sessionId": "s_1", "watchedSec": 35 }   -> 202
GET  /api/v1/feed/home?cursor=...
GET  /api/v1/search?q=goa+trip
```

Status values: `uploading -> processing -> ready` (or `failed`, `blocked`). Uploads can also use the **tus** resumable upload protocol or presigned multipart URLs to object storage directly.

## 4. Data Model

```sql
CREATE TABLE videos (
    video_id        VARCHAR(16) PRIMARY KEY,   -- short public id
    channel_id      BIGINT NOT NULL,
    title           NVARCHAR(200) NOT NULL,
    description     NVARCHAR(MAX),
    status          VARCHAR(12) NOT NULL,      -- uploading / processing / ready / failed / blocked
    duration_sec    INT,
    visibility      VARCHAR(10) NOT NULL,
    original_key    VARCHAR(300) NOT NULL,     -- blob key of the raw upload
    created_at      DATETIME2 NOT NULL,
    published_at    DATETIME2
);

CREATE TABLE renditions (
    video_id        VARCHAR(16) NOT NULL,
    codec           VARCHAR(10) NOT NULL,      -- h264 / vp9 / av1
    height          INT NOT NULL,              -- 240 / 360 / 480 / 720 / 1080 / 2160
    bitrate_kbps    INT NOT NULL,
    segment_prefix  VARCHAR(300) NOT NULL,     -- e.g. v/v_9Qx2/h264/720p/
    PRIMARY KEY (video_id, codec, height)
);

CREATE TABLE transcode_jobs (
    job_id          BIGINT PRIMARY KEY,
    video_id        VARCHAR(16) NOT NULL,
    task            VARCHAR(30) NOT NULL,      -- e.g. h264-720p-seg-0007
    status          VARCHAR(10) NOT NULL,
    attempts        INT NOT NULL DEFAULT 0,
    updated_at      DATETIME2 NOT NULL
);
```

**Where each kind of data lives**

| Data | Store | Why |
| --- | --- | --- |
| Video metadata, channels | Sharded relational (MySQL/Vitess, Azure SQL, PostgreSQL) or Cosmos DB | Read-heavy, cached aggressively |
| Originals and segments | Object storage (S3, Azure Blob Storage) | Huge, immutable |
| View/like counters | Redis + periodic flush to a wide-column store (Cassandra, Bigtable) | Very high write rate |
| Comments | Wide-column / document store partitioned by `video_id` | Append-heavy |
| Watch history, events | Kafka / Event Hubs into a data lake | Analytics and recommendations |
| Search | Elasticsearch / Azure AI Search | Full-text and filters |

## 5. High-Level Design

```mermaid
graph LR
    U["Creator app"] --> UP["Upload service"]
    UP --> RAW[("Object storage - originals")]
    UP --> Q["Transcode queue"]
    Q --> TW["Transcoding workers"]
    TW --> SEG[("Object storage - segments and manifests")]
    TW --> META["Video metadata service"]
    META --> DB[("Metadata DB")]
    SEG --> CDN["CDN edges"]
    V["Viewer player"] --> CDN
    V --> API["API gateway"]
    API --> META
    API --> VC["View counter service"]
    VC --> K["Event stream"]
    K --> AN["Analytics and recommendations"]
```

**Upload path:** the creator app uploads in chunks to the upload service (or straight to object storage with presigned URLs). On completion the original is stored durably, the video row is marked `processing`, and a message is published to the transcode queue.

**Processing path:** a workflow (DAG) runs: validate and probe the file, split into segments, transcode each segment into each rendition in parallel, generate thumbnails, run content moderation and copyright matching, package into HLS/DASH, write manifests, then mark the video `ready`.

**Playback path:** the player fetches the video page from the API (metadata cached in Redis and at the edge), then requests the master manifest from the CDN, picks a rendition, and downloads segments from the nearest edge. Views are sent asynchronously to the counter service.

## 6. Deep Dives

### 6.1 Upload and transcoding pipeline

```mermaid
graph TD
    A["Chunked upload complete"] --> B["Probe and validate"]
    B --> C["Split into GOP-aligned chunks"]
    C --> D1["Transcode 240p..1080p H.264"]
    C --> D2["Transcode VP9 / AV1"]
    C --> E["Thumbnails"]
    B --> F["Moderation and copyright check"]
    D1 --> G["Package HLS / DASH segments"]
    D2 --> G
    G --> H["Write manifests"]
    E --> I["Mark ready"]
    F --> I
    H --> I
```

**Key ideas**

- **Split then parallelise:** a 2-hour video is cut into chunks at keyframe (GOP) boundaries; hundreds of workers transcode chunks in parallel, then results are stitched. Time to publish drops from hours to minutes.
- **Queue + idempotent tasks:** each task (`video, codec, height, chunk`) is a message. Workers are stateless containers (Kubernetes/AKS, AWS Batch, Spot/low-priority VMs for cost). A task writes to a deterministic output key, so a retried task just overwrites the same object.
- **Orchestration:** a workflow engine (Temporal, AWS Step Functions, Azure Durable Functions) tracks the DAG, retries failed steps, and moves a poison video to `failed` after N attempts.
- **Prioritise:** popular creators or short videos first; transcode rare renditions (4K, AV1) lazily, only once a video gets views.
- **Encoding ladder:** per-title or per-scene encoding picks bitrates based on content complexity (a cartoon needs fewer bits than a football match). Netflix popularised this.

### 6.2 Adaptive bitrate streaming (HLS and DASH)

Instead of one big MP4, each rendition is cut into **segments** of 2 to 6 seconds. A **manifest** lists the renditions and their segments. The player measures throughput and buffer level and switches rendition at segment boundaries.

```text
master.m3u8 (HLS master playlist)
  #EXTM3U
  #EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
  360p/index.m3u8
  #EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
  720p/index.m3u8
  #EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080
  1080p/index.m3u8

720p/index.m3u8 (media playlist)
  #EXTM3U
  #EXT-X-TARGETDURATION:4
  #EXTINF:4.0,
  seg_00000.m4s
  #EXTINF:4.0,
  seg_00001.m4s
  ...
```

| | HLS | MPEG-DASH |
| --- | --- | --- |
| Origin | Apple | MPEG standard |
| Manifest | `.m3u8` text playlists | `.mpd` XML |
| Support | Native on Apple devices, widely supported | Android, browsers via MSE (e.g. dash.js, Shaka) |
| Segments | MPEG-TS or fragmented MP4 (CMAF) | Fragmented MP4 (CMAF) |

**CMAF** lets both manifests point at the same fMP4 segments, so you store segments once.

**Player logic (simplified):** start at a low or medium rendition for a fast start, then step up while the buffer is healthy and measured throughput supports the next bitrate; step down quickly when the buffer drains. Algorithms are throughput-based, buffer-based (BOLA), or hybrids.

### 6.3 CDN distribution and cache hit ratio

Segments are immutable, so they cache perfectly: long `Cache-Control` lifetimes and the URL includes the video id and rendition.

- **Tiered caching:** edge PoP, then a regional mid-tier (origin shield), then origin object storage. The shield collapses many edge misses into one origin request.
- **Popularity is extremely skewed:** a small fraction of videos gets most views. Push or pre-warm popular content; let the long tail be fetched on demand.
- **Hit ratio drives cost:** at 26 Tbps average, every percentage point of miss ratio is ~260 Gbps of extra origin egress.
- **Own CDN appliances inside ISPs:** Netflix Open Connect and Google Global Cache place servers inside ISP networks, filled overnight with predicted-popular titles. That is how the largest players cut transit cost.
- Commercial options: Akamai, Cloudflare, Amazon CloudFront, Azure Front Door; many platforms use more than one CDN and steer traffic by price and performance.

See Content Delivery Networks (CDN) for the general mechanics.

### 6.4 View counts at scale

At ~29 K views/s average (~87 K/s peak), and with viral videos taking a large share, a naive `UPDATE videos SET views = views + 1` on one row creates a hot row and lock contention.

**Approach**

1. Players send view events to a counter service; it publishes them to Kafka / Event Hubs, partitioned by `video_id`.
2. Stream processors (Flink, Spark, Azure Stream Analytics) validate views (minimum watch time, bot filtering, dedupe by session) and aggregate per video per minute.
3. Aggregates are added to a counter store (Redis `INCRBY`, Cassandra counters) and periodically written to the metadata DB.
4. The displayed count is **approximate and slightly delayed**, which is acceptable.

```csharp
// Sharded counter for a hot key: spread increments over N Redis keys, sum on read
public async Task IncrementAsync(string videoId, long by = 1)
{
    int shard = Random.Shared.Next(0, 16);
    await _redis.StringIncrementAsync($"views:{videoId}:{shard}", by);
}

public async Task<long> GetAsync(string videoId)
{
    var keys = Enumerable.Range(0, 16).Select(i => (RedisKey)$"views:{videoId}:{i}").ToArray();
    var values = await _redis.StringGetAsync(keys);
    return values.Sum(v => v.HasValue ? (long)v : 0);
}
```

**Unique viewers** use probabilistic structures: HyperLogLog (`PFADD` / `PFCOUNT` in Redis) counts distinct users with ~1% error in about 12 KB per key.

### 6.5 Recommendations, live streaming and DRM (brief)

**Recommendations (high level):** two stages. **Candidate generation** pulls a few hundred videos from many sources (subscriptions, co-watch graphs, embeddings similar to recent watches, trending). **Ranking** scores candidates with a model trained on watch-time and engagement signals, then business rules (diversity, freshness, safety). Features are computed offline in a data lake and served from a feature store; results can be precomputed per user and cached.

**Live streaming:** the broadcaster pushes RTMP or SRT (or WebRTC/WHIP) to an ingest server, which transcodes in real time into an ABR ladder and produces short segments (1 to 2 s, or CMAF chunks for **Low-Latency HLS/DASH**). Latency is typically a few seconds to tens of seconds; WebRTC gives sub-second for small interactive audiences. Live chat is a separate fan-out system (see Design a Chat System).

**DRM:** premium content is encrypted (Common Encryption, CENC / CBCS) at packaging time. The player gets a licence from a licence server (Widevine for Chrome/Android, FairPlay for Apple, PlayReady for Windows/Xbox) after the backend checks entitlement. Keys never travel in the manifest. Watermarking traces leaks.

## 7. Scaling & Bottlenecks

**Cost drivers**

| Cost | Driver | Levers |
| --- | --- | --- |
| Egress / CDN | Bytes delivered | High hit ratio, ISP-embedded caches, better codecs (AV1/HEVC save ~30 to 50% vs H.264), sensible default quality on mobile |
| Storage | Renditions x catalogue size | Do not store every rendition for long-tail videos, tier old content to cool/archive, delete originals after a period or keep in archive |
| Transcoding compute | Minutes uploaded x ladder size | Lazy renditions, Spot/low-priority instances, hardware encoders (GPU/ASIC) |
| Metadata and APIs | Requests | Caching; tiny compared with the above |

**Bottlenecks and answers**

- **Upload bursts:** queue absorbs spikes; autoscale workers on queue depth (KEDA on Kubernetes).
- **Viral video:** CDN handles reads; counters use sharded keys; the metadata row is cached at the edge with a short TTL.
- **Metadata DB:** read replicas and Redis cache; shard by `video_id` (or `channel_id` for creator studio queries).
- **Comments on a hot video:** partition by `video_id` + time bucket; paginate; cache the first page.
- **Origin protection:** origin shield, request collapsing at the CDN, signed URLs to stop hot-linking.
- **Region failure:** objects geo-replicated; CDN fails over to another origin; the metadata DB has cross-region replicas.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Notes |
| --- | --- | --- | --- |
| Streaming protocol | HLS | DASH | Use CMAF segments and serve both manifests |
| Segment length | Short (2 s): faster switching and start | Long (6 to 10 s): fewer requests, better compression | 4 to 6 s for VOD, 1 to 2 s for live |
| Transcode all renditions upfront | Simple, instant availability | Lazy: transcode high/expensive ones on demand | Lazy for long tail, upfront for popular creators |
| Codec | H.264 everywhere | AV1/VP9/HEVC: smaller files | Store H.264 for compatibility plus a modern codec for popular content |
| CDN | Commercial multi-CDN | Own edge appliances | Own CDN only at Netflix/YouTube scale |
| View counts | Exact, transactional | Approximate, streamed and aggregated | Approximate; reconcile for monetisation separately |
| Metadata store | Sharded SQL | Wide-column NoSQL | SQL for videos and channels; NoSQL for counters, comments, history |

## 9. How to Present This in an Interview

| Time | What to do |
| --- | --- |
| 0 to 5 min | Requirements; agree YouTube-style, VOD first, live and DRM briefly |
| 5 to 10 min | Estimation: 29 K views/s, ~26 Tbps egress, ~450 TB/day transcoded. Conclusion: CDN and storage dominate |
| 10 to 14 min | APIs: chunked upload, complete, get video with manifest URLs, view event |
| 14 to 22 min | High-level diagram: upload, queue, workers, object storage, CDN, metadata, counters |
| 22 to 37 min | Deep dives: transcoding DAG, ABR with HLS/DASH, CDN hit ratio, view counting |
| 37 to 42 min | Scaling and cost: tiers, lazy renditions, codecs, ISP caches |
| 42 to 45 min | Trade-offs and extensions: live, DRM, recommendations |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Separate the **write path** (upload, transcode, package) from the **read path** (CDN-served segments).
- Transcoding is an asynchronous, queue-driven, parallel DAG of idempotent tasks.
- ABR: renditions cut into short segments plus manifests; the player picks quality per segment.
- Segments are immutable, so they cache perfectly; the CDN hit ratio controls cost.
- Egress and storage are the main costs; codecs, tiering and lazy renditions are the levers.
- View counts are approximate, streamed and aggregated; never a single hot row.
- Recommendations: candidate generation then ranking; precompute and cache.

**Cheat sheet**

```text
Upload     : chunked/resumable -> object store -> queue -> DAG of transcode tasks -> package -> ready
ABR        : ladder 240p..1080p(+4K); 2-6 s segments; HLS (.m3u8) / DASH (.mpd); CMAF shares segments
Playback   : API for metadata -> CDN for manifest + segments -> player switches bitrate by buffer/throughput
Egress     : views x watch seconds x bitrate (2.5 B x 300 s x 3 Mbps ~ 26 Tbps avg)
Storage    : seconds x sum of ladder bitrates (10 min x 12 Mbps ~ 900 MB per video)
CDN        : edge -> shield -> origin; 1% miss at 26 Tbps ~ 260 Gbps
Counters   : events -> stream -> aggregate -> Redis/Cassandra; HyperLogLog for uniques
Live       : RTMP/SRT ingest -> real-time transcode -> LL-HLS/DASH; WebRTC for sub-second
DRM        : CENC encrypt at packaging; Widevine / FairPlay / PlayReady licences
```

**Checklist**

- [ ] I can compute views/s, egress bandwidth and daily storage with correct units (bits vs bytes).
- [ ] I can draw the upload to transcode to CDN pipeline.
- [ ] I can explain HLS/DASH manifests, segments and how the player switches quality.
- [ ] I can explain why segments cache so well and what an origin shield does.
- [ ] I can design view counting without a hot row.
- [ ] I can name the cost drivers and three levers for each.
- [ ] I can describe live streaming and DRM in two sentences each.
- [ ] I can sketch candidate generation plus ranking for recommendations.

**Interview questions (short answers)**

1. **Why not serve one MP4 file per video?** No quality adaptation, slow start on poor networks, and wasted bandwidth when users stop early.
2. **Why split a video before transcoding?** Parallelism: hundreds of workers process chunks at once, and a failed chunk is retried alone.
3. **How do you make transcoding retries safe?** Deterministic output keys and idempotent tasks; the workflow records completed steps.
4. **What decides segment length?** Shorter means faster start and switching but more requests and overhead; 4 to 6 s for VOD is common.
5. **How does the player choose a bitrate?** It estimates throughput and watches buffer level, stepping up cautiously and down quickly.
6. **What is the biggest cost and how do you reduce it?** Egress; raise CDN hit ratio, use efficient codecs, embed caches in ISPs, pick sensible default qualities.
7. **How do you count views for a viral video?** Stream events, aggregate per window, increment sharded counters; display an approximate value.
8. **How do you count unique viewers cheaply?** HyperLogLog: about 12 KB per key with ~1% error.
9. **What happens if the transcoding fleet falls behind?** The queue grows; autoscale on depth, prioritise popular or short videos, defer expensive renditions.
10. **How do you stop hot-linking or unauthorised downloads?** Signed URLs or tokens checked at the CDN, short expiry, DRM for premium content.
11. **How is live different from VOD?** Real-time transcoding, short segments, manifests that update continuously, and a latency target of seconds.
12. **How would you design recommendations?** Offline features plus candidate generation and a ranking model; precompute per user and cache the home feed.
13. **Where do you store comments?** A partitioned NoSQL store keyed by video id and time; cache the first page for hot videos.
14. **How do you handle a region outage?** CDN fails over to another origin region; objects are geo-replicated; metadata reads from replicas.
