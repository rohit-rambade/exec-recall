# Authentication with JWT

How ClaimsApi knows who is calling: authentication vs authorization, JSON Web Token structure and claims, configuring `AddJwtBearer`, issuing tokens from an `AuthController`, refresh tokens, Identity API endpoints, external identity providers, testing with `.http` files and `dotnet user-jwts`, and security tips. Roles and policies in depth are on the Authorization page.

## 1. Authentication vs Authorization

| | Authentication (AuthN) | Authorization (AuthZ) |
| --- | --- | --- |
| Question | **Who are you?** | **What are you allowed to do?** |
| Input | Credentials or a token | The authenticated user's claims (roles, ids) + the resource |
| Result | A `ClaimsPrincipal` in `HttpContext.User` | Allow, or deny |
| Failure status | `401 Unauthorized` (missing/invalid token) | `403 Forbidden` (valid user, not allowed) |
| ASP.NET Core | `AddAuthentication`, `UseAuthentication`, schemes (JwtBearer, Cookies) | `AddAuthorization`, `UseAuthorization`, `[Authorize]`, policies |
| ClaimsApi example | The caller is `officer1` with role `ClaimsOfficer` | Only `ClaimsOfficer` or `Admin` may call `POST /api/claims/{id}/approve` (policy `CanApproveClaims`) |

APIs are **stateless**: there is no login session or cookie (for non-browser clients). Every request carries proof of identity, usually a **bearer token** in the `Authorization` header:

```http
GET /api/claims/1002
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIy...
```

## 2. JWT Structure and Claims

A **JSON Web Token** (RFC 7519) is three Base64Url-encoded parts separated by dots: `header.payload.signature`.

**Header**: algorithm and token type.

```json
{ "alg": "HS256", "typ": "JWT" }
```

**Payload**: the **claims** (statements about the user and the token).

```json
{
  "sub": "2",
  "name": "officer1",
  "email": "officer1@example.com",
  "role": [ "ClaimsOfficer" ],
  "jti": "5f0c1d1e-7a7b-4b8e-9f2b-3c4d5e6f7a8b",
  "iat": 1762333200,
  "nbf": 1762333200,
  "exp": 1762334100,
  "iss": "https://claimsapi.example.com",
  "aud": "claimsapi"
}
```

| Claim | Name | Meaning |
| --- | --- | --- |
| `sub` | Subject | Unique, stable user id |
| `iss` | Issuer | Who created the token; validated against `ValidIssuer` |
| `aud` | Audience | Who the token is for; validated against `ValidAudience` |
| `exp` | Expiration | Unix time after which the token is invalid |
| `nbf` / `iat` | Not before / Issued at | Validity start / creation time |
| `jti` | JWT id | Unique token id (useful for revocation lists) |
| `role`, `name`, `email`, custom | Application claims | Used for authorization and display |

**Signature**: `HMACSHA256(base64Url(header) + "." + base64Url(payload), secretKey)` for HS256, or an RSA/ECDSA signature for RS256/ES256.

Key points:

- The payload is **encoded, not encrypted**. Anyone can decode it (paste it into jwt.io). Never put secrets, passwords or patient data in it.
- The signature makes it **tamper-proof**: change `"role"` to `Admin` and validation fails.
- **Symmetric (HS256):** one shared secret signs and validates; fine when the API issues its own tokens. **Asymmetric (RS256/ES256):** the identity provider signs with a private key, APIs validate with a public key (published at a JWKS endpoint). Use asymmetric keys when many services validate tokens.
- JWTs are **self-contained**: the API validates them without a database lookup. The flip side is that they can't easily be revoked before `exp`, which is why access tokens are short-lived.

## 3. Login Flow

