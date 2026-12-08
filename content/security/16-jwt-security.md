# JWT Security

JSON Web Tokens are easy to issue and easy to get wrong: most JWT vulnerabilities come from incomplete validation, weak keys or tokens that live too long. This page covers JWT structure, signing algorithms, strict validation in ASP.NET Core with `TokenValidationParameters`, the classic pitfalls (`alg: none`, algorithm confusion, missing audience checks, `kid` abuse), refresh token rotation, revocation, browser storage, JWE and how to test your validation. It builds on "Authentication with JWT" in the Web API section.

## 1. JWT Structure

A JWS-style JWT has three base64url-encoded parts separated by dots: `header.payload.signature`.

```text
eyJhbGciOiJSUzI1NiIsImtpZCI6ImNsYWltcy0yMDI2LTA... . eyJzdWIiOiI0MiIsInJvbGUiOiJDbGFpbXNPZmZpY2VyIi... . MEUCIQDl...
```

```json
// Header
{ "alg": "RS256", "typ": "JWT", "kid": "claims-2026-01" }

// Payload (claims)
{
  "iss": "https://login.claims.example",
  "aud": "claims-api",
  "sub": "42",
  "role": "ClaimsOfficer",
  "hospital_id": "1",
  "iat": 1796716800,
  "nbf": 1796716800,
  "exp": 1796717700,
  "jti": "7b1c2e0a-5d3f-4f43-9a51-2a1d8c9e6f10"
}
```

- **Base64url is encoding, not encryption.** Anyone holding the token can read the payload (paste it into any decoder). Never put patient names, diagnoses, passwords or internal secrets in it.
- The **signature** covers `base64url(header) + "." + base64url(payload)`. It proves integrity and origin, not confidentiality.
- Standard claims: `iss` (issuer), `aud` (audience), `sub` (subject), `exp` (expiry), `nbf` (not before), `iat` (issued at), `jti` (unique token id).

## 2. Signing Algorithms

| Algorithm | Key | Who can create tokens | Who can verify | Fits |
| --- | --- | --- | --- | --- |
| HS256 / HS384 / HS512 (HMAC) | One shared secret | Anyone with the secret | Anyone with the secret | A single service that both issues and validates its own tokens |
| RS256 / PS256 (RSA) | Private key signs, public key verifies | Only the issuer | Anyone with the public key | Identity provider issuing tokens to many APIs |
| ES256 (ECDSA P-256) | Private/public key pair | Only the issuer | Anyone with the public key | Same as RSA with smaller keys and signatures |
| EdDSA (Ed25519) | Private/public key pair | Only the issuer | Anyone with the public key | Modern choice where libraries support it (check .NET support) |
| `none` | None | Anyone | No one | Never accept |

**Why asymmetric scales better:** with HS256, every API that validates tokens holds the secret and so can also **mint** tokens. With RS256/ES256 the APIs hold only public keys (usually fetched from the issuer's JWKS endpoint), so a compromised API cannot forge tokens for others.

## 3. Strict Validation in ASP.NET Core

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.Authority = "https://login.claims.example";   // discovery + JWKS keys for RS256/ES256
        o.Audience = "claims-api";
        o.MapInboundClaims = false;                    // keep "sub", "role" as-is
        o.RequireHttpsMetadata = true;

        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = "https://login.claims.example",
            ValidateAudience = true,
            ValidAudience = "claims-api",
            ValidateLifetime = true,
            RequireExpirationTime = true,
            RequireSignedTokens = true,
            ValidateIssuerSigningKey = true,
            ValidAlgorithms = [SecurityAlgorithms.RsaSha256, SecurityAlgorithms.EcdsaSha256],
            ValidTypes = ["at+jwt", "JWT"],            // check what your issuer sends
            ClockSkew = TimeSpan.FromSeconds(30),      // default is 5 minutes
            NameClaimType = "sub",
            RoleClaimType = "role"
        };
    });
