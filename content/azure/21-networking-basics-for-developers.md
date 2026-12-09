# Networking Basics for Developers

The networking you need as a .NET developer on Azure: virtual networks and subnets, NSGs, public vs private access to PaaS services, private endpoints and private DNS, outbound traffic from App Service, Functions and Container Apps, the edge services (Front Door, Application Gateway, Traffic Manager, Load Balancer), custom domains, and how to troubleshoot "it can't connect". The running example is a locked-down Claims platform.

## 1. Why Developers Need Networking Basics

Most "my app is broken in Azure" tickets are network problems that look like code problems:

- `SqlException: A network-related or instance-specific error` after someone disabled public access on `sql-claims-dev`.
- `403 This request is not authorized` from Blob Storage because the storage firewall blocks the app's outbound IP.
- Key Vault calls time out because the private DNS zone isn't linked to the VNet, so the name resolves to the public IP.
- A partner says "whitelist your IP" and you don't know your app's outbound IP.

Security teams increasingly require **no public endpoints** for databases, storage and Key Vault. You don't need to be a network engineer, but you must understand enough to design, deploy and debug that setup.

## 2. Virtual Networks and Subnets

A **virtual network (VNet)** is a private, isolated network in one region and subscription. Resources in it get private IP addresses and can talk to each other.

**CIDR basics.** An address range is written `base/prefix`. The prefix is how many leading bits are fixed; the rest are host addresses.

| CIDR | Addresses | Typical use |
| --- | --- | --- |
| `10.20.0.0/16` | 65,536 | Whole VNet for the Claims platform |
| `10.20.1.0/24` | 256 | A subnet |
| `10.20.2.0/23` | 512 | Container Apps environment subnet (workload profiles minimum is small, consumption-only is larger; check docs) |
| `10.20.3.0/27` | 32 | Small subnet (e.g. App Service VNet integration) |
| `10.20.4.0/28` | 16 | Very small subnet |

Azure reserves **5 addresses in every subnet** (first four and last), so a `/24` gives 251 usable IPs.

**Rules of thumb:**

- Use private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
- **Don't overlap** with other VNets or on-premises networks you may peer or connect to later. Changing a VNet's address space after resources exist is painful.
- One subnet per purpose; many PaaS integrations need a **dedicated, delegated** subnet (App Service VNet integration, Container Apps environment).
- Leave room to grow.

**Claims platform VNet layout:**

| Subnet | CIDR | Purpose |
| --- | --- | --- |
| `snet-aca` | `10.20.0.0/23` | Container Apps environment (delegated) |
| `snet-appsvc-int` | `10.20.2.0/26` | App Service / Functions VNet integration (delegated to `Microsoft.Web/serverFarms`) |
| `snet-pe` | `10.20.3.0/24` | Private endpoints (SQL, Storage, Key Vault, Service Bus) |
| `snet-apim` | `10.20.4.0/27` | APIM (if VNet-integrated) |

```bash
az network vnet create -g rg-claims-dev -n vnet-claims-dev -l centralindia \
  --address-prefixes 10.20.0.0/16

az network vnet subnet create -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-aca \
  --address-prefixes 10.20.0.0/23 --delegations Microsoft.App/environments

az network vnet subnet create -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-appsvc-int \
  --address-prefixes 10.20.2.0/26 --delegations Microsoft.Web/serverFarms

az network vnet subnet create -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-pe \
  --address-prefixes 10.20.3.0/24
```

**VNet peering** connects two VNets (same or different regions) so they route privately, for example a hub VNet with shared services and spoke VNets per app. Peering is not transitive by default.

## 3. Network Security Groups and Service Tags

A **Network Security Group (NSG)** is a stateful firewall of allow/deny rules attached to a subnet (or a NIC). Rules have priority (lower number wins), direction, source, destination, port and protocol. Default rules allow traffic inside the VNet and outbound internet, and deny inbound internet.

