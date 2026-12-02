# Content Delivery Networks (CDN)

A CDN is a globally distributed network of edge servers that caches and serves content close to users, cutting latency and taking load off your origin. This page covers how CDNs work, pull vs push, cache headers and cache keys, TTLs and purging, versioned asset URLs, dynamic acceleration, origin shield, security, large files and video, the main providers, how this site is served, and estimating savings.

## 1. What a CDN Does

```mermaid
graph LR
    U1["User in Mumbai"] --> E1["Edge PoP Mumbai"]
    U2["User in London"] --> E2["Edge PoP London"]
    U3["User in New York"] --> E3["Edge PoP New York"]
    E1 -->|"miss"| O["Origin: Blob Storage / web app"]
    E2 -->|"miss"| O
    E3 -->|"miss"| O
```

- **Edge PoPs (points of presence)**: data centres in hundreds of cities. DNS or anycast directs each user to a nearby PoP.
- **Latency reduction**: the TCP and TLS handshakes and the content transfer happen over a short distance instead of across continents.
- **Origin offload**: cache hits never reach your servers, so the origin handles a fraction of requests and bandwidth.
- **Resilience**: edges absorb traffic spikes and DDoS; some can serve stale content when the origin is down.
- **Optimised network**: CDNs keep warm, tuned connections from edge to origin over their own backbone.

```text
Why distance matters: user in Mumbai, origin in US East, RTT ~220 ms
New HTTPS connection: TCP handshake (1 RTT) + TLS 1.3 (1 RTT) + request (1 RTT) = 3 RTT
  Without CDN: 3 x 220 ms = 660 ms before the first byte
  With Mumbai edge (RTT ~15 ms) and a cache hit: 3 x 15 ms = 45 ms
  With an edge miss: 45 ms + edge-to-origin fetch over a warm connection (~220 ms) = ~265 ms
```

**What to put on a CDN:** static assets (JS, CSS, fonts, images), downloads, video segments, public API responses that are the same for everyone (product catalogue, hospital list), entire static sites.

## 2. Pull vs Push CDNs

| | Pull (origin pull) | Push |
| --- | --- | --- |
| How content gets to the edge | Edge fetches from origin on the first request (cache miss), then caches it | You upload content to the CDN storage ahead of time |
| Setup | Point the CDN at your origin; set cache headers | Upload pipeline, manage what is stored |
| First request | Slower (miss) | Fast |
| Storage | Only popular content occupies edge space | You pay for and manage everything pushed |
| Freshness | Governed by TTL and purges | Governed by when you push or delete |
| Best for | Websites, APIs, most workloads | Large, rarely changing files (software releases, game patches), predictable big launches |

Most modern CDNs are pull-based, with **prefetch/preload** APIs to warm specific URLs before a launch. A "push" model today is often "upload to object storage (S3/Blob) and put a pull CDN in front".

## 3. Cache-Control Headers and Cache Keys

The origin tells caches what to do using HTTP headers.

| Header / directive | Meaning |
| --- | --- |
| `Cache-Control: public, max-age=31536000, immutable` | Any cache may store it for a year and never revalidate (fingerprinted assets) |
| `Cache-Control: public, max-age=60, s-maxage=300` | Browsers cache 60 s; shared caches (CDN) cache 300 s |
| `Cache-Control: no-cache` | May store, but must revalidate with the origin before every use |
| `Cache-Control: no-store` | Must not store at all (sensitive responses) |
| `Cache-Control: private` | Only the browser may cache; CDNs must not (per-user content) |
| `stale-while-revalidate=30` | Serve a stale copy for up to 30 s while fetching a fresh one in the background |
| `stale-if-error=86400` | Serve stale for up to a day if the origin errors |
| `ETag` / `Last-Modified` | Validators for conditional requests (`If-None-Match` → `304 Not Modified`) |
| `Vary: Accept-Encoding` | Store separate copies per encoding (gzip, br) |
| `Surrogate-Control` / `CDN-Cache-Control` | CDN-only directives some providers honour, separate from browser caching |

```http
GET /assets/app.3f9a1c.js HTTP/1.1
Host: www.example.com

HTTP/1.1 200 OK
Content-Type: application/javascript
Content-Encoding: br
Cache-Control: public, max-age=31536000, immutable
ETag: "3f9a1c"
Age: 5321
X-Cache: TCP_HIT
```

`Age` shows how long the object has been in a shared cache; headers such as `X-Cache` or `CF-Cache-Status` (provider-specific) show hit or miss.

**Cache key**: what the CDN uses to decide if two requests are "the same object". By default: scheme + host + path (+ query string, depending on settings).

