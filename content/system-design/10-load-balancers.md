# Load Balancers

A load balancer spreads incoming traffic across a pool of servers so no single server is overwhelmed and failed servers are taken out of rotation. This page covers L4 vs L7, balancing algorithms and when to use each, health checks, sticky sessions, TLS termination, global vs regional balancing, making the load balancer itself highly available, and the Azure and open-source options.

## 1. Why Load Balancers

```mermaid
graph LR
    C["Clients"] --> LB["Load balancer"]
    LB --> A1["App instance 1"]
    LB --> A2["App instance 2"]
    LB --> A3["App instance 3"]
```

A load balancer gives you:

- **Horizontal scaling**: add instances behind one address (see Scalability: Vertical vs Horizontal).
- **High availability**: health checks remove failed instances automatically.
- **Zero-downtime deployments**: drain an instance, update it, add it back; blue-green and canary releases by shifting weights.
- **A single entry point**: one DNS name and certificate; clients do not need to know about instances.
- **Offloading**: TLS termination, compression, request routing, WAF, rate limiting (at L7).
- **Decoupling**: instances can come and go (autoscaling, containers) without clients noticing.

Load balancers appear at several layers: in front of web servers, between services (internal LBs or service mesh sidecars), in front of database read replicas, and globally across regions.

## 2. L4 vs L7 Load Balancing

**Layer 4 (transport)** balancers see IP addresses and TCP/UDP ports. They forward connections without reading the payload.

**Layer 7 (application)** balancers terminate the connection, parse HTTP (headers, path, cookies, host) and make routing decisions per request.

| Aspect | Layer 4 | Layer 7 |
| --- | --- | --- |
| Sees | IP, port, protocol | HTTP method, path, host, headers, cookies, body |
| Unit of balancing | Connection (flow) | Request |
| Protocols | Any TCP/UDP (databases, MQTT, gaming, gRPC as opaque TCP) | HTTP/1.1, HTTP/2, gRPC, WebSockets |
| TLS | Usually passed through | Usually terminated (can re-encrypt to backends) |
| Routing features | Port-based only | Path routing (`/api` vs `/images`), host-based, header-based, canary by header, rewrites, redirects |
| Performance | Very high throughput, very low latency, little CPU | More CPU per request; still very fast |
| Extras | Few | WAF, caching, compression, auth, rate limiting, retries |
| Visibility | Connection metrics | Per-request logs, status codes, latency |
| Long-lived connections | One connection pinned to one backend for its life | HTTP/2 and gRPC multiplexed streams balanced per request |
| Examples | Azure Load Balancer, AWS NLB, HAProxy (TCP mode), LVS, Maglev | Azure Application Gateway, Front Door, AWS ALB, NGINX, Envoy, YARP, Traefik |

**gRPC gotcha:** gRPC uses one long-lived HTTP/2 connection per client. An L4 balancer pins all of a client's requests to one backend, so load becomes uneven. Use an L7 balancer that understands HTTP/2, or client-side balancing.

## 3. Load Balancing Algorithms

| Algorithm | How it works | Use when | Weakness |
| --- | --- | --- | --- |
| **Round robin** | Next server in order: 1, 2, 3, 1, 2, 3 | Identical servers, similar request costs | Ignores current load; a slow request still gets more work |
| **Weighted round robin** | Servers with weight 3 get 3x the share of weight 1 | Mixed instance sizes; canary (weight 95/5) | Static weights, no feedback |
| **Least connections** | Send to the server with fewest active connections | Long-lived or variable-length requests (WebSockets, uploads, reports) | Connection count is a proxy for load, not the real thing |
| **Weighted least connections** | Least connections divided by weight | Mixed sizes plus variable requests | Same as above |
| **Least response time / least outstanding requests** | Prefer the server with lowest latency or fewest in-flight requests | Heterogeneous backends, noisy neighbours | Needs measurement; can herd to a server that just recovered |
| **Power of two random choices** | Pick two servers at random, send to the less loaded | Large fleets, many balancers with stale info | Slightly less optimal than global least-loaded, but avoids herding |
| **Random** | Uniform random pick | Many balancers, stateless | Short-term imbalance |
| **IP hash (source hash)** | hash(client IP) mod N picks the server | Simple affinity without cookies, L4 | Users behind one NAT all land on one server; adding a server remaps most clients |
| **Consistent hashing** | Hash key onto a ring; nearest server clockwise; adding a server moves only ~1/N of keys | Cache servers, sharded state, affinity that survives scaling (see Consistent Hashing) | Hot keys still hot; needs virtual nodes for evenness |

