# API Management

Azure API Management (APIM) is a managed API gateway: it sits in front of your APIs to authenticate callers, enforce rate limits and quotas, transform requests, cache responses and publish documentation. This page puts the Claims API behind `apim-claims-dev` and covers products, policies, versions, backend security, monitoring and when APIM is overkill.

## 1. What an API Gateway Does

Without a gateway, every client calls every backend directly, and every backend re-implements auth, throttling, logging and CORS. A gateway centralises these **cross-cutting concerns**.

```mermaid
graph LR
  P["Claims Portal (SPA)"] --> G["APIM gateway apim-claims-dev"]
  H["Hospital partner systems"] --> G
  M["Mobile app"] --> G
  G --> A["Claims API (ca-claims-api)"]
  G --> F["func-claims-dev (HTTP)"]
  G --> X["Legacy policy service"]
```

| Concern | Gateway does it once |
| --- | --- |
| Authentication | Validate JWTs, subscription keys, client certificates |
| Throttling | Rate limits and quotas per caller or product |
| Routing | One public host name, many backends; URL rewriting |
| Transformation | Add/remove headers, rewrite bodies, JSON ↔ XML |
| Caching | Cache GET responses at the edge of your backend |
| Versioning | `/v1`, `/v2` side by side |
| Observability | Request logs and metrics in one place |
| Developer experience | Developer portal with docs, try-it console, self-service keys |

The gateway is not a replacement for authorization inside the API: the Claims API still checks scopes/roles. The gateway is a first line of defence.

## 2. APIM Concepts

| Concept | Meaning | Claims example |
| --- | --- | --- |
| **Instance (service)** | The APIM resource: gateway + management plane + developer portal | `apim-claims-dev` → `https://apim-claims-dev.azure-api.net` |
| **API** | A set of operations mapped to a backend, with a URL suffix | `claims` API → `https://apim-claims-dev.azure-api.net/claims` |
| **Operation** | One method + path template | `GET /claims/{id}`, `POST /claims` |
| **Product** | Bundle of APIs offered to consumers with its own terms and policies | `Partner-Basic` (100 calls/min), `Internal` (unlimited) |
| **Subscription** | Grants a consumer access to a product (or API) with a **primary/secondary key** | Lifeline Hospital's subscription to `Partner-Basic` |
| **Policy** | XML pipeline applied to requests and responses | `validate-jwt`, `rate-limit-by-key` |
| **Backend** | A named backend definition (URL, credentials, circuit breaker, load-balancing pool) | `claims-api-backend` |
| **Named value** | Reusable setting in policies, can reference Key Vault | `{{tenant-id}}` |
| **Developer portal** | Auto-generated website for API consumers | docs + try-it for hospital partners |

**Subscription keys** are sent in the `Ocp-Apim-Subscription-Key` header (or `subscription-key` query string). They identify the caller for throttling and analytics; they are **not** a strong authentication mechanism on their own. Combine with OAuth 2.0 / JWT for real auth.

### Policy scopes and pipeline

Policies apply at four scopes, combined with `<base />`: **Global (all APIs) → Product → API → Operation**. Each policy document has four sections:

```xml
<policies>
  <inbound>   <!-- before forwarding to the backend: auth, limits, rewrite -->
    <base />
  </inbound>
  <backend>   <!-- how to forward: retries, backend selection -->
    <base />
  </backend>
  <outbound>  <!-- response going back to the client: headers, caching -->
    <base />
  </outbound>
  <on-error>  <!-- when anything fails -->
    <base />
  </on-error>
</policies>
```

`<base />` decides where the parent scope's policies run. Removing it silently drops global/product policies, a common mistake.

## 3. Tiers (Hedged)

APIM tiers change; check Microsoft Learn and the pricing calculator before choosing. Broad picture at the time of writing:

