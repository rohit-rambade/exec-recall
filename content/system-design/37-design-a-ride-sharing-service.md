# Design a Ride-Sharing Service

An Uber or Ola style service: riders request a ride, the system finds a nearby driver, both watch each other move on a map, and the trip ends with a fare and a payment. The hard parts are ingesting a flood of location updates, searching for nearby drivers, matching without double booking, and modelling the trip lifecycle.

## 1. Requirements

**Functional requirements**

- Drivers go online/offline and send their location every few seconds.
- Riders see nearby cars, get a fare estimate and ETA, and request a ride.
- The system matches the request to a suitable nearby driver, who accepts or declines.
- Live tracking of the driver for the rider (and vice versa) until drop-off.
- Trip lifecycle: requested, matched, driver arriving, in progress, completed, cancelled.
- Fare calculation with surge pricing, payment after the trip, receipts, ratings.

**Non-functional requirements**

| Requirement | Target |
| --- | --- |
| Matching latency | Driver found within a few seconds |
| Location freshness | Positions no more than a few seconds old |
| Correctness | A driver is never assigned to two trips at once; a rider is never charged twice |
| Availability | Very high; a region's outage should not stop rides elsewhere |
| Scale | ~1 M concurrently online drivers, tens of millions of trips per day |
| Consistency | Strong for assignment and payments; eventual for map views and analytics |

**Clarifying questions**

- Ride types (economy, premium, pool/shared)? Assume single-rider trips; mention pooling as an extension.
- Global or one country? Assume multi-city, with each city mostly independent (a natural shard).
- Do we build maps/routing ourselves? No: use a routing engine (OSRM, Valhalla, or a maps provider API).
- Payments in-house? No: through a payment service provider.

## 2. Capacity Estimation

```text
Location updates
  Online drivers (peak)         1 M
  Update interval               every 4 s
  Writes per second             1 M / 4 = 250,000 updates/s
  Payload                       ~100 bytes (driver id, lat, lng, heading, speed, timestamp, status)
  Ingress bandwidth             250 K x 100 B = 25 MB/s  (~200 Mbps)

Latest-position store
  1 M drivers x ~100 B          = 100 MB  -> fits in memory (Redis) many times over

Location history (for trip replay, disputes, ETA models)
  Points per day                250 K/s x 86,400 s = 21.6 B points/day   (upper bound, all drivers online all day)
  Storage per day               21.6 B x 100 B = 2.16 TB/day
  Per year                      2.16 TB x 365 ~ 788 TB  -> compress, downsample, tier to cold storage

Trips
  Trips per day                 10 M
  Average                       10 M / 86,400 ~ 116 trips/s
  Peak (3x)                     ~350 trip requests/s
  Average trip                  20 min
  Concurrent trips (avg)        10 M x 20 min / 1,440 min ~ 138,900

Live connections
  1 M drivers + riders on trips/searching (~0.5 M) ~ 1.5 M WebSocket connections
  At ~50 K connections per gateway server -> 1.5 M / 50 K = 30 servers (plus headroom)

Nearby-driver searches
  Riders opening the app and polling for nearby cars: assume 100 K/s at peak
```

Conclusions: location ingestion is a **write-heavy, in-memory** problem (250 K/s of tiny updates, but only 100 MB of current state). Trips are a **modest transactional** load (hundreds per second) that must be **strongly consistent**.

## 3. API Design

**Driver app**

```http
POST /api/v1/drivers/me/status
{ "status": "online", "vehicleType": "economy" }
```

Location updates go over a persistent WebSocket (or MQTT / gRPC stream), not HTTP requests:

```json
{ "type": "loc", "lat": 18.5204, "lng": 73.8567, "heading": 92, "speed": 8.4, "ts": 1764660000123, "seq": 5521 }
```

```http
POST /api/v1/offers/of_991/accept
Idempotency-Key: 4b2e...
200 OK  { "tripId": "t_7781", "status": "driver_assigned" }
409 Conflict  { "error": "offer_expired" }
```

**Rider app**

```http
POST /api/v1/fare-estimates
{ "pickup": { "lat": 18.5204, "lng": 73.8567 }, "drop": { "lat": 18.5679, "lng": 73.9143 }, "vehicleType": "economy" }

200 OK
{ "estimateId": "fe_31", "fare": { "min": 210, "max": 245, "currency": "INR" },
  "surgeMultiplier": 1.2, "etaPickupSec": 240, "expiresAt": "2026-12-02T10:05:00Z" }
```

