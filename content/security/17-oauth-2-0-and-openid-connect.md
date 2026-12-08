# OAuth 2.0 & OpenID Connect

OAuth 2.0 lets an application get limited access to an API on a user's behalf without handling their password; OpenID Connect (OIDC) adds a standard way to sign the user in. This page covers the roles, the flows that are still recommended (authorization code + PKCE, client credentials, device code, refresh tokens) and the deprecated ones, scopes, redirect URI validation, `state` and `nonce`, ID vs access tokens, the BFF pattern, ASP.NET Core setup with common identity providers, and the mistakes that cause real breaches.

## 1. OAuth 2.0 Roles

| Role | Meaning | Claims platform example |
| --- | --- | --- |
| Resource owner | The user who owns the data | A claims officer at City Care |
| Client | The app requesting access | React Claims Portal (via its BFF), Angular portal, a mobile app |
| Authorization server (AS) | Authenticates the user, gets consent, issues tokens | Microsoft Entra ID, Auth0, Keycloak or Duende IdentityServer |
| Resource server (RS) | The API that accepts access tokens | Claims API |

**Client types**

- **Confidential client:** can keep a secret (server-side web app, BFF, background service). Authenticates to the token endpoint with a secret, certificate or private-key JWT.
- **Public client:** cannot keep a secret (SPA code in the browser, mobile and desktop apps). Relies on PKCE and exact redirect URIs instead.

## 2. OAuth Is Authorization, OIDC Adds Authentication

OAuth 2.0 answers "may this client call this API on the user's behalf?". An access token says nothing reliable to the **client** about who the user is: it is meant for the API, its format may be opaque, and it could have been issued to a different client.

OpenID Connect is a layer on top of OAuth 2.0 that adds:

| OIDC addition | Purpose |
| --- | --- |
| `openid` scope | Turns an OAuth request into an OIDC sign-in |
| **ID token** (a JWT) | Tells the **client** who signed in: `iss`, `sub`, `aud` = client id, `exp`, `nonce`, `auth_time`, optionally `amr` |
| **UserInfo endpoint** | Returns profile claims using the access token |
| Discovery (`/.well-known/openid-configuration`) and JWKS | Endpoints and signing keys, so libraries configure themselves |
| Standard scopes/claims | `profile`, `email`, `name`, `preferred_username` |

"Log in with OAuth" using only an access token (and calling a profile API) is the classic mistake that OIDC fixes.

## 3. Authorization Code Flow with PKCE

The recommended flow for any user-facing client: server web apps, BFFs, SPAs and mobile apps. PKCE (Proof Key for Code Exchange, RFC 7636) binds the authorization code to the client instance that started the flow, so an intercepted code is useless.

1. Client creates a random `code_verifier` and sends `code_challenge = BASE64URL(SHA256(code_verifier))` with `code_challenge_method=S256`.
2. User signs in at the AS (with MFA), consents.
3. AS redirects back with a one-time `code`.
4. Client exchanges `code` + `code_verifier` at the token endpoint; the AS checks the hash matches.

```mermaid
sequenceDiagram
    participant U as User
    participant C as Client (BFF / web app)
    participant AS as Authorization server
    participant API as Claims API
    U->>C: Open portal
    C->>C: Create state, nonce, code_verifier
    C-->>U: 302 to AS /authorize?response_type=code&client_id&redirect_uri&scope&state&nonce&code_challenge
    U->>AS: Sign in + MFA, consent
    AS-->>U: 302 to redirect_uri?code=...&state=...
    U->>C: GET /signin-oidc?code&state
    C->>C: Check state matches
    C->>AS: POST /token (code, code_verifier, client auth)
    AS-->>C: id_token, access_token, refresh_token
    C->>C: Validate id_token (signature, iss, aud, exp, nonce)
    C->>API: GET /api/claims (Authorization: Bearer access_token)
    API->>API: Validate access token (iss, aud=claims-api, exp, signature, scope)
    API-->>C: 200 claims
```

```http
GET /authorize?response_type=code
  &client_id=claims-portal-bff
  &redirect_uri=https%3A%2F%2Fportal.claims.example%2Fsignin-oidc
  &scope=openid%20profile%20api%3A%2F%2Fclaims-api%2Fclaims.read
  &state=af0ifjsldkj
  &nonce=n-0S6_WzA2Mj
  &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
  &code_challenge_method=S256 HTTP/1.1
Host: login.claims.example
```

```ts
// PKCE values in a public client (browser or mobile) - usually done for you by a library
const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
```