```mermaid
sequenceDiagram
    participant C as Client (SPA / mobile / service)
    participant A as ClaimsApi /api/auth
    participant DB as Users store
    participant R as ClaimsApi /api/claims
    C->>A: POST /api/auth/login { username, password }
    A->>DB: Find user, verify password hash
    DB-->>A: User + roles
    A-->>C: 200 { accessToken (15 min), refreshToken (7 days) }
    C->>R: GET /api/claims  Authorization: Bearer accessToken
    R->>R: JwtBearer validates signature, iss, aud, exp
    R-->>C: 200 claims
    Note over C,R: Later the access token expires
    C->>R: GET /api/claims (expired token)
    R-->>C: 401 (WWW-Authenticate: Bearer error="invalid_token")
    C->>A: POST /api/auth/refresh { refreshToken }
    A-->>C: 200 { new accessToken, new refreshToken }
```

## 4. Configuring JWT Bearer Authentication

```bash
dotnet add package Microsoft.AspNetCore.Authentication.JwtBearer
```

**Configuration** (no secret in appsettings.json):

```json
// appsettings.json
{
  "Jwt": {
    "Issuer": "https://claimsapi.example.com",
    "Audience": "claimsapi",
    "AccessTokenMinutes": 15,
    "RefreshTokenDays": 7
  }
}
```

```bash
# Development: store the signing key in user secrets (at least 32 bytes for HS256)
dotnet user-secrets init
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 48)"
```

In production, supply `Jwt__SigningKey` from an environment variable or Azure Key Vault (see the Configuration page).

```csharp
namespace ClaimsApi.Services;

public sealed class JwtOptions
{
    public const string Section = "Jwt";
    public required string Issuer { get; init; }
    public required string Audience { get; init; }
    public required string SigningKey { get; init; }
    public int AccessTokenMinutes { get; init; } = 15;
    public int RefreshTokenDays { get; init; } = 7;
}
```

**Program.cs**

```csharp
using System.Text;
using ClaimsApi.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

var jwt = builder.Configuration.GetSection(JwtOptions.Section).Get<JwtOptions>()
          ?? throw new InvalidOperationException("Jwt configuration is missing.");
builder.Services.Configure<JwtOptions>(builder.Configuration.GetSection(JwtOptions.Section));

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)   // "Bearer" is the default scheme
    .AddJwtBearer(options =>
    {
        options.MapInboundClaims = false;   // keep "sub", "role" as-is instead of long ClaimTypes URIs
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = jwt.Issuer,
            ValidateAudience = true,
            ValidAudience = jwt.Audience,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SigningKey)),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30),   // default is 5 minutes
            NameClaimType = "name",
            RoleClaimType = "role"
        };
    });

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"));

var app = builder.Build();

app.UseExceptionHandler();
app.UseHttpsRedirection();
app.UseAuthentication();    // 1. who is the caller? sets HttpContext.User
app.UseAuthorization();     // 2. may they call this endpoint?
app.MapControllers();
app.Run();
```

**Settings explained**

| Setting | Why |
| --- | --- |
| `ValidateIssuer` / `ValidIssuer` | Reject tokens from other issuers |
| `ValidateAudience` / `ValidAudience` | Reject tokens issued for a different API |
| `ValidateIssuerSigningKey` / `IssuerSigningKey` | Verify the signature with your key |
| `ValidateLifetime` + `ClockSkew` | Reject expired tokens; the default 5-minute skew makes a 15-minute token live 20 minutes |
| `MapInboundClaims = false` | By default, claims like `role` are mapped to `http://schemas.microsoft.com/ws/2008/06/identity/claims/role`; turning it off keeps short names |
| `NameClaimType` / `RoleClaimType` | Which claims feed `User.Identity.Name` and `User.IsInRole` / `[Authorize(Roles = ...)]` |

Since .NET 8, JwtBearer uses the newer `JsonWebTokenHandler` (`Microsoft.IdentityModel.JsonWebTokens`) internally, which is faster than the older `JwtSecurityTokenHandler`. If you use an identity provider, set `options.Authority` (e.g. `https://login.microsoftonline.com/{tenant}/v2.0`) instead of a signing key: the middleware downloads the provider's metadata and public keys automatically.