- **Query strings**: ignore them, include all, or include an allow-list. Including tracking parameters (`?utm_source=...`) fragments the cache and lowers the hit ratio.
- **Headers in the key** (via `Vary` or CDN rules): `Accept-Encoding` is fine; `Vary: User-Agent` or `Vary: Cookie` effectively disables caching.
- **Never cache authenticated or per-user responses publicly.** If the CDN ignores the `Authorization` header in the key, user A's data can be served to user B. Mark such responses `private` or `no-store`.

## 4. TTLs, Invalidation and Purging

| Content | Suggested TTL | Reason |
| --- | --- | --- |
| Fingerprinted assets (`app.3f9a1c.js`) | 1 year, `immutable` | URL changes when content changes |
| Images with stable URLs | Hours to days | Rarely change; purge on update |
| HTML pages | Short (0-5 min) or `no-cache` with ETag | Must pick up new asset references quickly |
| Public API (catalogue, reference data) | 30 s to 5 min with `stale-while-revalidate` | Freshness vs offload |
| Per-user API responses | Not cached at the CDN | Privacy |

**Purge / invalidation**: you can tell the CDN to drop objects by path, wildcard or tag (surrogate keys / cache tags on some providers). Purges take seconds to minutes to propagate across all PoPs, can be rate-limited or billed per path on some providers, and cause a burst of origin traffic afterwards. Rely on purges for emergencies and content edits, not as the primary deployment mechanism.

## 5. Versioned Asset URLs (Cache Busting)

Put a content hash in the file name (or path) so every change produces a **new URL**:

```text
Build 1:  /assets/app.3f9a1c.js   referenced by index.html
Build 2:  /assets/app.81d07e.js   referenced by the new index.html

- Old and new files can be cached for a year: they never change
- Deploy = upload new assets first, then publish the new HTML (short TTL)
- No purge needed; users on the old HTML still get the old, consistent assets
```

Bundlers (Vite, webpack, ASP.NET Core `asp-append-version="true"` which appends `?v=<hash>`) do this automatically. Prefer the hash in the file name over a query string, since some caches handle query strings differently.

**Deployment order matters**: upload hashed assets first, then switch the HTML. The reverse briefly serves HTML that points at files that do not exist yet.

## 6. Dynamic Content Acceleration

CDNs also help responses that cannot be cached:

- **TLS termination at the edge**: the expensive handshake happens near the user.
- **Persistent, warm connections** from edge to origin (no new handshake per user).
- **Optimised routing** over the provider's backbone instead of the public internet.
- **Protocol upgrades**: HTTP/2 and HTTP/3 (QUIC) to the user even if the origin speaks HTTP/1.1.
- **Edge compute**: run small functions at the edge (Cloudflare Workers, CloudFront Functions / Lambda@Edge, Vercel Edge Functions) for redirects, A/B routing, auth token checks, header manipulation, personalisation.
- **Micro-caching**: cache dynamic but popular responses for 1-10 seconds; under heavy load this collapses thousands of identical requests per second into one origin request per PoP every few seconds.

Azure Front Door is designed for both: it combines CDN caching with global L7 load balancing for APIs (see Load Balancers).

## 7. Origin Shield (Tiered Caching)

Without a shield, every PoP that misses goes to the origin. With 200 PoPs, a newly published object can trigger up to 200 origin fetches.

```mermaid
graph LR
    E1["Edge PoP 1"] --> S["Origin shield: regional mid-tier cache"]
    E2["Edge PoP 2"] --> S
    E3["Edge PoP 3"] --> S
    S -->|"one fetch per object"| O["Origin"]
```

- An **origin shield** (mid-tier cache) is a designated cache layer between the edges and the origin. Edge misses go to the shield; only shield misses go to the origin.
- Raises the overall hit ratio, reduces origin bandwidth and protects a small origin during launches or after purges.
- Costs a little extra latency on misses and may cost extra per request. Choose a shield region close to the origin.

## 8. Security at the Edge

| Feature | What it protects against |
| --- | --- |
| **DDoS protection** | Volumetric (L3/L4) floods absorbed by the CDN's capacity; L7 floods handled with rate limiting and bot rules |
| **WAF** (web application firewall) | OWASP top 10 attacks (SQL injection, XSS), managed rule sets, geo-blocking, custom rules |
| **Rate limiting and bot management** | Credential stuffing, scraping, API abuse (see Rate Limiting & Throttling) |
| **TLS everywhere** | Managed certificates at the edge, HTTPS redirect, HSTS, modern TLS versions |
| **Signed URLs / signed cookies / tokens** | Time-limited access to private content (paid videos, user documents): the URL carries an expiry and a signature the edge verifies |
| **Origin lock-down** | Origin only accepts traffic from the CDN (Private Link, IP allow-lists, a secret header), so attackers cannot bypass the WAF |

