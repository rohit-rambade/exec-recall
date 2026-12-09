# Microsoft Entra ID for Developers

Microsoft Entra ID (formerly Azure Active Directory) from a developer's point of view: tenants, app registrations and service principals, credentials, app roles and scopes, tokens, protecting the Claims API with `Microsoft.Identity.Web`, role-based authorization, a SPA and a daemon calling the API, consent, multi-tenant apps and Entra External ID. For the protocol details see "OAuth 2.0 & OpenID Connect" in the Security section.

## 1. What Entra ID Is

**Microsoft Entra ID** is Microsoft's cloud identity provider. It stores users, groups and applications, signs people in (with MFA, Conditional Access, passwordless) and issues **OAuth 2.0 / OpenID Connect tokens** that your APIs validate. It is also the identity system behind Azure itself: every `az login`, every managed identity and every RBAC role assignment is an Entra identity.

| Concept | Meaning |
| --- | --- |
| **Tenant** | One dedicated instance of Entra ID for an organisation, identified by a tenant ID (GUID) and domains like `contoso.onmicrosoft.com` |
| **User** | Member (employee) or guest (B2B, from another tenant) |
| **Group** | Security or Microsoft 365 group; assign app roles and Azure RBAC to groups, not individuals |
| **Application (app registration)** | The global definition of your app: client ID, redirect URIs, credentials, exposed scopes and app roles |
| **Service principal (enterprise application)** | The app's instance in a specific tenant; holds role assignments, consent grants and user assignment |
| **Managed identity** | A special service principal for Azure resources with credentials managed by Azure (see "Managed Identities & Azure RBAC") |
| **Microsoft Graph** | The API (`graph.microsoft.com`) to read and manage users, groups and apps |

**Naming:** "Azure AD", "AAD" and "Azure Active Directory" in older docs, packages and claims (e.g. the `AzureAd` config section) all mean Entra ID. Azure AD B2C and Entra External ID are separate customer-identity offerings (section 11).

## 2. App Registrations vs Enterprise Applications

```mermaid
graph LR
  REG["App registration (application object) in home tenant: claims-api"] --> SP1["Service principal in home tenant"]
  REG --> SP2["Service principal in customer tenant (multi-tenant only)"]
  SP1 --> RA["User and group role assignments, consent grants"]
```

| | App registration (application object) | Enterprise application (service principal) |
| --- | --- | --- |
| Portal blade | Entra ID > App registrations | Entra ID > Enterprise applications |
| Exists | Once, in the home tenant | Once per tenant where the app is used |
| Holds | Client ID, redirect URIs, credentials, exposed API scopes, app role definitions, token configuration | Assignments of users/groups to app roles, "assignment required", admin consent, sign-in logs |
| Analogy | The class | The object instance in each tenant |

For the Claims platform you register **two apps** in your tenant:

| App registration | Type | Purpose |
| --- | --- | --- |
| `claims-api` | Web API (resource) | Exposes scope `Claims.Read`/`Claims.Write` and app roles `Claims.Officer`, `Claims.Admin`; Application ID URI `api://<claims-api-client-id>` |
| `claims-portal` | SPA (public client) | Angular/React portal; redirect URI `https://swa-claims-portal...azurestaticapps.net` and `http://localhost:4200`; requests tokens for `claims-api` |

A third, `claims-batch`, appears in section 8 for a daemon.

## 3. Credentials: Secrets, Certificates, Federation, Managed Identity

**Public clients** (SPAs, mobile, desktop) cannot keep a secret and use **PKCE** instead. **Confidential clients** (web apps, APIs calling other APIs, daemons) prove their identity with a credential.

| Credential | How it works | Risk | Recommendation |
| --- | --- | --- | --- |
| **Client secret** | A password string | Leaks in config, logs, Git; expires and breaks prod | Avoid; if unavoidable, store in Key Vault, short expiry, rotate |
| **Certificate** | App signs a JWT assertion with its private key | Private key must be protected | Better; keep the cert in Key Vault |
| **Federated identity credential** (workload identity federation) | Trusts tokens from another issuer (GitHub Actions OIDC, Kubernetes, another cloud) | Trust config must be specific (repo, branch, environment) | Best for CI/CD and workloads outside Azure |
| **Managed identity** | Azure manages credentials for Azure-hosted workloads | None to manage | Best for anything running in Azure |

Microsoft Graph and many organisations now restrict or audit new client secrets; plan for certificates, federation or managed identity from the start.

