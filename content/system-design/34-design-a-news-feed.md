# Design a News Feed

This case study designs the home timeline of a social product (Facebook, X/Twitter, LinkedIn, Instagram): users post, follow others, and open a feed showing recent and relevant posts from the people they follow. The central decision is **when to build each user's feed**: at write time (fan-out on write), at read time (fan-out on read), or a hybrid that handles celebrities differently.

## 1. Requirements

**Functional**
- Create a post (text, images, video, links).
- Follow / unfollow users.
- **Home timeline**: posts from followed users, newest or ranked first, paginated (infinite scroll).
- User timeline (a single user's posts).
- Like and comment; show counts.

**Non-functional**
- Feed load fast: p99 under ~300 ms for the first page.
- Highly available; reads matter more than perfect freshness.
- **Eventual consistency** is acceptable: a new post may take a few seconds to appear in followers' feeds. The author should see their own post immediately (read-your-writes).
- Read-heavy: feed reads vastly outnumber posts.
- Handle extreme skew: some accounts have tens of millions of followers.

**Clarifying questions**
- Chronological or ranked feed? (start chronological, then add ranking)
- Max followings per user? (e.g. 5,000) Max followers? (unbounded: celebrities)
- How far back does the feed go? (recent few hundred posts; older content via user timelines/search)
- Are ads, recommendations from non-followed accounts, or stories in scope? (no)

## 2. Capacity Estimation

```text
Users and activity
  DAU                                  = 200M
  feed opens per user per day          = 10       -> 2B feed reads/day
  feed read QPS = 2,000,000,000 / 86,400 ~ 23,150 /s, peak (x3) ~ 70,000 /s

Posts
  posts per day                        = 50M
  post QPS = 50,000,000 / 86,400 ~ 579 /s, peak ~ 1,750 /s

Fan-out on write cost
  average followers                    = 200
  timeline inserts/day = 50M x 200     = 10B
  insert rate = 10,000,000,000 / 86,400 ~ 115,700 /s (peak ~350,000 /s)

Celebrity problem
  one account with 50M followers posts once -> 50M timeline inserts
  at 1M inserts/s of fan-out capacity -> 50 s just for that one post

Feed cache (Redis sorted sets of post ids)
  entries per user kept                = 500
  bytes per entry (id + score + overhead) ~ 40 B
  200M x 500 x 40 B = 4,000,000,000,000 B = 4 TB
  trim to 200 entries -> 200M x 200 x 40 B = 1.6 TB
  cache only users active in last ~7 days; rebuild others on demand

Post storage
  post metadata + text ~ 1 KB
  50M x 1 KB = 50 GB/day -> 50 x 365 ~ 18 TB/year
  media: 20% of posts x 500 KB avg = 10M x 500 KB = 5 TB/day in blob storage

Likes
  likes/day = 2B -> ~23,150 /s avg, hot posts receive thousands per second
```

Takeaway: feeds are read ~40x more than posts are written (2B vs 50M), so precomputing feeds pays off, except for accounts whose fan-out is enormous.

## 3. API Design

```http
POST /api/v1/posts
Authorization: Bearer <token>
Idempotency-Key: 1b9d6bcd-...
{ "text": "Claim approved in 2 days, impressed!", "mediaIds": ["med_88"], "visibility": "public" }

201 Created
{ "postId": "p_7340912854120448", "createdAt": "2026-12-02T09:00:00Z" }
```

```http
GET /api/v1/feed?limit=20&cursor=eyJzY29yZSI6MTczMzEzMDAwMCwiaWQiOiJwXzczNDA5In0

200 OK
{
  "items": [
    { "postId": "p_7340912854120448", "author": { "id": "u_17", "name": "Asha" },
      "text": "...", "media": [{ "url": "https://cdn.example.com/..." }],
      "likeCount": 1204, "commentCount": 33, "likedByMe": true, "createdAt": "..." }
  ],
  "nextCursor": "eyJzY29yZSI6MTczMzEyOTk0MCwiaWQiOiJwXzczNDAxIn0"
}
```

```http
POST   /api/v1/users/u_17/follow
DELETE /api/v1/users/u_17/follow
GET    /api/v1/users/u_17/posts?cursor=...
PUT    /api/v1/posts/p_734.../like
DELETE /api/v1/posts/p_734.../like
```

**Cursor pagination**: the cursor encodes the last seen `(score, postId)`. Offset pagination (`page=5`) breaks when new posts are inserted at the top (duplicates and skipped items) and gets slower with depth.

## 4. Data Model

```sql
CREATE TABLE users   (user_id BIGINT PRIMARY KEY, name VARCHAR(100), follower_count BIGINT, ...);

CREATE TABLE posts (
    post_id     BIGINT PRIMARY KEY,        -- Snowflake-style: time-ordered, sortable
    author_id   BIGINT NOT NULL,
    text        VARCHAR(5000),
    media_ids   VARCHAR(500),
    created_at  TIMESTAMP NOT NULL,
    deleted     BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX ix_posts_author ON posts (author_id, post_id DESC);   -- user timeline

CREATE TABLE follows (
    follower_id  BIGINT NOT NULL,
    followee_id  BIGINT NOT NULL,
    created_at   TIMESTAMP NOT NULL,
    PRIMARY KEY (follower_id, followee_id)
);
-- reverse lookup "who follows X" for fan-out: separate table partitioned by followee
CREATE TABLE followers (followee_id BIGINT, follower_id BIGINT, PRIMARY KEY (followee_id, follower_id));
```

| Data | Store | Partition key |
| --- | --- | --- |
| Posts | Wide-column / sharded SQL / Cosmos DB | `post_id` (point reads); author index for user timelines |
| Follow graph | Sharded SQL, wide-column or graph store | `follower_id` (following list) and `followee_id` (followers list) as two tables |
| Home timelines | Redis sorted sets (+ optional durable copy in Cassandra) | `user_id` |
| Counters | Redis + periodic flush to DB | `post_id` |
| Media | Blob Storage / S3 + CDN | object key |

Post ids are **Snowflake-style 64-bit ids** (timestamp + worker + sequence), so sorting by id is sorting by time, and the id is a good sorted-set score.

## 5. High-Level Design

```mermaid
graph LR
    C["Clients"] --> GW["API gateway"]
    GW --> PS["Post service"]
    GW --> FS["Feed service"]
    GW --> GS["Graph service"]
    PS --> PDB[("Post store")]
    PS --> Q["Post created events"]
    Q --> FO["Fan-out workers"]
    FO --> GS
    FO --> FC[("Feed cache: Redis sorted sets")]
    FS --> FC
    FS --> PC[("Post cache")]
    PC --> PDB
    FS --> Rank["Ranking service"]
    C --> CDN["CDN for media"]
    CDN --> Blob[("Blob storage")]
```

**Write path:** client creates a post → post service stores it (and media references) → publishes `PostCreated` to Kafka / Event Hubs / Service Bus → fan-out workers fetch the author's followers in batches and `ZADD` the post id into each follower's feed sorted set (unless the author is a celebrity; see hybrid).

**Read path:** client asks for the feed → feed service reads the top N post ids from the user's sorted set → merges in celebrity posts pulled at read time → hydrates ids into full posts via the post cache (multi-get) and author/user cache → applies ranking and filters (deleted posts, blocked users) → returns a page with a cursor.

## 6. Deep Dives

### 6.1 Fan-out on write vs fan-out on read

```mermaid
graph TD
    subgraph Push["Fan-out on write (push)"]
        P1["Author posts"] --> W1["Write post id into every follower feed"]
        W1 --> R1["Reader: read own precomputed feed"]
    end
    subgraph Pull["Fan-out on read (pull)"]
        P2["Author posts"] --> W2["Store once"]
        R2["Reader: fetch recent posts of all followees and merge"] --> W2
    end
```

| Aspect | Fan-out on write (push) | Fan-out on read (pull) |
| --- | --- | --- |
| Post cost | O(followers) writes | O(1) |
| Read cost | O(1): read one sorted set | O(followings): query and merge many timelines |
| Read latency | Very low | Higher; worse for users following thousands |
| Freshness | Delay while fan-out runs | Always fresh |
| Wasted work | Writes to feeds of inactive users | None |
| Celebrity post | 50M writes, slow and expensive | Cheap |
| Fits | Normal users, read-heavy systems | Celebrities, inactive readers |

Numbers: with push, the average post costs 200 writes (10B/day total, ~116K/s). With pull, each feed open must read up to 5,000 followees' recent posts; at ~70K feed reads/s peak that is far more work than push. Since reads dominate, **push for most authors**.

### 6.2 Hybrid: solving the celebrity problem

- Mark accounts above a threshold (e.g. 100K–1M followers) as **celebrities**. Their posts are **not** fanned out.
- At read time, the feed service fetches recent posts from the celebrities the user follows (a user typically follows only a handful) from a **per-author timeline cache** (`author:{id}:posts` sorted set, very hot, replicated), and merges them with the precomputed feed.
- Optionally fan out celebrity posts only to **active** followers (online in the last day) in the background, at low priority.
- Skip fan-out to inactive users (not logged in for 30 days); rebuild their feed with pull when they return.

```text
Read for user U:
  ids_push  = ZREVRANGEBYSCORE feed:U (cursor) LIMIT 0 50
  ids_celeb = for each celebrity C followed by U (say 5):
                ZREVRANGEBYSCORE author:C:posts (cursor) LIMIT 0 20
  merge by score (post id / time or rank), take 20, hydrate, return
```

### 6.3 Feed cache in Redis (sorted sets)

- Key `feed:{userId}`, member = post id, score = post id (time-ordered) or a precomputed rank score.
- Fan-out: `ZADD feed:U <score> <postId>` then `ZREMRANGEBYRANK feed:U 0 -501` to keep the newest 500. Pipeline these for batches of followers.
- Read page: `ZREVRANGEBYSCORE feed:U (<cursorScore> -inf LIMIT 0 20`.
- Store **ids only**, not post bodies; hydrate from the post cache. Edits and deletes then only touch one place, and memory stays small.
- **Cold start / eviction**: if `feed:U` is missing, rebuild by pull (recent posts of followees), write it back, and return.
- **Unfollow**: remove that author's posts from the feed lazily (filter at read) or with a background cleanup.
- **Durability**: Redis is a cache; the source of truth is posts + follow graph. A Cassandra/Cosmos DB copy of timelines speeds up rebuilds at large scale.
- Azure: Azure Cache for Redis (Enterprise tier for large clusters; check current tiers and limits); elsewhere Redis Cluster, ElastiCache, or Memcached for the post cache.

```csharp
public async Task FanOutAsync(long postId, long authorId, CancellationToken ct)
{
    var db = redis.GetDatabase();
    await foreach (var batch in graph.GetFollowerBatchesAsync(authorId, batchSize: 1000, ct))
    {
        var tasks = new List<Task>();
        foreach (var followerId in batch.Where(activity.IsRecentlyActive))
        {
            var key = $"feed:{followerId}";
            tasks.Add(db.SortedSetAddAsync(key, postId, postId));
            tasks.Add(db.SortedSetRemoveRangeByRankAsync(key, 0, -501));   // keep newest 500
        }
        await Task.WhenAll(tasks);   // StackExchange.Redis pipelines these commands
    }
}
```

### 6.4 Ranking basics

- Chronological is simple and predictable; ranked feeds increase engagement.
- Two-stage approach: **candidate generation** (the few hundred ids from the feed cache + celebrity posts) then **ranking** (score each candidate) and **re-ranking** (diversity: not 5 posts from the same author in a row, remove seen posts).
- Simple scoring: `score = affinity(viewer, author) x weight(post type) x decay(age)`, e.g. decay `1 / (1 + hours)^1.5`, plus engagement signals (likes, comments in the first hour).
- Production systems use ML models over many features; ranking runs at read time on a small candidate set, so it stays fast (tens of ms).
- With ranking, the cursor must capture the ranked snapshot (e.g. a feed session id with the ranked list cached for a few minutes) so pages stay consistent.

### 6.5 Counters at scale (likes)

- Writing `UPDATE posts SET like_count = like_count + 1` for a viral post makes one row a hot spot.
- Store **who liked** in a `likes (post_id, user_id)` table (needed for "likedByMe" and unlike, and idempotent: liking twice is one row).
- Keep **counts** in Redis (`INCR likes:{postId}`) and flush to the DB periodically, or aggregate like events from a stream in small windows.
- For extremely hot keys, **shard the counter**: `likes:{postId}:{0..15}`, increment a random shard, sum on read (and cache the sum for a second).
- Display counts are approximate and eventually consistent; nobody notices 1,204 vs 1,207.

## 7. Scaling & Bottlenecks

- **Sharding user and post data**: posts by `post_id` (hash) for even distribution; user timelines need `author_id` access, so keep an author index or a separate `author_posts (author_id, post_id)` table partitioned by author. Follow graph stored twice, partitioned by follower and by followee.
- **Fan-out workers**: partition the post-created stream; scale workers horizontally; prioritise fan-out for active users; rate-limit celebrity background fan-out.
- **Feed cache**: Redis Cluster sharded by user id; ~1.6–4 TB means dozens of shards; replicas for read throughput and failover.
- **Post cache**: very high hit ratio because recent posts are read by many users; multi-get hydration (`MGET`) in one round trip per page.
- **Media**: uploaded directly to blob storage with pre-signed URLs, processed asynchronously (resize, transcode, scan), served through a CDN; feeds contain only CDN URLs.
- **Consistency expectations**: eventual for followers (seconds), read-your-writes for the author (insert own post into own feed synchronously, or merge it client-side). Deletes: remove from post store immediately and filter at hydration; feed entries for deleted posts are skipped.
- **Multi-region**: serve reads from the nearest region; replicate posts and graph asynchronously; run fan-out per region for local users.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Choose |
| --- | --- | --- | --- |
| Feed construction | Push (fan-out on write) | Pull (fan-out on read) | Hybrid: push for normal authors, pull for celebrities |
| Feed contents in cache | Post ids | Full posts | Ids, hydrate from post cache |
| Ordering | Chronological | Ranked | Start chronological; ranked with candidate + rank stages |
| Pagination | Offset | Cursor (score + id) | Cursor |
| Inactive users | Fan out to everyone | Skip, rebuild on return | Skip |
| Like counts | Exact DB row updates | Redis counters + async flush, sharded for hot posts | Redis + async |
| Graph store | Sharded SQL / wide-column | Graph database | Sharded tables; graph DB only for complex traversals (friend-of-friend) |

## 9. How to Present This in an Interview

```text
0-5 min    Requirements: post, follow, home timeline, likes; eventual consistency; celebrity skew
5-10 min   Estimation: 2B feed reads/day (~23K/s), 50M posts/day, 10B fan-out inserts/day, 1.6-4 TB cache
10-14 min  API: POST /posts, GET /feed with cursor, follow, like
14-22 min  Diagram: post service -> events -> fan-out workers -> Redis feeds; feed service hydrates + ranks
22-37 min  Deep dives: push vs pull with numbers, hybrid for celebrities, Redis sorted sets, ranking, counters
37-42 min  Scaling: sharding posts/graph/feeds, inactive users, media via CDN, consistency
42-45 min  Trade-offs table and metrics (feed latency, fan-out lag, cache hit ratio)
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- Reads dominate, so precompute feeds with fan-out on write for most authors.
- Celebrities break push (millions of writes per post); pull their posts at read time and merge.
- Keep only post ids in Redis sorted sets, trimmed to a few hundred; hydrate from a post cache.
- Skip fan-out to inactive users and rebuild their feeds on demand.
- Use cursor pagination with `(score, id)`; never offsets.
- Ranking is a read-time step over a small candidate set.
- Like counts live in Redis (sharded for hot posts) and are flushed asynchronously; the likes table keeps who liked.
- Eventual consistency for followers, read-your-writes for the author.

**Cheat sheet**
```text
Reads       2B/day ~23K/s (peak ~70K/s); posts 50M/day ~580/s
Fan-out     avg 200 followers -> 10B inserts/day ~116K/s; celeb 50M followers = 50M writes/post
Hybrid      push if followers < threshold (~100K-1M), else pull + merge at read
Cache       feed:{user} ZSET (score=postId/rank), keep 200-500, ids only; 1.6-4 TB
Read        ZREVRANGEBYSCORE + celeb merge -> MGET posts -> rank -> cursor
Cursor      base64(score, postId)
Counters    INCR in Redis, shard hot keys, async flush; likes(post_id,user_id) for idempotency
Sharding    posts by post_id, author_posts by author_id, follows by follower and by followee
Media       pre-signed upload -> blob -> async processing -> CDN URLs in feed
```

**Checklist**
- [ ] Estimate feed reads, posts, fan-out inserts and cache size
- [ ] Compare fan-out on write vs read with numbers
- [ ] Explain the hybrid approach and the celebrity threshold
- [ ] Design Redis sorted-set feeds, trimming and rebuild
- [ ] Implement cursor pagination
- [ ] Describe basic ranking with candidate generation
- [ ] Scale like counters for viral posts
- [ ] Shard posts, graph and feeds
- [ ] State consistency expectations, including read-your-writes for authors

**Interview questions (short answers)**

1. **Why not compute every feed at read time?** A user following thousands of accounts needs thousands of reads and a merge per feed open; at tens of thousands of reads per second this is too slow and expensive.
2. **Why not fan out everything on write?** A celebrity post would trigger tens of millions of writes, delaying all feeds and wasting work on inactive followers.
3. **What is the celebrity threshold?** A tunable follower count (often around 100K to 1M) above which posts are pulled at read time.
4. **Why store only ids in the feed cache?** Smaller memory, and edits, deletes and count updates affect a single post cache entry rather than millions of feeds.
5. **How do you handle a deleted post?** Mark deleted in the post store and evict the post cache; feed reads filter missing or deleted posts during hydration.
6. **How do you show the author their own post immediately?** Write it to their own feed synchronously (or merge client-side) before asynchronous fan-out to followers.
7. **Why cursor pagination?** New posts arriving at the top shift offsets, causing duplicates and gaps; a `(score, id)` cursor is stable and efficient.
8. **How do you handle unfollow?** Remove the followee from the graph and filter their posts at read time, with optional background cleanup of the feed set.
9. **How do you count likes on a viral post?** Redis counters sharded across several keys, summed on read and flushed to the database asynchronously; the likes table enforces one like per user.
10. **How does ranking change the design?** Feed cache provides candidates; a ranking service scores them at read time; the ranked list is cached briefly so pagination stays consistent.
11. **What if Redis loses a user's feed?** Rebuild from the follow graph and recent posts (pull), then repopulate the cache.
12. **How do you shard the follow graph?** Store edges twice: partitioned by follower (who do I follow) and by followee (who follows me, used by fan-out).