**Middleware order matters:** `UseAuthentication` before `UseAuthorization`, both after routing (implicit in `WebApplication`) and before the endpoints. Since .NET 7, `WebApplication` adds them automatically if you registered the services and didn't call them yourself, but writing them explicitly makes the order obvious.

## 5. Issuing Tokens in an AuthController

```csharp
namespace ClaimsApi.Services;

using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

public interface ITokenService
{
    string CreateAccessToken(AppUser user);
    string CreateRefreshToken();
}

public sealed class TokenService(IOptions<JwtOptions> options, TimeProvider clock) : ITokenService
{
    private readonly JwtOptions _jwt = options.Value;

    public string CreateAccessToken(AppUser user)
    {
        List<Claim> claims =
        [
            new(JwtRegisteredClaimNames.Sub, user.UserId.ToString()),
            new(JwtRegisteredClaimNames.Name, user.UserName),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
            .. user.Roles.Select(r => new Claim("role", r))
        ];

        var now = clock.GetUtcNow().UtcDateTime;
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(claims),
            Issuer = _jwt.Issuer,
            Audience = _jwt.Audience,
            IssuedAt = now,
            NotBefore = now,
            Expires = now.AddMinutes(_jwt.AccessTokenMinutes),
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_jwt.SigningKey)),
                SecurityAlgorithms.HmacSha256)
        };

        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    public string CreateRefreshToken() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));   // random, opaque, not a JWT
}
```

`AppUser` is a simple user entity for this page (`UserId`, `UserName`, `PasswordHash`, `Roles`). Hash passwords with `PasswordHasher<TUser>` from ASP.NET Core Identity (PBKDF2) or a similar slow hash; never store plain or fast-hashed (SHA-256) passwords.

```csharp
namespace ClaimsApi.Controllers;

public record LoginRequest(string UserName, string Password);
public record TokenResponse(string AccessToken, int ExpiresIn, string RefreshToken);
public record RefreshRequest(string RefreshToken);

[ApiController]
[Route("api/auth")]
public class AuthController(IUserService users, ITokenService tokens, IOptions<JwtOptions> jwt) : ControllerBase
{
    [HttpPost("login")]
    [AllowAnonymous]
    [ProducesResponseType<TokenResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<TokenResponse>> Login(LoginRequest request, CancellationToken ct)
    {
        var user = await users.ValidateCredentialsAsync(request.UserName, request.Password, ct);
        if (user is null)
            return Unauthorized();          // same response for unknown user and wrong password

        var refresh = tokens.CreateRefreshToken();
        await users.StoreRefreshTokenAsync(user.UserId, refresh, ct);

        return new TokenResponse(tokens.CreateAccessToken(user), jwt.Value.AccessTokenMinutes * 60, refresh);
    }
}
```

```http
POST /api/auth/login
Content-Type: application/json

{ "userName": "officer1", "password": "<from your local test seed>" }

HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyIiwibmFtZSI6Im9mZmljZXIxIi...",
  "expiresIn": 900,
  "refreshToken": "q8Xv0m3P...base64...=="
}
```

## 6. Protecting Endpoints and Reading the User

```csharp
[ApiController]
[Route("api/claims")]
[Authorize]                                   // every action requires an authenticated user
public class ClaimsController(IClaimService service) : ControllerBase
{
    [HttpGet]
    [Authorize(Roles = "Viewer,ClaimsOfficer,Admin")]
    public async Task<ActionResult<PagedResult<ClaimDto>>> GetAll([FromQuery] ClaimQuery q, CancellationToken ct)
        => Ok(await service.GetPagedAsync(q, ct));

    [HttpPost("{id:int}/approve")]
    [Authorize(Policy = "CanApproveClaims")]
    public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request, CancellationToken ct)
    {
        var userId = User.FindFirstValue(JwtRegisteredClaimNames.Sub);   // "sub" because MapInboundClaims = false
        var userName = User.Identity?.Name;                               // from the "name" claim
        var isAdmin = User.IsInRole("Admin");

        return Ok(await service.ApproveAsync(id, request, approvedBy: userId!, ct));
    }

    [HttpGet("public-stats")]
    [AllowAnonymous]
    public IActionResult Stats() => Ok(new { totalClaims = 7 });
}
```