```http
POST /api/v1/trips
Idempotency-Key: 9c0a...
{ "estimateId": "fe_31", "paymentMethodId": "pm_12" }

202 Accepted  { "tripId": "t_7781", "status": "requested" }

GET  /api/v1/trips/t_7781                 -> current state, driver, vehicle, ETA
POST /api/v1/trips/t_7781/cancel
GET  /api/v1/drivers/nearby?lat=18.52&lng=73.85&type=economy   -> anonymised car positions
```

## 4. Data Model

| Data | Store | Shape |
| --- | --- | --- |
| Current driver location + status | Redis (geo index) or in-memory location service | `driver_id -> (lat, lng, status, ts)`; cell -> set of drivers |
| Trips | Relational (PostgreSQL, Azure SQL) sharded by city | Strongly consistent state machine |
| Location history | Kafka -> time-series / wide-column store (Cassandra) or data lake | Partition by `(driver_id, day)` |
| Users, drivers, vehicles | Relational | Profiles, documents, ratings |
| Payments, ledger | Relational, separate service | Double-entry (see Design an E-commerce Checkout & Payment System) |
| Pricing / surge | In-memory per cell, recomputed every minute | `cell_id -> multiplier` |

```sql
CREATE TABLE trips (
    trip_id          BIGINT PRIMARY KEY,           -- Snowflake-style id
    city_id          INT NOT NULL,
    rider_id         BIGINT NOT NULL,
    driver_id        BIGINT NULL,
    status           VARCHAR(20) NOT NULL,
    pickup_lat       DECIMAL(9,6) NOT NULL,
    pickup_lng       DECIMAL(9,6) NOT NULL,
    drop_lat         DECIMAL(9,6) NOT NULL,
    drop_lng         DECIMAL(9,6) NOT NULL,
    surge_multiplier DECIMAL(4,2) NOT NULL,
    fare_estimate    DECIMAL(10,2) NOT NULL,
    fare_final       DECIMAL(10,2) NULL,
    version          INT NOT NULL,                 -- optimistic concurrency
    requested_at     DATETIME2 NOT NULL,
    completed_at     DATETIME2 NULL
);

CREATE TABLE driver_state (                        -- the assignment lock lives here
    driver_id        BIGINT PRIMARY KEY,
    city_id          INT NOT NULL,
    status           VARCHAR(12) NOT NULL,         -- offline / available / offered / on_trip
    current_trip_id  BIGINT NULL,
    version          INT NOT NULL
);

CREATE TABLE trip_events (                         -- audit trail of every transition
    trip_id          BIGINT NOT NULL,
    seq              INT NOT NULL,
    event            VARCHAR(30) NOT NULL,
    payload          NVARCHAR(MAX),
    created_at       DATETIME2 NOT NULL,
    PRIMARY KEY (trip_id, seq)
);
```

## 5. High-Level Design

```mermaid
graph LR
    DA["Driver app"] -- "WebSocket" --> GW["Connection gateway"]
    RA["Rider app"] -- "WebSocket / HTTPS" --> GW
    GW --> LOC["Location service"]
    LOC --> GEO[("Geo index - Redis / in-memory")]
    LOC --> K["Location stream - Kafka"]
    GW --> TRIP["Trip service"]
    TRIP --> MATCH["Matching / dispatch"]
    MATCH --> GEO
    MATCH --> ETA["ETA and routing"]
    TRIP --> PRICE["Pricing and surge"]
    TRIP --> TDB[("Trips DB - by city")]
    TRIP --> PAY["Payment service"]
    PAY --> PSP["Payment provider"]
    K --> HIST[("Location history")]
    K --> PRICE
    TRIP --> NOTIF["Notifications"]
```

**Walkthrough**

1. **Drivers online:** the driver app keeps a WebSocket to a gateway and sends a location every 4 s. The location service updates the driver's cell in the geo index and publishes to a Kafka topic partitioned by city.
2. **Estimate:** the rider asks for a fare. The pricing service uses route distance/time from the routing engine and the surge multiplier of the pickup cell.
3. **Request:** the trip service creates a trip in `requested` state (idempotency key prevents duplicates on retry) and asks matching for a driver.
4. **Match:** matching queries the geo index for available drivers near the pickup, ranks them by ETA (not straight-line distance), and **offers** the trip to the best one, atomically marking that driver `offered`.
5. **Accept:** the driver accepts within ~10 to 15 s; the trip moves to `driver_assigned`. If they decline or time out, the driver is released and the next candidate is offered.
6. **Tracking:** the gateway forwards the driver's location updates to the rider's connection for that trip.
7. **Complete:** at drop-off the fare is finalised from the actual route, the payment service charges the rider via the PSP, and the driver goes back to `available`.