## 4. Scopes, App Roles and the Two Kinds of Permission

| | Delegated permission (scope) | Application permission (app role for apps) |
| --- | --- | --- |
| Who is acting | An app **on behalf of a signed-in user** | An app **as itself**, no user |
| Token claim | `scp` (space-separated scopes) | `roles` |
| Example | Portal calls `Claims.Read` for the signed-in officer | Nightly batch job reads all claims |
| Effective permission | Intersection of what the app was granted and what the user can do | Whatever the app was granted |
| Consent | User or admin | Admin only |

**App roles** are defined on the API's app registration and can be assigned to **users/groups** (appear in user tokens as `roles`) and/or to **applications** (appear in app-only tokens as `roles`).

**Defining the Claims roles** (app registration > App roles, or the manifest):

```json
{
  "appRoles": [
    {
      "allowedMemberTypes": [ "User" ],
      "displayName": "Claims Officer",
      "description": "Can view and approve claims up to their limit",
      "value": "Claims.Officer",
      "id": "11111111-1111-1111-1111-111111111111",
      "isEnabled": true
    },
    {
      "allowedMemberTypes": [ "User" ],
      "displayName": "Claims Admin",
      "description": "Full access to claims, policies and hospitals",
      "value": "Claims.Admin",
      "id": "22222222-2222-2222-2222-222222222222",
      "isEnabled": true
    },
    {
      "allowedMemberTypes": [ "Application" ],
      "displayName": "Claims Batch Processor",
      "description": "Daemon access to process claims",
      "value": "Claims.Process.All",
      "id": "33333333-3333-3333-3333-333333333333",
      "isEnabled": true
    }
  ]
}
```

```bash
# Create the API app registration with app roles from a file (ids must be new GUIDs)
az ad app create --display-name claims-api --sign-in-audience AzureADMyOrg --app-roles @roles.json
API_APP_ID=$(az ad app list --display-name claims-api --query "[0].appId" -o tsv)
az ad app update --id $API_APP_ID --identifier-uris "api://$API_APP_ID"
az ad sp create --id $API_APP_ID                     # the service principal (enterprise app)
```

Exposing **delegated scopes** (`Claims.Read`, `Claims.Write`) is easiest in the portal (App registration > Expose an API > Add a scope) or in Bicep/Terraform with the Microsoft Graph provider.

**Assign roles to groups**, not people: create `grp-claims-officers` and `grp-claims-admins`, then in the enterprise application > Users and groups, assign each group its role. Turn on **Assignment required** so only assigned users can get tokens for the app. (Assigning groups to app roles may need a premium Entra licence; check current licensing.)

## 5. The v2 Endpoint and Tokens

The Microsoft identity platform (v2.0) endpoints for a tenant:

```text
Authority:     https://login.microsoftonline.com/{tenant-id}/v2.0
Authorize:     https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/authorize
Token:         https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token
Metadata:      https://login.microsoftonline.com/{tenant-id}/v2.0/.well-known/openid-configuration
Keys (JWKS):   https://login.microsoftonline.com/{tenant-id}/discovery/v2.0/keys
```

| Token | For | Audience (`aud`) | Who reads it |
| --- | --- | --- | --- |
| **ID token** | Proves who signed in (OpenID Connect) | The client app | The client only; **never send to an API** |
| **Access token** | Calls an API | The API (`api://<claims-api-client-id>` or its client ID) | The API validates it; clients must treat it as opaque |
| **Refresh token** | Gets new access tokens | Entra ID | MSAL manages it |

**Claims in an access token for the Claims API** (illustrative):

```json
{
  "aud": "api://<claims-api-client-id>",
  "iss": "https://login.microsoftonline.com/<tenant-id>/v2.0",
  "tid": "<tenant-id>",
  "oid": "<user-object-id>",
  "preferred_username": "anita@contoso.com",
  "name": "Anita Sharma",
  "scp": "Claims.Read Claims.Write",
  "roles": [ "Claims.Officer" ],
  "azp": "<claims-portal-client-id>",
  "ver": "2.0",
  "exp": 1765300000
}
```

