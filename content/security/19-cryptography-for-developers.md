# Cryptography for Developers

The cryptography an application developer actually needs: the goals crypto serves, the difference between encoding, hashing, encryption and signing, and how to use .NET's built-in primitives (SHA-256, HMAC, AES-GCM, RSA/ECDSA, HKDF, secure randomness, the Data Protection API) correctly without inventing your own schemes.

## 1. What Cryptography Gives You

| Goal | Question it answers | Primitive | Claims platform example |
| --- | --- | --- | --- |
| **Confidentiality** | Can only the intended party read it? | Encryption (AES-GCM, TLS) | Diagnosis text in a claim document stored in blob storage |
| **Integrity** | Has it been changed? | Hash, MAC, AEAD tag | Webhook payload from a hospital system not tampered with |
| **Authenticity** | Who produced it? | MAC (shared key), digital signature (private key) | JWT signed by your identity provider |
| **Non-repudiation** | Can the signer deny it later? | Digital signature (only the signer has the private key) | Signed approval record from a partner |

Cryptography does **not** fix access control bugs, injection, or a stolen key. If an attacker can call `GET /api/claims/1002` because of an IDOR, encryption at rest does nothing. Treat crypto as one control among many.

**Kerckhoffs's principle:** a system should stay secure even if everything about it except the key is public. Security through a secret algorithm is not security.

## 2. Encoding vs Hashing vs Encryption vs Signing

These are constantly confused in code reviews and interviews.

| | Encoding | Hashing | Encryption | Signing / MAC |
| --- | --- | --- | --- | --- |
| Purpose | Represent data in another format | Fixed-size fingerprint | Hide content | Prove integrity + origin |
| Key? | No | No (HMAC: yes) | Yes | Yes |
| Reversible? | Yes, by anyone | No (one-way) | Yes, with the key | Not applicable (verify only) |
| Examples | Base64, Base64Url, hex, URL encoding, UTF-8 | SHA-256, SHA-512 | AES-GCM, RSA-OAEP | HMAC-SHA256, RSA-PSS, ECDSA |
| Protects confidentiality? | **No** | No | Yes | No |
| Typical misuse | "Encrypting" a password with Base64 | Fast-hashing passwords | ECB mode, reused nonces | Comparing MACs with `==` |

```csharp
var token = Convert.ToBase64String(Encoding.UTF8.GetBytes("national_id=1234-5678"));
// "bmF0aW9uYWxfaWQ9MTIzNC01Njc4" - anyone can decode this. It is NOT encryption.
```

A JWT payload is Base64Url-encoded JSON: anyone holding the token can read it. Signing (JWS) gives integrity, not confidentiality, so never put PHI in a JWT (see JWT Security).

Passwords are a special case: use a **slow, salted** password hash (PBKDF2, bcrypt, scrypt, Argon2id), not SHA-256. See Password Storage & Hashing.

## 3. Hashing and HMAC

**Cryptographic hash functions** map any input to a fixed-size digest. Properties: one-way (preimage resistance), hard to find two inputs with the same digest (collision resistance), tiny input change = completely different digest.

```csharp
using System.Security.Cryptography;

byte[] fileBytes = await File.ReadAllBytesAsync(path, ct);
byte[] digest = SHA256.HashData(fileBytes);                 // 32 bytes
string hex = Convert.ToHexString(digest);                   // store with the document record

// Streaming for large files
await using var stream = File.OpenRead(path);
byte[] digest2 = await SHA256.HashDataAsync(stream, ct);
```

Good uses: content fingerprints for de-duplication, detecting accidental corruption, cache keys, comparing an uploaded claim document against a known hash.

| Algorithm | Status |
| --- | --- |
| MD5, SHA-1 | Broken for collision resistance. Don't use for security |
| SHA-256, SHA-384, SHA-512 (SHA-2) | Standard choice |
| SHA-3 | Fine; available in .NET 8+ where the OS supports it (`SHA3_256.IsSupported`) |

**A plain hash does not prove who made the data.** An attacker who modifies a webhook body can recompute its SHA-256. Use an **HMAC**: a hash keyed with a secret only the sender and receiver share.

```csharp
// Verifying a webhook from a hospital system: header X-Signature = hex(HMAC-SHA256(secret, body))
public static bool IsValidSignature(byte[] body, string signatureHex, byte[] sharedSecret)
{
    byte[] expected = HMACSHA256.HashData(sharedSecret, body);
    byte[] provided;
    try { provided = Convert.FromHexString(signatureHex); }
    catch (FormatException) { return false; }

    return CryptographicOperations.FixedTimeEquals(expected, provided);   // constant time
}
```