**Service tags** are Microsoft-maintained groups of IP ranges you use instead of hard-coded IPs: `Internet`, `VirtualNetwork`, `AzureLoadBalancer`, `AzureFrontDoor.Backend`, `ApiManagement`, `Sql.CentralIndia`, `Storage`, `AzureMonitor`, `AzureKeyVault`.

```bash
az network nsg create -g rg-claims-dev -n nsg-snet-pe

# Only allow traffic from inside the VNet to the private endpoint subnet on SQL and HTTPS
az network nsg rule create -g rg-claims-dev --nsg-name nsg-snet-pe -n allow-vnet-sql-https \
  --priority 100 --direction Inbound --access Allow --protocol Tcp \
  --source-address-prefixes VirtualNetwork --destination-port-ranges 1433 443

az network nsg rule create -g rg-claims-dev --nsg-name nsg-snet-pe -n deny-all-inbound \
  --priority 4000 --direction Inbound --access Deny --protocol '*' \
  --source-address-prefixes '*' --destination-port-ranges '*'

az network vnet subnet update -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-pe \
  --network-security-group nsg-snet-pe
```

NSG enforcement on private endpoints requires enabling **network policies** on the subnet (`--private-endpoint-network-policies Enabled`); check current docs for defaults.

## 4. Public vs Private Access for PaaS Services

Every PaaS service (Azure SQL, Storage, Key Vault, Service Bus, Cosmos DB) has a **public endpoint** by default: `sql-claims-dev.database.windows.net` resolves to a public IP. Access is controlled by identity (Entra ID) and, optionally, a **firewall**.

| Level | How | Who can reach it |
| --- | --- | --- |
| Public, open | Default for some services | Anyone on the internet (still needs auth) |
| Public + firewall rules | Allowed IP ranges, "Allow Azure services" checkbox | Listed IPs; the "Azure services" option allows **any** Azure customer's resources, so avoid it |
| Public + service endpoint / VNet rule | Traffic from chosen subnets | Only your subnets (still the public IP) |
| **Private endpoint + public access disabled** | Private IP in your VNet | Only things that can route to your VNet |

**Defence in depth:** network restrictions don't replace Entra ID auth and RBAC (see "Managed Identities & Azure RBAC"). Use both.

## 5. Service Endpoints vs Private Endpoints

| | Service endpoint | Private endpoint (Private Link) |
| --- | --- | --- |
| What it is | Subnet setting that sends traffic to a service over the Azure backbone and tags it with the subnet's identity | A network interface with a **private IP** in your subnet mapped to one specific resource |
| Service address | Still the **public** IP | **Private** IP (`10.20.3.5`) |
| Scope | Whole service type in the region (e.g. all storage accounts) unless combined with policies | One specific resource (e.g. `stclaimsdocsdev` blob) |
| Public access on the resource | Stays on; restricted to the subnet via firewall rule | Can be **disabled entirely** |
| Reachable from on-prem / peered VNets | No (subnet-scoped) | Yes (with routing and DNS) |
| DNS changes | None | Needs **private DNS zone** |
| Data exfiltration protection | Weaker | Stronger (bound to one resource) |
| Cost | Free | Hourly per endpoint + data processed (illustrative) |
| Use when | Simple, cheap subnet restriction | Compliance requires no public exposure; standard enterprise choice |

### Private endpoints and private DNS zones

The key subtlety: your code still uses the **normal host name** (`sql-claims-dev.database.windows.net`). DNS must answer with the private IP inside your VNet.

```text
sql-claims-dev.database.windows.net
  CNAME  sql-claims-dev.privatelink.database.windows.net
         └─ in private DNS zone privatelink.database.windows.net (linked to vnet-claims-dev): A 10.20.3.4
         └─ from the internet: public IP (blocked if public access is disabled)
```

Common private DNS zone names (check docs for the full list):