PKCE is now recommended for confidential clients too (OAuth 2.0 Security Best Current Practice, RFC 9700). ASP.NET Core's OIDC handler sends PKCE by default (`UsePkce = true`).

## 4. Other Flows

**Client credentials (service-to-service)**

No user involved. A confidential client authenticates as itself and gets a token for an API. Example: a nightly claims-export job calling the Claims API.

```http
POST /oauth2/v2.0/token HTTP/1.1
Host: login.microsoftonline.com
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id=claims-export-job&scope=api%3A%2F%2Fclaims-api%2F.default&client_assertion_type=urn%3Aietf%3Aparams%3Aoauth%3Aclient-assertion-type%3Ajwt-bearer&client_assertion=eyJ...
```

- Prefer certificate / private-key JWT authentication or managed identity over client secrets.
- The API authorizes using app roles or scopes in the token (e.g. a `roles: ["Claims.Export"]` claim), not "any valid token".

**Device authorization grant (device code)**

For devices without a browser or keyboard (CLI tools, TVs). The device shows a short code and URL; the user approves on another device; the device polls the token endpoint. Watch for phishing that tricks users into entering an attacker's device code; restrict it to clients that really need it.

**Refresh tokens**

Exchange a refresh token for new tokens without user interaction. For public clients, use **rotation** (new refresh token on every use, reuse detection) or sender-constrained tokens (DPoP, RFC 9449). See "JWT Security" section 5.

## 5. Deprecated Flows: Implicit and Password

| Flow | Why it is deprecated | Replace with |
| --- | --- | --- |
| Implicit (`response_type=token`) | Access token returned in the URL fragment: leaks via history, referrers, logs; no refresh tokens; no client binding | Authorization code + PKCE |
| Resource owner password credentials (`grant_type=password`) | The client sees the user's password; cannot support MFA, passkeys or federation; trains users to type passwords into apps | Authorization code + PKCE (or device code) |

The **OAuth 2.1** draft consolidates current best practice: it removes implicit and password grants, requires PKCE for the authorization code flow and exact redirect URI matching. Check the current status of the OAuth 2.1 draft and RFC 9700.

## 6. Scopes and Consent

Scopes describe what the client may do on the user's behalf: `claims.read`, `claims.approve`. They limit the **client**, not the user.

- Request the minimum scopes (least privilege); request more later when needed (incremental consent).
- The API must still check the **user's** permissions: a token with `claims.approve` from a `Viewer` user does not make them an approver. Final access = scopes granted to the client AND the user's own roles AND resource checks (e.g. `hospital_id`).
- Consent screens matter for third-party clients; first-party apps are often pre-consented by an admin (Entra ID "admin consent").
- **Consent phishing:** attackers register an app with a convincing name and request broad scopes. Restrict which apps users can consent to and review grants regularly.

```csharp
builder.Services.AddAuthorization(o =>
{
    o.AddPolicy("ClaimsApprove", p => p
        .RequireAuthenticatedUser()
        .RequireClaim("scp", "claims.approve")       // scope granted to the client (Entra ID uses "scp")
        .RequireRole("ClaimsOfficer", "Admin"));      // user's own role
});
```

## 7. Redirect URI Validation, `state` and `nonce`

**Redirect URI validation**

The AS sends the code (or tokens) to the `redirect_uri`. If it accepts loose matches, an attacker can have codes sent to a URL they control.

| Registered | Weakness |
| --- | --- |
| `https://*.claims.example/*` | Any subdomain or path, including a subdomain takeover or an open redirect page |
| `https://portal.claims.example` with prefix matching | `https://portal.claims.example.attacker.example` may match |
| `http://` URIs in production | Code sent in clear text |

**Fix:** register exact, full HTTPS redirect URIs; separate app registrations (or URIs) for dev and prod; no open redirects on your callback paths.