```

| Setting | Why it matters |
| --- | --- |
| `ValidateIssuer` / `ValidIssuer` | Rejects tokens from other issuers (including your own staging IdP) |
| `ValidateAudience` / `ValidAudience` | Rejects tokens issued for a different API by the same issuer |
| `ValidateLifetime`, `RequireExpirationTime` | Rejects expired tokens and tokens without `exp` |
| `ValidateIssuerSigningKey`, `RequireSignedTokens` | Signature must verify with a trusted key; unsigned tokens fail |
| `ValidAlgorithms` | Pins accepted algorithms; blocks `none` and algorithm confusion |
| `ClockSkew` | Tolerance for clock drift; the 5-minute default makes a 15-minute token live 20 minutes |
| `ValidTypes` | Distinguishes access tokens from ID tokens or other JWTs if the issuer sets `typ` |

The defaults in `Microsoft.IdentityModel` are already strict for issuer, audience, lifetime and signature. The danger is code that turns them off "temporarily".

**HS256 self-issued variant (as in the Web API section)**

```csharp
IssuerSigningKey = new SymmetricSecurityKey(Convert.FromBase64String(jwt.SigningKey)),   // 256+ random bits from Key Vault
ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
```

## 4. Known Pitfalls

### 4.1 `alg: none`

**How it works:** the JWT spec defines an "unsecured" JWT with `"alg": "none"` and an empty signature. A library or hand-written validator that trusts the header's `alg` accepts a forged token with any claims.

```text
{"alg":"none","typ":"JWT"} . {"sub":"42","role":"Admin"} .        <- no signature
```

**Vulnerable code (hand-rolled)**

```csharp
var parts = token.Split('.');
var header = JsonSerializer.Deserialize<JwtHeader>(Base64UrlDecode(parts[0]));
if (header.Alg == "none" || VerifyHmac(parts, key))      // trusts the token's own header
    return ReadClaims(parts[1]);
```

**Fixed:** never hand-roll JWT validation; use `JsonWebTokenHandler`/`JwtBearer` with `RequireSignedTokens = true` and `ValidAlgorithms`. Current Microsoft.IdentityModel versions reject unsigned tokens by default.

### 4.2 Algorithm confusion (RS256 → HS256)

**How it works:** the API expects RS256 and verifies with the issuer's **public** key. If the validator lets the token's header choose the algorithm, an attacker sets `alg: HS256` and signs with the public key bytes as the HMAC secret. A naive library then "verifies" the HMAC using the same public key and accepts it. The public key is, by definition, public.

**Fixed:** bind each key to its algorithm and pin `ValidAlgorithms`. `RsaSecurityKey` cannot be used as an HMAC key in Microsoft.IdentityModel, but pinning algorithms is still the explicit defence, especially if you ever load keys from raw bytes.

### 4.3 Not validating audience or issuer

```csharp
// Vulnerable: "it kept failing, so I turned it off"
ValidateAudience = false,
ValidateIssuer = false,
```

With one identity provider issuing tokens for many APIs, a token obtained for the low-risk "hospital-directory" API is replayed against the Claims API, and accepted. Always validate both.

### 4.4 Long-lived access tokens

A stolen 30-day access token is a 30-day account takeover that you cannot easily revoke. Keep access tokens short (5–15 minutes) and use refresh tokens (section 5).

### 4.5 Sensitive data in the payload

```json
// Vulnerable payload
{ "sub": "42", "name": "Ravi Kumar", "dob": "1979-04-12", "diagnosis": "...", "pwdHash": "..." }
```

Tokens end up in logs, browser storage, proxies and error reports. Keep only identifiers and authorization data (`sub`, roles, `hospital_id`, scopes). Load PHI from the database after authorization.

### 4.6 Weak HMAC secrets

HS256 secrets like `"secret"`, `"claims-api-key"` or a short GUID can be brute-forced **offline** from any captured token. Use at least 256 random bits:

```bash
openssl rand -base64 48      # store in Key Vault / user secrets, never in appsettings.json
```

### 4.7 `kid` header abuse and JWKS handling

The `kid` (key id) header tells the validator which key to use. It is attacker-controlled input.

| Vulnerable pattern | Risk | Fix |
| --- | --- | --- |
| `File.ReadAllBytes($"keys/{kid}.pem")` | Path traversal to any file as the key | Look up `kid` in a fixed in-memory key set only |
| `SELECT key FROM Keys WHERE kid = '{kid}'` | SQL injection | Parameterise, or better, a static key set |
| Honouring `jku`/`x5u` headers (key URL in the token) | Attacker hosts their own key, SSRF | Ignore token-supplied key URLs; fetch JWKS only from the configured issuer metadata |
| No `kid` match → try every key / skip validation | Confusion, bypass | Fail closed if no trusted key matches |

```csharp
// Fixed: resolver returns keys only from a trusted, preloaded set
IssuerSigningKeyResolver = (token, securityToken, kid, parameters) =>
    trustedKeys.TryGetValue(kid, out var key) ? [key] : [];