Include a timestamp in the signed data and reject old messages to stop replays. Keep the shared secret in a vault (see Secrets Management).

## 4. Symmetric Encryption with AES-GCM

**Symmetric** = the same key encrypts and decrypts. **AES** is the standard block cipher; the **mode** decides how it's applied. Use an **AEAD** mode (Authenticated Encryption with Associated Data): it encrypts *and* produces an authentication tag, so tampering is detected. In .NET, that means `AesGcm` (or `ChaCha20Poly1305`).

```csharp
public sealed class FieldEncryptor(byte[] key)          // 32-byte key = AES-256, from Key Vault
{
    private const int NonceSize = 12;                    // 96-bit nonce, standard for GCM
    private const int TagSize = 16;                      // 128-bit tag

    public byte[] Encrypt(string plaintext, string associatedData)
    {
        byte[] pt = Encoding.UTF8.GetBytes(plaintext);
        byte[] nonce = RandomNumberGenerator.GetBytes(NonceSize);   // NEW nonce every time
        byte[] ct = new byte[pt.Length];
        byte[] tag = new byte[TagSize];

        using var aes = new AesGcm(key, TagSize);
        aes.Encrypt(nonce, pt, ct, tag, Encoding.UTF8.GetBytes(associatedData));

        // Store nonce || tag || ciphertext together; nonce and tag are not secret
        return [.. nonce, .. tag, .. ct];
    }

    public string Decrypt(byte[] blob, string associatedData)
    {
        var nonce = blob.AsSpan(0, NonceSize);
        var tag = blob.AsSpan(NonceSize, TagSize);
        var ct = blob.AsSpan(NonceSize + TagSize);
        byte[] pt = new byte[ct.Length];

        using var aes = new AesGcm(key, TagSize);
        aes.Decrypt(nonce, ct, tag, pt, Encoding.UTF8.GetBytes(associatedData));
        // Throws AuthenticationTagMismatchException (a CryptographicException) if anything was altered
        return Encoding.UTF8.GetString(pt);
    }
}

// Bind ciphertext to its row so it can't be copied to another patient's record
var blob = encryptor.Encrypt("A12-3456-7890", associatedData: $"Patients:{patientId}:NationalId");
```

**Rules for AES-GCM**

- **Never reuse a nonce with the same key.** Reuse can reveal the XOR of plaintexts and lets attackers forge tags. Random 96-bit nonces are fine up to a very large number of messages per key (NIST guidance limits random-nonce GCM to about 2^32 encryptions per key); rotate keys well before that.
- The **tag** must be stored and checked; never ignore a decryption failure.
- **Associated data** is authenticated but not encrypted: use it to bind context (table, column, record id, key version).
- Store a **key version** with the ciphertext so you can rotate keys (see Encryption in Transit & at Rest).
- The key comes from a key management system, not a constant in code.

## 5. Why Not ECB or CBC Without a MAC

| Mode | Problem |
| --- | --- |
| **ECB** | Encrypts each block independently: identical plaintext blocks give identical ciphertext blocks, leaking patterns (the famous "ECB penguin" image). No integrity |
| **CBC without MAC** | Confidential but not authenticated. Attackers can flip bits in the plaintext, and padding error differences enable **padding oracle** attacks that decrypt data |
| CBC + HMAC (encrypt-then-MAC) | Acceptable if done exactly right, but easy to get wrong (order, key separation, constant-time compare) |
| **GCM / ChaCha20-Poly1305** | AEAD: confidentiality + integrity in one primitive. Preferred |

```csharp
// VULNERABLE: ECB, no integrity, hard-coded key
using var aes = Aes.Create();
aes.Key = Encoding.UTF8.GetBytes("MySuperSecretKey1234567890123456");
byte[] ct = aes.EncryptEcb(data, PaddingMode.PKCS7);

// FIXED: AES-GCM with a vault-managed key and a fresh random nonce (section 4)
```

## 6. Asymmetric Cryptography: RSA and ECDSA

**Asymmetric** = a key pair. The **public key** can be shared; the **private key** never leaves its owner (ideally an HSM or Key Vault).

