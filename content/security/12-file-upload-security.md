# File Upload Security

The risks of accepting files from users and how to build the Claims API's `POST /api/claims/{id}/documents` endpoint safely: size limits, extension and signature checks, server-generated names, private Blob storage, short-lived SAS download links, malware scanning, image re-encoding, quotas and tests. Test only applications you own or are authorised to test.

## 1. Risks

Claim documents (discharge summaries, bills, prescriptions) are uploaded by hospitals and officers. Every upload is untrusted input that you store and later serve to other users.

| Risk | What goes wrong |
| --- | --- |
| Malware | An infected PDF/Office file is stored and later opened by an officer |
| Web shell / server-side execution | A `.aspx`, `.php` or `.cshtml` file lands in a web-served folder and the server executes it |
| Path traversal | A file name like `../../appsettings.json` writes outside the intended folder |
| Overwriting files | Two uploads named `bill.pdf` overwrite each other, or an attacker overwrites a known file |
| Oversized files / many files | Disk, memory or bandwidth exhaustion (DoS) |
| Content-type spoofing | `Content-Type: application/pdf` header on a file that is really HTML or an executable |
| XSS via SVG/HTML | An `.svg` or `.html` served inline from your origin runs script in users' sessions |
| Zip bombs / decompression bombs | A small archive or image expands to gigabytes when processed |
| Parser vulnerabilities | Image/PDF/Office libraries processing hostile files |
| Privacy leaks | EXIF metadata (GPS, device) in photos; documents readable by anyone with the URL |

```mermaid
graph LR
    U["Client (untrusted)"] -->|"multipart upload"| API["Claims API: validate size, type, name"]
    API --> Q["Quarantine container (private)"]
    Q --> AV["Malware scan"]
    AV -->|clean| S["Documents container (private)"]
    AV -->|infected| X["Delete / alert"]
    S -->|"short-lived SAS + attachment"| D["Authorised downloader"]
```

## 2. The Upload Endpoint Done Badly

```csharp
[HttpPost("api/claims/{id:int}/documents")]
[Authorize]
public async Task<IActionResult> Upload(int id, IFormFile file)
{
    var folder = Path.Combine(_env.WebRootPath, "uploads", id.ToString());
    Directory.CreateDirectory(folder);

    var path = Path.Combine(folder, file.FileName);            // client-chosen name
    using var stream = System.IO.File.Create(path);
    await file.CopyToAsync(stream);

    return Ok(new { url = $"/uploads/{id}/{file.FileName}" });  // served publicly, inline
}
```

What's wrong:

1. **No access check** on claim `id` (IDOR; see "Broken Access Control & IDOR").
2. **Trusts `file.FileName`**: may contain path segments, reserved names, or `.aspx`/`.html` extensions.
3. **Stores under `wwwroot`**: the static file middleware serves it to anyone who knows the URL, with no authorization.
4. **No size limit** beyond the server defaults, and no per-user quota.
5. **No type checks**: any extension, any content; the `Content-Type` header is trusted implicitly.
6. **No malware scan**.
7. **Served inline from the app's origin**: an uploaded `.html` or `.svg` runs script as your site.
8. **Overwrites** existing files with the same name.

## 3. Size Limits

Set limits at every layer; the smallest wins.

| Layer | Default (approx.) | Setting |
| --- | --- | --- |
| Kestrel request body | 30,000,000 bytes (~28.6 MB) | `KestrelServerOptions.Limits.MaxRequestBodySize` |
| Per endpoint | — | `[RequestSizeLimit(bytes)]`, `[DisableRequestSizeLimit]` (avoid) |
| Multipart form | 128 MB body; other limits on headers/value counts | `FormOptions.MultipartBodyLengthLimit`, `[RequestFormLimits]` |
| IIS (in-process / ANCM) | ~28.6 MB (`maxAllowedContentLength`) | `web.config` `<requestLimits maxAllowedContentLength="..."/>` |
| Reverse proxy / gateway | Varies (nginx `client_max_body_size`, Azure Front Door/App Gateway limits) | Proxy config |
| Your code | — | Check `file.Length` and the actual bytes read |