```

With `Authority` set, `JwtBearer` downloads the JWKS from the issuer's discovery document over HTTPS, caches it and refreshes it on unknown `kid`s (rate-limited), which supports key rotation safely.

## 5. Access Tokens vs Refresh Tokens

| | Access token | Refresh token |
| --- | --- | --- |
| Purpose | Call the API | Get a new access token |
| Lifetime | Short (5–15 minutes) | Longer (hours to days), with absolute limit |
| Sent to | Every API request | Only the token endpoint (`POST /api/auth/refresh`) |
| Format | Often JWT (self-contained) | Opaque random string, stored server-side (hashed) |
| Revocation | Hard (valid until `exp`) | Easy: delete or mark revoked |

**Refresh token rotation and reuse detection**

Each refresh returns a **new** refresh token and invalidates the old one. If an old (already-used) refresh token is presented again, someone copied it: revoke the whole token family and force re-login.

```csharp
public sealed class RefreshToken
{
    public Guid Id { get; set; }
    public int UserId { get; set; }
    public Guid FamilyId { get; set; }
    public string TokenHash { get; set; } = "";        // SHA-256 of the random token
    public DateTime ExpiresUtc { get; set; }
    public DateTime? UsedUtc { get; set; }
    public DateTime? RevokedUtc { get; set; }
}

app.MapPost("/api/auth/refresh", async (RefreshRequest req, ClaimsDbContext db, TokenService tokens) =>
{
    var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(req.RefreshToken)));
    var stored = await db.RefreshTokens.SingleOrDefaultAsync(t => t.TokenHash == hash);

    if (stored is null || stored.ExpiresUtc < DateTime.UtcNow || stored.RevokedUtc is not null)
        return Results.Unauthorized();

    if (stored.UsedUtc is not null)
    {
        // Reuse detected: revoke the entire family
        await db.RefreshTokens.Where(t => t.FamilyId == stored.FamilyId)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedUtc, DateTime.UtcNow));
        return Results.Unauthorized();
    }

    stored.UsedUtc = DateTime.UtcNow;
    var (newRefresh, newRefreshEntity) = tokens.CreateRefreshToken(stored.UserId, stored.FamilyId);
    db.RefreshTokens.Add(newRefreshEntity);
    await db.SaveChangesAsync();

    return Results.Ok(new { accessToken = await tokens.CreateAccessTokenAsync(stored.UserId), refreshToken = newRefresh });
}).RequireRateLimiting("login");
```

The refresh token is `Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))`; only its SHA-256 hash is stored (a fast hash is fine here because the token has 256 bits of entropy). Handle concurrent refreshes from multiple tabs (a short grace window) and use optimistic concurrency so two requests cannot both consume the same token.

## 6. Revocation Strategies

A signed JWT is valid until it expires unless the API checks something else.

| Strategy | How | Cost |
| --- | --- | --- |
| Short expiry | 5–15 minute access tokens; revoke the refresh token | Simple; up to one token lifetime of exposure |
| Denylist by `jti` | Store revoked `jti` values until their `exp` in Redis; check on each request | One fast lookup per request |
| Token versioning | Store `token_version` per user; put it in the token; reject if it differs (bump on logout-all, password change, role change) | One lookup per request (cacheable) |
| Introspection / reference tokens | Opaque tokens checked with the issuer (RFC 7662) | Network call per request (cache briefly) |

```csharp
o.Events = new JwtBearerEvents
{
    OnTokenValidated = async ctx =>
    {
        var jti = ctx.Principal!.FindFirst("jti")?.Value;
        var denylist = ctx.HttpContext.RequestServices.GetRequiredService<IRevokedTokenStore>();
        if (jti is null || await denylist.IsRevokedAsync(jti))
            ctx.Fail("Token revoked");
    }
};
```

## 7. Browser Storage Trade-offs

| Where the SPA keeps tokens | XSS impact | CSRF impact | Notes |
| --- | --- | --- | --- |
| `localStorage` / `sessionStorage` | Script can read and exfiltrate tokens | None (not sent automatically) | Simple but any XSS steals the token |
| JavaScript memory only | Script can still call the API while the page is open, harder to steal long-term | None | Lost on reload; needs silent refresh |
| `HttpOnly`, `Secure`, `SameSite` cookie | Script cannot read it, but can still make requests as the user | Needs `SameSite` + anti-forgery for state-changing requests | Cookie must be scoped to the API's site |
| **BFF (Backend for Frontend)** | Tokens never reach the browser; the BFF holds them server-side and uses a session cookie | `SameSite` + anti-forgery header | Current recommendation for browser apps handling sensitive data |

No storage option survives XSS completely: an attacker running script in your page can act as the user. Fix XSS first (see "Cross-Site Scripting (XSS)" and "Front-End Security (Angular & React)"), then minimise token exposure. The BFF pattern is covered in "OAuth 2.0 & OpenID Connect".

## 8. JWE Briefly

JWE (JSON Web Encryption) encrypts the payload so only the holder of the decryption key can read it. It has five parts: `header.encryptedKey.iv.ciphertext.tag`.

- Use it when a token must carry confidential data through parties that should not read it. Most APIs do not need it: keep sensitive data out of tokens instead.
- A nested JWT is signed then encrypted. `Microsoft.IdentityModel` supports JWE via `EncryptingCredentials` / `TokenDecryptionKey`.
- Encryption does not replace validation: still check issuer, audience, lifetime and signature.

## 9. Decoding vs Validating

```csharp
// Vulnerable: decoding gives you claims without checking anything
var handler = new JsonWebTokenHandler();
var jwt = handler.ReadJsonWebToken(token);
var role = jwt.GetClaim("role").Value;                 // attacker-chosen
if (role == "Admin") { ... }