## 6. Deep Dives

### 6.1 Geospatial indexing: geohash vs quadtree vs H3

A "find drivers within 2 km" query on 1 M moving points cannot scan everything. We divide the map into **cells** and keep a set of drivers per cell; a search reads the pickup's cell plus its neighbours.

```text
Geohash (rectangles, string prefix = containing cell)     H3 (hexagons)

 +------+------+------+                                    __    __
 | tdr1 | tdr4 | tdr5 |   precision 6 ~ 1.2 km x 0.6 km   /  \__/  \
 +------+------+------+   precision 7 ~ 150 m x 150 m     \__/  \__/
 | tdr0 |[tdr2]| tdr3 |   search = own cell + 8 neighbours /  \__/  \
 +------+------+------+                                   \__/  \__/
 | tdqb | tdqc | tdqf |                                   search = k-ring (6 neighbours per ring)
 +------+------+------+                                   all neighbours equidistant
```

```mermaid
graph TD
    R["World"] --> Q1["NW quad"]
    R --> Q2["NE quad"]
    R --> Q3["SW quad"]
    R --> Q4["SE quad - dense city"]
    Q4 --> S1["split again"]
    Q4 --> S2["split again"]
    Q4 --> S3["split again"]
    Q4 --> S4["split again"]
```

*Quadtree: a cell splits into four when it holds more than N drivers, so dense city centres get small cells and empty areas stay large.*