```csharp
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 1_048_576);   // 1 MB default for JSON

builder.Services.Configure<FormOptions>(o =>
{
    o.MultipartBodyLengthLimit = 10 * 1024 * 1024;     // 10 MB
    o.ValueCountLimit = 20;
});
```

```csharp
[RequestSizeLimit(10 * 1024 * 1024)]                         // raise only for this endpoint
[RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024)]
```

For very large files, stream with `MultipartReader` instead of buffering `IFormFile` (which buffers to memory and then disk above 64 KB), or have clients upload directly to Blob storage with a write-only, short-lived SAS and process afterwards.

## 4. Allow-Listed Extensions AND Magic-Number Signatures

Check **both**: the extension tells you what the client claims; the first bytes ("magic number") tell you what the file starts as. Never rely on the `Content-Type` request header, which the client sets freely.

| Type | Extension(s) | Signature (hex, at offset 0) |
| --- | --- | --- |
| PDF | `.pdf` | `25 50 44 46` (`%PDF`) |
| PNG | `.png` | `89 50 4E 47 0D 0A 1A 0A` |
| JPEG | `.jpg`, `.jpeg` | `FF D8 FF` |

```csharp
public static class FileSignatures
{
    private static readonly Dictionary<string, byte[][]> Allowed = new(StringComparer.OrdinalIgnoreCase)
    {
        [".pdf"]  = [[0x25, 0x50, 0x44, 0x46]],
        [".png"]  = [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]],
        [".jpg"]  = [[0xFF, 0xD8, 0xFF]],
        [".jpeg"] = [[0xFF, 0xD8, 0xFF]],
    };

    public static readonly IReadOnlyDictionary<string, string> ContentTypes =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            [".pdf"] = "application/pdf", [".png"] = "image/png",
            [".jpg"] = "image/jpeg",      [".jpeg"] = "image/jpeg",
        };

    public static bool IsAllowed(string extension, ReadOnlySpan<byte> header) =>
        Allowed.TryGetValue(extension, out var sigs) && sigs.Any(s => header.StartsWith(s));
}
```

Limits of signature checks: a file can start with `%PDF` and still contain malicious content, and polyglot files are valid in two formats. Signatures stop casual spoofing; scanning and safe serving handle the rest. Do **not** allow SVG, HTML, XML or Office macro formats unless you need them and have a plan to sanitise/convert them.

## 5. Server-Side File Names

Never use `IFormFile.FileName` for storage. Generate the name; keep the original only as **display metadata**, sanitised.

```csharp
var extension = Path.GetExtension(file.FileName).ToLowerInvariant();   // used only for the allow-list lookup
var storedName = $"{Guid.NewGuid():N}{extension}";                      // server-generated
var displayName = SanitiseDisplayName(Path.GetFileName(file.FileName)); // strips directory parts

static string SanitiseDisplayName(string name)
{
    var invalid = Path.GetInvalidFileNameChars();
    var cleaned = new string(name.Where(c => !invalid.Contains(c) && !char.IsControl(c)).ToArray());
    return cleaned.Length is 0 or > 100 ? "document" : cleaned;
}
```

