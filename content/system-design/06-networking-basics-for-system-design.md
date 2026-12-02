# Networking Basics for System Design

Every distributed design rests on the network, and most latency, failure and scaling surprises come from it. This page covers what happens when you type a URL, DNS, TCP vs UDP, HTTP/1.1 vs HTTP/2 vs HTTP/3, TLS, keep-alive and connection pooling, WebSockets vs SSE vs long polling, forward and reverse proxies, IP/ports/NAT, bandwidth vs latency, and network partitions.

## 1. What Happens When You Type a URL

Typing `https://claims.example.com/api/claims/1007` triggers this chain:

```mermaid
sequenceDiagram
    participant B as Browser
    participant R as DNS resolver
    participant A as Authoritative DNS
    participant E as Edge / load balancer
    participant S as App server
    B->>R: Resolve claims.example.com
    R->>A: Query (if not cached)
    A-->>R: A record 203.0.113.10, TTL 300
    R-->>B: 203.0.113.10
    B->>E: TCP SYN
    E-->>B: SYN-ACK
    B->>E: ACK
    B->>E: TLS ClientHello
    E-->>B: ServerHello, certificate, key share
    B->>E: Finished, then HTTP GET /api/claims/1007
    E->>S: Forward request (new or pooled connection)
    S-->>E: 200 OK JSON
    E-->>B: 200 OK JSON
```

**Step by step**

1. **URL parsing**: scheme `https` (default port 443), host, path.
2. **DNS lookup**: browser cache → OS cache → configured recursive resolver (ISP, 1.1.1.1, 8.8.8.8, corporate DNS) → if not cached, root → TLD (`.com`) → authoritative nameserver for `example.com`.
3. **TCP connection**: three-way handshake (SYN, SYN-ACK, ACK): 1 round trip.
4. **TLS handshake**: TLS 1.3 takes 1 round trip (0-RTT on resumption, with replay caveats); TLS 1.2 takes 2.
5. **HTTP request/response**: 1 round trip plus server processing time.
6. **Behind the edge**: CDN or load balancer terminates TLS, routes to an app server, which may call caches, databases and other services.
7. **Rendering**: browser parses HTML, fetches CSS/JS/images (often from a CDN), runs scripts.

```text
Cost of a fresh HTTPS request on HTTP/1.1 or HTTP/2 over TCP with TLS 1.3, 100 ms RTT:
  DNS (uncached)   ~ 1 RTT or more   ~ 100 ms (often much less if the resolver is close/cached)
  TCP handshake    1 RTT             = 100 ms
  TLS 1.3          1 RTT             = 100 ms
  HTTP request     1 RTT             = 100 ms  + server time
  Total            ~ 300-400 ms before the first byte of the response
With a reused connection: 1 RTT (100 ms) + server time.
```

This is why connection reuse, CDNs (shorter RTT to the edge) and HTTP/3 (fewer handshake round trips) matter so much.

## 2. DNS

DNS maps names to IP addresses (and other records). It is a hierarchical, heavily cached, distributed database.

### 2.1 Record types

| Record | Purpose | Example |
| --- | --- | --- |
| A | Name → IPv4 address | `api.example.com → 203.0.113.10` |
| AAAA | Name → IPv6 address | `api.example.com → 2001:db8::10` |
| CNAME | Alias to another name | `www.example.com → example.azurefd.net` |
| ALIAS / ANAME / alias record | CNAME-like at the zone apex (provider feature) | `example.com → Front Door endpoint` |
| MX | Mail servers for the domain | `example.com → mail.example.com (priority 10)` |
| TXT | Arbitrary text: domain verification, SPF, DKIM, DMARC | `v=spf1 include:...` |
| NS | Authoritative nameservers for the zone | `ns1-01.azure-dns.com` |
| SOA | Zone metadata (serial, refresh, negative-cache TTL) | |
| SRV | Service location (host + port) | `_sip._tcp.example.com` |
| CAA | Which CAs may issue certificates | `0 issue "digicert.com"` |
| PTR | Reverse lookup: IP → name | |

### 2.2 TTL

Each record has a TTL (seconds) telling resolvers how long to cache it.

| TTL | Pros | Cons |
| --- | --- | --- |
| Short (30–60 s) | Fast failover and migrations | More DNS queries, slightly more latency |
| Long (hours) | Fewer queries, resilient to DNS outages | Changes propagate slowly; clients keep hitting old IPs |