| Service | Private DNS zone |
| --- | --- |
| Azure SQL | `privatelink.database.windows.net` |
| Blob Storage | `privatelink.blob.core.windows.net` |
| Key Vault | `privatelink.vaultcore.azure.net` |
| Service Bus / Event Hubs | `privatelink.servicebus.windows.net` |
| Cosmos DB (NoSQL) | `privatelink.documents.azure.com` |
| Container Registry | `privatelink.azurecr.io` |
| App Service / Functions (inbound) | `privatelink.azurewebsites.net` |

```bash
SQL_ID=$(az sql server show -g rg-claims-dev -n sql-claims-dev --query id -o tsv)

# 1. Private endpoint for SQL in snet-pe
az network private-endpoint create -g rg-claims-dev -n pe-sql-claims-dev \
  --vnet-name vnet-claims-dev --subnet snet-pe \
  --private-connection-resource-id $SQL_ID --group-id sqlServer \
  --connection-name sql-claims-conn

# 2. Private DNS zone + link to the VNet
az network private-dns zone create -g rg-claims-dev -n privatelink.database.windows.net
az network private-dns link vnet create -g rg-claims-dev -n link-vnet-claims \
  --zone-name privatelink.database.windows.net --virtual-network vnet-claims-dev --registration-enabled false

# 3. Auto-register the endpoint's IP in the zone
az network private-endpoint dns-zone-group create -g rg-claims-dev \
  --endpoint-name pe-sql-claims-dev -n default \
  --private-dns-zone privatelink.database.windows.net --zone-name sql

# 4. Turn off public access
az sql server update -g rg-claims-dev -n sql-claims-dev --enable-public-network false
```

Group IDs differ per service: `sqlServer`, `blob`, `vault`, `namespace` (Service Bus), `Sql` (Cosmos NoSQL), `registry`. In larger organisations, private DNS zones live centrally in a hub subscription and are linked to every spoke VNet.

Bicep for a Key Vault private endpoint:

```bicep
param location string = resourceGroup().location
param vnetName string = 'vnet-claims-dev'

resource vnet 'Microsoft.Network/virtualNetworks@2023-11-01' existing = {
  name: vnetName
}
resource peSubnet 'Microsoft.Network/virtualNetworks/subnets@2023-11-01' existing = {
  parent: vnet
  name: 'snet-pe'
}
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: 'kv-claims-dev'
}

resource kvDns 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: 'privatelink.vaultcore.azure.net'
  location: 'global'
}

resource kvDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: kvDns
  name: 'link-${vnetName}'
  location: 'global'
  properties: {
    virtualNetwork: { id: vnet.id }
    registrationEnabled: false
  }
}

resource kvPe 'Microsoft.Network/privateEndpoints@2023-11-01' = {
  name: 'pe-kv-claims-dev'
  location: location
  properties: {
    subnet: { id: peSubnet.id }
    privateLinkServiceConnections: [
      {
        name: 'kv-conn'
        properties: {
          privateLinkServiceId: kv.id
          groupIds: [ 'vault' ]
        }
      }
    ]
  }
}

resource kvPeDns 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2023-11-01' = {
  parent: kvPe
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [
      { name: 'vault', properties: { privateDnsZoneId: kvDns.id } }
    ]
  }
}
```

**Local development impact:** once public access is off, your laptop can't reach SQL or Key Vault directly. Options: a dev environment with public access + your IP allowed, a VPN/Bastion/jump box into the VNet, or Dev Box. Plan this before locking everything down.

## 6. VNet Integration for App Service and Functions (Outbound)

App Service and Functions run on shared infrastructure outside your VNet. To let their **outbound** calls reach private endpoints, enable **regional VNet integration** into a delegated subnet.

```bash
az webapp vnet-integration add -g rg-claims-dev -n app-claims-api-dev \
  --vnet vnet-claims-dev --subnet snet-appsvc-int

# Route all outbound traffic through the VNet (so NSGs, NAT gateway and UDRs apply)
az webapp config set -g rg-claims-dev -n app-claims-api-dev --vnet-route-all-enabled true

az functionapp vnet-integration add -g rg-claims-dev -n func-claims-dev \
  --vnet vnet-claims-dev --subnet snet-appsvc-int
```