| Do | Why |
| --- | --- |
| `Path.GetFileName(file.FileName)` for display | Removes `../` and directory parts (on the current OS's separators) |
| Store under a random GUID name | No traversal, no overwrite, no guessable URL |
| HTML-encode the display name when rendering | The name itself is attacker-controlled text (XSS) |
| Store the mapping (claim, stored name, display name, size, hash, uploader, time) in the database | Audit and access control |

## 6. Store Outside wwwroot / in Private Blob Storage

- Local disk: a folder **outside** the web root and outside the app directory, with no execute permission; the app's identity needs write access only there.
- Cloud: an **Azure Blob Storage** container (or S3 bucket) with **public access disabled**, accessed with a managed identity.

```csharp
builder.Services.AddSingleton(_ =>
    new BlobServiceClient(new Uri(builder.Configuration["Storage:BlobEndpoint"]!),
                          new DefaultAzureCredential()));
```

## 7. The Upload Endpoint Done Safely

```csharp
[HttpPost("api/claims/{id:int}/documents")]
[Authorize(Policy = "CanUploadClaimDocuments")]
[RequestSizeLimit(10 * 1024 * 1024)]
[RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024)]
[EnableRateLimiting("uploads")]
public async Task<IActionResult> Upload(int id, IFormFile file,
    [FromServices] IAuthorizationService authz, CancellationToken ct)
{
    // 1. Access control on the claim
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();
    if (!(await authz.AuthorizeAsync(User, claim, "CanViewClaim")).Succeeded) return NotFound();

    // 2. Size
    if (file.Length is 0 or > 10 * 1024 * 1024)
        return ValidationProblem("File must be between 1 byte and 10 MB.");

    // 3. Quota per claim
    var existing = await db.ClaimDocuments.CountAsync(d => d.ClaimId == id, ct);
    if (existing >= 20) return Problem(statusCode: 409, title: "Document limit reached for this claim.");

    // 4. Extension allow-list + signature
    var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
    await using var input = file.OpenReadStream();
    var header = new byte[8];
    var read = await input.ReadAtLeastAsync(header, header.Length, throwOnEndOfStream: false, ct);
    if (!FileSignatures.IsAllowed(ext, header.AsSpan(0, read)))
        return ValidationProblem("Only PDF, PNG or JPEG files are allowed.");
    input.Position = 0;

    // 5. Server-generated name, private quarantine container
    var storedName = $"{id}/{Guid.NewGuid():N}{ext}";
    var blob = _blobs.GetBlobContainerClient("claim-docs-quarantine").GetBlobClient(storedName);
    await blob.UploadAsync(input, new BlobUploadOptions
    {
        HttpHeaders = new BlobHttpHeaders
        {
            ContentType = FileSignatures.ContentTypes[ext],          // from our table, not the request
            ContentDisposition = "attachment"
        }
    }, ct);

    // 6. Record metadata (scan status Pending until the scanner reports)
    db.ClaimDocuments.Add(new ClaimDocument
    {
        ClaimId = id,
        StoredName = storedName,
        DisplayName = SanitiseDisplayName(Path.GetFileName(file.FileName)),
        SizeBytes = file.Length,
        UploadedBy = User.GetEmployeeId(),
        ScanStatus = ScanStatus.Pending
    });
    await db.SaveChangesAsync(ct);

    return Accepted();
}
```

Note the API returns no public URL. Downloads go through a separate authorised endpoint.

## 8. Serving Files: Short-Lived SAS, Attachment, Correct Types

```csharp
[HttpGet("api/claims/{id:int}/documents/{docId:int}/download")]
[Authorize]
public async Task<IActionResult> Download(int id, int docId,
    [FromServices] IAuthorizationService authz, CancellationToken ct)
{
    var doc = await db.ClaimDocuments.Include(d => d.Claim)
        .FirstOrDefaultAsync(d => d.ClaimDocumentId == docId && d.ClaimId == id, ct);
    if (doc is null || doc.ScanStatus != ScanStatus.Clean) return NotFound();
    if (!(await authz.AuthorizeAsync(User, doc.Claim, "CanViewClaim")).Succeeded) return NotFound();

    var container = _blobs.GetBlobContainerClient("claim-docs");
    var blob = container.GetBlobClient(doc.StoredName);

    // User delegation SAS (signed with Entra ID credentials, no account key)
    var start = DateTimeOffset.UtcNow.AddMinutes(-1);
    var expiry = DateTimeOffset.UtcNow.AddMinutes(5);
    var key = await _blobs.GetUserDelegationKeyAsync(start, expiry, ct);

    var sas = new BlobSasBuilder
    {
        BlobContainerName = container.Name,
        BlobName = doc.StoredName,
        Resource = "b",
        StartsOn = start,
        ExpiresOn = expiry,
        Protocol = SasProtocol.Https,
        ContentDisposition = $"attachment; filename=\"document{Path.GetExtension(doc.StoredName)}\"",
    };
    sas.SetPermissions(BlobSasPermissions.Read);

    var uri = new BlobUriBuilder(blob.Uri)
    {
        Sas = sas.ToSasQueryParameters(key.Value, _blobs.AccountName)
    }.ToUri();

    _audit.Record("DocumentDownload", User.GetEmployeeId(), id, docId);
    return Redirect(uri.ToString());
}
```

| Serving rule | Why |
| --- | --- |
| Authorize every download | The document belongs to a claim; same IDOR rules apply |
| Short-lived (minutes), read-only, single-blob, HTTPS-only SAS | Leaked links expire quickly |
| Prefer **user delegation SAS** over account-key SAS | Revocable, tied to an identity, no account key in the app |
| `Content-Disposition: attachment` | Browser downloads instead of rendering inline in your origin |
| Content type from your allow-list table | No sniffed or client-supplied types |
| `X-Content-Type-Options: nosniff` | Browser won't reinterpret the file |
| Serve from a **separate domain** (the storage account or a dedicated `files.` host) | Even if something renders, it isn't in your app's origin |

Alternatively, stream through the API with `File(stream, contentType, fileDownloadName)`; `fileDownloadName` sets `Content-Disposition: attachment`.

## 9. Antivirus Scanning

Signatures and extensions don't detect malicious content inside a valid PDF. Scan before making files available.

| Option | Notes |
| --- | --- |
| **Microsoft Defender for Storage** (malware scanning on upload) | Scans blobs as they're uploaded and can write results as blob index tags / events you react to; check current Microsoft docs for features, pricing and file-size limits |
| **ClamAV** (open source) | Run `clamd` as a sidecar/container; send files via its TCP protocol (e.g. with the `nClam` library); keep signatures updated |
| Commercial AV / content disarm and reconstruction (CDR) | CDR rebuilds documents without active content; useful for high-risk flows |

**Quarantine pattern:** upload to a quarantine container → scanner event → move to the clean container and set `ScanStatus = Clean`, or delete and alert on `Infected`. Never serve files in `Pending` state. Treat "scanner unavailable" as "not clean".

```csharp
// Sketch: Azure Function / background worker reacting to a scan result event
if (result.IsClean)
{
    await clean.GetBlobClient(name).StartCopyFromUriAsync(quarantineBlob.Uri);
    await quarantineBlob.DeleteAsync();
    doc.ScanStatus = ScanStatus.Clean;
}
else
{
    await quarantineBlob.DeleteAsync();
    doc.ScanStatus = ScanStatus.Infected;
    logger.LogWarning("Malware detected in upload {DocId} for claim {ClaimId} by {User}", doc.Id, doc.ClaimId, doc.UploadedBy);
}
```

(In a real implementation, wait for the copy to complete or use a server-side synchronous copy before deleting.)

## 10. Image Re-Encoding to Strip Metadata

For image uploads (photos of bills), decode and re-encode the image:

- Strips EXIF metadata (GPS location, device, timestamps) that may be personal data.
- Normalises the file so appended or embedded payloads are dropped.
- Lets you enforce maximum dimensions (defends against decompression bombs: a tiny PNG declaring 50,000 × 50,000 pixels).

```csharp
// Using SixLabors.ImageSharp (check its licence terms for your use)
using var image = await Image.LoadAsync(input, ct);
if (image.Width > 6000 || image.Height > 6000)
    return ValidationProblem("Image dimensions too large.");

image.Metadata.ExifProfile = null;
image.Metadata.XmpProfile = null;
image.Metadata.IptcProfile = null;

await using var output = new MemoryStream();
await image.SaveAsJpegAsync(output, new JpegEncoder { Quality = 85 }, ct);
```

Check whether your library exposes header-only identification (e.g. `Image.IdentifyAsync`) so you can reject huge dimensions before decoding. Keep image libraries patched; they parse hostile input. Do the same for archives: if you must accept ZIPs, limit entry count, total uncompressed size and compression ratio, and reject entries with path segments (`../`) when extracting.

## 11. Quotas and Rate Limits

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("uploads", ctx => RateLimitPartition.GetTokenBucketLimiter(
        ctx.User.Identity?.Name ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = 10, TokensPerPeriod = 10,
            ReplenishmentPeriod = TimeSpan.FromMinutes(1), QueueLimit = 0
        }));
});
app.UseRateLimiter();
```

- Per-user upload rate (above), per-claim document count (section 7), and per-tenant storage quota.
- Storage lifecycle rules: delete quarantined files after N days; retention per your records policy.
- Monitor storage growth and rejected uploads.

## 12. How to Test Your Upload Endpoint

Use your own local or test environment. Use harmless test files only; for AV testing use the industry-standard **EICAR test file**, which is designed to be detected and is not malware.

```csharp
[Theory]
[InlineData("bill.pdf", "%PDF-1.7 test", HttpStatusCode.Accepted)]
[InlineData("bill.pdf", "<html>not a pdf</html>", HttpStatusCode.BadRequest)]   // spoofed extension
[InlineData("bill.exe", "MZ fake", HttpStatusCode.BadRequest)]                    // extension not allowed
[InlineData("image.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>", HttpStatusCode.BadRequest)]
public async Task Upload_validates_type(string name, string content, HttpStatusCode expected)
{
    using var form = new MultipartFormDataContent();
    var bytes = new ByteArrayContent(Encoding.ASCII.GetBytes(content));
    bytes.Headers.ContentType = new("application/pdf");                         // lie on purpose
    form.Add(bytes, "file", name);

    var res = await _officerClient.PostAsync("/api/claims/1001/documents", form);
    Assert.Equal(expected, res.StatusCode);
}