- **Use `oid` (+ `tid`) as the stable user key**, not email or `preferred_username` (those can change and are not unique across tenants).
- The access token version (v1 or v2 format) is set by the **API's** registration (`requestedAccessTokenVersion` in the manifest), not by which endpoint the client calls. Set it to 2 for new APIs.
- **Scope string for requesting a token:** `api://<claims-api-client-id>/Claims.Read` for delegated; `api://<claims-api-client-id>/.default` for client credentials.
- A token for Microsoft Graph cannot be validated by your API (and you should not try); request a token whose audience is your API.
- Group claims: if users are in many groups the token gets a "groups overage" link instead of the list; prefer app roles.

## 6. Protecting the Claims API with Microsoft.Identity.Web

```bash
dotnet add package Microsoft.Identity.Web
```

```json
{
  "AzureAd": {
    "Instance": "https://login.microsoftonline.com/",
    "TenantId": "<tenant-id>",
    "ClientId": "<claims-api-client-id>",
    "Audience": "api://<claims-api-client-id>"
  }
}
```

```csharp
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Identity.Web;

var builder = WebApplication.CreateBuilder(args);

// Validates issuer, audience, signature (keys from the metadata endpoint), lifetime.
// Also maps the "roles" claim so [Authorize(Roles = ...)] and RequireRole work.
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddMicrosoftIdentityWebApi(builder.Configuration.GetSection("AzureAd"));

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("ClaimsOfficer", p => p.RequireRole("Claims.Officer", "Claims.Admin"))
    .AddPolicy("ClaimsAdmin",   p => p.RequireRole("Claims.Admin"))
    .AddPolicy("ClaimsBatch",   p => p.RequireRole("Claims.Process.All"))
    .AddPolicy("ReadClaims",    p => p.RequireScopeOrAppPermission(
        allowedScopeValues: ["Claims.Read"],
        allowedAppPermissionValues: ["Claims.Process.All"]));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

var claims = app.MapGroup("/claims").RequireAuthorization();

claims.MapGet("/{id:int}", async (int id, ClaimsDbContext db) =>
        await db.Claims.FindAsync(id) is { } c ? Results.Ok(c) : Results.NotFound())
    .RequireAuthorization("ReadClaims");

claims.MapPut("/{id:int}/approve", async (int id, ClaimsDbContext db, HttpContext http) =>
    {
        var claim = await db.Claims.FindAsync(id);
        if (claim is null) return Results.NotFound();
        claim.Status = "Approved";
        claim.ApprovedBy = http.User.GetObjectId();          // oid, from Microsoft.Identity.Web
        await db.SaveChangesAsync();
        return Results.Ok(claim);
    })
    .RequireAuthorization("ClaimsOfficer");

claims.MapDelete("/{id:int}", (int id) => Results.NoContent())
    .RequireAuthorization("ClaimsAdmin");

app.Run();
```

**Controller style** works the same:

```csharp
[Authorize]
[ApiController]
[Route("claims")]
public class ClaimsController : ControllerBase
{
    [HttpPut("{id:int}/approve")]
    [Authorize(Roles = "Claims.Officer,Claims.Admin")]   // comma = either role
    public IActionResult Approve(int id) => Ok();

    [HttpGet]
    [RequiredScope("Claims.Read")]                       // delegated scope check
    public IActionResult List() => Ok();
}
```

**What happens on each request:** the JWT bearer handler reads `Authorization: Bearer <token>`, downloads and caches the signing keys from the tenant metadata, validates signature, `iss`, `aud`, `exp`/`nbf`, builds a `ClaimsPrincipal`, then authorization policies check `roles`/`scp`. Failures return **401** (no/invalid token) or **403** (valid token, missing role/scope).

**Resource-level rules** (an officer can approve only up to 50,000, or only claims from their hospital) belong in your code or resource-based authorization handlers; app roles are coarse-grained. See "Authorization Models" in the Security section.

## 7. The Claims Portal (SPA) Calling the API: Auth Code + PKCE with MSAL

The SPA uses **authorization code flow with PKCE** through MSAL.js. Register `claims-portal` as a **Single-page application** platform with its redirect URIs, and add an API permission for `claims-api` `Claims.Read`/`Claims.Write`.

```mermaid
sequenceDiagram
  participant User as Officer
  participant Spa as Claims Portal
  participant Entra as Entra ID
  participant Api as Claims API
  User->>Spa: Open portal
  Spa->>Entra: Redirect to authorize (code_challenge, scope Claims.Read)
  Entra->>User: Sign in, MFA, consent if needed
  Entra-->>Spa: Redirect with authorization code
  Spa->>Entra: POST token (code + code_verifier)
  Entra-->>Spa: ID token, access token (aud claims-api), refresh token
  Spa->>Api: GET /claims/1007 (Bearer access token)
  Api-->>Spa: 200 claim 1007 Kavya Nair, City Care, 15000, Pending
```