```text
Weighted round robin, weights A=3, B=1 (A is a bigger VM)
Sequence: A A A B A A A B ...  -> A gets 75%, B gets 25%

IP hash remapping problem: hash mod N
  4 servers -> 5 servers: a key stays put only if hash mod 4 == hash mod 5
  roughly 1 in 5 keys stay, ~80% move
Consistent hashing: ~1/5 = 20% of keys move when going from 4 to 5 servers
```

**Rule of thumb:** round robin for stateless, uniform HTTP APIs; least outstanding requests when request cost varies; consistent hashing when the backend holds per-key state (caches, sessions, shards).

## 4. Health Checks

**Active health checks**: the balancer probes each backend on an interval.

```http
GET /health/ready HTTP/1.1
Host: claims-api.internal

HTTP/1.1 200 OK
Content-Type: application/json

{"status":"Healthy","checks":{"sql":"Healthy","redis":"Healthy"}}
```

Typical settings: probe every 5-10 s, mark unhealthy after 2-3 consecutive failures, mark healthy after 2 successes, timeout ~2-5 s.

**Passive health checks (outlier detection)**: the balancer watches real traffic; a backend returning many 5xx responses or timeouts is ejected for a while (Envoy outlier detection, NGINX `max_fails`).

| | Active | Passive |
| --- | --- | --- |
| Detects | Dead or not-ready instances, even with no traffic | Instances failing real requests |
| Cost | Extra probe traffic | None |
| Speed | Interval × threshold (e.g. 10 s × 3 = 30 s) | As fast as failures happen |
| Risk | Probe passes while real requests fail | Needs traffic to notice |

**Design the health endpoints carefully** (ASP.NET Core `MapHealthChecks`):

- **Liveness** (`/health/live`): is the process alive? Do not check dependencies, or a database blip restarts every pod.
- **Readiness** (`/health/ready`): can this instance serve traffic now? Check warm-up and critical dependencies cautiously. If every instance reports "not ready" because the shared DB is down, the LB has nothing to route to; some balancers then fail open and send traffic to all.
- **Connection draining** (deregistration delay): when removing an instance, stop new requests but let in-flight ones finish (e.g. 30 s).

## 5. Sticky Sessions and Why to Avoid Them

