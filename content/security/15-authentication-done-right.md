# Authentication Done Right

Authentication proves who a user is; getting it wrong hands attackers an account without any exploit at all. This page covers authentication factors, login flow design, user enumeration, rate limiting and lockout, MFA (TOTP, SMS, passkeys), secure password reset, session management, remember-me, credential stuffing defences and auth event logging, using ASP.NET Core Identity for the Claims Portal.

## 1. Authentication Factors

| Factor | Examples | Weakness |
| --- | --- | --- |
| Something you know | Password, PIN | Phished, guessed, reused across sites |
| Something you have | Authenticator app (TOTP), security key, passkey on a phone, SMS to a phone number | Device loss; SMS can be intercepted or SIM-swapped |
| Something you are | Fingerprint, face (usually unlocks a local key, not sent to the server) | Cannot be changed if leaked; used locally only |

**MFA** combines factors from at least two categories. Two passwords is not MFA. **Phishing-resistant** authenticators (passkeys/WebAuthn, FIDO2 security keys) bind the credential to the website's origin, so a look-alike site cannot use it. For the Claims Portal, which exposes patient data (PHI), require MFA for `Admin` and `ClaimsOfficer` roles at minimum.

Authentication is different from authorization (what you may do); see "Authorization Models" and "Broken Access Control & IDOR".

## 2. Login Flow Design

A good login endpoint:

1. Accepts credentials over HTTPS only, in the request body (never in the URL or query string).
2. Applies rate limits per IP and per account before doing expensive work.
3. Looks up the user and verifies the password with a slow hash (see "Password Storage & Hashing"), taking similar time whether or not the user exists.
4. Returns a **generic** failure message.
5. On success with MFA enabled, issues a short-lived "partial" state, not a full session.
6. After MFA, creates a **new** session (new ID), sets secure cookie flags, logs the event.

**Vulnerable login**

```csharp
app.MapPost("/api/auth/login", async (LoginRequest req, ClaimsDbContext db) =>
{
    var user = await db.Users.SingleOrDefaultAsync(u => u.Email == req.Email);
    if (user is null)
        return Results.NotFound("No account with that email");          // user enumeration
    if (!BCrypt.Net.BCrypt.Verify(req.Password, user.PasswordHash))
        return Results.BadRequest("Wrong password");                    // confirms account exists
    return Results.Ok(new { token = tokens.Create(user) });             // no rate limit, no MFA, no logging
});
```

**Fixed login with ASP.NET Core Identity**

```csharp
app.MapPost("/api/auth/login", async (
    LoginRequest req, SignInManager<AppUser> signIn, ILogger<Program> log, HttpContext http) =>
{
    var result = await signIn.PasswordSignInAsync(
        req.Email, req.Password, isPersistent: false, lockoutOnFailure: true);

    if (result.RequiresTwoFactor)
        return Results.Ok(new { mfaRequired = true });                  // partial state (2FA cookie)

    if (result.Succeeded)
    {
        log.LogInformation("Login succeeded for {UserEmailHash} from {Ip}",
            Hash(req.Email), http.Connection.RemoteIpAddress);
        return Results.Ok();
    }

    log.LogWarning("Login failed for {UserEmailHash} from {Ip}. LockedOut={LockedOut}",
        Hash(req.Email), http.Connection.RemoteIpAddress, result.IsLockedOut);

    return Results.Problem(statusCode: 401, title: "Invalid email or password.");   // same for all failures
}).RequireRateLimiting("login");
```

`PasswordSignInAsync` with cookie authentication signs the user in by cookie; for a token-based API you would verify with `CheckPasswordSignInAsync` and then issue tokens (see "JWT Security").

## 3. Generic Error Messages and User Enumeration

User enumeration lets an attacker build a list of valid accounts to target. Leaks come from more places than the login message:

| Place | Leak | Fix |
| --- | --- | --- |
| Login | "No such user" vs "Wrong password" | "Invalid email or password." for both |
| Login timing | Unknown user returns instantly, known user waits for hash | Hash a dummy password for unknown users (Identity does extra work on failure; verify with timing tests) |
| Lockout | "Account locked" only for real accounts | Same response for locked/unknown, or notify the owner by email instead |
| Registration | "Email already registered" | "Check your email to continue"; send the existing user a "someone tried to register" email |
| Password reset | "No account with that email" | Always "If an account exists, we've sent a link" |
| Status codes | 404 vs 401 | Same status and body shape |