| Tier | Good for | Notes |
| --- | --- | --- |
| **Consumption** | Serverless, low or spiky traffic, Functions backends | Pay per call, scales automatically, no developer portal, limited features (e.g. no built-in cache, use external Redis) |
| **Developer** | Dev/test, evaluation | Full features, **no SLA**, not for production |
| **Basic / Standard / Premium** (classic) | Production | Premium adds multi-region, availability zones, full VNet injection, self-hosted gateways |
| **Basic v2 / Standard v2 / Premium v2** | Newer production tiers | Faster provisioning, scaling; Standard v2 supports VNet integration for outbound to private backends; feature set evolving |

Classic tiers can take **30–60+ minutes** to provision; v2 and Consumption are much faster. Use Developer or a v2 tier for learning; delete when done.

```bash
az apim create -g rg-claims-dev -n apim-claims-dev -l centralindia \
  --publisher-name "Claims Platform" --publisher-email admin@example.com \
  --sku-name Consumption

# Give APIM a system-assigned managed identity (for Key Vault named values and backend auth)
az apim update -g rg-claims-dev -n apim-claims-dev --set identity.type=SystemAssigned
```

```bicep
resource apim 'Microsoft.ApiManagement/service@2023-09-01-preview' = {
  name: 'apim-claims-dev'
  location: resourceGroup().location
  sku: {
    name: 'StandardV2'      // or 'Consumption', 'Developer', 'BasicV2'; check availability per region
    capacity: 1
  }
  identity: { type: 'SystemAssigned' }
  properties: {
    publisherName: 'Claims Platform'
    publisherEmail: 'admin@example.com'
  }
}
```

## 4. Importing the Claims API from OpenAPI

The Claims API (ASP.NET Core 10) exposes its OpenAPI document via `Microsoft.AspNetCore.OpenApi` at `/openapi/v1.json` (see the Web API section). Import it so APIM creates all operations automatically.

```bash
az apim api import -g rg-claims-dev --service-name apim-claims-dev \
  --api-id claims --path claims --display-name "Claims API" \
  --specification-format OpenApiJson \
  --specification-url https://ca-claims-api.<env-id>.centralindia.azurecontainerapps.io/openapi/v1.json \
  --service-url https://ca-claims-api.<env-id>.centralindia.azurecontainerapps.io \
  --protocols https --subscription-required true
```

In Bicep:

```bicep
resource claimsApi 'Microsoft.ApiManagement/service/apis@2023-09-01-preview' = {
  parent: apim
  name: 'claims'
  properties: {
    displayName: 'Claims API'
    path: 'claims'
    protocols: [ 'https' ]
    format: 'openapi+json-link'
    value: 'https://ca-claims-api.example.centralindia.azurecontainerapps.io/openapi/v1.json'
    serviceUrl: 'https://ca-claims-api.example.centralindia.azurecontainerapps.io'
    subscriptionRequired: true
  }
}
```

Now `GET https://apim-claims-dev.azure-api.net/claims/api/claims/1002` is forwarded to `https://ca-claims-api.../api/claims/1002`.

**Tips:** re-import when the OpenAPI spec changes (from CI/CD, see "CI/CD with GitHub Actions & Azure DevOps"); keep operation IDs stable; for an API in a private network, import from a file (`--specification-path openapi.json`) because APIM may not reach the URL.

### Products and subscriptions

```bash
az apim product create -g rg-claims-dev --service-name apim-claims-dev \
  --product-id partner-basic --product-name "Partner Basic" \
  --subscription-required true --approval-required true --state published

az apim product api add -g rg-claims-dev --service-name apim-claims-dev \
  --product-id partner-basic --api-id claims
```

A hospital partner signs up in the developer portal (or you create the subscription), receives keys, and calls with `Ocp-Apim-Subscription-Key: <key>`.

## 5. Policies with Examples

### validate-jwt against Entra ID

Reject requests without a valid Entra ID token before they reach the API. (`validate-azure-ad-token` is a simpler Entra-specific alternative.)