Before a planned migration, lower the TTL a day ahead, switch, then raise it again. Some clients and resolvers ignore TTLs or cache longer, so never rely on DNS alone for instant failover.

### 2.3 DNS-based traffic management

- **Round-robin DNS**: multiple A records; crude load distribution, no health awareness by itself.
- **GeoDNS / latency-based routing**: return the IP of the nearest or fastest region.
- **Weighted routing**: send 10% to the new version or region.
- **Failover routing**: health-checked primary, secondary on failure.

| Service | Type | Notes |
| --- | --- | --- |
| Azure DNS | Authoritative DNS hosting | Alias records for apex domains, private DNS zones for VNets |
| Azure Traffic Manager | DNS-based global routing (priority, weighted, performance, geographic) | Client connects directly to the chosen endpoint; failover speed bounded by TTL |
| Azure Front Door | Anycast global layer-7 entry point + CDN + WAF | Not DNS-based routing; fast failover because clients always connect to the edge |
| AWS Route 53 | Authoritative DNS with routing policies and health checks | |
| Cloudflare DNS | Authoritative DNS, often combined with its proxy/CDN | |

**Anycast**: the same IP address is announced from many locations; network routing delivers packets to the nearest one. Used by CDNs, Front Door, public DNS resolvers.

## 3. TCP vs UDP

| Aspect | TCP | UDP |
| --- | --- | --- |
| Connection | Connection-oriented (handshake) | Connectionless |
| Reliability | Guaranteed delivery, retransmission | Best effort; packets may be lost |
| Ordering | In-order byte stream | No ordering |
| Flow / congestion control | Yes | No (application must handle) |
| Header overhead | 20+ bytes | 8 bytes |
| Head-of-line blocking | Yes: a lost packet stalls everything behind it | No |
| Latency | Higher (handshake, retransmits) | Lower |
| Used by | HTTP/1.1, HTTP/2, databases, SSH, most APIs | DNS, video/voice calls, online games, QUIC (HTTP/3), metrics (StatsD) |

**When UDP makes sense:** real-time media where late data is useless (a video frame from 300 ms ago), high-volume telemetry where losing a few points is fine, and protocols like QUIC that build their own reliability on top of UDP for speed and flexibility.

**TCP details worth knowing**

- **Slow start**: new connections start with a small congestion window and ramp up; short-lived connections never reach full speed. Another reason to reuse connections.
- **TIME_WAIT**: the side that closes keeps the socket for a while; opening and closing many connections can exhaust ephemeral ports (classic `new HttpClient()` per request problem in .NET).
- **Nagle's algorithm / delayed ACK**: can add latency for small writes; often disabled (`TCP_NODELAY`) for request/response protocols.

## 4. HTTP/1.1 vs HTTP/2 vs HTTP/3

| Feature | HTTP/1.1 | HTTP/2 | HTTP/3 |
| --- | --- | --- | --- |
| Transport | TCP | TCP | QUIC over UDP |
| Format | Text | Binary frames | Binary frames |
| Multiplexing | No: one request at a time per connection (pipelining unused in practice) | Yes: many streams on one connection | Yes: independent streams |
| Head-of-line blocking | At HTTP level (per connection) | Removed at HTTP level, still at TCP level (one lost packet stalls all streams) | Removed: loss on one stream doesn't block others |
| Browser connections per origin | ~6 parallel connections | 1 connection usually enough | 1 connection |
| Header compression | None | HPACK | QPACK |
| Server push | No | Specified but deprecated/removed by major browsers | Not used in practice |
| Handshake cost (new connection) | TCP + TLS (2–3 RTT with TLS 1.2, 2 with TLS 1.3) | Same as 1.1 | 1 RTT (TLS 1.3 built in); 0-RTT on resumption |
| Connection migration | No | No | Yes: connection survives network change (Wi-Fi → mobile) via connection IDs |
| Encryption | Optional | Effectively required by browsers | Always (TLS 1.3 built in) |
| Typical use | Legacy, simple clients, internal tools | Default for modern web and APIs; gRPC requires HTTP/2 | Mobile and high-latency/lossy networks; supported by major CDNs and browsers |

**System design implications**

- HTTP/2 makes domain sharding and sprite-sheet tricks unnecessary; one connection carries everything.
- gRPC runs over HTTP/2 and is a strong choice for internal service-to-service calls (binary Protobuf, streaming, strong contracts).
- HTTP/3 helps most on lossy or mobile networks; it is usually enabled at the CDN/edge (Front Door, Cloudflare, CloudFront) rather than on your origin.
- Kestrel supports HTTP/1.1, HTTP/2 and HTTP/3 (HTTP/3 depends on OS support for QUIC; check current docs).