Minimal APIs:

```csharp
var claims = app.MapGroup("/api/claims").RequireAuthorization();
claims.MapPost("/{id:int}/approve", Approve).RequireAuthorization("CanApproveClaims");

static async Task<IResult> Approve(int id, ApproveClaimRequest req, ClaimsPrincipal user, IClaimService s, CancellationToken ct)
{
    var userId = user.FindFirstValue("sub");
    return TypedResults.Ok(await s.ApproveAsync(id, req, userId!, ct));
}
```

**Responses**

```http
GET /api/claims/1002
(no Authorization header)

HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer
```

```http
POST /api/claims/1002/approve
Authorization: Bearer <token for a Viewer>

HTTP/1.1 403 Forbidden
```

If `User.FindFirstValue(ClaimTypes.NameIdentifier)` returns null, check `MapInboundClaims`: with the default mapping, `sub` becomes `ClaimTypes.NameIdentifier`; with mapping off, read `"sub"`.

## 7. Refresh Tokens

Short-lived access tokens are safer but would force users to log in every 15 minutes. A **refresh token** is a long-lived, random, opaque value used only to get a new access token.

**Storage on the server** (never store the raw token; store a hash):

```csharp
public class RefreshToken
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public required string TokenHash { get; set; }        // SHA-256 of the token
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? RevokedAtUtc { get; set; }
    public string? ReplacedByTokenHash { get; set; }      // rotation chain
    public bool IsActive => RevokedAtUtc is null && DateTime.UtcNow < ExpiresAtUtc;
}
```

**Rotation**: every refresh returns a **new** refresh token and revokes the old one. If an old (already rotated) token is presented again, it has probably been stolen: revoke the whole chain and force a login (**reuse detection**).

```csharp
[HttpPost("refresh")]
[AllowAnonymous]
public async Task<ActionResult<TokenResponse>> Refresh(RefreshRequest request, CancellationToken ct)
{
    var stored = await users.FindRefreshTokenAsync(Hash(request.RefreshToken), ct);
    if (stored is null) return Unauthorized();

    if (!stored.IsActive)
    {
        if (stored.RevokedAtUtc is not null)
            await users.RevokeAllRefreshTokensAsync(stored.UserId, ct);   // reuse detected
        return Unauthorized();
    }

    var user = await users.GetByIdAsync(stored.UserId, ct);
    var newRefresh = tokens.CreateRefreshToken();
    await users.RotateRefreshTokenAsync(stored, Hash(newRefresh), ct);   // revoke old, save new, one transaction

    return new TokenResponse(tokens.CreateAccessToken(user!), jwt.Value.AccessTokenMinutes * 60, newRefresh);
}

[HttpPost("logout")]
[Authorize]
public async Task<IActionResult> Logout(RefreshRequest request, CancellationToken ct)
{
    await users.RevokeRefreshTokenAsync(Hash(request.RefreshToken), ct);
    return NoContent();
}

private static string Hash(string token) =>
    Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
```

**Where the client keeps tokens**

| Client | Access token | Refresh token |
| --- | --- | --- |
| Server-to-server | Memory | Usually none (client credentials flow gets a new token) |
| Mobile app | Memory | Secure OS storage (Keychain / Keystore) |
| Browser SPA | Memory (not `localStorage`, which XSS can read) | `HttpOnly`, `Secure`, `SameSite=Strict` cookie, or use a **BFF** (backend-for-frontend) so tokens never reach JavaScript |

**Revocation**: refresh tokens are revoked in the database. Access tokens can't be revoked individually without extra state; options are short lifetimes, a `jti` deny-list checked in `OnTokenValidated`, or a per-user "security stamp" claim compared with the database.

## 8. Token Lifetime Choices