| Use | Who uses which key | Algorithms |
| --- | --- | --- |
| **Signatures** | Sign with private, verify with public | RSA-PSS, RSA PKCS#1 v1.5 (legacy but common, e.g. RS256 JWTs), ECDSA (P-256 = ES256), Ed25519 |
| **Encryption** | Encrypt with public, decrypt with private | RSA-OAEP (small data only, typically wrapping a symmetric key) |
| **Key exchange / agreement** | Both sides derive a shared secret | ECDH (used inside TLS 1.3) |

Asymmetric operations are slow and limited in size, so real systems use **hybrid** encryption: generate a random AES key, encrypt the data with it, and encrypt (wrap) the AES key with RSA-OAEP or derive it via ECDH. TLS and Key Vault "wrap key" both work this way.

```csharp
// ECDSA P-256 signature over an exported claim report
using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
byte[] signature = ecdsa.SignData(reportBytes, HashAlgorithmName.SHA256);

byte[] publicKey = ecdsa.ExportSubjectPublicKeyInfo();      // share this

// Receiver
using var verifier = ECDsa.Create();
verifier.ImportSubjectPublicKeyInfo(publicKey, out _);
bool ok = verifier.VerifyData(reportBytes, signature, HashAlgorithmName.SHA256);
```

```csharp
// RSA: use PSS for signatures, OAEP-SHA256 for encryption. Avoid PKCS#1 v1.5 encryption padding.
using var rsa = RSA.Create(3072);
byte[] sig = rsa.SignData(data, HashAlgorithmName.SHA256, RSASignaturePadding.Pss);
byte[] wrappedKey = rsa.Encrypt(aesKey, RSAEncryptionPadding.OaepSHA256);
```

Key sizes (check current NIST/BSI guidance): RSA at least 2048 bits (3072 for long-lived keys), ECDSA P-256 or higher.

## 7. Digital Signatures and Certificates

A signature proves that the holder of a private key signed exactly this data. But how do you know a public key really belongs to `api.claims.example`? A **certificate** (X.509) binds a public key to a name, and is itself signed by a **Certificate Authority (CA)**. Verifiers trust a small set of root CAs; intermediates chain up to them.

```mermaid
graph TD
    R["Root CA (in OS/browser trust store)"] --> I["Intermediate CA"]
    I --> L["Leaf: api.claims.example (public key + names + validity)"]
```

Where developers meet signatures:

- **JWTs:** RS256/ES256 tokens signed by the identity provider; your API validates with the provider's public keys from its JWKS endpoint.
- **TLS:** the server proves possession of the certificate's private key (see Encryption in Transit & at Rest).
- **Code and package signing:** NuGet package signatures, signed container images (see Dependency & Supply Chain Security).
- **Webhooks:** HMAC (shared secret) or asymmetric signatures from the sender.

Always verify the signature **and** the claims around it (expiry, issuer, audience, intended purpose). A valid signature on an expired or wrong-audience token is still a reject.

## 8. Randomness

Security values (keys, nonces, tokens, password-reset codes, session ids) need a **cryptographically secure** random number generator (CSPRNG).

```csharp
// VULNERABLE: System.Random is predictable; seeds and outputs can be inferred
var reset = new Random().Next(100000, 999999).ToString();

// FIXED
byte[] key = RandomNumberGenerator.GetBytes(32);
int code = RandomNumberGenerator.GetInt32(100_000, 1_000_000);
string token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
                      .TrimEnd('=').Replace('+', '-').Replace('/', '_');   // URL-safe
string hex = RandomNumberGenerator.GetHexString(32);                        // .NET 8+
```

| Need | Use |
| --- | --- |
| Shuffling a UI list, test data, games | `Random.Shared` |
| Keys, nonces, tokens, codes, salts | `RandomNumberGenerator` |
| Unique ids that aren't secrets | `Guid.NewGuid()` / `Guid.CreateVersion7()` (.NET 9+) |
| Unguessable ids used as access tokens | 128+ bits from `RandomNumberGenerator`; GUIDs are unique, not designed as secrets |

JavaScript: `crypto.getRandomValues()` / `crypto.randomUUID()`, never `Math.random()`.

## 9. Key Derivation: HKDF and PBKDF2

**Key derivation functions (KDFs)** turn one secret into keys.

| KDF | Input | Use |
| --- | --- | --- |
| **HKDF** | High-entropy secret (random key, ECDH output) | Derive several independent keys (encryption, MAC) from one master key |
| **PBKDF2**, scrypt, Argon2id | Low-entropy secret (a password) | Slow on purpose: password hashing, password-based encryption |