## 5. TLS: Handshake and Termination

TLS provides encryption, integrity and server authentication (and optionally client authentication with mTLS).

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: ClientHello: TLS versions, cipher suites, key share
    S-->>C: ServerHello: chosen cipher, key share, certificate, Finished
    Note over C: Verify certificate chain and hostname, derive keys
    C->>S: Finished + first encrypted HTTP request
    S-->>C: Encrypted HTTP response
```

TLS 1.3: 1 round trip for a new session; resumption can send data in the first flight (0-RTT), but 0-RTT data can be replayed, so only use it for idempotent requests. TLS 1.2 needs 2 round trips. Disable TLS 1.0/1.1.

### TLS termination options

```mermaid
graph LR
    C["Client"] -->|HTTPS| E["Edge: Front Door / CDN"]
    E -->|HTTPS re-encrypted| G["Application Gateway"]
    G -->|HTTPS or HTTP inside VNet| A["App instances"]
```

| Option | Where TLS ends | Pros | Cons |
| --- | --- | --- | --- |
| Termination at LB/edge | LB decrypts, forwards plain HTTP | Offloads CPU, central cert management, L7 routing and WAF can inspect traffic | Traffic inside the network is unencrypted |
| Re-encryption (TLS bridging) | LB decrypts, inspects, re-encrypts to backend | L7 features + encryption in transit everywhere | More CPU, backend certs to manage |
| Passthrough (L4) | Backend terminates | End-to-end encryption, LB never sees plaintext | No L7 routing, WAF or header inspection at LB |
| mTLS between services | Both sides present certificates | Strong service identity (zero trust); service meshes automate it | Cert rotation and tooling complexity |

For regulated data (health records, payments), prefer encryption in transit end to end: terminate at the edge for WAF/routing, re-encrypt to the backend. Store certificates in Key Vault (or a certificate manager) and automate rotation.

## 6. Keep-Alive and Connection Pooling

Opening a connection costs at least 1 RTT for TCP plus 1–2 for TLS, plus TCP slow start. Reusing connections removes that cost from every request after the first.

- **HTTP keep-alive** (persistent connections): default in HTTP/1.1; HTTP/2 and HTTP/3 use one long-lived multiplexed connection.
- **Connection pooling**: clients keep a pool of open connections to each destination and reuse them.

| Pool | .NET example | Key setting |
| --- | --- | --- |
| Outbound HTTP | `IHttpClientFactory` / `SocketsHttpHandler` | `PooledConnectionLifetime` (e.g. 2–5 min) so DNS changes are picked up |
| SQL Server | ADO.NET / `SqlClient` pooling (on by default) | `Max Pool Size` (default 100 per connection string per process) |
| PostgreSQL | Npgsql pooling; PgBouncer server-side | Pool size vs `max_connections` |
| Redis | One shared `ConnectionMultiplexer` per app | Never create per request |
| Service Bus / Event Hubs | Reuse client and sender objects | Clients are designed to be long-lived singletons |

```csharp
// Good: shared, pooled, DNS-aware outbound HTTP
builder.Services.AddHttpClient("hospitals", c => c.BaseAddress = new Uri("https://hospitals.example.com"))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),   // recycle to respect DNS changes
        MaxConnectionsPerServer = 100
    });

// Bad: new HttpClient per request -> new TCP + TLS each time, sockets pile up in TIME_WAIT
```

**Capacity check:** `instances x pool size per instance` must stay below the server's connection limit. 40 API pods x 100 SQL connections = 4,000 potential connections. Use smaller pools, a connection proxy (PgBouncer), or fewer, larger instances.

**Idle timeouts:** load balancers and NAT gateways drop idle connections (often after a few minutes). Configure client keep-alive pings or a pool idle timeout shorter than the infrastructure timeout to avoid "connection reset" errors.

## 7. Real-Time Communication: WebSockets vs SSE vs Long Polling

| Aspect | Short polling | Long polling | Server-Sent Events (SSE) | WebSockets |
| --- | --- | --- | --- | --- |
| Direction | Client pulls | Client pulls; server holds request until data or timeout | Server → client only | Full duplex |
| Transport | Repeated HTTP requests | Repeated HTTP requests | One long-lived HTTP response (`text/event-stream`) | HTTP Upgrade, then WebSocket frames over TCP |
| Latency | Up to the poll interval | Near real time | Near real time | Near real time |
| Overhead | High (many empty responses) | Medium (reconnect after each message) | Low | Lowest per message |
| Auto-reconnect | N/A | Manual | Built into browser `EventSource` (with `Last-Event-ID`) | Manual |
| Proxy/firewall friendliness | Excellent | Good | Good (plain HTTP) | Usually fine; some old proxies interfere |
| Binary data | Yes | Yes | Text only | Yes |
| Server cost | Requests | Held requests | Open connection per client | Open connection per client |
| Best for | Infrequent checks (status every 30 s) | Fallback when others unavailable | Notifications, live dashboards, LLM token streaming, claim status updates | Chat, collaborative editing, games, bidirectional streaming |

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    Note over C,S: Long polling
    C->>S: GET /updates?since=42
    S-->>C: held until new data, then 200 with events
    C->>S: GET /updates?since=45
    Note over C,S: WebSocket
    C->>S: GET /ws Upgrade: websocket
    S-->>C: 101 Switching Protocols
    C->>S: message
    S-->>C: message
    S-->>C: message
```