| Token | Typical lifetime | Trade-off |
| --- | --- | --- |
| Access token | 5–60 minutes (ClaimsApi: 15) | Shorter = smaller window if stolen, more refreshes |
| Refresh token | Hours to 30 days, sliding or absolute (ClaimsApi: 7 days) | Longer = fewer logins, bigger risk; rotate and allow revocation |
| `ClockSkew` | 0–5 minutes (default 5) | Tolerates clock drift between servers; reduce for short tokens |
| Admin / high-privilege sessions | Shorter, re-authenticate for sensitive actions | Security over convenience |

Role or permission changes take effect only when a new access token is issued, another reason to keep it short.

## 9. ASP.NET Core Identity API Endpoints (.NET 8+)

If you don't want to write login, registration, password hashing and refresh yourself, ASP.NET Core Identity can expose ready-made endpoints.

```bash
dotnet add package Microsoft.AspNetCore.Identity.EntityFrameworkCore
```

```csharp
public class AppIdentityDbContext(DbContextOptions<AppIdentityDbContext> options)
    : IdentityDbContext<IdentityUser>(options);

builder.Services.AddDbContext<AppIdentityDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));

builder.Services.AddAuthorization();
builder.Services.AddIdentityApiEndpoints<IdentityUser>()
    .AddRoles<IdentityRole>()
    .AddEntityFrameworkStores<AppIdentityDbContext>();

var app = builder.Build();
app.MapGroup("/api/account").MapIdentityApi<IdentityUser>();
```

This maps `POST /register`, `POST /login`, `POST /refresh`, `GET /confirmEmail`, `POST /forgotPassword`, `POST /resetPassword`, `POST /manage/2fa`, `GET/POST /manage/info` and more.

Important differences from hand-written JWT:

- `/login` returns a **bearer token that is not a JWT**: it's an opaque token protected by ASP.NET Core Data Protection, valid only for this app (or apps sharing its Data Protection keys). `/login?useCookies=true` issues a cookie instead.
- Good for first-party SPAs and mobile apps talking to **one** API. Not an OAuth/OpenID Connect server: no third-party clients, no single sign-on, no tokens other services can validate.
- For a full token server, use an identity provider (next section) or a product such as Duende IdentityServer or OpenIddict.

## 10. External Identity Providers

In most companies the API **does not issue tokens**. Users sign in with an identity provider (IdP) using OpenID Connect, the client gets an access token, and the API only **validates** it.

| Provider | Notes |
| --- | --- |
| **Microsoft Entra ID** (formerly Azure AD) | Corporate users; `Microsoft.Identity.Web` adds `AddMicrosoftIdentityWebApi(...)`; roles via app roles |
| **Entra External ID** (successor to Azure AD B2C) | Customer-facing sign-up/sign-in |
| **Auth0**, **Okta** | Hosted IdPs with social logins, MFA, rules |
| **Keycloak** | Open-source, self-hosted |

```csharp
// Validating Auth0 or any OIDC provider's tokens
builder.Services.AddAuthentication().AddJwtBearer(options =>
{
    options.Authority = "https://your-tenant.auth0.com/";   // metadata + signing keys discovered automatically
    options.Audience = "https://claimsapi";
});
```

Benefits: no passwords in your database, MFA and account recovery handled by specialists, single sign-on, asymmetric keys with automatic rotation. Service-to-service calls use the **client credentials** flow.

## 11. Testing: .http Files and dotnet user-jwts

### dotnet user-jwts

For local development you can skip the login endpoint and mint test tokens with the .NET CLI:

```bash
dotnet user-jwts create --name officer1 --role ClaimsOfficer
dotnet user-jwts create --name viewer1 --role Viewer --valid-for 1h
dotnet user-jwts list
dotnet user-jwts print <id> --show-all
```

The tool stores a signing key in **user secrets** and writes an `Authentication:Schemes:Bearer` section (valid issuer and audiences) to `appsettings.Development.json`. `AddJwtBearer()` reads that section automatically (.NET 7+), so the generated tokens are accepted in Development with **no code changes**. If you configure `TokenValidationParameters` explicitly (section 4), make sure the issuer/audience/key from user-jwts are also accepted in Development, or test with tokens from your own `/api/auth/login`.