```text
Signed URL example (generic shape)
https://cdn.example.com/claims/doc-55.pdf?expires=1764700000&sig=Hk3...9Q

Edge checks: now < expires, and sig == HMAC(secret, path + expires)
Azure Blob equivalent: a SAS token on the Blob URL (short expiry, read-only)
```

For sensitive documents (medical reports in a claims platform), prefer short-lived SAS/signed URLs generated per request after an authorisation check, `Cache-Control: private, no-store`, and no shared-cache storage at all. See Security in System Design.

## 9. Video and Large Files

- **Adaptive bitrate streaming** (HLS, DASH): video is split into small segments (2-10 s) at several bitrates. Each segment is a small, cacheable file, so CDNs serve video like any static asset. The player switches bitrate based on bandwidth (see Design a Video Streaming Platform).
- **Byte-range requests**: `Range: bytes=0-1048575` lets clients resume downloads and seek; the CDN must support range caching (some fetch the whole object, some cache in chunks).
- **Large downloads**: use the CDN's large-file optimisation, origin shield, and object storage as the origin.
- **Popular-live events**: request collapsing at the edge (one origin fetch for many simultaneous requests for the same new segment).

## 10. Providers

Feature sets and pricing change often; check current docs.

| Provider | Notes |
| --- | --- |
| **Azure Front Door** (Standard/Premium) | Microsoft's main edge offering: global anycast, CDN caching, L7 global load balancing, WAF, rules engine, Private Link origins (Premium). Azure CDN (classic) SKUs are being retired in favour of Front Door, so check current guidance |
| **Amazon CloudFront** | Deep AWS integration (S3, ALB, Lambda@Edge, CloudFront Functions), origin shield, signed URLs/cookies, AWS WAF and Shield |
| **Cloudflare** | Very large anycast network, generous free tier, strong DDoS/WAF, Workers edge compute, R2 storage, tiered caching |
| **Akamai, Fastly, Google Cloud CDN** | Akamai: oldest and largest enterprise CDN; Fastly: fast purges (around a second, check current docs) and VCL/compute at edge; Google Cloud CDN: integrated with Google's load balancer |
| **Vercel / Netlify** | Platforms for front-end apps that deploy static output to their own edge network automatically |

## 11. How This Site Is Served

This notes site is built by a script into static HTML, CSS and JS and deployed to Vercel, which serves it from its edge network:

1. A push to the Git repository triggers a build; the output is uploaded as an **immutable deployment** with its own URL.
2. Static files are cached at Vercel's edge locations; hashed assets get long cache lifetimes.
3. When a new deployment is promoted, the production domain points at it and Vercel handles invalidating its edge cache for that domain, so there is no manual purge step.
4. A reader in India and a reader in the US are both served from a nearby edge, and the "origin" is just stored build output, so there are no servers to scale.

This is the ideal CDN workload: fully static, identical for every visitor, versioned on every deploy. Exact caching behaviour depends on Vercel's current platform defaults.

## 12. Estimating Savings

```text
Site traffic
  Page views per day:                  1,000,000
  Bytes per page view (HTML + assets): 1.5 MB
  Daily transfer:  1,000,000 x 1.5 MB = 1,500,000 MB = 1.5 TB/day
  Monthly:         1.5 TB x 30 = 45 TB = 45,000 GB

CDN hit ratio 95%
  Served from edge:   45,000 x 0.95 = 42,750 GB
  Fetched from origin: 45,000 x 0.05 =  2,250 GB   (20x less origin bandwidth)

Request load at origin
  Requests per page view: 40 (HTML, JS, CSS, images, fonts)
  Total: 1,000,000 x 40 = 40,000,000 requests/day
  Average: 40,000,000 / 86,400 = ~463 rps; peak at 3x = ~1,390 rps
  Origin at 5% misses: ~23 rps average, ~70 rps at peak

Illustrative egress cost (made-up round numbers, check current pricing)
  Origin egress without CDN: 45,000 GB x $0.08 = $3,600 / month
  With CDN: origin 2,250 GB x $0.08 = $180 + CDN delivery 45,000 GB x $0.06 = $2,700
          = $2,880 / month
```