| | Geohash | Quadtree | H3 (Uber's hexagonal grid) |
| --- | --- | --- | --- |
| Cell shape | Rectangles, encoded as base-32 string | Squares of varying size | Hexagons at 16 fixed resolutions |
| Neighbour search | Own cell + 8 neighbours; prefix matching | Tree walk | k-ring: equal-distance neighbours |
| Density adaptive | No (fixed precision) | Yes | No (pick resolution), but cells are uniform |
| Edge problem | Nearby points can have very different prefixes at boundaries | Handled by neighbour walk | Fewer edge artefacts; hexagons have one kind of neighbour |
| Updates | Very cheap: recompute string | Rebalance on split/merge | Very cheap: compute cell id |
| Built into | Redis `GEOADD`/`GEOSEARCH`, Elasticsearch, many DBs | Custom in-memory services | H3 library (many languages); good for surge and analytics cells |

**Practical answer:** keep the latest location in memory, bucketed by cell id (geohash precision ~6 or H3 resolution ~8 to 9; check the H3 docs for exact cell sizes). Redis geo commands are a quick start:

```text
GEOADD drivers:pune:available 73.8567 18.5204 driver:4411
GEOSEARCH drivers:pune:available FROMLONLAT 73.8567 18.5204 BYRADIUS 2 km ASC COUNT 20 WITHDIST
```

At 250 K updates/s, partition the geo index by city (and by cell ranges within big cities) across many Redis shards or a custom in-memory location service.

### 6.2 Location ingestion and live tracking with WebSockets

- Drivers hold a **persistent connection** (WebSocket, MQTT or gRPC stream); HTTP per update would waste handshakes and battery.
- Gateways are stateless apart from connections. A routing table (`driver_id -> gateway`) lives in Redis so other services can push to a driver.
- Each update: drop it if `seq` or `ts` is older than the last stored one (out-of-order packets), update the geo index, publish to Kafka.
- **Rider tracking:** when a trip is assigned, the trip service subscribes the rider's connection to the driver's channel (Redis pub/sub or a Kafka consumer keyed by trip). Updates go every 2 to 4 s; the client animates between points.
- **Mobile reality:** connections drop constantly. Clients reconnect with backoff and resume; the server treats a driver with no update for ~30 s as stale and excludes them from matching.
- Azure option: Azure Web PubSub or Azure SignalR Service manages connections at scale; AWS IoT Core / API Gateway WebSockets are equivalents.

### 6.3 Matching, dispatch and avoiding double booking

**Ranking candidates:** fetch maybe 20 available drivers in the k-ring around pickup, compute **road ETA** for each (routing engine, cached ETA matrices), filter by vehicle type and rating, then pick the best. Large systems batch requests every couple of seconds and solve a small assignment problem per area (globally better than greedy).

**The race:** two riders' requests may pick the same driver at the same moment. A driver must hold **at most one offer or trip**. Make the transition `available -> offered` atomic:

```sql
-- conditional write: only one request can win
UPDATE driver_state
SET status = 'offered', current_trip_id = @tripId, version = version + 1
WHERE driver_id = @driverId AND status = 'available' AND version = @expectedVersion;
-- 1 row  -> this request owns the driver
-- 0 rows -> someone else got them; try the next candidate
```

Equivalent options:

- **Redis lock with TTL:** `SET lock:driver:4411 t_7781 NX PX 15000` (expires if the offer is not answered; see Distributed Coordination for lock caveats and fencing tokens).
- **Single writer per city:** route all dispatch for a city (or cell) to one partition/actor, so assignments are serialised without locks. This is how many real dispatch systems avoid contention.

The accept call is also conditional: `offered (trip t_7781) -> on_trip` succeeds only if the offer is still the current one and not expired. A late accept gets `409 offer_expired`.

```csharp
public async Task<bool> TryOfferAsync(long driverId, long tripId, int expectedVersion, CancellationToken ct)
{
    int rows = await _db.Database.ExecuteSqlInterpolatedAsync($@"
        UPDATE driver_state
        SET status = 'offered', current_trip_id = {tripId}, version = version + 1
        WHERE driver_id = {driverId} AND status = 'available' AND version = {expectedVersion}", ct);
    return rows == 1;   // false -> pick the next driver
}
```

### 6.4 Trip state machine

```mermaid
stateDiagram-v2
    [*] --> Requested
    Requested --> Matching : find drivers
    Matching --> DriverAssigned : driver accepts
    Matching --> Matching : decline or timeout, next driver
    Matching --> NoDriversFound : candidates exhausted
    Matching --> Cancelled : rider cancels
    DriverAssigned --> DriverArrived : at pickup
    DriverAssigned --> Cancelled : rider or driver cancels
    DriverArrived --> InProgress : trip started
    DriverArrived --> Cancelled : no-show fee
    InProgress --> Completed : drop-off
    Completed --> Paid : payment captured
    Completed --> PaymentFailed : charge declined
    PaymentFailed --> Paid : retry or new method
    NoDriversFound --> [*]
    Cancelled --> [*]
    Paid --> [*]
```

Rules:

- Every transition is a **conditional update** on `(trip_id, status, version)`, and each one appends a `trip_events` row (audit trail, dispute handling).
- Transitions publish events (outbox pattern) that drive notifications, driver release, payment and analytics.
- Timeouts (offer expiry, no-show) are timers stored durably (a delayed queue or workflow engine such as Temporal / Durable Functions), not in-process `Task.Delay`.

### 6.5 ETA, surge pricing and payments (high level)

**ETA:** road network as a graph; precomputed contraction hierarchies or similar speed-ups; live traffic from the location stream adjusts edge speeds; ML corrects the routing estimate using historical trips.

**Surge:** every minute, per H3 cell, compare demand (requests, app opens) with supply (available drivers). If demand outstrips supply, raise the multiplier (with caps and smoothing so it does not flicker). The rider sees and accepts the multiplier on the estimate; the estimate is stored with the trip so the price is locked.

**Payments:** authorise (hold) an estimated amount when the trip starts, **capture** the final fare at completion, through a PSP. Use an idempotency key per trip so retries never double charge. Driver payouts are batched later from a ledger. See Design an E-commerce Checkout & Payment System.

## 7. Scaling & Bottlenecks

- **Shard by city / region:** trips, dispatch and the geo index for Pune never need Mumbai's data. Each city is an independent cell, which also limits blast radius.
- **Location write rate:** 250 K/s spread over Redis shards by city and cell; avoid persisting every update synchronously, stream to Kafka and write history in batches.
- **Hot spots:** an airport or stadium after a match; split those cells finer or give them dedicated partitions.
- **Gateway connections:** scale horizontally; use connection-count based load balancing; drain connections gracefully during deploys.
- **Matching contention:** single-writer per area or optimistic conditional writes; batched matching reduces conflicts.
- **Multi-region:** active-active by city; a city's home region owns its writes; failover moves the city.
- **Degradation:** if ETA service is slow, fall back to straight-line distance; if surge service is down, use the last known multiplier or 1.0.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Choose |
| --- | --- | --- | --- |
| Geo index | Geohash (Redis GEO) | H3 / quadtree custom service | Redis GEO to start; H3 for uniform cells and surge analytics |
| Location transport | HTTP polling | WebSocket / MQTT | Persistent connection: cheaper per update, push to riders |
| Assignment safety | Distributed lock (Redis) | Conditional DB write or single writer per city | Conditional write or single writer; locks need fencing |
| Matching | Greedy nearest driver | Batched global assignment | Greedy is simple; batched gives better ETAs overall |
| Distance metric | Straight line | Road ETA | Road ETA; straight line only as a pre-filter |
| Location history | Persist every point | Sample / compress | Keep full points for active trips, downsample idle drivers |
| Trip store | Relational | NoSQL | Relational: transitions need conditional updates and transactions |

## 9. How to Present This in an Interview

| Time | What to do |
| --- | --- |
| 0 to 5 min | Requirements; confirm single-rider trips, multi-city, external maps and PSP |
| 5 to 10 min | Estimation: 250 K location writes/s but only 100 MB of current state; ~116 trips/s average |
| 10 to 14 min | APIs: WebSocket location message, estimate, request trip, accept offer |
| 14 to 22 min | Architecture: gateway, location service + geo index, trip, matching, pricing, payments |
| 22 to 38 min | Deep dives: geohash vs quadtree vs H3, matching with conditional writes, trip state machine |
| 38 to 43 min | Scaling: shard by city, hot cells, multi-region, degradation |
| 43 to 45 min | Trade-offs and extensions: pooling, scheduled rides, driver heat maps |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Current locations are a small, hot, in-memory dataset; history is a large, cold, streamed dataset.
- Use a spatial index (geohash, quadtree or H3) and search the pickup cell plus neighbours.
- Rank by road ETA, not straight-line distance.
- Prevent double booking with an atomic `available -> offered` transition (conditional write, lock with TTL, or single writer per city).
- Model trips as an explicit state machine with conditional transitions and an event history.
- Use persistent connections (WebSockets) for driver updates and rider tracking.
- Shard everything by city; it is the natural isolation boundary.

**Cheat sheet**

```text
Location writes : drivers / interval   (1 M / 4 s = 250 K/s, ~25 MB/s)
Current state   : 1 M x 100 B = 100 MB in Redis/in-memory
Geo index       : geohash (prefix, 8 neighbours) | quadtree (adaptive) | H3 (hex k-ring)
Nearby search   : cell + neighbours -> filter available -> rank by road ETA
Assignment      : UPDATE ... WHERE status='available' AND version=@v  (1 row = you won)
Offer           : 10-15 s TTL; timeout -> release -> next candidate
Trip states     : Requested -> Matching -> DriverAssigned -> DriverArrived -> InProgress -> Completed -> Paid
Tracking        : WebSocket; gateway routing table in Redis; client animates between points
Surge           : per H3 cell per minute, demand vs supply, capped and smoothed, locked at request
Payments        : authorise at start, capture at end, idempotency key per trip
Shard key       : city
```

**Checklist**

- [ ] I can compute location writes per second and the size of current state.
- [ ] I can compare geohash, quadtree and H3 and draw how a neighbour search works.
- [ ] I can explain why ranking uses road ETA.
- [ ] I can show a conditional write that prevents double booking.
- [ ] I can draw the trip state machine with cancellation and payment failure paths.
- [ ] I can explain WebSocket gateways and how a rider gets the driver's updates.
- [ ] I can describe surge pricing and payment authorisation/capture at a high level.
- [ ] I can explain why the city is the shard key.

**Interview questions (short answers)**

1. **Why not store every location update in SQL?** 250 K writes/s of short-lived data; keep the latest in memory and stream history to cheap storage.
2. **Geohash edge problem?** Two close points either side of a cell boundary have different prefixes; always search neighbouring cells too.
3. **Why does Uber use hexagons (H3)?** Every neighbour is the same distance away, cells are uniform, and they are great for aggregating supply and demand.
4. **How do you find the nearest driver?** Look up available drivers in the pickup cell and neighbours, expand rings until enough candidates, rank by ETA.
5. **How do you prevent two riders getting the same driver?** Atomic conditional transition of driver state, or a single dispatcher per area.
6. **What if the driver never answers the offer?** The offer has a TTL; a durable timer releases the driver and offers the next candidate.
7. **What if the driver's app disconnects mid-trip?** The trip continues server-side; the app reconnects and resumes; the route is reconstructed from buffered points sent on reconnect.
8. **How does the rider see the car move?** Driver updates are pushed through the gateway to the rider's WebSocket; the client interpolates.
9. **How is surge computed?** Per cell per minute from demand vs supply, smoothed and capped, shown to and accepted by the rider.
10. **How do you avoid charging twice?** Idempotency key per trip on capture, plus a payment state on the trip that only moves forward.
11. **How do you scale across cities?** Shard by city; each city's dispatch and geo index are independent, limiting blast radius.
12. **Strong or eventual consistency?** Strong for assignment, trip state and payments; eventual for nearby-car maps, ETAs and analytics.
13. **How would you add ride pooling?** Matching considers drivers already on a trip whose route detour stays under a limit; the state machine tracks multiple riders.