```xml
<inbound>
  <base />
  <validate-jwt header-name="Authorization" failed-validation-httpcode="401"
                failed-validation-error-message="Unauthorized" require-scheme="Bearer">
    <openid-config url="https://login.microsoftonline.com/{{tenant-id}}/v2.0/.well-known/openid-configuration" />
    <audiences>
      <audience>api://claims-api</audience>
    </audiences>
    <issuers>
      <issuer>https://login.microsoftonline.com/{{tenant-id}}/v2.0</issuer>
    </issuers>
    <required-claims>
      <claim name="scp" match="any" separator=" ">
        <value>Claims.Read</value>
        <value>Claims.Write</value>
      </claim>
    </required-claims>
  </validate-jwt>
</inbound>
```

`{{tenant-id}}` is a named value. The API should **still validate the token** itself (defence in depth); see "Microsoft Entra ID for Developers".

### rate-limit-by-key and quota-by-key

```xml
<inbound>
  <base />
  <!-- Short-term burst protection: 100 calls per 60 s per subscription -->
  <rate-limit-by-key calls="100" renewal-period="60"
                     counter-key="@(context.Subscription?.Id ?? context.Request.IpAddress)"
                     increment-condition="@(context.Response == null || context.Response.StatusCode < 500)"
                     remaining-calls-header-name="x-ratelimit-remaining"
                     retry-after-header-name="Retry-After" />
  <!-- Long-term allowance: 50,000 calls or 100 MB per 30 days per subscription -->
  <quota-by-key calls="50000" bandwidth="102400" renewal-period="2592000"
                counter-key="@(context.Subscription?.Id)" />
</inbound>
```

- **Rate limit** = short window (burst control), returns **429 Too Many Requests**.
- **Quota** = long window (billing/plan allowance), returns **403 Forbidden** when exceeded.
- The `*-by-key` variants let you key on anything: subscription, IP, a JWT claim (`context.Request.Headers.GetValueOrDefault("Authorization","").AsJwt()?.Subject`).
- Counters are approximate in multi-unit or multi-region deployments; not all tiers support every variant (check docs).

### cache-lookup and cache-store

Cache `GET /claims/hospitals` (hospital list changes rarely) for 10 minutes.

```xml
<!-- Operation scope: GET /hospitals -->
<policies>
  <inbound>
    <base />
    <cache-lookup vary-by-developer="false" vary-by-developer-groups="false" downstream-caching-type="none">
      <vary-by-query-parameter>city</vary-by-query-parameter>
    </cache-lookup>
  </inbound>
  <outbound>
    <base />
    <cache-store duration="600" />
  </outbound>
</policies>
```