### .http file

```http
@baseUrl = https://localhost:7155

### Login (test user from the local seed data)
# @name login
POST {{baseUrl}}/api/auth/login
Content-Type: application/json

{ "userName": "officer1", "password": "{{$dotenv TEST_PASSWORD}}" }

### Use the token from the login response
@token = {{login.response.body.$.accessToken}}

GET {{baseUrl}}/api/claims?status=Pending
Authorization: Bearer {{token}}

### Approve as officer
POST {{baseUrl}}/api/claims/1002/approve
Authorization: Bearer {{token}}
Content-Type: application/json

{ "approvedAmount": 110000 }

### No token: expect 401
GET {{baseUrl}}/api/claims/1002
```

Request variables like `{{login.response.body.$.accessToken}}` are supported by recent Visual Studio versions and the VS Code REST Client; check your editor. Paste a token into **jwt.io** (or `dotnet user-jwts print`) to inspect its claims while debugging. In Scalar or Swagger UI, use the Authorize button added by the bearer security scheme transformer (see the API Documentation (OpenAPI) page).

**Integration tests** typically replace JWT validation with a test authentication handler (see the Testing page) rather than generating real tokens.

## 12. Security Tips

- **HTTPS only.** A bearer token is like cash: whoever holds it can use it. Use `UseHttpsRedirection` and HSTS; never send tokens over HTTP.
- **Short-lived access tokens** (15 minutes or less) plus rotated, revocable refresh tokens.
- **Strong signing keys**: at least 256 bits for HS256, kept in user secrets / Key Vault, never in source control. Prefer asymmetric keys (RS256/ES256) when several services validate tokens; plan key rotation (`kid` header).
- **Validate everything**: issuer, audience, lifetime and signature. Never set `ValidateIssuerSigningKey = false` or accept `alg: none`.
- **No secrets or PII in the payload**: it's only Base64Url-encoded. Use the user id, not the patient's name or policy details.
- **Don't log tokens** (see the Logging page), and don't put them in URLs (they end up in logs and browser history).
- **Same error for unknown user and wrong password**, plus rate limiting and lockout on `/login` to slow brute-force attacks.
- **Keep authorization server-side**: claims in the token decide access, never a role sent in the request body.
- Use a proven IdP or Identity for password handling instead of rolling your own crypto.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Authentication establishes identity (401 on failure); authorization decides access (403 on failure).
- A JWT is `header.payload.signature`; the payload is readable by anyone, the signature prevents tampering.
- Validate issuer, audience, signing key and lifetime in `TokenValidationParameters`; reduce `ClockSkew` from its 5-minute default.
- `MapInboundClaims = false` keeps claim names like `sub` and `role` unchanged; set `NameClaimType`/`RoleClaimType` to match.
- `UseAuthentication()` must come before `UseAuthorization()`.
- Issue tokens with `JsonWebTokenHandler` and a `SecurityTokenDescriptor`; keep the signing key in user secrets / Key Vault.
- Refresh tokens are random, stored hashed, rotated on every use, and revocable.
- `MapIdentityApi` (.NET 8+) gives login/register/refresh endpoints but issues opaque tokens, not JWTs.
- In companies, an external IdP (Entra ID, Auth0) usually issues tokens and the API only validates them via `Authority`.
- `dotnet user-jwts` creates development tokens that `AddJwtBearer()` accepts from configuration.

**Cheat sheet**

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false;
        o.TokenValidationParameters = new()
        {
            ValidIssuer = jwt.Issuer, ValidAudience = jwt.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SigningKey)),
            ValidateIssuer = true, ValidateAudience = true, ValidateLifetime = true, ValidateIssuerSigningKey = true,
            ClockSkew = TimeSpan.FromSeconds(30), NameClaimType = "name", RoleClaimType = "role"
        };
    });