```csharp
// HKDF: separate keys per purpose from one master key (never use one key for two purposes)
byte[] master = /* 32 bytes from Key Vault */;
byte[] encKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, master, 32,
                               salt: null, info: "claims:field-encryption:v1"u8.ToArray());
byte[] macKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, master, 32,
                               salt: null, info: "claims:webhook-mac:v1"u8.ToArray());

// PBKDF2: slow, salted, for passwords (check current OWASP iteration recommendations)
byte[] salt = RandomNumberGenerator.GetBytes(16);
byte[] hash = Rfc2898DeriveBytes.Pbkdf2("user password", salt, 600_000,
                                        HashAlgorithmName.SHA256, 32);
```

For ASP.NET Core Identity, use the built-in `PasswordHasher<TUser>` rather than calling PBKDF2 yourself (see Password Storage & Hashing).

## 10. Constant-Time Comparison

Comparing secrets with `==`, `SequenceEqual` or `string.Equals` can return early at the first mismatched byte. The timing difference can, in principle, let an attacker guess a MAC or token byte by byte.

```csharp
// VULNERABLE
if (providedSignature == expectedSignature) { ... }

// FIXED: always compares every byte (returns false immediately only if lengths differ)
if (CryptographicOperations.FixedTimeEquals(providedBytes, expectedBytes)) { ... }
```

Use it for HMACs, API key checks, reset tokens and any secret comparison. Better still, store only a hash of API keys and compare hashes. `CryptographicOperations.ZeroMemory(buffer)` clears key material from arrays you no longer need.

## 11. ASP.NET Core Data Protection API

For most "my app needs to encrypt something it will decrypt later" cases, use the **Data Protection API** instead of raw AES. It handles algorithm choice (authenticated encryption), key generation, key rotation (default 90-day key lifetime) and purpose isolation. ASP.NET Core already uses it for auth cookies, anti-forgery tokens and TempData.

```csharp
builder.Services.AddDataProtection()
    .SetApplicationName("ClaimsPlatform")              // share keys across instances of the same app
    .PersistKeysToAzureBlobStorage(blobUri, new DefaultAzureCredential())          // Azure.Extensions.AspNetCore.DataProtection.Blobs
    .ProtectKeysWithAzureKeyVault(keyIdentifierUri, new DefaultAzureCredential()); // ...DataProtection.Keys
```

```csharp
public sealed class ExportLinkService(IDataProtectionProvider provider)
{
    private readonly IDataProtector _protector =
        provider.CreateProtector("Claims.ExportLinks.v1");     // purpose string isolates payloads

    public string Protect(int claimId) => _protector.Protect(claimId.ToString());

    public int? Unprotect(string value)
    {
        try { return int.Parse(_protector.Unprotect(value)); }
        catch (CryptographicException) { return null; }        // tampered, wrong purpose or key gone
    }
}
```

| Good fit | Not a good fit |
| --- | --- |
| Short-lived tokens, cookies, state round-tripped through the client | Long-term storage of data you must read in 10 years (keys can be revoked/lost; manage key retention carefully) |
| Values only your app decrypts | Data another system or language must decrypt |
| | Searchable/queryable columns (use Always Encrypted or design deterministic tokens) |

In production, keys **must** be persisted to shared storage and protected at rest; otherwise each container restart generates new keys and every cookie and protected payload becomes unreadable. Use `ToTimeLimitedDataProtector()` for expiring payloads (as in API Security Essentials).

## 12. Post-Quantum Cryptography (Note)

A large enough quantum computer would break RSA and elliptic-curve schemes (signatures and key exchange); symmetric crypto and hashes are much less affected (larger keys/digests suffice). NIST published its first post-quantum standards in 2024 (ML-KEM for key encapsulation, ML-DSA and SLH-DSA for signatures), browsers and TLS libraries are rolling out hybrid key exchange, and recent .NET versions have started adding PQC APIs that depend on OS support. This area is moving: check current NIST, Microsoft and .NET documentation.

What developers can do now:

- **Crypto agility:** don't hard-code algorithms everywhere; centralise them and store algorithm/key version identifiers with ciphertext and signatures.
- Use platform TLS and libraries so upgrades arrive via patches.
- Inventory where long-lived sensitive data (medical records!) is encrypted with public-key crypto ("harvest now, decrypt later" risk).