Perfect enumeration resistance on registration is hard; rate limiting and monitoring make bulk enumeration impractical.

## 4. Rate Limiting and Progressive Delays

Online guessing needs many attempts. Limit them at several levels.

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", http =>
        RateLimitPartition.GetSlidingWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new SlidingWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                SegmentsPerWindow = 6,
                QueueLimit = 0
            }));
});

app.UseRateLimiter();
```

- **Per IP** stops a single machine; attackers rotate IPs, so also limit **per account** (failed attempts per username across all IPs) and watch **global** failure rates.
- **Progressive delays:** add increasing delay or require a CAPTCHA after several failures for an account, instead of hard lockout.
- Behind a proxy, use `UseForwardedHeaders` with known proxies so `RemoteIpAddress` is the client, not the load balancer, and do not trust `X-Forwarded-For` from the internet.
- See "Rate Limiting" in the Web API section for the full middleware.

## 5. Account Lockout Trade-offs

| Approach | Pros | Cons |
| --- | --- | --- |
| Hard lockout after N failures | Stops guessing on one account | Attackers can lock out real users (denial of service), including targeted officers |
| Temporary lockout (e.g. 5 failures → 15 minutes) | Slows guessing, self-heals | Still a nuisance attack; does nothing against password spraying (one guess per account) |
| Progressive delay / CAPTCHA | Little DoS risk | Adds friction; CAPTCHAs can be solved by services |
| Risk-based (new device, new country → step-up MFA) | Targeted friction | Needs signals and tuning |

```csharp
builder.Services.Configure<IdentityOptions>(o =>
{
    o.Lockout.MaxFailedAccessAttempts = 5;
    o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
    o.Lockout.AllowedForNewUsers = true;
});
// and pass lockoutOnFailure: true to PasswordSignInAsync / CheckPasswordSignInAsync
```

Combine temporary lockout with per-IP limits, MFA and breached-password checks. Lockout alone does not stop credential stuffing or spraying.

## 6. MFA with TOTP (Authenticator Apps)

TOTP (RFC 6238) derives a 6-digit code from a shared secret and the current 30-second time window. The server and the user's authenticator app share the secret once, via a QR code.

**Enrolment with ASP.NET Core Identity**

```csharp
// 1. Generate (or reset) the authenticator key and show it as a QR code
await userManager.ResetAuthenticatorKeyAsync(user);
var key = await userManager.GetAuthenticatorKeyAsync(user);
var uri = $"otpauth://totp/{Uri.EscapeDataString("Claims Portal")}:{Uri.EscapeDataString(user.Email!)}" +
          $"?secret={key}&issuer={Uri.EscapeDataString("Claims Portal")}&digits=6";
// render uri as a QR code in the UI (client-side QR library)

// 2. User enters a code from the app to confirm enrolment
var valid = await userManager.VerifyTwoFactorTokenAsync(
    user, userManager.Options.Tokens.AuthenticatorTokenProvider, code);