builder.Services.AddAuthorizationBuilder().AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"));

app.UseAuthentication();
app.UseAuthorization();

// Issue
var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
{
    Subject = new ClaimsIdentity([new("sub", "2"), new("role", "ClaimsOfficer")]),
    Issuer = jwt.Issuer, Audience = jwt.Audience, Expires = DateTime.UtcNow.AddMinutes(15),
    SigningCredentials = new(new SymmetricSecurityKey(keyBytes), SecurityAlgorithms.HmacSha256)
});

// Use
[Authorize] [Authorize(Roles = "Admin")] [Authorize(Policy = "CanApproveClaims")] [AllowAnonymous]
var userId = User.FindFirstValue("sub");

// Identity API endpoints (.NET 8+)
builder.Services.AddIdentityApiEndpoints<IdentityUser>().AddEntityFrameworkStores<AppIdentityDbContext>();
app.MapGroup("/api/account").MapIdentityApi<IdentityUser>();

// dotnet user-jwts create --name officer1 --role ClaimsOfficer
```

**Checklist**

- [ ] Explain 401 vs 403 with ClaimsApi examples
- [ ] Decode a JWT and name the standard claims (`sub`, `iss`, `aud`, `exp`, `jti`)
- [ ] Configure `AddJwtBearer` with full `TokenValidationParameters` and the key in user secrets
- [ ] Build `TokenService` and a `POST /api/auth/login` endpoint
- [ ] Protect claims endpoints with `[Authorize]`, roles and the `CanApproveClaims` policy
- [ ] Read the user id with `User.FindFirstValue("sub")`
- [ ] Implement refresh token rotation with hashed storage and reuse detection
- [ ] Try `MapIdentityApi` and explain why its token is not a JWT
- [ ] Test with `dotnet user-jwts` and a `.http` file (200, 401, 403)
- [ ] Review the security tips: HTTPS, short lifetimes, no secrets in the payload

**Interview questions (short answers)**

1. **Authentication vs authorization?** Authentication verifies who the caller is; authorization decides what that identity may do.
2. **401 vs 403?** 401: not authenticated (missing/invalid token). 403: authenticated but not permitted.
3. **What are the three parts of a JWT?** Header (algorithm, type), payload (claims) and signature, each Base64Url-encoded and dot-separated.
4. **Is a JWT encrypted?** No, a standard signed JWT (JWS) is only encoded; anyone can read the payload. Use JWE if you need encryption, and never put secrets in it.
5. **What does the signature protect against?** Tampering: any change to header or payload makes validation fail without the signing key.
6. **HS256 vs RS256?** HS256 uses one shared secret to sign and verify; RS256 signs with a private key and verifies with a public key, better when many services validate.
7. **What must the API validate in a token?** Signature, issuer, audience and lifetime (exp/nbf), with a small clock skew.
8. **Why is middleware order important?** `UseAuthentication` must set `HttpContext.User` before `UseAuthorization` evaluates policies.
9. **What does `MapInboundClaims = false` do?** Stops mapping short JWT claim names (`sub`, `role`) to long legacy `ClaimTypes` URIs.
10. **Why use refresh tokens?** To keep access tokens short-lived while avoiding frequent logins; refresh tokens are stored server-side and revocable.
11. **What is refresh token rotation?** Issuing a new refresh token on every refresh and invalidating the old one; reuse of an old token signals theft.
12. **How do you revoke a JWT?** You can't directly; keep it short-lived, revoke refresh tokens, or check a `jti` deny-list or security stamp on each request.
13. **What is `MapIdentityApi`?** A .NET 8+ feature exposing Identity endpoints (register, login, refresh, etc.) that issue opaque bearer tokens or cookies.
14. **When use an external identity provider?** For enterprise SSO, MFA, many clients or services, or when you don't want to store passwords; the API just validates tokens via `Authority`.
15. **What does `dotnet user-jwts` do?** Creates development JWTs and configures the app (user secrets + appsettings.Development.json) to accept them.