**Scaling persistent connections**

- Each connection holds memory and a socket; plan for connections per server (tens of thousands to hundreds of thousands, depending on runtime and memory).
- Connections are stateful: a message for user X must reach the server holding X's connection. Use a backplane (Redis pub/sub) or a managed service: **Azure SignalR Service**, **Azure Web PubSub**, AWS API Gateway WebSockets, or a connection registry (user → server) plus pub/sub.
- Load balancers need long idle timeouts and WebSocket support; deployments must drain connections gracefully and clients must reconnect with backoff and jitter.
- ASP.NET Core **SignalR** negotiates WebSockets, then falls back to SSE, then long polling.

See "Design a Chat System" and "Design a Notification System".

## 8. Proxies: Forward vs Reverse

```mermaid
graph LR
    subgraph FWD["Forward proxy: acts for clients"]
        C1["Client"] --> FP["Forward proxy"]
        C2["Client"] --> FP
    end
    FP --> INET["Internet sites"]
    U["Internet users"] --> RP["Reverse proxy"]
    subgraph REV["Reverse proxy: acts for servers"]
        RP --> S1["Server 1"]
        RP --> S2["Server 2"]
    end
```

| | Forward proxy | Reverse proxy |
| --- | --- | --- |
| Sits in front of | Clients | Servers |
| Hides | Client identity from servers | Server topology from clients |
| Configured by | Client / client network | Server owner |
| Uses | Corporate egress control, content filtering, caching outbound, anonymity | Load balancing, TLS termination, caching, compression, WAF, routing, rate limiting, auth offload |
| Examples | Squid, corporate proxies, Azure Firewall for egress | NGINX, HAProxy, Envoy, YARP (.NET), Azure Application Gateway, Front Door, API Management, Traefik |

An **API gateway** is a reverse proxy specialised for APIs: routing, authentication, rate limiting, request transformation, API keys, analytics (Azure API Management, Kong, AWS API Gateway). A **service mesh** (Istio, Linkerd) puts a proxy next to every service for mTLS, retries and telemetry.

## 9. IP Addresses, Ports and NAT

**IP addresses**

- **IPv4**: 32 bits (~4.3 billion addresses), e.g. `203.0.113.10`. Exhausted, hence NAT and private ranges.
- **IPv6**: 128 bits, e.g. `2001:db8::10`. Plenty of addresses; increasingly common.
- **Private ranges** (not routable on the internet): `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`.
- **CIDR**: `10.1.0.0/16` = 65,536 addresses; `/24` = 256. Plan VNet and subnet ranges so they don't overlap with on-premises or peered networks. Azure reserves 5 addresses per subnet.

**Ports**

- 16-bit numbers (0–65535) identifying a process/socket on a host. Well known: 22 SSH, 53 DNS, 80 HTTP, 443 HTTPS, 1433 SQL Server, 5432 PostgreSQL, 6379/6380 Redis (6380 TLS), 5671/5672 AMQP, 9092 Kafka.
- A TCP connection is identified by the 4-tuple (source IP, source port, destination IP, destination port). Ephemeral source ports are limited, which matters when one host opens huge numbers of outbound connections.

**NAT (Network Address Translation)**