| Direction | Feature | Effect |
| --- | --- | --- |
| **Outbound** (app → SQL/Key Vault) | VNet integration | App can call private endpoints and peered networks |
| **Inbound** (client → app) | Private endpoint for the app, or access restrictions | Only private/allowed callers reach the app |

They are independent: VNet integration does **not** make the app private, and a private endpoint does **not** give the app outbound VNet access.

Plan support: App Service Basic and above support VNet integration; for Functions, Flex Consumption, Premium and Dedicated plans support it, while the legacy Consumption plan does not (check docs). Subnet size limits how many instances can scale out; Microsoft recommends a `/26` or larger.

## 7. Container Apps Environments in a VNet

A Container Apps **environment** can be deployed into your own VNet subnet (you must choose this at creation; it can't be added later).

```bash
SUBNET_ID=$(az network vnet subnet show -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-aca --query id -o tsv)

az containerapp env create -g rg-claims-dev -n cae-claims-dev -l centralindia \
  --infrastructure-subnet-resource-id $SUBNET_ID \
  --internal-only true            # no public IP; reachable only inside the VNet (or via Front Door Private Link / App Gateway)

az containerapp create -g rg-claims-dev -n ca-claims-api --environment cae-claims-dev \
  --image <registry>.azurecr.io/claims-api:1.4.0 --target-port 8080 --ingress external \
  --user-assigned id-claims-api
```

- `--internal-only true`: the environment gets an internal load balancer IP. "External" ingress on an app then means "reachable from the VNet", not from the internet.
- With an internal environment you need a private DNS zone for the environment's default domain so other VNet clients can resolve app names.
- Apps call SQL/Key Vault/Service Bus over private endpoints automatically if DNS resolves correctly.
- Workload profiles environments support smaller subnets and user-defined routes (UDR) to force traffic through a firewall. See "Azure Container Apps".

## 8. NAT Gateway and Outbound IPs

**Question:** "Hospital partner X needs to allow-list our IP." What is your app's outbound IP?

- App Service: has a set of **possible outbound IPs** shared with other apps on the same scale unit (`az webapp show --query possibleOutboundIpAddresses`). They can change on some operations (e.g. tier change).
- Container Apps / Functions: outbound IPs are not stable by default.
- **NAT gateway** attached to the integration subnet gives a **static public IP** (or prefix) for all outbound internet traffic from that subnet. This is the clean answer for partner allow-lists.

```bash
az network public-ip create -g rg-claims-dev -n pip-natgw-claims --sku Standard
az network nat gateway create -g rg-claims-dev -n natgw-claims-dev --public-ip-addresses pip-natgw-claims
az network vnet subnet update -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-appsvc-int --nat-gateway natgw-claims-dev
```

For App Service, enable **route all** (`vnetRouteAllEnabled`) so internet-bound traffic uses the NAT gateway. NAT gateways also avoid **SNAT port exhaustion** under heavy outbound load (lots of `HttpClient` calls). Reuse `HttpClient` via `IHttpClientFactory` either way.

## 9. Front Door vs Application Gateway vs Traffic Manager vs Load Balancer

| | Azure Front Door | Application Gateway | Traffic Manager | Azure Load Balancer |
| --- | --- | --- | --- | --- |
| Layer | 7 (HTTP/S) | 7 (HTTP/S) | DNS | 4 (TCP/UDP) |
| Scope | **Global** (edge PoPs) | **Regional** (in your VNet) | Global (DNS-based) | Regional (or cross-region tier) |
| WAF | Yes (Premium for managed rule sets and bot protection; check tiers) | Yes (WAF v2 SKU) | No | No |
| CDN / caching | Yes | No | No | No |
| TLS termination | Yes, managed certs | Yes | No (DNS only) | No |
| Path-based routing | Yes | Yes | No | No |
| Private origins | Premium via Private Link | Yes (inside VNet) | N/A | Yes |
| Failover | Health probes, instant at edge | Within region | DNS TTL-based | Within region |
| Use when | Public web apps/APIs, global users, multi-region, WAF at edge | Regional apps needing WAF inside VNet, internal apps, mTLS | Non-HTTP global failover, or fronting endpoints Front Door can't | VMs/VM scale sets, non-HTTP traffic |

**For the Claims platform:** Front Door (Premium, with WAF) in front of the Container Apps environment and Static Web App. Application Gateway is the choice for internal-only or VNet-centric designs. Many enterprises use both (Front Door at the edge → Application Gateway → apps), but that adds cost and complexity.

Front Door adds `X-Azure-FDID` (your Front Door ID). If origins are public, restrict them to the `AzureFrontDoor.Backend` service tag **and** check the header value so no one else's Front Door can reach you. With Premium + Private Link, origins can stay fully private.

## 10. Custom Domains and DNS

**Azure DNS** hosts your domain's DNS zone in Azure (you still buy the domain from a registrar and point its name servers at Azure).

| Record | Purpose | Example |
| --- | --- | --- |
| `A` | Name → IPv4 address | `api.claims.example.com A 20.x.x.x` |
| `CNAME` | Name → another name (not allowed at the apex) | `portal CNAME swa-claims-portal.azurestaticapps.net` |
| `ALIAS` (Azure DNS alias record) | Apex → Azure resource (Front Door, public IP, Traffic Manager) | `claims.example.com → fd-claims` |
| `TXT` | Domain ownership validation, SPF | `asuid.api TXT <verification-id>` |

Typical flow to add `api.claims.example.com` to a Container App or App Service:

1. Create `TXT asuid.api` with the verification ID the service shows (proves you own the domain).
2. Create `CNAME api → <app default host>` (or `A` for apex).
3. Add the hostname in the service and bind a managed certificate.

```bash
az network dns zone create -g rg-claims-dev -n claims.example.com
az network dns record-set cname set-record -g rg-claims-dev -z claims.example.com \
  -n api -c ca-claims-api.<env-id>.centralindia.azurecontainerapps.io
az network dns record-set txt add-record -g rg-claims-dev -z claims.example.com \
  -n asuid.api -v <verification-id>
```

With Front Door, point the custom domain's CNAME at the **Front Door endpoint**, not the app, and validate the domain in Front Door. **Dangling DNS:** delete DNS records when you delete the resource they point to, or someone could claim that host name (subdomain takeover).

## 11. Secure Network Design for the Claims Platform

```mermaid
graph LR
  U["Users and hospitals"] --> FD["Front Door Premium + WAF"]
  FD --> SWA["swa-claims-portal"]
  FD -->|Private Link| ACA["Container Apps env cae-claims-dev (internal)"]
  subgraph VNET["vnet-claims-dev 10.20.0.0/16"]
    ACA
    PE["snet-pe private endpoints"]
    FUNC["func-claims-dev (VNet integrated)"]
  end
  ACA --> PE
  FUNC --> PE
  PE --> SQL["sql-claims-dev"]
  PE --> ST["stclaimsdocsdev"]
  PE --> KV["kv-claims-dev"]
  PE --> SB["sb-claims-dev"]
  ACA -->|outbound via NAT| NAT["natgw-claims-dev static IP"]
```

**Rules of the design:**

- Only Front Door is public. WAF blocks common attacks (OWASP rules, rate limiting, geo rules).
- Container Apps environment is internal; Front Door reaches it via Private Link (Premium; check current support).
- SQL, Storage, Key Vault and Service Bus have **public network access disabled** and private endpoints in `snet-pe` with linked private DNS zones.
- All service-to-service auth uses the user-assigned managed identity `id-claims-api`, so no connection string passwords.
- Outbound internet (partner APIs) goes through a NAT gateway with a known IP.
- Service Bus private endpoints require the **Premium** tier (check docs); this is often a cost surprise.

## 12. Troubleshooting Connectivity

Work through the layers: **DNS → network path → firewall → auth**.

**1. DNS: what IP does the name resolve to from where the app runs?**

```bash
# From the App Service Kudu console (Advanced Tools → Debug console) or a Container App console
nslookup sql-claims-dev.database.windows.net
#   Good (private): sql-claims-dev.privatelink.database.windows.net → 10.20.3.4
#   Bad: resolves to a public IP → private DNS zone not linked, or missing A record

# App Service has built-in helpers in the Kudu console:
nameresolver kv-claims-dev.vault.azure.net
tcpping sql-claims-dev.database.windows.net:1433
```

```bash
# Container Apps: open a shell in the running container
az containerapp exec -g rg-claims-dev -n ca-claims-api --command "/bin/sh"
# then: nslookup / curl -v https://kv-claims-dev.vault.azure.net/healthstatus (install tools in debug images only)
```

**2. Check configuration with `az network`**

```bash
# Private endpoint connection approved?
az network private-endpoint show -g rg-claims-dev -n pe-sql-claims-dev \
  --query "privateLinkServiceConnections[0].privateLinkServiceConnectionState"

# DNS zone has the record and is linked to the right VNet?
az network private-dns record-set a list -g rg-claims-dev -z privatelink.database.windows.net -o table
az network private-dns link vnet list -g rg-claims-dev -z privatelink.database.windows.net -o table

# Effective NSG rules / which rule blocks the flow (VM-based checks via Network Watcher)
az network nsg rule list -g rg-claims-dev --nsg-name nsg-snet-pe -o table
az network watcher test-ip-flow --help   # IP flow verify for VM NICs

# App Service VNet integration status and outbound IPs
az webapp vnet-integration list -g rg-claims-dev -n app-claims-api-dev -o table
az webapp show -g rg-claims-dev -n app-claims-api-dev --query possibleOutboundIpAddresses -o tsv

# Service firewall settings
az storage account show -g rg-claims-dev -n stclaimsdocsdev --query "{public:publicNetworkAccess, rules:networkRuleSet}"
az keyvault show -n kv-claims-dev --query "properties.{public:publicNetworkAccess, acls:networkAcls}"
```

**3. Read the error message carefully**

| Symptom | Likely cause |
| --- | --- |
| Timeout | NSG/firewall/route blocks traffic, or name resolves to an unreachable IP |
| `403` with "not authorized" from Storage/Key Vault | Service firewall rejects your source IP/subnet (network), or missing RBAC role (identity). The error body usually says which |
| SQL error 40615 / "client IP not allowed" | SQL firewall; add rule or use private endpoint |
| SQL error "public network access is disabled" | Calling the public endpoint; DNS isn't returning the private IP |
| Works locally, fails in Azure | Different DNS/network path; test from inside the app's environment |
| Works for a while, then intermittent failures under load | SNAT port exhaustion; use NAT gateway, reuse connections |

## 13. Cost Notes

Illustrative; check the pricing calculator:

- VNets, subnets, NSGs, route tables, VNet peering setup: no charge for the resource itself (peering bills data transfer).
- **Private endpoints**: hourly per endpoint plus per-GB processed. Ten services × dev/test/prod adds up.
- **Private DNS zones**: small monthly fee per zone plus queries.
- **NAT gateway**: hourly plus data processed, plus the public IP.
- **Front Door Premium** and **Application Gateway WAF v2** have meaningful fixed monthly base costs; don't leave them running in throwaway dev environments.
- **Premium tiers** required for private networking on some services (Service Bus Premium, APIM Premium/v2, Container Registry Premium) are often the largest hidden cost.
- Outbound data transfer (egress) to the internet is billed; inbound is generally free.

A pragmatic approach: dev uses public endpoints with Entra auth and tight firewall rules; test and prod use private endpoints. See "Cost Management & Avoiding Surprise Bills".

## 14. Common Mistakes

- Overlapping address spaces that block future peering or VPN connections.
- Creating a private endpoint but no private DNS zone (or not linking it to the VNet), so the app still resolves the public IP.
- Thinking VNet integration makes the app private (it's outbound only).
- Enabling "Allow Azure services and resources to access this server" on SQL, which allows any Azure tenant.
- Hard-coding private IPs in connection strings instead of using the normal host names.
- Disabling public access without a plan for developer and CI/CD access.
- Subnets too small for scale-out (App Service integration, Container Apps).
- Forgetting the Container Apps environment's network decision is fixed at creation.
- Relying on App Service outbound IPs for partner allow-lists instead of a NAT gateway.
- Leaving dangling CNAME records after deleting resources.

## 15. Practice

1. **Plan the address space.** Design a `/16` for the Claims platform with subnets for Container Apps, App Service integration, private endpoints and APIM, leaving room for a future AKS subnet. Write the CIDRs and usable IP counts.
   *Hint:* subtract 5 reserved addresses per subnet; avoid overlap with a typical on-prem `10.0.0.0/16`.

2. **Private SQL.** Create a private endpoint and DNS zone for `sql-claims-dev`, disable public access, and prove from the app's console that the name resolves to `10.20.x.x` and the API can still query claim 1002.
   *Hint:* `nslookup` from Kudu or `az containerapp exec`; check the dns-zone-group was created.

3. **Break and fix DNS.** Remove the VNet link from the private DNS zone and observe the error the Claims API logs. Restore it and confirm recovery.
   *Hint:* the error typically mentions public network access being disabled.

4. **Static outbound IP.** Attach a NAT gateway to the integration subnet, enable route-all on `app-claims-api-dev`, and call `https://api.ipify.org` from the app to see the NAT public IP.
   *Hint:* add a temporary diagnostic endpoint that does `await http.GetStringAsync("https://api.ipify.org")`.

5. **Pick the edge.** For each, choose Front Door, Application Gateway, Traffic Manager or Load Balancer: (a) global portal with WAF, (b) internal-only admin API in one region with WAF, (c) failover for a non-HTTP TCP service across regions, (d) distributing TCP traffic across VMs.
   *Answer:* (a) Front Door, (b) Application Gateway WAF v2, (c) Traffic Manager, (d) Load Balancer.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A VNet is a private regional network; subnets divide it; Azure reserves 5 IPs per subnet; avoid overlapping ranges.
- NSGs filter traffic by priority-ordered rules; use service tags instead of IP lists.
- PaaS services are public by default; restrict with firewalls, service endpoints or private endpoints, and always keep Entra ID auth.
- Private endpoint = private IP for one resource; needs a private DNS zone linked to the VNet so the normal host name resolves privately.
- VNet integration is for outbound traffic from App Service/Functions; private endpoints on the app are for inbound.
- Container Apps environment networking (VNet, internal) is chosen at creation.
- NAT gateway gives a static outbound IP and prevents SNAT exhaustion.
- Front Door = global L7 + WAF + CDN; Application Gateway = regional L7 + WAF in VNet; Traffic Manager = DNS; Load Balancer = L4.
- Troubleshoot DNS first, then network path, then firewall, then identity.
- Private networking has real costs (endpoints, Premium tiers, Front Door, WAF).

**Cheat sheet**

```bash
az network vnet create -g rg-claims-dev -n vnet-claims-dev --address-prefixes 10.20.0.0/16
az network vnet subnet create -g rg-claims-dev --vnet-name vnet-claims-dev -n snet-pe --address-prefixes 10.20.3.0/24
az network nsg rule create -g rg-claims-dev --nsg-name nsg-snet-pe -n allow-vnet --priority 100 \
  --direction Inbound --access Allow --protocol Tcp --source-address-prefixes VirtualNetwork --destination-port-ranges 443 1433
az network private-endpoint create -g rg-claims-dev -n pe-sql-claims-dev --vnet-name vnet-claims-dev --subnet snet-pe \
  --private-connection-resource-id $SQL_ID --group-id sqlServer --connection-name sql-conn
az network private-dns zone create -g rg-claims-dev -n privatelink.database.windows.net
az network private-dns link vnet create -g rg-claims-dev -n link-vnet --zone-name privatelink.database.windows.net \
  --virtual-network vnet-claims-dev --registration-enabled false
az network private-endpoint dns-zone-group create -g rg-claims-dev --endpoint-name pe-sql-claims-dev -n default \
  --private-dns-zone privatelink.database.windows.net --zone-name sql
az sql server update -g rg-claims-dev -n sql-claims-dev --enable-public-network false
az webapp vnet-integration add -g rg-claims-dev -n app-claims-api-dev --vnet vnet-claims-dev --subnet snet-appsvc-int
az containerapp env create -g rg-claims-dev -n cae-claims-dev --infrastructure-subnet-resource-id $SUBNET_ID --internal-only true
az network nat gateway create -g rg-claims-dev -n natgw-claims-dev --public-ip-addresses pip-natgw-claims
nslookup sql-claims-dev.database.windows.net      # expect privatelink CNAME → 10.x.x.x
```

**Checklist**

- [ ] Read CIDR notation and size subnets with the 5 reserved addresses in mind
- [ ] Create a VNet with delegated subnets for Container Apps and App Service integration
- [ ] Write NSG rules using service tags
- [ ] Explain service endpoints vs private endpoints and when to use each
- [ ] Create a private endpoint with a linked private DNS zone and disable public access
- [ ] Enable VNet integration for outbound traffic and explain that it does not make an app private
- [ ] Get a static outbound IP with a NAT gateway
- [ ] Choose between Front Door, Application Gateway, Traffic Manager and Load Balancer
- [ ] Add a custom domain with TXT validation and CNAME/A/alias records
- [ ] Troubleshoot DNS → network → firewall → identity in that order

**Interview questions (short answers)**

1. **What is a VNet?** A logically isolated private network in an Azure region where resources get private IPs and can communicate.
2. **How many usable IPs in a /24 subnet?** 251; Azure reserves 5 addresses in every subnet.
3. **What is an NSG?** A stateful set of priority-ordered allow/deny rules applied to subnets or NICs.
4. **What are service tags?** Microsoft-managed named groups of IP ranges (e.g. `AzureFrontDoor.Backend`) used in rules instead of hard-coded IPs.
5. **Service endpoint vs private endpoint?** A service endpoint restricts a public endpoint to traffic from your subnet; a private endpoint gives one resource a private IP in your VNet so public access can be disabled.
6. **Why do private endpoints need private DNS?** So the service's normal host name resolves to the private IP inside the VNet without changing connection strings.
7. **Does VNet integration make an App Service private?** No; it only routes outbound traffic into the VNet. Use a private endpoint or access restrictions for inbound.
8. **How do you get a static outbound IP for an app?** Attach a NAT gateway with a static public IP to the integration subnet and route all traffic through the VNet.
9. **Front Door vs Application Gateway?** Front Door is global, edge-based L7 with WAF and caching; Application Gateway is regional L7 with WAF deployed inside your VNet.
10. **When would you use Traffic Manager?** For DNS-based global routing or failover, especially for non-HTTP endpoints.
11. **What is Azure Load Balancer?** A regional layer 4 (TCP/UDP) load balancer for VMs and scale sets.
12. **CNAME vs A vs alias record?** A maps a name to an IP; CNAME maps a name to another name (not at the apex); Azure alias records point the apex at Azure resources.
13. **Why add a TXT record for a custom domain?** To prove domain ownership to the Azure service before binding it.
14. **What is subdomain takeover?** When a DNS record points to a deleted Azure resource name that an attacker can then claim; delete dangling records.
15. **First thing to check when an app can't reach a private SQL server?** DNS: confirm from the app's environment that the host name resolves to the private IP.