if (valid)
{
    await userManager.SetTwoFactorEnabledAsync(user, true);
    var recoveryCodes = await userManager.GenerateNewTwoFactorRecoveryCodesAsync(user, 10);
    // show once; Identity stores them for one-time use
}
```

**Second step of login**

```csharp
app.MapPost("/api/auth/login/mfa", async (MfaRequest req, SignInManager<AppUser> signIn) =>
{
    var code = req.Code.Replace(" ", "").Replace("-", "");
    var result = await signIn.TwoFactorAuthenticatorSignInAsync(code, isPersistent: false, rememberClient: false);
    return result.Succeeded
        ? Results.Ok()
        : Results.Problem(statusCode: 401, title: "Invalid code.");
}).RequireRateLimiting("login");
```

- Rate-limit the code step too: 6 digits is only a million possibilities.
- The authenticator key is a secret. Identity stores it in the user tokens table; protect the database and consider encrypting it at rest.
- Recovery codes are single-use; let users regenerate them; treat a recovery-code login as a security event.

## 7. Why SMS Is the Weakest Second Factor

- **SIM swap / port-out:** an attacker convinces a carrier to move the number.
- **Interception:** SS7 weaknesses, malware reading SMS on the phone.
- **Phishing:** a fake site asks for the code and relays it in real time (also true for TOTP).

NIST treats SMS/voice OTP as a "restricted" authenticator (check current SP 800-63B wording). SMS is better than no MFA, but offer TOTP and passkeys, and do not use SMS alone for account recovery of privileged users.

## 8. Passkeys and WebAuthn

Passkeys are FIDO2/WebAuthn credentials: a key pair where the private key stays on the user's device (or syncs through their platform's password manager) and the server stores only the public key.

- **Phishing-resistant:** the browser binds each signature to the site's origin (relying party ID), so `claims-portal-login.example` cannot get a usable assertion for `claims.example`.
- **No shared secret on the server:** a database leak exposes only public keys.
- User verification (biometric or device PIN) happens locally.

```mermaid
sequenceDiagram
    participant U as User + Authenticator
    participant B as Browser
    participant S as Claims Portal server
    B->>S: Start passkey sign-in
    S-->>B: Challenge (random, single-use) + RP ID
    B->>U: navigator.credentials.get(challenge)
    U-->>B: Signature over challenge + origin (after biometric/PIN)
    B->>S: Assertion
    S->>S: Verify signature with stored public key, check origin, RP ID, challenge, sign counter
    S-->>B: New session
```

**.NET support:** ASP.NET Core Identity in .NET 10 adds built-in passkey support (in the Blazor Web App template and Identity APIs); check the current Microsoft docs for the exact APIs and which templates include it. Before .NET 10, libraries such as Fido2NetLib were commonly used. In the browser the APIs are `navigator.credentials.create()` (register) and `navigator.credentials.get()` (sign in).

```ts
// Browser side (sketch): options come from the server, including a single-use challenge
const options = await fetch('/api/auth/passkey/options', { method: 'POST' }).then(r => r.json());
const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
await fetch('/api/auth/passkey/verify', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(credential),   // PublicKeyCredential has toJSON() in current browsers
});
```

`parseRequestOptionsFromJSON` and `toJSON()` are relatively new browser APIs; check support or use a helper library.

## 9. Secure Password Reset

**Vulnerable**

```csharp
app.MapPost("/api/auth/forgot", async (string email, ClaimsDbContext db, IEmailSender mail) =>
{
    var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email);
    if (user is null) return Results.NotFound("Unknown email");           // enumeration
    var token = new Random().Next(100000, 999999).ToString();             // guessable, no expiry
    user.ResetToken = token;                                              // stored in plaintext
    await db.SaveChangesAsync();
    var link = $"https://{httpHost}/reset?email={email}&token={token}";   // Host header controls the link
    await mail.SendAsync(email, "Reset", link);
    return Results.Ok();
});
```

Problems: enumeration, a 6-digit guessable token from `Random`, no expiry, plaintext token in the database, a link built from the request's `Host` header (an attacker can poison it to point at their domain), and email in the URL.

**Fixed**

```csharp
app.MapPost("/api/auth/forgot", async (ForgotRequest req, UserManager<AppUser> users,
    IEmailSender mail, IOptions<AppUrls> urls) =>
{
    var user = await users.FindByEmailAsync(req.Email);
    if (user is not null && await users.IsEmailConfirmedAsync(user))
    {
        var token = await users.GeneratePasswordResetTokenAsync(user);   // tied to security stamp
        var encoded = WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(token));
        var link = $"{urls.Value.PortalBase}/reset-password?uid={user.Id}&token={encoded}";   // fixed base URL from config
        await mail.SendAsync(user.Email!, "Reset your Claims Portal password", link);
    }
    return Results.Ok(new { message = "If an account exists, we've sent a reset link." });
}).RequireRateLimiting("login");

builder.Services.Configure<DataProtectionTokenProviderOptions>(o =>
    o.TokenLifespan = TimeSpan.FromMinutes(30));          // default is 1 day