- Many private addresses share one or a few public IPs; the NAT device rewrites source IP/port on outbound traffic.
- **SNAT port exhaustion**: in the cloud, outbound connections from many instances through a small set of public IPs can run out of ports, causing intermittent connection failures. Mitigate with connection pooling, Azure NAT Gateway (more ports per IP, more IPs), and **private endpoints** so traffic to Azure SQL/Storage/Redis stays on the private network.
- Inbound connections to a NATed host need port forwarding or a load balancer; this is why peer-to-peer apps use STUN/TURN.

## 10. Bandwidth vs Latency

| | Bandwidth | Latency |
| --- | --- | --- |
| Meaning | How much data per second the link can carry | How long one bit/packet takes to arrive |
| Unit | bits/s (Mbps, Gbps) | ms (often as RTT) |
| Analogy | Width of the motorway | Length of the motorway |
| Improved by | Bigger links, compression, CDNs offloading origin | Moving closer (CDN, regions), fewer round trips, connection reuse |
| Matters most for | Large transfers: video, backups, file uploads | Small, chatty requests: APIs, page loads, DB calls |

```text
Transfer time ~ latency (RTTs for handshakes and requests) + size / bandwidth

Small API call, 5 KB over 100 Mbps with 100 ms RTT:
  size / bandwidth = 5,000 B x 8 / 100,000,000 bit/s = 0.4 ms  -> latency dominates (100+ ms)

Upload 2 GB over 100 Mbps:
  2,000,000,000 x 8 / 100,000,000 = 160 s                      -> bandwidth dominates
```

**Bandwidth-delay product** = bandwidth x RTT = data "in flight" needed to fill the pipe. 1 Gbps x 100 ms = 100 Mbit = 12.5 MB. TCP windows must be large enough or a long-distance link is never fully used; this is why cross-region bulk transfer tools use parallel streams.

**Design consequences**

- Latency-bound: reduce round trips (batch, aggregate, GraphQL/BFF, HTTP/2, connection reuse), move compute and data closer to users.
- Bandwidth-bound: compress, use efficient formats (Protobuf, Brotli), resize images, CDN, upload directly to object storage in chunks with resume.

## 11. Network Partitions and Failures