```ts
// Angular: app.config.ts with @azure/msal-angular (simplified)
import { PublicClientApplication, InteractionType } from '@azure/msal-browser';
import { MsalInterceptorConfiguration } from '@azure/msal-angular';

export const msalInstance = new PublicClientApplication({
  auth: {
    clientId: '<claims-portal-client-id>',
    authority: 'https://login.microsoftonline.com/<tenant-id>',
    redirectUri: window.location.origin,
  },
  cache: { cacheLocation: 'sessionStorage' },
});

export const msalInterceptorConfig: MsalInterceptorConfiguration = {
  interactionType: InteractionType.Redirect,
  protectedResourceMap: new Map([
    ['https://apim-claims-dev.azure-api.net/claims', ['api://<claims-api-client-id>/Claims.Read']],
  ]),
};
// The MsalInterceptor attaches the access token to matching HttpClient calls;
// MsalGuard protects routes. React uses @azure/msal-react with useMsal()/acquireTokenSilent.
```

**Notes:** SPAs get refresh tokens with a limited lifetime; MSAL renews silently. Never put a client secret in a SPA. For an alternative that keeps tokens out of the browser, use a Backend-for-Frontend (BFF) pattern with cookie auth (see "OAuth 2.0 & OpenID Connect").

**Web API calling another API (on-behalf-of):** if the Claims API must call Microsoft Graph or another API as the user, use the OBO flow: `.EnableTokenAcquisitionToCallDownstreamApi().AddInMemoryTokenCaches()` in Microsoft.Identity.Web, with a confidential credential (certificate or managed identity as federated credential).

## 8. Daemon App with Client Credentials

A nightly job (`claims-batch`) processes claims with no user. It uses the **client credentials** flow and receives the **application** role `Claims.Process.All`.

**Setup:** register `claims-batch`, add API permission > My APIs > `claims-api` > **Application permissions** > `Claims.Process.All`, then **grant admin consent**.

```csharp
// Running outside Azure: certificate credential via MSAL
using Microsoft.Identity.Client;

var cert = /* load X509Certificate2 from Key Vault or the cert store */;
var app = ConfidentialClientApplicationBuilder.Create("<claims-batch-client-id>")
    .WithAuthority("https://login.microsoftonline.com/<tenant-id>")
    .WithCertificate(cert)
    .Build();

AuthenticationResult result = await app
    .AcquireTokenForClient(["api://<claims-api-client-id>/.default"])   // .default = all granted app permissions
    .ExecuteAsync();

using var http = new HttpClient();
http.DefaultRequestHeaders.Authorization = new("Bearer", result.AccessToken);
var pending = await http.GetStringAsync("https://app-claims-api-dev.azurewebsites.net/claims?status=Pending");
```

```csharp
// Running in Azure (Function, Container App job): use managed identity, no credential at all
using Azure.Core;
using Azure.Identity;

var credential = new DefaultAzureCredential();
AccessToken token = await credential.GetTokenAsync(
    new TokenRequestContext(["api://<claims-api-client-id>/.default"]));
```

For the managed identity case, assign the API's app role to the managed identity's service principal (via Graph: `POST /servicePrincipals/{api-sp-id}/appRoleAssignedTo`):

```bash
az rest --method POST \
  --uri "https://graph.microsoft.com/v1.0/servicePrincipals/<claims-api-sp-object-id>/appRoleAssignedTo" \
  --body '{ "principalId": "<managed-identity-object-id>", "resourceId": "<claims-api-sp-object-id>", "appRoleId": "33333333-3333-3333-3333-333333333333" }'
```

## 9. Consent

**Consent** is the record that a user or admin allowed an app to access something on their behalf.

| Type | Who | When |
| --- | --- | --- |
| **User consent** | Each user, at first sign-in | Low-risk delegated scopes, if tenant policy allows user consent |
| **Admin consent** | Privileged admin, once for the whole tenant | Application permissions (always), high-privilege delegated scopes, when user consent is disabled |
| **Pre-authorized clients** | Configured on the API ("Authorized client applications") | Your own SPA should not show a consent prompt for your own API |