## 13. Don't Roll Your Own Crypto

"Don't roll your own" means: don't design algorithms, modes, protocols or token formats. Use well-reviewed, high-level APIs.

**Preference order**

1. A platform feature: TLS, ASP.NET Core Identity, Data Protection API, Key Vault, SQL Server Always Encrypted, storage encryption.
2. A standard protocol/format via a maintained library: JWT via `Microsoft.IdentityModel`, OAuth/OIDC via your identity provider.
3. Low-level primitives (`AesGcm`, `HMACSHA256`, `ECDsa`) following the rules on this page, reviewed by someone who knows crypto.

**Common mistakes**

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Base64 "encryption" | Anyone decodes it | Real encryption or don't store it |
| MD5/SHA-1 for security | Collisions are practical | SHA-256+ |
| SHA-256 for passwords | Fast to brute-force | PBKDF2/bcrypt/Argon2id, Identity's hasher |
| AES-ECB | Leaks patterns, no integrity | AES-GCM |
| CBC without MAC | Bit-flipping, padding oracles | AES-GCM |
| Reused or counter-reset GCM nonce | Plaintext leak, tag forgery | Fresh random nonce; rotate keys |
| Hard-coded keys / keys in `appsettings.json` | Key leaks with the repo | Key Vault, managed identity |
| `System.Random` / `Math.random()` for tokens | Predictable | `RandomNumberGenerator` / `crypto.getRandomValues` |
| `==` on MACs/tokens | Timing leaks | `FixedTimeEquals` |
| Same key for encryption and MAC / multiple purposes | Cross-protocol attacks | HKDF with distinct `info` |
| Ignoring decryption/verification exceptions | Accepting tampered data | Treat failure as reject |
| Disabling certificate validation | Man-in-the-middle | Fix the certificate; never `=> true` callbacks |
| Custom token format "encrypted with our secret" | Unreviewed design flaws | Data Protection or standard JWT/JWE |

**How to test your own app:** unit-test round trips and tamper detection (flip a byte, expect an exception), test that two encryptions of the same value differ (fresh nonce), grep or use SAST rules for `MD5`, `SHA1`, `CipherMode.ECB`, `new Random(` near "token"/"key", and hard-coded byte arrays named `key`. See Security Testing: SAST, DAST & Code Review.

```csharp
[Fact]
public void Tampered_ciphertext_is_rejected()
{
    var enc = new FieldEncryptor(RandomNumberGenerator.GetBytes(32));
    var blob = enc.Encrypt("1990-04-12", "Patients:1:Dob");
    blob[^1] ^= 0x01;                                   // flip one bit
    Assert.ThrowsAny<CryptographicException>(() => enc.Decrypt(blob, "Patients:1:Dob"));
}
```

## 14. Practice

1. **Spot the problem.** `var apiKeyHeader = Convert.ToBase64String(Encoding.UTF8.GetBytes(clientSecret));` "so the secret is encrypted in transit". **Answer:** Base64 is encoding. TLS protects it in transit; Base64 adds nothing.
2. **Spot the problem.** A reset code is generated with `new Random().Next(1000, 9999)`. **Answer:** Predictable PRNG and only 9,000 values. Use `RandomNumberGenerator.GetInt32`, longer codes, short expiry and attempt limits.
3. **Spot the problem.** An `AesGcm` wrapper uses a static `byte[] Nonce = new byte[12];` for all records. **Answer:** Nonce reuse with one key breaks GCM confidentiality and integrity. Generate a random nonce per encryption and store it with the ciphertext.
4. **Choose the tool.** You need to put a claim id in an emailed link so it can't be guessed or altered, valid for 24 hours. **Answer:** Data Protection `ITimeLimitedDataProtector` (or a random token stored server-side), not Base64 or a plain hash.
5. **Explain.** Why is `SHA256(webhookBody)` sent in a header not enough to authenticate a hospital's webhook? **Answer:** Anyone can compute it; use HMAC with a shared secret (or an asymmetric signature) and compare in constant time.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Encoding is not encryption; hashing is one-way; encryption needs a key; signatures/MACs prove integrity and origin.
- Use SHA-256+ for fingerprints, HMAC for keyed integrity, slow salted KDFs for passwords.
- AES-GCM (AEAD) is the default symmetric choice; never reuse a nonce with the same key; always verify the tag.
- ECB and unauthenticated CBC are not acceptable for new code.
- Asymmetric crypto: sign with private, verify with public; encrypt small data (keys) with public via OAEP; hybrid encryption for bulk data.
- Certificates bind public keys to names via CA chains.
- Use `RandomNumberGenerator` for anything secret; `FixedTimeEquals` to compare secrets.
- HKDF splits one strong key into purpose-specific keys; PBKDF2/Argon2id for passwords.
- Prefer the Data Protection API and platform features over hand-written crypto; persist and protect its keys in production.
- Build crypto agility (algorithm and key versions) to prepare for rotation and post-quantum migration.