// Fixed: validate first, then use the resulting identity
var result = await handler.ValidateTokenAsync(token, validationParameters);
if (!result.IsValid) return Results.Unauthorized();
var role2 = result.ClaimsIdentity.FindFirst("role")?.Value;
```

The same applies to front ends: `jwt-decode` in React/Angular is fine for showing the user's name or hiding menu items, never for security decisions. The API decides.

## 10. Testing JWT Validation

Test only your own API. Write tests that create bad tokens with your own test keys and assert they are rejected.

```csharp
public class JwtValidationTests(ClaimsApiFactory factory) : IClassFixture<ClaimsApiFactory>
{
    [Theory]
    [InlineData("wrong-audience")]
    [InlineData("wrong-issuer")]
    [InlineData("expired")]
    [InlineData("unsigned")]
    [InlineData("hs256-instead-of-rs256")]
    [InlineData("unknown-kid")]
    public async Task Invalid_tokens_are_rejected(string variant)
    {
        var token = TestTokens.Create(variant);            // helper using test-only keys
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", token);

        var res = await client.GetAsync("/api/claims/1001");

        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Valid_token_is_accepted()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", TestTokens.Create("valid"));
        var res = await client.GetAsync("/api/claims/1001");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }
}
```

```csharp
// Building an unsigned test token for the "unsigned" case
static string Unsigned(string json) =>
    $"{B64Url("{\"alg\":\"none\",\"typ\":\"JWT\"}")}.{B64Url(json)}.";