The network is unreliable. The **fallacies of distributed computing** (the network is reliable, latency is zero, bandwidth is infinite, the network is secure, topology doesn't change, there is one administrator, transport cost is zero, the network is homogeneous) are all false.

**Failure modes**

| Failure | What you see |
| --- | --- |
| Packet loss | Retransmissions, latency spikes |
| Timeout | Unknown outcome: did the request execute or not? |
| Partition | Nodes alive but unable to talk to each other |
| Partial / asymmetric partition | A can reach B, B can't reach A; or only some nodes are cut off |
| Slow network / grey failure | Not down, just very slow, which is often worse than down |
| DNS failure | Nothing resolves; everything looks down |

```mermaid
graph LR
    subgraph Z1["Zone 1"]
        A["App A"] --> DB1[("DB primary")]
    end
    subgraph Z2["Zone 2"]
        B["App B"] --> DB2[("DB replica")]
    end
    DB1 -.-|link broken| DB2
```

During a partition, the replica can't receive updates. Each side must choose: refuse requests (stay consistent) or keep serving possibly stale data (stay available). That choice is the CAP theorem, covered in "CAP Theorem & PACELC".

**Handling network failures**

- **Timeouts on every remote call**; never wait forever.
- **Retries with exponential backoff and jitter**, only for idempotent operations or with idempotency keys.
- **Circuit breakers** to stop hammering a failing dependency (Polly / `Microsoft.Extensions.Http.Resilience` in .NET). See "Resilience Patterns".
- **Idempotency**: a timeout means "unknown", so design writes to be safely repeatable.
- **Quorums and leader election** to avoid split brain (see "Distributed Coordination").
- **Health checks** that test real dependencies, and multi-zone deployments so a zone-level network problem is survivable.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A fresh HTTPS request costs several round trips (DNS, TCP, TLS, HTTP); reuse connections and move closer to users.
- DNS is cached by TTL; short TTLs help failover but clients may ignore them. Anycast-based edges fail over faster than DNS.
- TCP gives reliable ordered delivery with head-of-line blocking; UDP is fast and unreliable; QUIC builds reliability on UDP.
- HTTP/2 multiplexes over one TCP connection; HTTP/3 removes TCP head-of-line blocking and handshakes faster.
- Terminate TLS at the edge for routing and WAF; re-encrypt to backends for sensitive data.
- Pool connections and size pools against server limits; never create clients per request.
- SSE for server-to-client streams, WebSockets for bidirectional, long polling as fallback; persistent connections need a backplane to scale.
- Latency dominates small requests; bandwidth dominates large transfers.
- Partitions happen; timeouts, idempotent retries and circuit breakers are mandatory.

**Cheat sheet**

```text
URL -> DNS -> TCP (1 RTT) -> TLS 1.3 (1 RTT) -> HTTP (1 RTT) -> response
Reused connection = 1 RTT + server time
DNS: A, AAAA, CNAME, alias (apex), MX, TXT, NS ; lower TTL before migrations
Traffic Manager = DNS routing ; Front Door = anycast L7 edge + CDN + WAF
TCP = reliable, ordered, HOL blocking ; UDP = fast, lossy ; QUIC = UDP + TLS 1.3 + streams
HTTP/1.1 ~6 conns/origin ; HTTP/2 multiplexed, TCP HOL ; HTTP/3 QUIC, no TCP HOL, migration
TLS: terminate at edge, re-encrypt for sensitive data ; mTLS between services
Pools: IHttpClientFactory + PooledConnectionLifetime ; one Redis multiplexer ; instances x pool <= DB limit
Push: polling < long polling < SSE (server->client) < WebSocket (duplex)
Forward proxy = for clients ; reverse proxy = for servers (LB, TLS, cache, WAF)
SNAT exhaustion -> pooling, NAT Gateway, private endpoints
Time ~ RTTs + size/bandwidth ; 1 Gbps = 125 MB/s
Partition -> timeouts, retries + backoff + jitter, idempotency, circuit breakers
```

**Checklist**

- [ ] Explain every step from typing a URL to receiving a response, with round-trip costs
- [ ] Name the main DNS record types and explain TTL trade-offs
- [ ] Compare DNS-based routing (Traffic Manager) with anycast edge routing (Front Door)
- [ ] Contrast TCP and UDP and give a use case for each
- [ ] Explain head-of-line blocking in HTTP/1.1, HTTP/2 and HTTP/3
- [ ] Describe TLS termination options and when to re-encrypt
- [ ] Configure HTTP and database connection pooling correctly in .NET
- [ ] Choose between polling, long polling, SSE and WebSockets for a feature
- [ ] Explain forward vs reverse proxy and SNAT port exhaustion
- [ ] Calculate whether a transfer is latency-bound or bandwidth-bound

**Interview questions (short answers)**

1. **What happens when you type a URL?** DNS resolves the host, TCP handshake, TLS handshake, HTTP request through edge/load balancer to an app server, response, then the browser renders and fetches sub-resources.
2. **What is DNS TTL?** How long resolvers cache a record; short TTLs enable faster changes, long TTLs reduce lookups.
3. **Why can't you rely on DNS for instant failover?** Clients and resolvers cache records, sometimes longer than the TTL.
4. **TCP vs UDP?** TCP is reliable, ordered and connection-oriented; UDP is connectionless and best-effort with lower overhead.
5. **What does HTTP/2 improve over HTTP/1.1?** Multiplexing many requests on one connection, binary framing and header compression.
6. **What does HTTP/3 improve over HTTP/2?** Runs on QUIC over UDP, removing TCP head-of-line blocking, with faster handshakes and connection migration.
7. **What is TLS termination?** Decrypting TLS at a proxy or load balancer so it can route and inspect traffic; optionally re-encrypt to backends.
8. **Why use connection pooling?** To avoid paying TCP and TLS handshakes and slow start on every request, and to bound connections to servers.
9. **What is wrong with `new HttpClient()` per request?** Each creates new connections; sockets pile up in TIME_WAIT and can exhaust ports. Use `IHttpClientFactory` or a shared handler.
10. **WebSockets vs SSE?** WebSockets are full duplex and support binary; SSE is server-to-client over plain HTTP with built-in reconnect.
11. **How do you scale WebSocket servers?** Track which server holds each connection, use a pub/sub backplane or a managed service (Azure SignalR, Web PubSub), and drain connections on deploy.
12. **Forward vs reverse proxy?** A forward proxy acts for clients reaching the internet; a reverse proxy acts for servers receiving client traffic.
13. **What is SNAT port exhaustion?** Running out of source ports when many outbound connections share few public IPs; fix with pooling, NAT Gateway and private endpoints.
14. **Bandwidth vs latency?** Bandwidth is data per second; latency is delay per trip. Small requests are latency-bound, large transfers bandwidth-bound.
15. **What should a client do when a request times out?** Treat the outcome as unknown; retry with backoff only if the operation is idempotent or uses an idempotency key.