```

**Rules**

- Tokens: cryptographically random (or Identity's data-protection tokens), short-lived (15–60 minutes), single use. If you store your own tokens, store a **hash** of the token, not the token.
- Identity's reset token is invalidated after use because resetting the password changes the user's **security stamp**.
- Build links from configuration, not the `Host` header.
- After reset: invalidate existing sessions and refresh tokens, notify the user by email, do not auto-login without MFA.
- Add `Referrer-Policy: no-referrer` on the reset page so the token does not leak to third-party resources.

## 10. Session Management

**Cookie flags**

| Flag | Effect | Claims Portal setting |
| --- | --- | --- |
| `Secure` | Sent only over HTTPS | Always |
| `HttpOnly` | Not readable by JavaScript, limits XSS token theft | Always for session cookies |
| `SameSite=Lax` / `Strict` | Not sent on most cross-site requests, mitigates CSRF | `Lax` default; `Strict` for admin areas |
| `__Host-` prefix | Requires `Secure`, `Path=/`, no `Domain`; cannot be set by subdomains | Recommended name prefix |

```csharp
builder.Services.ConfigureApplicationCookie(o =>
{
    o.Cookie.Name = "__Host-claims";
    o.Cookie.HttpOnly = true;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Lax;
    o.ExpireTimeSpan = TimeSpan.FromMinutes(20);   // idle timeout with sliding expiration
    o.SlidingExpiration = true;
    o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };   // API: no HTML redirect
});

builder.Services.Configure<SecurityStampValidatorOptions>(o =>
    o.ValidationInterval = TimeSpan.FromMinutes(5));   // re-check security stamp so revocation takes effect
```

**Session fixation:** if the session ID before login is reused after login, an attacker who planted a known ID gets an authenticated session. Always issue a new session identifier at login and privilege change. ASP.NET Core's cookie authentication issues a fresh authentication ticket at sign-in; if you also use `ISession` for server-side state, clear it at login and logout.

**Timeouts**

- **Idle timeout:** e.g. 15–30 minutes for PHI systems (sliding expiration).
- **Absolute timeout:** e.g. 8–12 hours regardless of activity. Cookie auth's sliding expiration has no built-in absolute limit; enforce one by storing the issue time in the ticket and rejecting old tickets in `OnValidatePrincipal`.

```csharp
o.Events.OnValidatePrincipal = async ctx =>
{
    if (ctx.Properties.IssuedUtc is { } issued && DateTimeOffset.UtcNow - issued > TimeSpan.FromHours(10))
    {
        ctx.RejectPrincipal();
        await ctx.HttpContext.SignOutAsync();
    }
};
```

**Logout invalidation:** deleting the cookie in the browser is not enough if a stolen copy still validates. Options: server-side session store (`ITicketStore`), updating the security stamp (`UpdateSecurityStampAsync`) to invalidate all sessions at the next validation, and revoking refresh tokens.

## 11. Remember-Me Risks

"Remember me" (`isPersistent: true`) keeps a long-lived cookie on the device.

- Shared or stolen devices stay logged in for days.
- A stolen persistent cookie is valuable for longer.

For the Claims Portal: allow remember-me only for low-privilege roles, cap its lifetime, still require MFA for sensitive actions (approving claims, exporting data) with step-up authentication, and let users see and revoke active sessions. Identity's `rememberClient` for 2FA (skip MFA on this browser) carries the same trade-off.

## 12. Credential Stuffing Defences

Credential stuffing replays username/password pairs leaked from other sites. Each account gets only one or two attempts, so per-account lockout barely triggers.

| Defence | Why it helps |
| --- | --- |
| MFA (ideally phishing-resistant) | Valid password alone is not enough |
| Breached-password checks at registration and login | Rejects passwords already in leak lists |
| Per-IP and global rate limits, anomaly alerts | Detects spikes in failed logins across many accounts |
| Bot detection / CAPTCHA after risk signals | Raises the cost of automation |
| Device and location risk signals | Step-up for unusual logins |
| Notify users of new-device logins | Users report takeovers quickly |

## 13. Auth Event Logging

Log every security-relevant authentication event, without secrets.

| Log | Never log |
| --- | --- |
| Login success/failure, MFA success/failure, lockout | Passwords (even failed ones, which are often near-misses of the real one) |
| Password change/reset requested/completed | Reset tokens, MFA codes, session cookies, JWTs |
| MFA enrolled/removed, recovery code used | Full patient data |
| Role or permission changes | Authenticator secrets |
| Timestamp, user id, source IP, user agent, correlation id | |

Feed these into alerts: many failures across accounts from one IP, successful login after many failures, MFA disabled on an admin. See "Logging, Monitoring & Incident Response".

## 14. Secure Login with MFA: Sequence

```mermaid
sequenceDiagram
    participant U as User
    participant P as Claims Portal (browser)
    participant A as Claims API / Identity
    participant L as Audit log
    U->>P: Email + password
    P->>A: POST /api/auth/login (HTTPS)
    A->>A: Rate limit check (IP + account)
    A->>A: Verify slow hash, check lockout
    alt invalid
        A->>L: login_failed
        A-->>P: 401 "Invalid email or password."
    else valid, MFA enabled
        A-->>P: 200 mfaRequired + short-lived 2FA cookie
        U->>P: 6-digit TOTP code
        P->>A: POST /api/auth/login/mfa
        A->>A: Verify TOTP (rate limited)
        A->>A: Issue new session cookie (Secure, HttpOnly, SameSite)
        A->>L: login_succeeded, mfa=totp
        A-->>P: 200 + Set-Cookie __Host-claims
    end