**Sticky sessions (session affinity)** send all requests from one client to the same backend, using a cookie set by the balancer (Application Gateway's `ApplicationGatewayAffinity`, AWS `AWSALB`) or IP hash.

Why people use them: server-side session state in memory, in-process caches, WebSocket or SignalR connections.

Why to avoid them:

- **Uneven load**: heavy users stick to one server; new instances get no existing users after scale-out.
- **Lost state on failure**: when the instance dies or is redeployed, the user's in-memory session is gone.
- **Slower scale-in and deploys**: you must drain long sessions.
- **Breaks with NAT/IP hash**: an entire office behind one IP lands on one instance.

**Better: stateless services.** Keep session state in a shared store (Redis via `AddStackExchangeRedisCache` + `AddSession`, or a database), or in the client (signed JWT / cookies). Use the ASP.NET Core Data Protection key ring in a shared location so cookies decrypt on any instance.

```mermaid
graph LR
    C["Client"] --> LB["Load balancer, no affinity"]
    LB --> A1["API 1"]
    LB --> A2["API 2"]
    A1 --> R["Redis: sessions, cache"]
    A2 --> R
```

**When stickiness is acceptable:** WebSockets/SignalR (the connection is inherently pinned; use a Redis backplane or Azure SignalR Service so any instance can send to any user), and as a temporary measure for legacy apps.

## 6. SSL/TLS Termination

| Mode | How | Pros | Cons |
| --- | --- | --- | --- |
| **TLS termination** | LB decrypts, forwards plain HTTP to backends | Offloads crypto, one place to manage certificates, LB can inspect and route on HTTP | Traffic inside the network is unencrypted |
| **TLS re-encryption (bridging)** | LB decrypts, inspects, re-encrypts to backends | L7 features plus encryption in transit everywhere (zero trust, compliance) | More CPU, certificates on backends too |
| **TLS passthrough** | LB forwards encrypted bytes (L4), backend terminates | End-to-end encryption, LB never sees plaintext | No L7 routing, no WAF; certificates on every backend |

- Keep certificates in a vault (Azure Key Vault integrates with Application Gateway and Front Door) and automate renewal.
- After termination, pass client info via headers: `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`. In ASP.NET Core, enable `UseForwardedHeaders` and configure known proxies so redirects and HTTPS detection work.
- For regulated data (health claims, payments), prefer re-encryption to backends.

## 7. Global vs Regional Load Balancing

**Regional** balancers distribute traffic across instances and availability zones in one region. **Global** balancers pick a region for each user.

| Technique | How it picks a region | Failover speed | Notes |
| --- | --- | --- | --- |
| **DNS-based (GeoDNS)** | DNS answer depends on user location, latency or weights | Bounded by DNS TTL and client caching (seconds to minutes) | Works for any protocol; Azure Traffic Manager, Route 53 |
| **Anycast** | Same IP announced from many locations; BGP routes users to the nearest edge | Fast (routing change) | Edge proxies then forward to the best origin; Azure Front Door, Cloudflare, AWS Global Accelerator |
| **Edge L7 proxy** | User connects to the nearest edge PoP over anycast; edge routes HTTP to a healthy origin | Seconds | Adds CDN, WAF, TLS at the edge |

Routing policies: **latency/performance**, **geographic** (data residency: EU users must stay in EU), **weighted** (gradual migration, canary region), **priority/failover** (active-passive regions).

## 8. High Availability of the Load Balancer Itself

A single load balancer is a single point of failure. Options:

- **Active-passive pair with a floating virtual IP**: two LB nodes share a VIP via VRRP (keepalived). If the active node stops sending heartbeats, the passive one takes over the IP. Used with self-managed HAProxy/NGINX.
- **Active-active**: several LB nodes behind DNS (multiple A records) or ECMP routing; all serve traffic, losing one reduces capacity.
- **Anycast**: many LB nodes in many places announce the same IP; if one site fails, BGP routes to the next nearest.
- **Managed cloud load balancers**: Azure Load Balancer, Application Gateway, Front Door and AWS ELBs are distributed services with built-in redundancy; choose zone-redundant SKUs where available.

```mermaid
graph TD
    VIP["Virtual IP 10.0.0.10"] --> LB1["HAProxy active"]
    VIP -.->|"on failure"| LB2["HAProxy passive"]
    LB1 --> S1["Server 1"]
    LB1 --> S2["Server 2"]
    LB2 -.-> S1
    LB2 -.-> S2
```

## 9. Azure Options and Open-Source Load Balancers

**Azure (check current docs for features, limits and pricing)**

| Service | Layer | Scope | Key features | Typical use |
| --- | --- | --- | --- | --- |
| **Azure Load Balancer** | L4 (TCP/UDP) | Regional (a cross-region tier exists) | Very high throughput, low latency, zone-redundant, health probes, HA ports | VMs and VM scale sets, non-HTTP traffic, internal LBs for databases or services |
| **Application Gateway** | L7 (HTTP/S) | Regional | Path and host routing, TLS termination and re-encryption, WAF, autoscaling, affinity cookies, AKS ingress (Application Gateway for Containers) | Regional web apps and APIs, WAF in a VNet |
| **Azure Front Door** | L7 (HTTP/S) at the edge | Global (anycast) | Global routing by latency/priority/weight, CDN caching, WAF, TLS at the edge, Private Link to origins | Global web front door, multi-region active-active or failover, static + dynamic acceleration |
| **Traffic Manager** | DNS | Global | Routing methods: priority, weighted, performance, geographic, multivalue, subnet | Global failover for any protocol, including non-HTTP; works with on-prem endpoints |

Quick decision: HTTP + global → **Front Door**. HTTP + regional + WAF inside a VNet → **Application Gateway**. Non-HTTP or very high-throughput TCP → **Load Balancer**. Non-HTTP global failover → **Traffic Manager** (or cross-region Load Balancer). They are often combined: Front Door → Application Gateway → AKS.

AWS equivalents: Network Load Balancer (L4), Application Load Balancer (L7), CloudFront + Global Accelerator (edge), Route 53 (DNS routing).

**Software load balancers and proxies**

| Tool | Strengths |
| --- | --- |
| **NGINX** | Fast reverse proxy and web server, L7 and L4 (stream), caching, widely used as Kubernetes ingress |
| **HAProxy** | Very high-performance L4/L7, rich algorithms and health checks, detailed stats |
| **Envoy** | Modern L7 proxy for service meshes (Istio), dynamic config via xDS APIs, outlier detection, retries, circuit breaking, first-class gRPC/HTTP2 |
| **YARP** (Yet Another Reverse Proxy) | .NET library from Microsoft for building a reverse proxy or API gateway in ASP.NET Core; configurable routes, clusters, load balancing policies, health checks; easy to extend in C# |
| **Traefik** | Container-native, auto-discovers services from Kubernetes/Docker labels |

```json
{
  "ReverseProxy": {
    "Routes": {
      "claims": { "ClusterId": "claims", "Match": { "Path": "/api/claims/{**rest}" } }
    },
    "Clusters": {
      "claims": {
        "LoadBalancingPolicy": "PowerOfTwoChoices",
        "HealthCheck": { "Active": { "Enabled": true, "Interval": "00:00:10", "Path": "/health/ready" } },
        "Destinations": {
          "d1": { "Address": "http://claims-1:8080/" },
          "d2": { "Address": "http://claims-2:8080/" }
        }
      }
    }
  }
}
```

YARP's built-in policies include `PowerOfTwoChoices` (default), `RoundRobin`, `LeastRequests`, `Random` and `FirstAlphabetical`.

**Client-side load balancing** is the alternative to a central balancer for service-to-service calls: the client gets the instance list from service discovery (Kubernetes DNS, Consul, .NET Aspire service discovery) and picks one itself (gRPC client-side balancing). It removes a hop but puts logic in every client.

## 10. Example: Two-Region Setup

An active-active web API for a claims platform in two Azure regions.

```mermaid
graph TD
    U["Users"] --> FD["Azure Front Door: anycast, WAF, TLS, CDN"]
    FD -->|"latency routing"| AG1["App Gateway: Central India"]
    FD -->|"latency routing"| AG2["App Gateway: South India"]
    AG1 --> K1["AKS pods: Claims API"]
    AG2 --> K2["AKS pods: Claims API"]
    K1 --> DB1["Azure SQL primary"]
    K2 -->|reads| DB2["Azure SQL geo-secondary"]
    K2 -.->|writes| DB1
    DB1 -->|"async geo-replication"| DB2
    K1 --> R1["Redis: region 1"]
    K2 --> R2["Redis: region 2"]
```

Walkthrough:

1. DNS resolves the site to Front Door's anycast IP; the user connects to the nearest edge PoP, where TLS terminates and WAF rules run.
2. Static content is served from the edge cache; API calls are routed to the lowest-latency healthy region based on Front Door's health probes.
3. Application Gateway in each region routes `/api/claims` to the AKS service, re-encrypting TLS, and balances across pods across availability zones.
4. Reads can be served from the local database (the geo-secondary is read-only); writes from either region go to the SQL primary through the failover group's read-write listener, which costs a cross-region round trip for region 2. See Database Replication.
5. If region 1 fails, Front Door's probes mark it unhealthy and send all traffic to region 2; the SQL failover group promotes the secondary.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Load balancers enable horizontal scaling, high availability and zero-downtime deployments behind one address.
- L4 balances connections using IP and port; L7 balances requests using HTTP details and enables path routing, WAF and TLS termination.
- Choose algorithms by workload: round robin for uniform stateless work, least connections/requests for variable work, consistent hashing for per-key state.
- Use active health checks for readiness and passive outlier detection for real-traffic failures; keep liveness free of dependency checks.
- Avoid sticky sessions: externalise state to Redis or tokens so any instance can serve any request.
- TLS can be terminated, re-encrypted or passed through; pass client info with `X-Forwarded-*` headers.
- Global balancing uses DNS, anycast or edge proxies; regional balancing spreads across instances and zones.
- The load balancer itself must be redundant: active-passive VIP, active-active, anycast or a managed service.
- Azure: Load Balancer (L4 regional), Application Gateway (L7 regional + WAF), Front Door (L7 global edge), Traffic Manager (DNS global).

**Cheat sheet**

```text
L4: IP + port, connections, fast, any protocol         -> Azure LB, AWS NLB, HAProxy TCP
L7: HTTP aware, per request, routing, WAF, TLS          -> App Gateway, Front Door, ALB, NGINX, Envoy, YARP

Algorithms
  round robin          uniform stateless requests
  weighted RR          mixed VM sizes, canary 95/5
  least connections    long or variable requests, WebSockets
  least response time  heterogeneous backends
  power of two choices large fleets, many LBs
  IP hash              cheap affinity (NAT problem, remaps on scale)
  consistent hashing   caches / sharded state (~1/N keys move)

Health: active probes (interval x threshold), passive outlier ejection, draining
Liveness = process alive; readiness = can take traffic
Sticky sessions: avoid; store state in Redis or tokens
TLS: terminate | re-encrypt | passthrough; set X-Forwarded-For/Proto
Global: DNS (TTL-bound) | anycast | edge proxy
LB HA: VRRP floating IP, active-active, anycast, managed service
Azure: Front Door (global HTTP) > App Gateway (regional HTTP) > AKS; LB for L4; TM for DNS
```

**Checklist**

- [ ] Explain L4 vs L7 and give an example product of each
- [ ] Pick an algorithm for stateless APIs, WebSockets, and a cache cluster
- [ ] Design liveness and readiness endpoints and explain the difference
- [ ] Explain why sticky sessions hurt scaling and how to remove them
- [ ] Compare TLS termination, re-encryption and passthrough
- [ ] Explain DNS-based vs anycast global load balancing and failover speed
- [ ] Describe how to make the load balancer itself highly available
- [ ] Choose between Azure Load Balancer, Application Gateway, Front Door and Traffic Manager
- [ ] Draw a two-region active-active setup with health-based failover

**Interview questions (short answers)**

1. **What does a load balancer do?** Distributes traffic across healthy backends, enabling scale-out, failover and zero-downtime deploys behind one address.
2. **L4 vs L7?** L4 routes connections by IP/port without reading payloads; L7 parses HTTP and routes each request by path, host or headers.
3. **Why might gRPC load be uneven behind an L4 balancer?** gRPC multiplexes many requests over one long-lived HTTP/2 connection, which L4 pins to a single backend.
4. **When use least connections over round robin?** When request durations vary widely, e.g. WebSockets, uploads or report generation.
5. **Why consistent hashing instead of hash mod N?** Adding or removing a server moves only about 1/N of keys instead of most of them, preserving cache locality.
6. **Active vs passive health checks?** Active probes a health endpoint on an interval; passive ejects backends that fail real requests.
7. **Liveness vs readiness?** Liveness says the process should be restarted if it fails; readiness says whether to send traffic right now.
8. **Why avoid sticky sessions?** They cause uneven load, lose state when an instance dies, and slow scaling and deployments.
9. **How do you make an app stateless?** Store sessions and caches in Redis or a database, use tokens for identity, and share Data Protection keys.
10. **What is TLS termination?** The load balancer decrypts HTTPS and forwards to backends, optionally re-encrypting; this enables L7 inspection and central certificate management.
11. **How does the backend know the client's real IP?** From `X-Forwarded-For` (or PROXY protocol at L4), trusted only from known proxies.
12. **DNS vs anycast global load balancing?** DNS picks a region per resolution and fails over within TTL and client cache limits; anycast routes to the nearest site at the network level and fails over faster.
13. **How is a load balancer made highly available?** Redundant nodes with a floating IP (VRRP), active-active nodes, anycast, or a managed zone-redundant service.
14. **Front Door vs Application Gateway?** Front Door is a global edge L7 service with CDN and anycast; Application Gateway is a regional L7 balancer with WAF inside your VNet. They are often used together.
15. **What is YARP?** A Microsoft .NET reverse proxy library for building gateways and load balancers in ASP.NET Core with configurable routes, clusters and policies.