**Cheat sheet**

```csharp
SHA256.HashData(bytes);                                        // fingerprint
HMACSHA256.HashData(key, bytes);                               // keyed integrity
CryptographicOperations.FixedTimeEquals(a, b);                 // compare secrets
RandomNumberGenerator.GetBytes(32);                            // keys, tokens, salts
RandomNumberGenerator.GetInt32(100_000, 1_000_000);            // numeric codes

using var gcm = new AesGcm(key32, 16);                         // AES-256-GCM, 16-byte tag
gcm.Encrypt(nonce12, plaintext, ciphertext, tag, aad);         // fresh nonce every time
gcm.Decrypt(nonce12, ciphertext, tag, plaintext, aad);         // throws if tampered

ecdsa.SignData(data, HashAlgorithmName.SHA256);                // ES256-style signature
rsa.SignData(data, HashAlgorithmName.SHA256, RSASignaturePadding.Pss);
rsa.Encrypt(aesKey, RSAEncryptionPadding.OaepSHA256);          // wrap a key

HKDF.DeriveKey(HashAlgorithmName.SHA256, master, 32, null, info);
Rfc2898DeriveBytes.Pbkdf2(pwd, salt, iterations, HashAlgorithmName.SHA256, 32);

provider.CreateProtector("Purpose.v1").Protect(value);         // Data Protection API
```

**Checklist**

- [ ] No Base64/hex used as "encryption"; no MD5/SHA-1 for security
- [ ] Passwords use Identity's hasher or a slow salted KDF
- [ ] Symmetric encryption uses AES-GCM (or Data Protection) with unique nonces
- [ ] Keys come from Key Vault/KMS, never from source or config files
- [ ] Ciphertext stores nonce, tag and key version; associated data binds context
- [ ] All secret values come from `RandomNumberGenerator`
- [ ] MACs, tokens and API keys compared with `FixedTimeEquals`
- [ ] Data Protection keys persisted to shared storage and encrypted at rest
- [ ] Certificate validation never disabled
- [ ] Unit tests cover tamper detection and nonce freshness

**Interview questions (short answers)**

1. **Encoding vs encryption?** Encoding changes representation and is reversible by anyone; encryption needs a key to reverse.
2. **Hashing vs encryption?** Hashing is one-way with no key; encryption is reversible with a key.
3. **What is an HMAC?** A keyed hash proving integrity and that the sender knew the shared key.
4. **Why not SHA-256 for passwords?** It is fast, so attackers can test billions of guesses; use slow salted KDFs.
5. **What is AEAD?** Authenticated encryption with associated data: encryption plus an integrity tag, which also covers unencrypted context data.
6. **What happens if you reuse an AES-GCM nonce?** Confidentiality of the affected messages can be lost and attackers can forge tags.
7. **What's wrong with ECB?** Identical blocks encrypt identically, leaking patterns, and there is no integrity.
8. **Symmetric vs asymmetric?** One shared key vs a public/private pair; symmetric is fast for bulk data, asymmetric solves key distribution and signatures.
9. **What is hybrid encryption?** Encrypting data with a random symmetric key and protecting that key with asymmetric crypto.
10. **What does a certificate do?** Binds a public key to an identity, signed by a trusted CA.
11. **`Random` vs `RandomNumberGenerator`?** `Random` is predictable and for non-security use; `RandomNumberGenerator` is a CSPRNG for secrets.
12. **Why constant-time comparison?** Early-exit comparisons leak timing information that can reveal secrets byte by byte.
13. **HKDF vs PBKDF2?** HKDF derives keys from strong secrets quickly; PBKDF2 is deliberately slow for weak secrets like passwords.
14. **What is the Data Protection API for?** App-level authenticated encryption with automatic key management, used for cookies, tokens and round-tripped data.
15. **What does "don't roll your own crypto" mean?** Use reviewed platform features and standard protocols; don't invent algorithms, modes or token formats.