**`state`** protects the client against CSRF on the callback (an attacker logging the victim into the attacker's account by injecting a code). Generate a random value per request, bind it to the user's browser (cookie), and reject callbacks whose `state` does not match.

**`nonce`** (OIDC) is placed in the authorization request and must appear in the ID token; it binds the ID token to this login and prevents replay of an old ID token.

The ASP.NET Core OIDC handler creates and validates both `state` (as a protected correlation cookie) and `nonce` automatically. Hand-rolled clients often skip them.

## 8. Token Types: ID Token vs Access Token

| | ID token | Access token |
| --- | --- | --- |
| Audience | The client (`aud` = client id) | The API (`aud` = `claims-api`) |
| Purpose | Tell the client who signed in | Authorize calls to the API |
| Format | Always a JWT | JWT or opaque, depending on the AS |
| Who validates | The client | The API |
| Send to APIs? | **No** | Yes, in `Authorization: Bearer` |

**Mistake:** the SPA sends the ID token to the Claims API, and the API accepts it because the signature is valid. Any client of the same IdP could then call your API with its own users' ID tokens. The API must validate `aud` equals its own identifier, which rejects ID tokens.

Clients should treat access tokens as **opaque**: do not parse them in the front end for decisions; their format can change (and some are encrypted for the API).

## 9. BFF Pattern for SPAs

In the Backend for Frontend pattern, a small server-side component on the SPA's own origin acts as the confidential OAuth client:

```mermaid
graph LR
    B["Browser: React/Angular SPA"] -- "HttpOnly SameSite session cookie" --> BFF["BFF (same origin)"]
    BFF -- "Auth code + PKCE, client auth" --> AS["Authorization server"]
    BFF -- "Bearer access token" --> API["Claims API"]
```

- Tokens never reach JavaScript; XSS cannot steal them (it can still make requests while the page is open, so XSS defences still matter).
- The BFF stores tokens server-side (or in an encrypted cookie), refreshes them, and proxies API calls (for example with YARP).
- Protect BFF endpoints against CSRF: `SameSite` cookies plus a required custom header (e.g. `X-CSRF: 1`) or anti-forgery tokens.
- Current guidance for browser-based apps (the IETF "OAuth 2.0 for Browser-Based Applications" draft) favours the BFF; check its current status.

```csharp
// BFF: cookie session + OIDC, proxy /api/* to the Claims API with the user's token (sketch)
builder.Services.AddAuthentication(o =>
{
    o.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    o.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
})
.AddCookie(o =>
{
    o.Cookie.Name = "__Host-bff";
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
})
.AddOpenIdConnect(/* see section 10 */);

builder.Services.AddReverseProxy().LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"))
    .AddTransforms(t => t.AddRequestTransform(async ctx =>
    {
        var token = await ctx.HttpContext.GetTokenAsync("access_token");
        if (token is not null)
            ctx.ProxyRequest.Headers.Authorization = new("Bearer", token);
    }));
```

Duende provides a BFF library, and Microsoft has published BFF samples; check licensing and current samples.

## 10. ASP.NET Core Setup

### Web app (or BFF): `AddOpenIdConnect`

```csharp
builder.Services.AddAuthentication(o =>
{
    o.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    o.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
})
.AddCookie()
.AddOpenIdConnect(o =>
{
    o.Authority = builder.Configuration["Oidc:Authority"];      // e.g. https://login.claims.example
    o.ClientId = builder.Configuration["Oidc:ClientId"];
    o.ClientSecret = builder.Configuration["Oidc:ClientSecret"]; // from Key Vault; prefer certificates where supported
    o.ResponseType = OpenIdConnectResponseType.Code;            // authorization code flow
    o.UsePkce = true;                                           // default
    o.SaveTokens = true;                                        // store tokens in the auth cookie/session for the BFF
    o.GetClaimsFromUserInfoEndpoint = true;
    o.MapInboundClaims = false;
    o.Scope.Clear();
    o.Scope.Add("openid");
    o.Scope.Add("profile");
    o.Scope.Add("offline_access");                              // refresh token
    o.Scope.Add("api://claims-api/claims.read");
    o.TokenValidationParameters.NameClaimType = "name";
    o.TokenValidationParameters.RoleClaimType = "roles";
});
```

`SaveTokens = true` puts tokens in the cookie: the cookie grows and holds secrets (it is encrypted with Data Protection). For large tokens or server-side revocation, use an `ITicketStore` session store.

### API: `AddJwtBearer`

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.Authority = builder.Configuration["Oidc:Authority"];
        o.Audience = "api://claims-api";
        o.MapInboundClaims = false;
        o.TokenValidationParameters.ClockSkew = TimeSpan.FromSeconds(30);
    });