static string B64Url(string s) => Base64UrlEncoder.Encode(s);
```

Also: a refresh-token reuse test (second use returns 401 and revokes the family), a test that `exp` minus `iat` of issued tokens is within policy, and a code review search for `ValidateAudience = false`, `ValidateLifetime = false`, `RequireSignedTokens = false`, `SignatureValidator =` and `ReadJwtToken` used for decisions.

## 11. Practice

1. **Spot the vulnerability.**

```csharp
o.TokenValidationParameters = new()
{
    ValidateIssuer = false, ValidateAudience = false,
    IssuerSigningKey = new SymmetricSecurityKey("claims-secret"u8.ToArray())
};
```

Answer: issuer and audience are not checked, and the HMAC key is short and guessable (and too short for HS256 in current library versions). Validate issuer and audience and use a 256-bit random key from Key Vault (or RS256 via `Authority`).

2. **Spot the vulnerability.** `var key = File.ReadAllText(Path.Combine("keys", header.Kid));` Answer: `kid` is attacker input; path traversal lets it choose any file as the key. Resolve `kid` only against a fixed trusted key set.

3. **A user reports their laptop was stolen.** Their access token lasts 15 minutes, refresh tokens 7 days. What do you do? Answer: revoke their refresh token family (or bump their token version), optionally denylist active `jti`s, and require re-authentication with MFA.

4. **Choose HS256 or RS256** for: (a) the Claims API issuing and validating its own tokens; (b) an identity provider issuing tokens to Claims, Hospitals and Billing APIs. Answer: (a) HS256 is acceptable with a strong secret; (b) RS256/ES256 so APIs cannot mint tokens.

5. **Why is this Angular guard not security?** `canActivate: () => jwtDecode(token).role === 'Admin'`. Answer: it only decodes; the user can edit storage or call the API directly. It is UX; the API must enforce roles.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A JWT payload is readable by anyone; keep PHI and secrets out.
- Validate signature, issuer, audience, lifetime and algorithm on every request; never turn checks off.
- Pin `ValidAlgorithms`; never accept `alg: none`; prevent algorithm confusion.
- HS256 for one self-contained service with a 256-bit secret; RS256/ES256 when many APIs verify tokens from one issuer.
- Treat `kid`, `jku` and `x5u` as untrusted; resolve keys only from configured, trusted sources.
- Short access tokens plus rotating refresh tokens with reuse detection; store refresh tokens hashed.
- Plan revocation: short expiry, `jti` denylist or token versioning.
- Prefer a BFF for browser apps; localStorage tokens are stolen by any XSS.
- Decoding is not validating.

**Cheat sheet**

```csharp
.AddJwtBearer(o =>
{
    o.Authority = "https://login.claims.example";      // JWKS via discovery (RS256/ES256)
    o.Audience = "claims-api";
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new()
    {
        ValidateIssuer = true,  ValidIssuer = "https://login.claims.example",
        ValidateAudience = true, ValidAudience = "claims-api",
        ValidateLifetime = true, RequireExpirationTime = true,
        ValidateIssuerSigningKey = true, RequireSignedTokens = true,
        ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
        ClockSkew = TimeSpan.FromSeconds(30),
        NameClaimType = "sub", RoleClaimType = "role"
    };
});
// Access token 5-15 min | refresh token opaque, hashed, rotated, reuse => revoke family
// Revoke: short exp | jti denylist | token_version claim
// HS256 secret: openssl rand -base64 48 (Key Vault)
// Decode != validate: JsonWebTokenHandler.ValidateTokenAsync, not ReadJsonWebToken
```

**Checklist**

- [ ] Issuer, audience, lifetime and signature validated; no `Validate* = false`
- [ ] `ValidAlgorithms` pinned; unsigned tokens rejected
- [ ] `ClockSkew` reduced from 5 minutes
- [ ] HMAC secrets 256+ random bits in Key Vault, or asymmetric keys via JWKS
- [ ] `kid` resolved only against trusted keys; `jku`/`x5u` ignored
- [ ] No PHI or secrets in token payloads
- [ ] Access tokens 5–15 minutes; refresh tokens rotated, hashed, with reuse detection
- [ ] Revocation strategy in place for logout-all, password change and role change
- [ ] Browser apps use BFF or in-memory tokens, not localStorage, for PHI data
- [ ] Negative tests for wrong audience/issuer, expired, unsigned, wrong algorithm and unknown `kid`

**Interview questions (short answers)**

1. **Is a JWT encrypted?** A signed JWT (JWS) is only base64url-encoded; anyone can read it. JWE is the encrypted form.
2. **What does the signature guarantee?** That the header and payload were created by the key holder and not modified.
3. **HS256 vs RS256?** HS256 uses one shared secret for signing and verifying; RS256 signs with a private key and verifies with a public key, so verifiers cannot mint tokens.
4. **What is the `alg: none` attack?** Sending an unsigned token with `alg: none` to a validator that trusts the header; prevented by requiring signed tokens and pinning algorithms.
5. **What is algorithm confusion?** Switching RS256 to HS256 and using the public key as the HMAC secret so a naive validator accepts a forged token.
6. **Why validate the audience?** So a token issued for another API by the same issuer cannot be replayed against yours.
7. **What is `ClockSkew` and its default?** Allowed clock drift when checking `exp`/`nbf`; 5 minutes by default in .NET.
8. **How can `kid` be abused?** As an injection or path-traversal vector if used to read files or query databases; resolve it only from a trusted key set.
9. **Why short access tokens?** Signed tokens are hard to revoke, so short lifetimes limit how long a stolen token works.
10. **What is refresh token rotation?** Each refresh issues a new refresh token and invalidates the old one; reuse of an old one signals theft and revokes the family.
11. **How can you revoke JWTs?** Short expiry plus refresh revocation, a `jti` denylist, per-user token versioning, or introspection of reference tokens.
12. **Where should a SPA store tokens?** Preferably nowhere: use a BFF with an `HttpOnly` cookie; otherwise memory over localStorage.
13. **What is the difference between decoding and validating?** Decoding reads claims; validating checks signature, issuer, audience and lifetime. Only validated claims can be trusted.
14. **How long should an HMAC signing key be?** At least 256 random bits for HS256, generated by a CSPRNG and stored in a secrets vault.
15. **How do you test JWT validation?** Integration tests that send tokens with wrong audience, wrong issuer, expired, unsigned, wrong algorithm and unknown `kid`, expecting 401.