[Fact]
public async Task Upload_ignores_path_in_file_name()
{
    using var form = new MultipartFormDataContent();
    form.Add(new ByteArrayContent("%PDF-1.7"u8.ToArray()), "file", "../../appsettings.pdf");
    var res = await _officerClient.PostAsync("/api/claims/1001/documents", form);

    Assert.Equal(HttpStatusCode.Accepted, res.StatusCode);
    var doc = await _db.ClaimDocuments.OrderByDescending(d => d.ClaimDocumentId).FirstAsync();
    Assert.DoesNotContain("..", doc.StoredName);
    Assert.Equal("appsettings.pdf", doc.DisplayName);
}
```

Also test:

- An 11 MB file returns `413`.
- Uploading to another hospital's claim returns `404`/`403`.
- The 21st document on a claim is rejected.
- Download of a `Pending` document returns `404`; download SAS expires after its lifetime.
- Response headers on downloads include `Content-Disposition: attachment` and `nosniff`.
- ZAP against your local app: confirm uploaded files are not reachable at guessable public URLs.

**Checklist**

- [ ] Authorization on the claim for upload and download
- [ ] Size limits at Kestrel/IIS/proxy and per endpoint; quotas and rate limits
- [ ] Extension allow-list **and** signature check; content type from your table
- [ ] Server-generated names; display names sanitised and encoded
- [ ] Private storage outside wwwroot; no public URLs
- [ ] Malware scanning with quarantine; never serve unscanned files
- [ ] Short-lived read-only SAS (user delegation), `attachment`, `nosniff`, separate domain
- [ ] Images re-encoded; dimensions and archive expansion limited
- [ ] Tests for spoofed types, traversal names, size, quotas and access

## 13. Practice

1. **Spot the vulnerability.**
   ```csharp
   if (file.ContentType != "application/pdf") return BadRequest();
   var path = Path.Combine(_uploadRoot, file.FileName);
   ```
   *Answer:* `ContentType` is client-controlled; `FileName` can contain traversal or overwrite existing files. Check extension and signature, generate a GUID name.

2. **Spot the vulnerability.**
   ```csharp
   return File(stream, doc.ContentTypeFromUpload);          // inline, from the client's header
   ```
   *Answer:* An attacker can upload HTML/SVG with `text/html` and it renders inline in your origin (stored XSS). Use the allow-listed content type, `fileDownloadName` (attachment), `nosniff`, and ideally a separate domain.

3. **The team generates a SAS valid for 30 days and stores it in the claim record.** What's wrong? *Answer:* Anyone who obtains the link (logs, email forwarding) can read PHI for a month and it can't be tied to access checks. Generate short-lived SAS per authorised request.

4. **Why is `Path.GetFileName` not enough on its own?** *Answer:* It removes directory parts but leaves dangerous extensions, reserved device names, very long names and duplicates. Still generate your own storage name.

5. **An uploaded PNG is 30 KB but crashes the worker when resized.** What happened and how do you prevent it? *Answer:* A decompression bomb (huge declared dimensions). Read dimensions first and reject above a limit; set memory limits; keep the library patched.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Uploads are untrusted content you store and serve to others: treat name, type, size and contents as hostile.
- Enforce size limits at every layer, plus quotas and rate limits.
- Allow-list extensions **and** verify magic numbers; never trust the `Content-Type` header or `FileName`.
- Generate storage names; use `Path.GetFileName` and sanitising only for display names.
- Store outside the web root or in private Blob storage; never return public URLs.
- Scan for malware with a quarantine step; unscanned means unavailable.
- Serve via authorised endpoints and short-lived, read-only SAS with `Content-Disposition: attachment`, correct content type and `nosniff`, ideally from a separate domain.
- Re-encode images to strip metadata and drop payloads; cap dimensions and archive expansion.
- Don't accept SVG/HTML unless you sanitise or convert them.

**Cheat sheet**

```text
Limits      Kestrel MaxRequestBodySize; [RequestSizeLimit]; [RequestFormLimits]; IIS maxAllowedContentLength; proxy
Type        ext in { .pdf .png .jpg .jpeg }  AND  header starts with %PDF / 89 50 4E 47 / FF D8 FF
Name        stored = $"{claimId}/{Guid.NewGuid():N}{ext}"; display = Sanitise(Path.GetFileName(FileName))
Store       private Blob container (managed identity) or folder outside wwwroot; quarantine first
Scan        Defender for Storage malware scanning / ClamAV; Pending -> Clean | Infected
Serve       authorize claim -> user delegation SAS (read, 5 min, https, one blob)
            Content-Disposition: attachment; Content-Type from allow-list; nosniff; separate domain