```

### Provider notes

| Provider | Notes |
| --- | --- |
| **Microsoft Entra ID** | Use **Microsoft.Identity.Web**: `AddMicrosoftIdentityWebApp(builder.Configuration.GetSection("AzureAd"))` for web apps and `AddMicrosoftIdentityWebApi(...)` for APIs; handles v1/v2 issuers, multi-tenant validation, token acquisition (`ITokenAcquisition`) and token caches. Scopes appear in `scp`, app roles in `roles` |
| **Auth0** | Standard `AddOpenIdConnect`/`AddJwtBearer` with `Authority = https://{tenant}.auth0.com/` and an API **audience** identifier; Auth0 also has its own ASP.NET Core SDK |
| **Keycloak** | Self-hosted, open source; `Authority = https://keycloak.example/realms/claims`; roles live in `realm_access`/`resource_access` claims and need mapping |
| **Duende IdentityServer** | Build your own OIDC server in ASP.NET Core; commercial licence required for most production use (free community edition for small organisations; check current terms) |

```json
// appsettings.json (Microsoft.Identity.Web, API)
{
  "AzureAd": {
    "Instance": "https://login.microsoftonline.com/",
    "TenantId": "<tenant-guid>",
    "ClientId": "<claims-api-app-id>",
    "Audience": "api://claims-api"
  }
}
```

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddMicrosoftIdentityWebApi(builder.Configuration.GetSection("AzureAd"));
```

Product names, package versions and defaults change (Azure AD was renamed Microsoft Entra ID in 2023); check the current Microsoft and vendor docs.

## 11. Common Mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Using implicit or password grant | Token leakage, no MFA, password exposure | Authorization code + PKCE |
| Wildcard or prefix-matched redirect URIs | Codes/tokens sent to attacker URLs | Exact HTTPS redirect URIs |
| Missing or unchecked `state` | Login CSRF (victim signed into attacker account) | Random per-request `state` bound to the browser |
| Missing `nonce` check | ID token replay | Validate `nonce` (library does it) |
| Sending ID tokens to APIs / API not validating `aud` | Any client's tokens accepted | API validates `aud` = its own id; send access tokens |
| Treating access token as proof of login in the client | Impersonation via tokens issued to other clients | Use OIDC ID token |
| Tokens in localStorage for a PHI app | Stolen by any XSS | BFF with `HttpOnly` cookies |
| Over-broad scopes (`.default`, `*`) for user apps | Larger blast radius | Minimal, incremental scopes |
| Scopes checked but not user roles/ownership | Privilege escalation | Combine scopes, roles and resource checks |
| Client secrets in SPA or mobile code | Secret is public | Public client + PKCE; secrets only in confidential clients |
| Long-lived refresh tokens for public clients without rotation | Persistent access after theft | Rotation with reuse detection, sender-constraining |
| Not validating the issuer for multi-tenant apps | Tokens from any tenant accepted | Restrict allowed tenants/issuers |

## 12. How to Test Your App

Test only your own apps and your own identity provider tenant.

- **Redirect URIs:** in a test tenant, confirm a modified `redirect_uri` (extra path, different subdomain) is rejected by the AS.
- **`state`:** replay a callback URL with a changed `state` against your own app; expect failure.
- **Audience:** integration test the API with an ID token and with an access token for a different API; both must get 401.
- **Scopes vs roles:** a `Viewer` user with a token containing `claims.approve` still gets 403 on `POST /api/claims/{id}/approve`.
- **Tokens in the browser:** with a BFF, DevTools should show no tokens in storage or JavaScript-visible responses.
- **ZAP baseline** against your localhost BFF flags insecure cookies and missing headers.

## 13. Practice

1. **Spot the issue.** A React SPA registers `https://portal.claims.example/*` as its redirect URI and uses `response_type=token`. Answer: wildcard redirect and implicit flow. Use authorization code + PKCE (ideally through a BFF) and an exact redirect URI.

2. **Spot the issue.**

```csharp
.AddJwtBearer(o =>
{
    o.Authority = "https://login.claims.example";
    o.TokenValidationParameters.ValidateAudience = false;
});
```

Answer: the API accepts ID tokens and tokens for any other API from the same issuer. Set `Audience` to the API's identifier and validate it.

3. **Choose the flow:** (a) nightly export job; (b) Angular portal; (c) CLI tool on a jump box with no browser; (d) mobile app. Answer: (a) client credentials (certificate or managed identity); (b) authorization code + PKCE via BFF; (c) device code; (d) authorization code + PKCE with the system browser.

4. **A token has `scp: claims.approve` and the user's role is `Viewer`.** Should approval succeed? Answer: no. Scopes limit what the client may do; the user's role and the claim's `hospital_id` must also allow it.