Never cache per-user data with a shared key (e.g. a patient's claims) unless you vary by user. The built-in cache is per gateway unit; for Consumption or larger datasets configure an **external Redis cache** (see "Azure Cache for Redis" and "Caching" in System Design).

### set-header

```xml
<inbound>
  <base />
  <set-header name="X-Forwarded-Gateway" exists-action="override">
    <value>apim-claims-dev</value>
  </set-header>
  <set-header name="X-Correlation-Id" exists-action="skip">
    <value>@(context.RequestId.ToString())</value>
  </set-header>
</inbound>
<outbound>
  <base />
  <!-- Hide backend details -->
  <set-header name="X-Powered-By" exists-action="delete" />
  <set-header name="Server" exists-action="delete" />
</outbound>
```

### CORS

If the Claims Portal (a browser SPA on another origin) calls APIM directly, enable CORS at the gateway, typically at global or API scope.

```xml
<inbound>
  <cors allow-credentials="true">
    <allowed-origins>
      <origin>https://portal.claims.example.com</origin>
      <origin>http://localhost:4200</origin>
    </allowed-origins>
    <allowed-methods preflight-result-max-age="300">
      <method>GET</method>
      <method>POST</method>
      <method>PUT</method>
    </allowed-methods>
    <allowed-headers>
      <header>Authorization</header>
      <header>Content-Type</header>
    </allowed-headers>
  </cors>
  <base />
</inbound>
```

Remove `localhost` from production policies. Do not configure CORS in both APIM and the API with different rules; pick one place.

### Rewriting URLs

Expose a clean public path while the backend keeps its own routes.

```xml
<!-- Operation: GET /claims/{id}  →  backend GET /api/v1/claims/{id} -->
<inbound>
  <base />
  <rewrite-uri template="/api/v1/claims/{id}" copy-unmatched-params="true" />
</inbound>
```

### Mock responses

Let the portal team start before the backend exists. APIM returns the example from the OpenAPI definition.

```xml
<inbound>
  <base />
  <mock-response status-code="200" content-type="application/json" />
</inbound>
```

Or a fixed body with `return-response`:

```xml
<inbound>
  <return-response>
    <set-status code="200" reason="OK" />
    <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
    <set-body>{"claimId":1007,"patient":"Kavya Nair","hospital":"City Care","amount":15000,"status":"Pending"}</set-body>
  </return-response>
</inbound>
```

### Other useful policies

| Policy | Use |
| --- | --- |
| `retry` | Retry backend calls on 5xx |
| `ip-filter` | Allow/deny caller IPs |
| `check-header` | Require a header |
| `set-backend-service` | Route to a different backend (e.g. by header) |
| `json-to-xml` / `xml-to-json` | Bridge legacy SOAP/XML backends |
| `send-request` | Call another service mid-pipeline |
| `log-to-eventhub` | Stream custom logs to Event Hubs |
| `llm-token-limit` / `azure-openai-token-limit` | Token-based limits for AI backends (AI gateway features; check current names) |

## 6. Versions and Revisions

| | Version | Revision |
| --- | --- | --- |
| Purpose | **Breaking** change; consumers choose | **Non-breaking** change; safe edit and rollout |
| Consumer impact | New URL/header/query (`/claims/v2/...`) | None (current revision is what everyone sees) |
| Example | v2 changes the `amount` field to an object | Add a new optional operation or fix a policy |
| How | Version set with scheme: path, header (`Api-Version`), or query | Create revision, test via `;rev=2` in URL, then **make current** |

```bash
# Create a revision, test it, then make it current
az apim api revision create -g rg-claims-dev --service-name apim-claims-dev \
  --api-id claims --api-revision 2 --api-revision-description "Add GET /claims/{id}/documents"

# Test: https://apim-claims-dev.azure-api.net/claims;rev=2/api/claims/1002

az apim api release create -g rg-claims-dev --service-name apim-claims-dev \
  --api-id claims --api-revision 2 --notes "Documents endpoint"
```

APIM versioning sits on top of the API's own versioning (`Asp.Versioning` in the Web API section). Keep them aligned: APIM `v2` → backend `/api/v2`.

## 7. Backends and Managed Identity to the API

Define the backend once and reference it from policies:

```xml
<inbound>
  <base />
  <set-backend-service backend-id="claims-api-backend" />
  <!-- Get an Entra token for the Claims API using APIM's managed identity -->
  <authentication-managed-identity resource="api://claims-api" output-token-variable-name="msi-token" ignore-error="false" />
  <set-header name="X-Gateway-Token" exists-action="override">
    <value>@((string)context.Variables["msi-token"])</value>
  </set-header>
</inbound>
```

The simpler, common form (no output variable) sets the `Authorization: Bearer <token>` header automatically:

```xml
<authentication-managed-identity resource="api://claims-api" />
```

Note: if you forward the **caller's** JWT in `Authorization`, the managed identity token would overwrite it. Choose one model:

- **Pass-through user token**: APIM validates the user's JWT and forwards it; the API authorizes the user.
- **Gateway identity**: APIM authenticates as itself (managed identity) and passes user info in a header; the API trusts only APIM's identity. Use for service-to-service.

Backends can also define **circuit breakers** and **load-balanced pools** (several Container Apps or Azure OpenAI endpoints with priority/weight). Check docs for tier support.

**Named values from Key Vault** (with the APIM identity having `Key Vault Secrets User`):

```bash
az apim nv create -g rg-claims-dev --service-name apim-claims-dev \
  --named-value-id legacy-api-key --display-name legacy-api-key --secret true \
  --key-vault-secret-id https://kv-claims-dev.vault.azure.net/secrets/LegacyApiKey
```

## 8. Securing the Backend: Only Accept Traffic from APIM

If the Claims API is still publicly reachable, attackers just skip the gateway. Options, from weakest to strongest:

| Option | How | Notes |
| --- | --- | --- |
| Shared secret header | APIM adds `X-Gateway-Secret` from a Key Vault named value; API checks it | Easy, but a secret to rotate |
| Managed identity token | `authentication-managed-identity`; API validates audience and that the caller is APIM's identity (`azp`/`oid` claim) | No secrets; recommended baseline |
| IP restrictions | Allow only APIM's outbound IPs on App Service / Container Apps ingress | IPs can change on some tiers; combine with identity |
| Client certificate | APIM presents a cert, API requires it | Mutual TLS |
| Private networking | Backend has no public ingress; APIM reaches it via VNet (Premium/Developer injection or v2 VNet integration) | Strongest; see "Networking Basics for Developers" |

ASP.NET Core check for the managed identity approach:

```csharp
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("FromGateway", p => p
        .RequireAuthenticatedUser()
        .RequireClaim("oid", builder.Configuration["Apim:ManagedIdentityObjectId"]!));
```

App Service and Container Apps can also restrict inbound traffic by IP. APIM's outbound IPs depend on tier (and may be shared or change on Consumption/v2), so check your tier's outbound IP behaviour before relying on IP rules alone.

## 9. Self-Hosted Gateway (Briefly)

The **self-hosted gateway** is a container image of the APIM gateway you run yourself (Kubernetes, Docker, on-premises, other clouds) while managing it from Azure. Use it when APIs live on-premises or in another cloud and you want traffic to stay local but policies and management in one place. It is available on Premium and Developer tiers (check current docs) and connects outbound to Azure for configuration.

## 10. Monitoring with Application Insights

```bash
APPI_ID=$(az monitor app-insights component show -g rg-claims-dev -a appi-claims-dev --query id -o tsv)
# Create an APIM logger for App Insights, then enable diagnostics per API (portal or Bicep: service/loggers + apis/diagnostics)
```

```bicep
resource appi 'Microsoft.Insights/components@2020-02-02' existing = {
  name: 'appi-claims-dev'
}

resource apimLogger 'Microsoft.ApiManagement/service/loggers@2023-09-01-preview' = {
  parent: apim
  name: 'appi-logger'
  properties: {
    loggerType: 'applicationInsights'
    resourceId: appi.id
    credentials: {
      connectionString: appi.properties.ConnectionString
    }
  }
}

resource claimsDiag 'Microsoft.ApiManagement/service/apis/diagnostics@2023-09-01-preview' = {
  parent: claimsApi
  name: 'applicationinsights'
  properties: {
    loggerId: apimLogger.id
    alwaysLog: 'allErrors'
    sampling: { samplingType: 'fixed', percentage: 25 }
    httpCorrelationProtocol: 'W3C'
    verbosity: 'information'
  }
}
```

- **W3C correlation** makes APIM requests and the Claims API's requests appear in the same end-to-end transaction in Application Insights (see "Application Insights & Azure Monitor").
- Don't log request/response bodies by default (PII and cost). If you must, limit bytes and mask fields.
- APIM also has built-in **Analytics** (per API, operation, product, subscription) and **diagnostic settings** to send gateway logs to Log Analytics (`ApiManagementGatewayLogs` table).

## 11. Cost and When APIM Is Overkill

**Cost notes (illustrative):** Consumption is billed per million calls after a free allowance; Developer and v2/classic tiers are billed per unit-hour whether or not traffic flows. Premium is expensive and meant for multi-region enterprise use. Check the pricing calculator and see "Cost Management & Avoiding Surprise Bills".

**APIM is likely overkill when:**

- You have one API and one first-party client (the Claims Portal). ASP.NET Core already does JWT auth, rate limiting (`AddRateLimiter`), output caching and CORS.
- All you need is TLS, WAF and global routing: use **Front Door** (see "Networking Basics for Developers").
- You need service-to-service routing inside a cluster: use Container Apps ingress, Dapr or a YARP reverse proxy.

**APIM earns its cost when:**

- External partners (hospitals, insurers) consume your APIs and need keys, quotas, documentation and onboarding.
- Many APIs from many teams need consistent security and governance.
- You need to version, mock, monetize or front legacy (SOAP/XML) backends.
- You use it as an **AI gateway** for token limits and load balancing across Azure OpenAI deployments.

## 12. Common Mistakes

- Removing `<base />` and losing global or product policies.
- Treating subscription keys as authentication; they are identifiers, not proof of identity.
- Leaving the backend publicly reachable so callers can bypass APIM.
- Using the Developer tier in production (no SLA).
- Caching responses containing per-user data without varying by user.
- Logging full bodies with patient data into Application Insights.
- Hard-coding secrets in policy XML instead of Key Vault-backed named values.
- Editing policies only in the portal, so environments drift. Keep APIM config in Bicep/APIOps in source control.
- Configuring CORS in both APIM and the backend with conflicting rules.

## 13. Practice

1. **Import and call.** Create `apim-claims-dev` (Consumption or Developer), import the Claims API from its OpenAPI URL, create a subscription, and call `GET /claims/api/claims/1002` with the key using `curl`.
   *Hint:* `curl -H "Ocp-Apim-Subscription-Key: <key>" https://apim-claims-dev.azure-api.net/claims/api/claims/1002`.

2. **Rate limit.** Add `rate-limit-by-key` (5 calls / 60 s per subscription) at API scope. Loop 10 calls and observe 429s and the `Retry-After` header.
   *Hint:* `for i in $(seq 10); do curl -s -o /dev/null -w "%{http_code}\n" ...; done`.

3. **JWT validation.** Add `validate-jwt` for your Entra tenant and audience `api://claims-api`. Call without a token (401), then with a token from `az account get-access-token --scope api://claims-api/.default` (200, if your app registration allows it).
   *Hint:* Check the `aud` and `iss` claims at jwt.ms if validation fails.

4. **Mock first.** Add a new operation `GET /claims/{id}/timeline` with a `mock-response` policy so the portal team can build against it. Later remove the mock and point it at the real backend via a new revision.
   *Hint:* Revisions let you test with `;rev=2` before releasing.

5. **Lock down the backend.** Configure `authentication-managed-identity` in APIM and an authorization policy in the Claims API that only accepts tokens whose `oid` is APIM's identity. Confirm a direct call to the Container App fails.
   *Hint:* Get APIM's principal ID with `az apim show --query identity.principalId`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- APIM = gateway (runtime) + management plane + developer portal.
- APIs contain operations; products bundle APIs; subscriptions grant access to products with keys.
- Policies run in inbound → backend → outbound → on-error, at global → product → API → operation scopes; `<base />` controls inheritance.
- Subscription keys identify callers; use `validate-jwt` / `validate-azure-ad-token` for real authentication and still validate in the API.
- Rate limit (short window, 429) vs quota (long window, 403).
- Versions for breaking changes, revisions for safe non-breaking changes.
- Lock down the backend (managed identity, IP restrictions, private networking) so APIM cannot be bypassed.
- Tiers change (Consumption, Developer, classic, v2); Developer has no SLA; classic tiers provision slowly.
- APIM is overkill for one API with one first-party client.

**Cheat sheet**

```bash
az apim create -g rg-claims-dev -n apim-claims-dev -l centralindia \
  --publisher-name "Claims Platform" --publisher-email admin@example.com --sku-name Consumption
az apim api import -g rg-claims-dev --service-name apim-claims-dev --api-id claims --path claims \
  --specification-format OpenApiJson --specification-url https://<api-host>/openapi/v1.json \
  --service-url https://<api-host>
az apim product create -g rg-claims-dev --service-name apim-claims-dev --product-id partner-basic \
  --product-name "Partner Basic" --subscription-required true --state published
az apim product api add -g rg-claims-dev --service-name apim-claims-dev --product-id partner-basic --api-id claims
az apim api revision create -g rg-claims-dev --service-name apim-claims-dev --api-id claims --api-revision 2
az apim api release create -g rg-claims-dev --service-name apim-claims-dev --api-id claims --api-revision 2
curl -H "Ocp-Apim-Subscription-Key: <key>" https://apim-claims-dev.azure-api.net/claims/api/claims/1002
```

```xml
<inbound>
  <base />
  <validate-jwt header-name="Authorization" failed-validation-httpcode="401">
    <openid-config url="https://login.microsoftonline.com/{{tenant-id}}/v2.0/.well-known/openid-configuration" />
    <audiences><audience>api://claims-api</audience></audiences>
  </validate-jwt>
  <rate-limit-by-key calls="100" renewal-period="60" counter-key="@(context.Subscription.Id)" />
  <quota-by-key calls="50000" renewal-period="2592000" counter-key="@(context.Subscription.Id)" />
  <cache-lookup vary-by-developer="false" vary-by-developer-groups="false" />
  <rewrite-uri template="/api/v1/claims/{id}" />
  <set-backend-service backend-id="claims-api-backend" />
  <authentication-managed-identity resource="api://claims-api" />
</inbound>
<outbound>
  <base />
  <cache-store duration="600" />
  <set-header name="X-Powered-By" exists-action="delete" />
</outbound>
```

**Checklist**

- [ ] Explain what an API gateway centralises and what it should not replace
- [ ] Create an APIM instance on a sensible tier for dev
- [ ] Import the Claims API from its OpenAPI document
- [ ] Create a product and subscription and call the API with a key
- [ ] Write `validate-jwt`, `rate-limit-by-key`, `quota-by-key` and caching policies
- [ ] Use revisions for safe changes and versions for breaking ones
- [ ] Use APIM's managed identity to call the backend and lock the backend down
- [ ] Send APIM telemetry to Application Insights with W3C correlation
- [ ] Decide whether APIM is justified for a given system

**Interview questions (short answers)**

1. **What is Azure API Management?** A managed API gateway with a management plane and developer portal for publishing, securing, transforming and monitoring APIs.
2. **API vs product vs subscription?** An API groups operations for a backend; a product bundles APIs for consumers; a subscription grants a consumer access to a product with keys.
3. **Are subscription keys authentication?** They identify the calling app for access and throttling but are shared secrets; use OAuth 2.0/JWT validation for real authentication.
4. **What are the policy sections?** Inbound, backend, outbound and on-error.
5. **What does `<base />` do?** Inserts the policies from the parent scope at that point; removing it skips them.
6. **Rate limit vs quota?** Rate limit caps calls in a short window (429); quota caps calls or bandwidth over a long period (403).
7. **Version vs revision?** Versions are for breaking changes that consumers opt into; revisions are non-breaking changes you test and then make current.
8. **How does APIM validate Entra ID tokens?** With `validate-jwt` (or `validate-azure-ad-token`) using the tenant's OpenID configuration, audience, issuer and required claims.
9. **How do you stop clients bypassing APIM?** Private networking, IP restrictions to APIM's IPs, and/or requiring APIM's managed identity token or a client certificate at the backend.
10. **What is the Consumption tier good for?** Serverless, pay-per-call scenarios with low or spiky traffic; it has fewer features (no built-in cache or developer portal).
11. **Why not use the Developer tier in production?** It has no SLA and limited capacity.
12. **What is the self-hosted gateway?** A containerised APIM gateway you run on-premises or in other clouds, managed from Azure.
13. **How do you mock an API in APIM?** Use the `mock-response` policy (returns OpenAPI examples) or `return-response` with a fixed body.
14. **How do you correlate APIM and backend telemetry?** Enable Application Insights diagnostics with W3C correlation so trace context flows to the backend.
15. **When is APIM overkill?** When you have a single API used only by your own front end; ASP.NET Core middleware plus Front Door often suffices.