```

## 15. How to Test Your App

Test only your own application and environments.

- **Enumeration:** compare responses (status, body, headers, timing) for a known and an unknown email on login, register and forgot-password.
- **Rate limiting:** integration test that the 11th login within a minute returns 429.
- **Lockout:** after 5 failures, a correct password is rejected until the lockout ends.
- **Reset tokens:** used tokens and tokens older than the lifespan fail; the reset link host is fixed regardless of the `Host` header.
- **Cookies:** ZAP baseline against localhost flags missing `Secure`/`HttpOnly`/`SameSite`.
- **Session:** the cookie value changes after login; old cookies stop working after logout plus security stamp validation.

```csharp
[Fact]
public async Task Login_responses_do_not_reveal_whether_user_exists()
{
    var client = factory.CreateClient();
    var unknown = await client.PostAsJsonAsync("/api/auth/login", new { email = "nobody@claims.example", password = "x" });
    var wrongPw = await client.PostAsJsonAsync("/api/auth/login", new { email = "officer1@claims.example", password = "x" });

    Assert.Equal(unknown.StatusCode, wrongPw.StatusCode);
    Assert.Equal(await unknown.Content.ReadAsStringAsync(), await wrongPw.Content.ReadAsStringAsync());
}
```

(ProblemDetails may include a per-request `traceId`; compare `title` and `status` if so.)

## 16. Practice

1. **Spot the issue.** `return user is null ? Results.NotFound() : Results.Unauthorized();` Answer: different status codes reveal which emails are registered. Return the same 401 and message for both.

2. **Spot the issue.** `var link = $"{Request.Scheme}://{Request.Host}/reset?token={token}";` Answer: the link host comes from the request and can be poisoned so the victim's reset token goes to the attacker's domain. Use a configured base URL.

3. **Design question.** An attacker tries one common password against 20,000 officer accounts. Which defences help, and which do not? Answer: per-account lockout does not trigger; per-IP and global failure-rate limits, breached-password blocking, MFA and alerting do.

4. **Configure** an idle timeout of 20 minutes and an absolute limit of 10 hours for the Claims Portal cookie. Answer: `ExpireTimeSpan = 20 min`, `SlidingExpiration = true`, and an `OnValidatePrincipal` check on `IssuedUtc` (section 10).

5. **Why is a passkey phishing-resistant but TOTP is not?** Answer: a TOTP code typed into a fake site can be relayed; a passkey signature is bound to the real site's origin by the browser, so the fake site gets nothing usable.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use the same response for every login failure and for password reset requests; equalise timing.
- Rate-limit login, MFA and reset per IP, per account and globally; lockout alone causes DoS and misses spraying.
- Require MFA for privileged roles; prefer passkeys/WebAuthn (phishing-resistant), then TOTP; SMS is the weakest.
- Reset tokens are random, short-lived, single-use, stored hashed (or Identity tokens), sent to configured URLs.
- Session cookies: `Secure`, `HttpOnly`, `SameSite`, `__Host-` prefix; new session at login; idle and absolute timeouts.
- Logout and password change must invalidate existing sessions (security stamp, server-side store, refresh token revocation).
- Log auth events with user, IP and time; never log passwords, codes or tokens.

**Cheat sheet**

```csharp
builder.Services.Configure<IdentityOptions>(o =>
{
    o.Lockout.MaxFailedAccessAttempts = 5;
    o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
    o.SignIn.RequireConfirmedEmail = true;
});
builder.Services.Configure<DataProtectionTokenProviderOptions>(o => o.TokenLifespan = TimeSpan.FromMinutes(30));
builder.Services.Configure<SecurityStampValidatorOptions>(o => o.ValidationInterval = TimeSpan.FromMinutes(5));
builder.Services.ConfigureApplicationCookie(o =>
{
    o.Cookie.Name = "__Host-claims";
    o.Cookie.HttpOnly = true;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Lax;
    o.ExpireTimeSpan = TimeSpan.FromMinutes(20);
    o.SlidingExpiration = true;
});
// signIn.PasswordSignInAsync(email, pw, isPersistent:false, lockoutOnFailure:true)
// result.RequiresTwoFactor -> TwoFactorAuthenticatorSignInAsync(code, false, false)
// Failure message: "Invalid email or password."   Reset: "If an account exists, we've sent a link."
// userManager.UpdateSecurityStampAsync(user) -> invalidates sessions at next validation
```

**Checklist**

- [ ] Generic, identical responses for login failures, registration and reset requests
- [ ] Rate limiting on login, MFA and reset endpoints (IP + account + global)
- [ ] Temporary lockout configured; no permanent self-service lockout
- [ ] MFA required for Admin and ClaimsOfficer; passkeys or TOTP offered; recovery codes issued
- [ ] Reset tokens short-lived and single-use; links built from configuration
- [ ] Session cookie flags and `__Host-` prefix set; new session at login
- [ ] Idle and absolute timeouts; logout and password change revoke sessions
- [ ] Breached-password check and credential-stuffing monitoring
- [ ] Auth events logged without secrets and wired to alerts

**Interview questions (short answers)**

1. **What is user enumeration?** Learning which accounts exist from differences in messages, status codes or timing on login, registration or reset.
2. **Why is account lockout not enough?** It enables denial of service against real users and does nothing against spraying or stuffing that tries few passwords per account.
3. **What is password spraying?** Trying one or a few common passwords across many accounts to stay under per-account lockout thresholds.
4. **What is credential stuffing?** Replaying username/password pairs leaked from other sites; defeated mainly by MFA and breached-password checks.
5. **How does TOTP work?** A shared secret plus the current time window produce a short code via HMAC; server and app compute the same value.
6. **Why is SMS MFA weak?** SIM swaps, interception and real-time phishing relay.
7. **Why are passkeys phishing-resistant?** The browser binds each signature to the site's origin, so look-alike sites cannot obtain a usable assertion; the server stores only public keys.
8. **What makes a password reset secure?** Random, short-lived, single-use tokens stored hashed, generic responses, fixed link host, sessions revoked afterwards.
9. **What do `Secure`, `HttpOnly` and `SameSite` do?** HTTPS-only transmission, no JavaScript access, and limited cross-site sending (CSRF mitigation).
10. **What is session fixation?** Reusing a pre-login session ID after login so an attacker who set it shares the session; fix by issuing a new ID at login.
11. **Idle vs absolute timeout?** Idle ends inactive sessions; absolute ends every session after a maximum age regardless of activity.
12. **How do you invalidate sessions after a password change in Identity?** Update the security stamp; the security stamp validator rejects old cookies at the next validation interval.
13. **What are the risks of remember-me?** Long-lived sessions on shared or stolen devices; mitigate with caps, step-up MFA for sensitive actions and session management.
14. **What should you never log in auth events?** Passwords, MFA codes, reset tokens, session cookies and JWTs.
15. **Why build reset links from configuration?** The `Host` header is attacker-controllable; a poisoned host sends the token to the attacker.