5. **Why does PKCE help even with a confidential client?** Answer: it binds the code to the session that started the flow, protecting against authorization code injection, which a client secret alone does not prevent.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- OAuth 2.0 is delegated authorization; OIDC adds authentication with the ID token, UserInfo and discovery.
- Use authorization code + PKCE for every user-facing client; client credentials for services; device code only where there is no browser.
- Implicit and password grants are deprecated (OAuth 2.1 direction, RFC 9700).
- Register exact HTTPS redirect URIs; validate `state` and `nonce` (libraries do it; hand-rolled code often does not).
- ID tokens are for clients; access tokens are for APIs; APIs must validate `aud`.
- Scopes limit the client; the API still enforces user roles and resource ownership.
- For SPAs handling PHI, prefer a BFF so tokens never reach the browser.
- Use the provider's maintained libraries (Microsoft.Identity.Web for Entra ID) and check licensing for Duende IdentityServer.

**Cheat sheet**

```text
Roles: resource owner | client (public/confidential) | authorization server | resource server
Flows:
  user-facing          -> authorization code + PKCE (S256)
  service-to-service   -> client credentials (cert / managed identity)
  no browser           -> device code
  keep session         -> refresh token (rotate, reuse detection)
  DEPRECATED           -> implicit, password
OIDC: scope openid -> id_token (aud = client) + UserInfo + discovery/JWKS
Callback checks: state == stored state | id_token: sig, iss, aud, exp, nonce
API checks: access token sig, iss, aud = api, exp, scp/roles + user roles + resource checks
Never: id_token to API | wildcard redirect URIs | secrets in SPA/mobile | tokens in localStorage for PHI
ASP.NET Core:
  web/BFF: AddCookie + AddOpenIdConnect(ResponseType=Code, UsePkce, SaveTokens)
  API:     AddJwtBearer(Authority, Audience)  | Entra ID: AddMicrosoftIdentityWebApi
```

**Checklist**

- [ ] Authorization code + PKCE for all user sign-ins; no implicit or password grants
- [ ] Exact HTTPS redirect URIs per environment; no open redirects on callbacks
- [ ] `state` and `nonce` validated (via the framework handler)
- [ ] API validates issuer, audience, lifetime and signature; rejects ID tokens
- [ ] Scopes minimal; API combines scopes with user roles and resource checks
- [ ] Browser apps use a BFF (or at least no tokens in localStorage)
- [ ] Confidential clients use certificates, private-key JWT or managed identity; secrets in Key Vault
- [ ] Refresh tokens rotated with reuse detection; revoked on logout
- [ ] Multi-tenant apps restrict allowed issuers/tenants
- [ ] Negative tests for wrong audience, ID token as bearer and scope-without-role

**Interview questions (short answers)**

1. **What are the four OAuth 2.0 roles?** Resource owner, client, authorization server and resource server.
2. **Is OAuth an authentication protocol?** No. It is delegated authorization; OpenID Connect adds authentication on top.
3. **What does OIDC add?** The `openid` scope, the ID token, the UserInfo endpoint, discovery metadata and standard claims.
4. **What is PKCE?** The client sends a hash of a random verifier with the authorization request and the verifier with the code exchange, so a stolen code cannot be redeemed.
5. **Why is the implicit flow deprecated?** Tokens are returned in the URL, leaking through history, referrers and logs, with no client binding.
6. **Why is the password grant deprecated?** The client handles the user's password and it cannot support MFA, passkeys or federation.
7. **When do you use client credentials?** For service-to-service calls with no user, such as background jobs.
8. **ID token vs access token?** The ID token tells the client who logged in (aud = client); the access token authorizes API calls (aud = API).
9. **What is `state` for?** CSRF protection on the redirect callback, binding the response to the request the browser started.
10. **What is `nonce` for?** Binding the ID token to the authentication request to prevent replay.
11. **Why must redirect URIs match exactly?** Loose matching lets attackers receive authorization codes at URLs they control.
12. **What is the BFF pattern?** A server-side component on the SPA's origin acts as the confidential OAuth client and keeps tokens out of the browser, using an `HttpOnly` cookie session.
13. **Do scopes replace user permissions?** No. Scopes limit the client; the API still checks the user's roles and ownership of the resource.
14. **Which library do you use for Entra ID in ASP.NET Core?** Microsoft.Identity.Web (`AddMicrosoftIdentityWebApp` / `AddMicrosoftIdentityWebApi`).
15. **What is the device code flow and its risk?** Sign-in for devices without a browser via a code entered elsewhere; attackers can phish users into approving their device code.