Many organisations disable user consent, so your app fails with "Need admin approval". Plan for an admin to grant consent (`https://login.microsoftonline.com/<tenant-id>/adminconsent?client_id=<client-id>`) or use pre-authorization for first-party clients.

## 10. Single-Tenant vs Multi-Tenant

| | Single-tenant (`AzureADMyOrg`) | Multi-tenant (`AzureADMultipleOrgs`) |
| --- | --- | --- |
| Who can sign in | Users in your tenant (and invited guests) | Users from any Entra tenant |
| Authority | `login.microsoftonline.com/{tenant-id}` | `login.microsoftonline.com/organizations` (or `common` to include personal Microsoft accounts) |
| Issuer validation | Fixed issuer | Must validate issuer per tenant and **restrict to known/onboarded tenants** (`tid` allow-list) |
| Service principals | One, in your tenant | One per customer tenant, created on first consent |
| Use case | Internal Claims platform | SaaS sold to other insurers |

The internal Claims platform is **single-tenant**. A common bug in multi-tenant APIs is accepting tokens from **any** tenant; Microsoft.Identity.Web validates the issuer format, but your app must still decide which tenants are customers.

## 11. Entra External ID for Customer-Facing Apps

If **patients** (not employees) should sign in to a customer portal to track claim 1002, use a **customer identity** (CIAM) solution rather than your workforce tenant:

- **Microsoft Entra External ID** (external tenant configuration) is Microsoft's current CIAM offering: self-service sign-up, social and email-OTP sign-in, branding, user flows; apps use the same MSAL and Microsoft.Identity.Web libraries.
- **Azure AD B2C** is the older CIAM product; Microsoft has announced it is no longer available to new customers. Existing tenants are supported for a period; check current Microsoft Learn docs before choosing.
- **B2B collaboration** (guest users) is for partners such as hospital staff accessing your workforce apps, not for consumers.

Feature sets, pricing (per monthly active user, with a free tier) and naming change; verify in current docs.

## 12. Common Mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Sending the **ID token** to the API | Wrong audience; insecure design | Request an access token for the API scope |
| Validating a Graph token in your API | Validation fails (Graph tokens are not for you) | Request a token with your API as audience |
| Wrong `Audience`/`ClientId` in `AzureAd` config | Every call 401 `IDX10214` audience invalid | Match the `aud` claim (decode the token at jwt.ms) |
| Using `preferred_username`/email as user key | Duplicates, takeovers when emails change | Use `oid` + `tid` |
| Client secret in `appsettings.json` or a SPA | Leaked credentials | Managed identity, certificates, federation, Key Vault |
| Secret expires in production | Outage | Monitor expiry; prefer non-expiring-by-design options (managed identity) |
| Using groups claims for authorization in big orgs | Groups overage, token bloat | App roles assigned to groups |
| `[Authorize]` without role/scope checks | Any user in the tenant can call everything | Policies per endpoint; assignment required |
| Multi-tenant API accepting all tenants | Strangers call your API | Allow-list `tid` |
| Requesting `.default` and expecting delegated scopes to be dynamic | Confusing consent | `.default` = statically configured permissions |
| Clock skew/caching issues ignored | Intermittent 401s | Let the handler cache keys; don't hard-code signing keys |

## 13. Practice

1. **Register the API.** Create `claims-api` with app roles `Claims.Officer`, `Claims.Admin`, `Claims.Process.All`, set its Application ID URI and expose `Claims.Read` and `Claims.Write`. Set `requestedAccessTokenVersion` to 2.
2. **Protect the API.** Add `AddMicrosoftIdentityWebApi` to the Claims API, protect `PUT /claims/{id}/approve` with the `ClaimsOfficer` policy, and verify: no token = 401, token without role = 403, officer token = 200.
   *Hint:* get a test token with `az account get-access-token --scope api://<claims-api-client-id>/Claims.Read` after adding the Azure CLI's client ID as an authorized client application, or use the SPA.
