# Password Storage & Hashing

If your user table leaks, the way you stored passwords decides whether attackers get nothing useful or every user's password (and, through reuse, their other accounts). This page covers why plaintext, encryption and fast hashes fail, salts, slow adaptive algorithms (Argon2id, bcrypt, scrypt, PBKDF2), ASP.NET Core Identity's `PasswordHasher<T>`, peppers, NIST-style password policies, breached-password checks, and migrating legacy hashes.

## 1. Never Store Plaintext or Reversible Passwords

| Storage | What a database leak gives the attacker | Verdict |
| --- | --- | --- |
| Plaintext | Every password immediately | Never |
| Encrypted (AES) | Every password, once the key is found (it usually sits next to the data or in app config) | Never: passwords must not be reversible |
| Base64 / "encoded" | Every password; encoding is not protection | Never |
| Fast hash (MD5, SHA-1, SHA-256) | Most passwords after cheap GPU cracking | Never |
| Fast hash + salt | Fewer instant wins, but still billions of guesses per second | Not enough |
| Slow adaptive hash + unique salt (Argon2id, bcrypt, scrypt, PBKDF2) | Each guess is expensive; strong passwords survive | Do this |

The system never needs to know a password, only to check that the user typed the same one again. A **one-way** password hashing function does exactly that: hash the attempt with the same salt and parameters and compare.

**Vulnerable code**

```csharp
public class AppUser
{
    public int Id { get; set; }
    public string Email { get; set; } = "";
    public string Password { get; set; } = "";          // plaintext column
}

// Login
var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email && u.Password == password);
```

**Also vulnerable (fast unsalted hash)**

```csharp
static string Hash(string password) =>
    Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(password)));
```

Fixed versions are in sections 5 and 6.

## 2. Why Fast Hashes Fail

SHA-256 and MD5 are designed to be **fast**: great for file integrity, terrible for passwords. An attacker with the leaked table does an **offline** attack: no rate limiting, no lockout, just hardware.

- **GPU cracking:** a single modern GPU computes billions of MD5 or SHA-256 hashes per second (exact numbers vary by hardware). Dictionary words, leaked-password lists and rule-based mutations (`Password1!`, `Summer2026`) fall in seconds to minutes.
- **Rainbow tables / precomputed lookups:** without a salt, the same password always gives the same hash, so attackers look up hashes in precomputed tables, and identical hashes reveal users who share a password.
- **Unsalted hashes are crackable in bulk:** one guess is checked against every row at once.

The fix has two parts: a **unique salt** per password (defeats precomputation and bulk cracking) and a **deliberately slow, tunable** function (makes each guess expensive).

## 3. Salts

A salt is a random value (16 bytes or more) generated per password and stored alongside the hash. It is not secret.

```text
user          salt (base64)              hash
ravi          q9tX1n0mJ5...              7f3a...
sunita        Lk2Pz0aQ8w...              c41e...   <- same password as ravi, different hash
```

- Generate with a CSPRNG: `RandomNumberGenerator.GetBytes(16)`, never `Random`.
- Unique per password, regenerated whenever the password changes.
- Modern hash formats embed the salt and parameters in the stored string, so you store one column.

## 4. Slow Adaptive Algorithms

"Adaptive" means you can raise the cost (iterations, memory) as hardware gets faster. **Memory-hard** algorithms (Argon2id, scrypt) also make GPU and ASIC cracking expensive because each guess needs a lot of RAM.