The money saved on bandwidth may be modest (CDN delivery is not free; egress from cloud storage to the CDN is often discounted or free with some providers), but the big wins are **latency** (hundreds of milliseconds per page for distant users), **origin capacity** (~70 rps instead of ~1,390 rps at peak, so far fewer servers), and **resilience** to spikes and attacks.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A CDN caches content at edge PoPs near users, cutting round-trip latency and offloading the origin.
- Pull CDNs fetch on first request and are the default; push suits large, predictable files.
- `Cache-Control` drives caching: `public/private`, `max-age`, `s-maxage`, `no-cache`, `no-store`, `immutable`, `stale-while-revalidate`.
- The cache key decides what counts as the same object; keep it tight (drop tracking query strings, avoid `Vary: Cookie`).
- Fingerprinted asset URLs with one-year TTLs avoid purges; keep HTML short-lived.
- CDNs accelerate dynamic content too: edge TLS, warm origin connections, HTTP/3, micro-caching, edge functions.
- An origin shield reduces origin fetches from many PoPs to one per object.
- Edge security: DDoS, WAF, rate limiting, signed URLs, and locking the origin to accept only CDN traffic.
- Never cache per-user or sensitive responses in a shared CDN cache.

**Cheat sheet**

```text
Edge PoP near user -> fewer ms per RTT; HTTPS setup ~3 RTT
Pull (default) vs push (pre-upload large files)

Headers
  hashed assets   public, max-age=31536000, immutable
  HTML            no-cache + ETag   or  max-age=60
  public API      public, s-maxage=60, stale-while-revalidate=30
  per-user        private, no-store
Cache key: scheme + host + path (+ allowed query params); careful with Vary

Invalidation: versioned URLs > TTL > purge (slow, bursty)
Deploy order: assets first, then HTML
Origin shield: edges -> shield -> origin (one fetch per object)
Security: DDoS, WAF, rate limit, signed URLs/SAS, origin lock-down
Video: HLS/DASH segments are just cacheable files; range requests
Savings: origin traffic x (1 - hit ratio); latency and capacity matter more than $
```

**Checklist**

- [ ] Explain how a CDN reduces latency using round trips
- [ ] Compare pull and push CDNs
- [ ] Write correct `Cache-Control` headers for assets, HTML, public APIs and per-user data
- [ ] Explain what a cache key is and how query strings and `Vary` affect it
- [ ] Describe versioned asset URLs and the safe deployment order
- [ ] Explain origin shield and when to enable it
- [ ] List the edge security features and how signed URLs work
- [ ] Estimate origin bandwidth and request savings for a given hit ratio

**Interview questions (short answers)**

1. **What is a CDN?** A network of edge servers that cache and serve content close to users to reduce latency and origin load.
2. **Pull vs push CDN?** Pull fetches from the origin on the first miss and caches; push requires uploading content to the CDN in advance.
3. **`no-cache` vs `no-store`?** `no-cache` allows storing but requires revalidation before use; `no-store` forbids storing at all.
4. **What is `s-maxage`?** A max-age that applies only to shared caches such as CDNs, overriding `max-age` for them.
5. **How do you deploy new JS without purging the CDN?** Fingerprint file names with a content hash, cache them for a year, and serve HTML with a short TTL that references the new names.
6. **What is a cache key and why does it matter?** The request attributes that identify a cached object; including unnecessary parts like tracking parameters or cookies destroys the hit ratio, and excluding auth can leak data.
7. **How does a CDN help uncacheable APIs?** Edge TLS termination, warm and optimised connections to the origin, HTTP/2 and HTTP/3, and routing over the provider's backbone.
8. **What is an origin shield?** A mid-tier cache between edges and origin so each object is fetched from the origin once rather than once per PoP.
9. **How do you serve private files through a CDN?** Use short-lived signed URLs or tokens (SAS on Azure Blob) issued after an authorisation check, and avoid shared caching for sensitive data.
10. **What is `stale-while-revalidate`?** It lets a cache serve a stale copy for a short time while it fetches a fresh copy in the background, hiding origin latency.
11. **Why is purging not a deployment strategy?** Purges propagate slowly across PoPs, may be rate-limited, and create a burst of origin traffic.
12. **How is video delivered by CDNs?** As small HLS/DASH segments at several bitrates, each cached like a static file, with the player adapting bitrate.
13. **How do you stop attackers bypassing the CDN's WAF?** Lock the origin to accept traffic only from the CDN via Private Link, IP allow-lists or a secret header.
14. **Front Door vs CloudFront vs Cloudflare?** All are global edge networks with caching, WAF and DDoS protection; Front Door adds Azure-native global L7 load balancing, CloudFront integrates tightly with AWS, Cloudflare has a large anycast network and Workers edge compute.
15. **With a 95% hit ratio, how much origin traffic remains?** 5%, i.e. 20 times less than without the CDN.