3. **Assign roles via groups.** Create `grp-claims-officers`, assign it `Claims.Officer` on the enterprise app, enable "Assignment required", sign in as a member and decode the token at jwt.ms to see `roles`.
4. **Daemon.** Register `claims-batch`, grant `Claims.Process.All` application permission with admin consent, and call `GET /claims?status=Pending` with a client-credentials token. Confirm the token has `roles` but no `scp`.
5. **Break it on purpose.** Change `Audience` to a wrong value and read the 401 `WWW-Authenticate` header and logs; then fix it.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Entra ID (formerly Azure AD) is the identity provider for users, apps and Azure itself.
- App registration = global app definition; enterprise application = service principal instance per tenant.
- Prefer managed identity, federated credentials or certificates over client secrets.
- Delegated permissions (scopes, `scp`) act for a user; application permissions (app roles, `roles`) act as the app.
- App roles assigned to groups are the cleanest way to do role-based authorization.
- ID tokens are for the client; access tokens are for the API; the API validates `aud`, `iss`, signature and lifetime.
- `AddMicrosoftIdentityWebApi` plus authorization policies protects the Claims API.
- SPAs use auth code + PKCE via MSAL; daemons use client credentials with `/.default`.
- Single-tenant for internal apps; multi-tenant APIs must restrict tenants.
- Customer sign-in belongs in Entra External ID, not the workforce tenant.

**Cheat sheet**

```bash
az ad app create --display-name claims-api --sign-in-audience AzureADMyOrg --app-roles @roles.json
az ad app update --id <app-id> --identifier-uris "api://<app-id>"
az ad sp create --id <app-id>
az ad app list --display-name claims-api --query "[].{appId:appId, id:id}" -o table
az ad sp show --id <app-id> --query "{objectId:id, appRoles:appRoles[].value}"
az account get-access-token --scope "api://<app-id>/.default" --query accessToken -o tsv
```

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddMicrosoftIdentityWebApi(builder.Configuration.GetSection("AzureAd"));
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("ClaimsOfficer", p => p.RequireRole("Claims.Officer", "Claims.Admin"));
app.MapPut("/claims/{id:int}/approve", Approve).RequireAuthorization("ClaimsOfficer");
var userId = User.GetObjectId();                    // oid
await new DefaultAzureCredential().GetTokenAsync(new(["api://<claims-api-client-id>/.default"]));
```

**Checklist**

- [ ] Explain tenant, user, group, app registration and service principal
- [ ] Register `claims-api` and `claims-portal`
- [ ] Define app roles and assign them to groups
- [ ] Expose delegated scopes and pre-authorize the portal
- [ ] Protect the API with `Microsoft.Identity.Web` and role policies
- [ ] Call the API from a SPA with MSAL (auth code + PKCE)
- [ ] Call the API from a daemon with client credentials
- [ ] Decode tokens and check `aud`, `iss`, `scp`, `roles`, `oid`
- [ ] Avoid client secrets: use managed identity, certificates or federation

**Interview questions (short answers)**

1. **App registration vs enterprise application?** The app registration is the global definition (client ID, credentials, roles, scopes) in the home tenant; the enterprise application is its service principal in each tenant, holding assignments and consent.
2. **ID token vs access token?** ID token proves user identity to the client; access token authorizes calls to an API and has the API as audience.
3. **Scopes vs app roles?** Scopes are delegated permissions (app acting for a user, `scp` claim); app roles are roles for users or apps (`roles` claim), and application permissions are app roles assigned to apps.
4. **Which flow should a SPA use?** Authorization code with PKCE via MSAL.js; never implicit flow or a client secret.
5. **Which flow for a background service with no user?** Client credentials, requesting `api://<api>/.default`, with application permissions granted by admin consent.
6. **What does `AddMicrosoftIdentityWebApi` validate?** Token signature using tenant keys, issuer, audience, lifetime; it also maps the `roles` claim for role checks.
7. **401 vs 403?** 401 = no or invalid token; 403 = valid token but insufficient role or scope.
8. **Which claim identifies a user?** `oid` (with `tid` in multi-tenant apps), not email.
9. **Why avoid client secrets?** They leak and expire; managed identity, certificates or federated credentials are safer.
10. **What is admin consent?** A tenant-wide approval by an admin, required for application permissions and high-privilege scopes.
11. **What is `.default`?** A scope meaning "all permissions statically configured for this app on that resource", required for client credentials.
12. **Risk of a multi-tenant API?** Accepting tokens from any tenant; you must restrict to known tenants.
13. **What is the on-behalf-of flow?** An API exchanges the user's incoming token for a token to call a downstream API as the same user.
14. **What is Entra External ID?** Microsoft's customer identity (CIAM) offering for consumer-facing apps, successor for new customers to Azure AD B2C.
15. **Why use app roles instead of group claims?** App roles are app-specific, readable names, avoid groups overage and token bloat, and can be assigned to groups anyway.