| Algorithm | Type | Cost parameters | Starting point (check the OWASP Password Storage Cheat Sheet for current values) | Notes |
| --- | --- | --- | --- | --- |
| **Argon2id** | Memory-hard | memory (m), iterations (t), parallelism (p) | m = 19 MiB, t = 2, p = 1 (OWASP's minimum at time of writing; more memory is better if you can afford it) | Winner of the Password Hashing Competition; first choice for new systems |
| **scrypt** | Memory-hard | N (CPU/memory cost), r (block size), p | N = 2^17, r = 8, p = 1 | Good if Argon2id is unavailable |
| **bcrypt** | CPU-hard, small memory | work factor (log2 rounds) | cost 10 or higher | Input is truncated at 72 bytes; widely supported, mature libraries |
| **PBKDF2** | CPU-hard only | iterations, HMAC hash | HMAC-SHA-256: about 600,000 iterations; HMAC-SHA-512: about 210,000 | Use when FIPS-140 compliance is required; least GPU-resistant |

**Choosing**

- New system with free choice: **Argon2id**.
- Using ASP.NET Core Identity: its built-in PBKDF2 hasher is acceptable and maintained; you can swap in Argon2id via `IPasswordHasher<T>`.
- FIPS-validated environment: PBKDF2 with a high iteration count.
- **Tune for your servers:** target a hash time you can afford under peak login load (often a few hundred milliseconds or less). Benchmark on production-like hardware. Too slow and your login endpoint becomes a denial-of-service target, so pair it with rate limiting (see "Authentication Done Right").

**bcrypt 72-byte limit:** long passphrases (or multi-byte UTF-8) are silently truncated by many implementations. Do not "fix" this by pre-hashing with raw SHA-256 bytes (null bytes can truncate further); if you need long inputs, prefer Argon2id.

## 5. ASP.NET Core Identity `PasswordHasher<T>`

ASP.NET Core Identity's default `PasswordHasher<TUser>` uses **PBKDF2 with HMAC-SHA-512**, a 128-bit random salt and a 256-bit subkey, stored in a versioned format (the "V3" format: a marker byte, PRF, iteration count, salt length, salt, subkey). The iteration count has been raised over time (it was 10,000 with HMAC-SHA-256 in earlier versions and was increased to 100,000 with HMAC-SHA-512 in .NET 7); check the current source/docs for the exact value in your version.

**Using it directly (outside full Identity)**

```csharp
using Microsoft.AspNetCore.Identity;

public sealed class AccountService(ClaimsDbContext db, IPasswordHasher<AppUser> hasher)
{
    public async Task RegisterAsync(string email, string password)
    {
        var user = new AppUser { Email = email };
        user.PasswordHash = hasher.HashPassword(user, password);      // salt + params embedded
        db.Users.Add(user);
        await db.SaveChangesAsync();
    }

    public async Task<AppUser?> VerifyAsync(string email, string password)
    {
        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email);
        if (user is null)
        {
            hasher.HashPassword(new AppUser(), password);   // equalise timing for unknown users
            return null;
        }

        var result = hasher.VerifyHashedPassword(user, user.PasswordHash, password);
        switch (result)
        {
            case PasswordVerificationResult.Success:
                return user;
            case PasswordVerificationResult.SuccessRehashNeeded:
                user.PasswordHash = hasher.HashPassword(user, password);   // upgrade to current params
                await db.SaveChangesAsync();
                return user;
            default:
                return null;
        }
    }
}

// Program.cs
builder.Services.AddScoped<IPasswordHasher<AppUser>, PasswordHasher<AppUser>>();
builder.Services.Configure<PasswordHasherOptions>(o => o.IterationCount = 210_000);   // optional: raise cost
```

**Rehash on login:** when the stored hash uses an older format or a lower iteration count than currently configured, `VerifyHashedPassword` returns `SuccessRehashNeeded`. Identity's `SignInManager`/`UserManager` handle this automatically; if you call the hasher yourself, rehash and save as shown. This is the only moment you have the plaintext, so it is the only time you can upgrade.

## 6. Argon2id with a Library

.NET does not ship Argon2 in the base class library (check whether newer releases add it). Community packages include **Konscious.Security.Cryptography.Argon2** and **Isopoh.Cryptography.Argon2** (check current package names, maintenance status and licences before adopting).

**A custom `IPasswordHasher<T>` using Konscious (sketch)**

```csharp
using System.Security.Cryptography;
using Konscious.Security.Cryptography;
using Microsoft.AspNetCore.Identity;

public sealed class Argon2idPasswordHasher<TUser> : IPasswordHasher<TUser> where TUser : class
{
    private const int SaltSize = 16, HashSize = 32;
    private const int MemoryKb = 19 * 1024, Iterations = 2, Parallelism = 1;   // tune; see OWASP
    private const string Prefix = "$argon2id$";

    public string HashPassword(TUser user, string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var hash = Compute(password, salt, MemoryKb, Iterations, Parallelism);
        // Store params with the hash so they can change later
        return $"{Prefix}m={MemoryKb},t={Iterations},p={Parallelism}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public PasswordVerificationResult VerifyHashedPassword(TUser user, string stored, string password)
    {
        if (!stored.StartsWith(Prefix)) return PasswordVerificationResult.Failed;

        var parts = stored[Prefix.Length..].Split('$');          // "m=..,t=..,p=..", salt, hash
        var p = parts[0].Split(',').Select(x => int.Parse(x[2..])).ToArray();
        var salt = Convert.FromBase64String(parts[1]);
        var expected = Convert.FromBase64String(parts[2]);

        var actual = Compute(password, salt, p[0], p[1], p[2]);
        if (!CryptographicOperations.FixedTimeEquals(actual, expected))
            return PasswordVerificationResult.Failed;

        return (p[0] < MemoryKb || p[1] < Iterations)
            ? PasswordVerificationResult.SuccessRehashNeeded
            : PasswordVerificationResult.Success;
    }

    private static byte[] Compute(string password, byte[] salt, int memKb, int t, int p)
    {
        using var argon = new Argon2id(System.Text.Encoding.UTF8.GetBytes(password))
        {
            Salt = salt, MemorySize = memKb, Iterations = t, DegreeOfParallelism = p
        };
        return argon.GetBytes(HashSize);
    }
}

// Program.cs: replace Identity's default
builder.Services.AddScoped<IPasswordHasher<AppUser>, Argon2idPasswordHasher<AppUser>>();
```

Prefer a library that produces the standard PHC string format (`$argon2id$v=19$m=...,t=...,p=...$salt$hash`) so hashes are portable. This sketch is for learning; production code needs input validation of the stored string and tests.

## 7. Peppers

A **pepper** is a secret added to every password before hashing (or used to HMAC the hash), stored **outside the database**. If only the database leaks, the attacker cannot even start cracking.

| Question | Answer |
| --- | --- |
| Where to store it | Key Vault or an HSM, loaded at startup via managed identity; never in the database or source code |
| How to apply it | Common approach: `HMAC-SHA-256(pepper, password)` and then hash the result with Argon2id; or encrypt the final hash with a key in Key Vault (easier to rotate) |
| Rotation | Hard with the HMAC-before-hash approach (requires the plaintext, i.e. rehash on next login); keep a pepper version id with each hash |
| Is it required? | No. It is defence in depth on top of a correct slow hash, not a replacement |

```csharp
// Pre-hash with a pepper; base64 so the hasher never sees raw bytes with nulls
static string Pepper(string password, byte[] pepper) =>
    Convert.ToBase64String(HMACSHA256.HashData(pepper, Encoding.UTF8.GetBytes(password)));

user.PasswordHash = hasher.HashPassword(user, Pepper(password, pepperFromKeyVault));
```

## 8. Password Policies (NIST SP 800-63B)

NIST SP 800-63B (revision 4 was finalised in 2025; check the current text) moved password policy away from complexity rules toward length and screening.

| Old practice | Current guidance |
| --- | --- |
| 8 characters with upper, lower, digit, symbol | Length matters most: at least 8 (15 recommended when the password is the only factor in rev. 4), allow at least 64; no composition rules |
| Forced change every 90 days | No periodic rotation; force a change only on evidence of compromise |
| Security questions / hints | Do not use |
| Block paste | Allow paste and password managers |
| Silently trim or restrict characters | Accept all printable ASCII, spaces and Unicode |
| Nothing checks for leaked passwords | Check against breached, common and context-specific passwords (e.g. "ClaimsPortal2026") |

**ASP.NET Core Identity options aligned with this**

```csharp
builder.Services.Configure<IdentityOptions>(o =>
{
    o.Password.RequiredLength = 12;               // your policy; NIST minimum is lower
    o.Password.RequireDigit = false;
    o.Password.RequireLowercase = false;
    o.Password.RequireUppercase = false;
    o.Password.RequireNonAlphanumeric = false;
    o.Password.RequiredUniqueChars = 1;
});
builder.Services.AddIdentityCore<AppUser>()
    .AddPasswordValidator<PwnedPasswordValidator<AppUser>>();   // breached-password check, below
```

Some regulations or auditors still require complexity rules; follow your compliance requirements, but point to NIST when discussing changes.

## 9. Breached-Password Checks with k-Anonymity

The Have I Been Pwned **Pwned Passwords** range API lets you check a password against known breaches without sending it: you send only the first 5 hex characters of its SHA-1 hash and compare suffixes locally. SHA-1 here is only a lookup key, not password storage.

```mermaid
sequenceDiagram
    participant U as User
    participant A as Claims API
    participant P as Pwned Passwords API
    U->>A: Register / change password
    A->>A: SHA-1(password) = 5BAA6 + 1E4C9B93F3F0682250B6CF8331B7EE68FD8
    A->>P: GET /range/5BAA6
    P-->>A: list of suffixes with counts
    A->>A: suffix in list? reject password
    A-->>U: 400 "This password appears in a known breach"
```

```csharp
public sealed class PwnedPasswordValidator<TUser>(IHttpClientFactory http) : IPasswordValidator<TUser>
    where TUser : class
{
    public async Task<IdentityResult> ValidateAsync(UserManager<TUser> manager, TUser user, string? password)
    {
        if (string.IsNullOrEmpty(password)) return IdentityResult.Success;

        var sha1 = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(password)));
        var (prefix, suffix) = (sha1[..5], sha1[5..]);

        var client = http.CreateClient("pwned");   // BaseAddress https://api.pwnedpasswords.com/, timeout set
        try
        {
            var body = await client.GetStringAsync($"range/{prefix}");
            var found = body.Split('\n').Any(line => line.StartsWith(suffix, StringComparison.OrdinalIgnoreCase));
            return found
                ? IdentityResult.Failed(new IdentityError { Code = "Breached", Description = "This password has appeared in a data breach. Choose another." })
                : IdentityResult.Success;
        }
        catch (HttpRequestException)
        {
            return IdentityResult.Success;    // fail open or closed: a deliberate, documented decision
        }
    }
}
```

The API supports an `Add-Padding: true` request header to hide response sizes. Check the current API terms and rate limits; alternatively download the hash list and check locally.

## 10. Migrating Legacy Hashes

Suppose the old Claims Portal stored unsalted SHA-256 hashes. Options:

**A. Rehash on next login (gradual)**

```csharp
var result = user.HashFormat switch
{
    "legacy-sha256" => CryptographicOperations.FixedTimeEquals(
                           Convert.FromHexString(user.PasswordHash),
                           SHA256.HashData(Encoding.UTF8.GetBytes(password)))
                       ? PasswordVerificationResult.SuccessRehashNeeded
                       : PasswordVerificationResult.Failed,
    _ => hasher.VerifyHashedPassword(user, user.PasswordHash, password)
};

if (result == PasswordVerificationResult.SuccessRehashNeeded)
{
    user.PasswordHash = hasher.HashPassword(user, password);
    user.HashFormat = "identity-v3";
    await db.SaveChangesAsync();
}
```

Weakness: users who never log in keep weak hashes forever.

**B. Wrap immediately (recommended), then rehash on login**

Hash the existing weak hash with the strong algorithm now: `stored = Argon2id(legacySha256)`. At login compute `Argon2id(SHA256(password))` for wrapped rows, then replace with a plain `Argon2id(password)`. Every row is protected immediately.

**C. Expire stale accounts:** after a deadline, clear remaining legacy hashes and require a password reset by email.

## 11. Constant-Time Comparison

A normal byte-by-byte comparison returns as soon as bytes differ, so response time can leak how many leading bytes matched. For hashes, tokens, HMACs and API keys use a fixed-time comparison.

```csharp
// Vulnerable
bool ok = computedHash.SequenceEqual(storedHash);
bool ok2 = computedHex == storedHex;

// Fixed
bool ok = CryptographicOperations.FixedTimeEquals(computedHash, storedHash);
```

With a salted slow hash, timing leaks are hard to exploit, but the fixed-time call costs nothing. Also equalise timing for unknown usernames (hash a dummy password) so response time does not reveal which emails are registered.

## 12. How to Test Your App

- **Unit tests:** the same password hashed twice gives different strings (unique salt); verification succeeds for the right password and fails for a wrong one; old-format hashes return `SuccessRehashNeeded`.
- **Database review:** inspect the users table in a test environment: no plaintext, no 32/40/64-character hex values (MD5/SHA-1/SHA-256 signatures), hashes include parameters.
- **Code review:** search for `MD5`, `SHA1.HashData(` near "password", `Aes` used on passwords, `==` comparisons of hashes, `Random` for salts.
- **Timing check:** login with a known vs unknown email should take similar time.
- **Load test** the login endpoint with the chosen hash cost to confirm capacity.

```csharp
[Fact]
public void Same_password_produces_different_hashes_and_verifies()
{
    var hasher = new PasswordHasher<AppUser>();
    var u = new AppUser();
    var h1 = hasher.HashPassword(u, "correct horse battery staple");
    var h2 = hasher.HashPassword(u, "correct horse battery staple");

    Assert.NotEqual(h1, h2);
    Assert.Equal(PasswordVerificationResult.Success, hasher.VerifyHashedPassword(u, h1, "correct horse battery staple"));
    Assert.Equal(PasswordVerificationResult.Failed,  hasher.VerifyHashedPassword(u, h1, "wrong"));
}
```

## 13. Practice

1. **Spot the problem.**

```csharp
user.PasswordHash = Convert.ToBase64String(Aes.Create().EncryptCbc(Encoding.UTF8.GetBytes(pw), iv));
```

Answer: passwords are encrypted, which is reversible, and the key handling is broken (a new random key is discarded). Use a one-way slow hash: `PasswordHasher<T>` or Argon2id.

2. **Spot the problem.**

```csharp
var salt = new Random().Next().ToString();
var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(salt + pw)));
```

Answer: `Random` is predictable and the salt space is tiny; SHA-256 is fast. Use `RandomNumberGenerator` for 16+ byte salts and a slow adaptive algorithm.

3. **Your login takes 900 ms per request after switching to Argon2id with 256 MiB memory, and the server runs out of memory under load.** What do you do? Answer: reduce memory/iterations to a benchmarked target that fits peak concurrency (still at or above OWASP minimums), rate-limit login, and scale horizontally.

4. **Design a migration** for 50,000 legacy unsalted MD5 hashes. Answer: wrap them now (`Argon2id(md5Hex)` with a format flag), rehash to plain Argon2id on next login, and force reset for accounts still wrapped after a deadline.

5. **A product owner wants 90-day password rotation and complexity rules.** Summarise the NIST position. Answer: no periodic rotation without evidence of compromise; favour length over composition; screen against breached passwords; support password managers and MFA.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Passwords are hashed with a slow, salted, adaptive one-way function, never encrypted or stored in plaintext.
- Fast hashes (MD5, SHA-1, SHA-256) fail because GPUs test billions of guesses per second offline.
- Salts are random, unique per password and stored with the hash; they defeat rainbow tables and bulk cracking.
- Prefer Argon2id; bcrypt, scrypt and PBKDF2 are acceptable with correct parameters. Check the OWASP Password Storage Cheat Sheet for current values.
- ASP.NET Core Identity uses PBKDF2-HMAC-SHA-512 and supports rehash-on-login via `SuccessRehashNeeded`.
- A pepper stored in Key Vault adds defence in depth if only the database leaks.
- Follow NIST SP 800-63B: length over complexity, breached-password screening, no forced periodic rotation.
- Compare secrets with `CryptographicOperations.FixedTimeEquals`.

**Cheat sheet**

```text
NEVER  plaintext | encryption | base64 | MD5/SHA-1/SHA-256 (salted or not)
USE    Argon2id  m>=19 MiB, t>=2, p=1        (OWASP minimum; more memory if affordable)
       scrypt    N=2^17, r=8, p=1
       bcrypt    cost>=10 (72-byte input limit)
       PBKDF2    HMAC-SHA-256 ~600k iter | HMAC-SHA-512 ~210k iter (FIPS)
SALT   RandomNumberGenerator.GetBytes(16+), unique per password, stored with hash
PEPPER secret in Key Vault/HSM, HMAC before hashing, versioned
ASP.NET Core Identity: PasswordHasher<T> (PBKDF2-HMAC-SHA-512, V3 format)
       VerifyHashedPassword -> Success | SuccessRehashNeeded (rehash+save) | Failed
POLICY length >= 8 (15 if password-only), allow 64+, no composition rules,
       no periodic rotation, block breached passwords (k-anonymity range API)
COMPARE CryptographicOperations.FixedTimeEquals(a, b)
```

**Checklist**

- [ ] No plaintext, encrypted or fast-hashed passwords anywhere (including logs and backups)
- [ ] Slow adaptive algorithm with parameters at or above current OWASP guidance
- [ ] Unique random salt per password from a CSPRNG
- [ ] Hash parameters stored with each hash; rehash on login when they change
- [ ] Legacy hashes wrapped or migrated, with a deadline for stragglers
- [ ] Pepper (if used) stored in Key Vault, not the database
- [ ] Password policy favours length; breached-password check on register and change
- [ ] Hash and token comparisons use `FixedTimeEquals`; unknown-user timing equalised
- [ ] Login endpoint rate-limited so hashing cost cannot be abused

**Interview questions (short answers)**

1. **Why not encrypt passwords?** Encryption is reversible; whoever gets the key gets every password. Verification only needs a one-way hash.
2. **Why is SHA-256 bad for passwords?** It is fast, so attackers can test billions of guesses per second offline.
3. **What is a salt and is it secret?** A random per-password value stored with the hash to make identical passwords hash differently and defeat precomputed tables. It is not secret.
4. **What is a pepper?** A secret added to all passwords before hashing, stored outside the database (e.g. Key Vault), so a database-only leak cannot be cracked.
5. **Which algorithm would you pick today?** Argon2id for new systems; PBKDF2 where FIPS is required; bcrypt or scrypt are acceptable alternatives.
6. **What makes Argon2id and scrypt better against GPUs?** They are memory-hard, so each guess needs significant RAM, limiting parallel cracking.
7. **What does ASP.NET Core Identity use by default?** PBKDF2 with HMAC-SHA-512, a random salt and a configurable iteration count, in a versioned format.
8. **What is `SuccessRehashNeeded`?** The password is correct but the stored hash uses old parameters; rehash it with current settings and save.
9. **How do you migrate unsalted MD5 hashes?** Wrap them in a strong hash immediately, upgrade on next login, and force resets for remaining accounts after a deadline.
10. **What does NIST SP 800-63B say about complexity and rotation?** Don't require composition rules or periodic rotation; prefer length and screen against breached passwords.
11. **How do breached-password checks avoid sending the password?** k-anonymity: send the first 5 characters of the SHA-1 hash and compare returned suffixes locally.
12. **Why use constant-time comparison?** Early-exit comparisons leak timing information about how much of a secret matched.
13. **What is bcrypt's 72-byte limit?** Inputs longer than 72 bytes are truncated, so long passphrases lose entropy.
14. **How do you choose the work factor?** Benchmark on production hardware for an acceptable per-login time under peak load, at or above OWASP minimums, and raise it over time.
15. **Can a slow hash make your login endpoint a DoS target?** Yes; rate-limit login and cap concurrency so attackers cannot exhaust CPU or memory.