Images      decode -> check dimensions -> strip EXIF/XMP/IPTC -> re-encode
Abuse       rate limit per user; max docs per claim; storage quotas; lifecycle rules
Test        spoofed type, ../ names, 11 MB file, other hospital's claim, EICAR in test env, SAS expiry
```

**Checklist**

- [ ] List the main file upload risks
- [ ] Configure size limits at server, endpoint and proxy level
- [ ] Implement extension allow-list plus signature checks
- [ ] Generate server-side names and sanitise display names
- [ ] Store uploads in private Blob storage with a quarantine container
- [ ] Integrate malware scanning and never serve unscanned files
- [ ] Serve downloads with short-lived user delegation SAS and `attachment`
- [ ] Re-encode images and limit dimensions/decompression
- [ ] Apply rate limits and quotas
- [ ] Write tests for spoofing, traversal, size and access control

**Interview questions (short answers)**

1. **Why not trust `IFormFile.ContentType`?** It comes from the client's request and can be anything.
2. **Why check magic numbers as well as extensions?** The extension is the client's claim; the signature confirms the file actually starts as the allowed format.
3. **Why not use `IFormFile.FileName` for storage?** It's attacker-controlled: path traversal, overwrites, dangerous extensions and odd characters.
4. **What does `Path.GetFileName` do here?** Strips directory components from the supplied name; use it for display names only.
5. **Why store outside `wwwroot`?** Files under the web root are served directly without authorization, and could be executed or rendered.
6. **What's a SAS and how should you use it for downloads?** A signed URL granting limited Blob access; use read-only, single-blob, HTTPS-only, minutes-long, preferably user delegation SAS, issued after an authorization check.
7. **Why `Content-Disposition: attachment`?** Forces download so HTML/SVG/PDF content isn't rendered inline in your origin.
8. **Why are SVG uploads risky?** SVG is XML that can contain script; rendered from your origin it becomes stored XSS.
9. **What is a zip bomb?** A small archive (or image) that expands to huge size when processed, exhausting memory or disk.
10. **How do you scan uploads in Azure?** Microsoft Defender for Storage malware scanning (or ClamAV/another engine) with a quarantine-then-promote workflow.
11. **Why re-encode images?** To strip metadata (privacy), drop embedded payloads and enforce dimensions.
12. **What are Kestrel's and IIS's default body limits?** About 28.6 MB (30,000,000 bytes) each; configure per app and endpoint.
13. **How do you stop upload abuse?** Rate limiting per user, document count per claim, storage quotas and monitoring.
14. **How should the API respond to an upload?** With a document ID and status, not a public URL; downloads go through an authorised endpoint.
15. **How do you test AV integration safely?** Upload the EICAR test file in your own test environment and assert it's quarantined and never served.
