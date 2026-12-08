# Server-Side Request Forgery (SSRF)

What happens when your server fetches a URL that a user supplied, why that can expose internal services and cloud credentials, and how to defend the Claims API with allow-lists, IP-range blocking checked at connect time, redirect handling, egress controls and metadata-service protections. Test only applications and environments you own or are authorised to test.

## 1. What SSRF Is

**Server-Side Request Forgery**: the attacker supplies a URL (or part of one), and **your server** makes the request. The request originates from inside your network, with your server's network position, credentials and trust.

```mermaid
graph LR
    A["Attacker"] -->|"logoUrl=http://internal-host/"| API["Claims API (in VNet)"]
    API -->|"server-side GET"| I1["Internal admin service"]
    API -->|"server-side GET"| M["Cloud metadata 169.254.169.254"]
    API -->|"server-side GET"| L["localhost:8080 admin"]
    API -->|"intended"| E["Public logo URL"]
```

Typical features that fetch URLs: "import from URL", link previews, webhooks, PDF/HTML renderers that load images, XML parsers resolving external entities, image proxies, OAuth/OIDC discovery URLs configured by tenants.

SSRF is a category of its own in the OWASP Top 10 2021 (A10) and **API7** in the OWASP API Security Top 10 (2023); in the 2025 Top 10 it is grouped differently, so check the current OWASP list.

## 2. Vulnerable Endpoint: Import Hospital Logo from URL

The admin screen lets a hospital administrator paste a logo URL; the API downloads it and stores it.

```csharp
public record ImportLogoRequest(string LogoUrl);

[HttpPost("api/hospitals/{id:int}/logo/import")]
[Authorize(Policy = "HospitalAdmin")]
public async Task<IActionResult> ImportLogo(int id, ImportLogoRequest req,
    [FromServices] IHttpClientFactory factory, CancellationToken ct)
{
    var client = factory.CreateClient();
    var bytes = await client.GetByteArrayAsync(req.LogoUrl, ct);     // any URL, any host, any size
    await _logoStore.SaveAsync(id, bytes, ct);
    return Ok(new { size = bytes.Length });
}
```

Problems:

- Any scheme the handler supports, any host, any port.
- Follows redirects automatically (default `AllowAutoRedirect = true`), so a harmless-looking public URL can redirect to an internal one.
- No size limit or timeout (resource exhaustion).
- Error messages and response sizes act as an oracle: the attacker can tell which internal ports are open even if the content isn't returned (**blind SSRF**).

## 3. Why It's Dangerous

| Target | Example (illustrative) | Impact |
| --- | --- | --- |
| Cloud instance metadata | `http://169.254.169.254/` | Instance details and, on some platforms/configurations, temporary credentials for the VM's identity |
| Localhost admin endpoints | `http://localhost:8080/admin`, `http://127.0.0.1:5001/` | Admin APIs that trust "local" callers |
| Internal services | `http://10.0.2.15/`, `http://claims-reporting.internal/` | Services without authentication because "they're only internal" |
| Internal databases / caches | `http://redis.internal:6379/` | Some protocols tolerate HTTP-looking input |
| Port scanning | Timing and error differences | Map your internal network |
| Other schemes | `file:///etc/passwd` (in some libraries/parsers) | Local file read |

The core issue: **network location is treated as trust**. SSRF turns your server into a proxy into that trusted zone.

## 4. Defence 1: Avoid the Feature or Allow-List Hosts

Ask first: does the server need to fetch arbitrary URLs?

- **Prefer uploads** to URLs (the hospital uploads the logo file; see "File Upload Security").
- If URLs are needed, **allow-list** the hosts or domains (e.g. your own CDN, a known partner).

```csharp
public sealed class LogoUrlValidator(IOptions<LogoImportOptions> opts)
{
    public bool TryValidate(string input, out Uri? uri)
    {
        uri = null;
        if (!Uri.TryCreate(input, UriKind.Absolute, out var u)) return false;
        if (u.Scheme != Uri.UriSchemeHttps) return false;                // https only
        if (!u.IsDefaultPort) return false;                               // 443 only
        if (!string.IsNullOrEmpty(u.UserInfo)) return false;              // no user:pass@host
        if (!opts.Value.AllowedHosts.Contains(u.IdnHost, StringComparer.OrdinalIgnoreCase))
            return false;                                                 // exact host match
        uri = u;
        return true;
    }
}
```

Parse with `Uri`, not regex or string checks; compare the parsed `IdnHost` exactly. `StartsWith("https://cdn.claims.example")` matches `https://cdn.claims.example.evil.example`.

## 5. Defence 2: Block Private, Loopback and Link-Local Ranges

When you must accept arbitrary public hosts (webhooks, link previews), block destinations in internal address space.

| Range | Meaning |
| --- | --- |
| `127.0.0.0/8`, `::1` | Loopback |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | Private (RFC 1918) |
| `169.254.0.0/16`, `fe80::/10` | Link-local (includes cloud metadata `169.254.169.254`) |
| `100.64.0.0/10` | Carrier-grade NAT (also used internally by some clouds) |
| `0.0.0.0/8`, `::` | "This host" / unspecified |
| `fc00::/7` | IPv6 unique local |
| `224.0.0.0/4`, `ff00::/8` | Multicast |
| IPv4-mapped IPv6 (`::ffff:10.0.0.1`) | Normalise to IPv4 before checking |

```csharp
public static class IpRules
{
    private static readonly IPNetwork[] Blocked =
    [
        IPNetwork.Parse("0.0.0.0/8"),     IPNetwork.Parse("10.0.0.0/8"),
        IPNetwork.Parse("100.64.0.0/10"), IPNetwork.Parse("127.0.0.0/8"),
        IPNetwork.Parse("169.254.0.0/16"),IPNetwork.Parse("172.16.0.0/12"),
        IPNetwork.Parse("192.168.0.0/16"),IPNetwork.Parse("224.0.0.0/4"),
        IPNetwork.Parse("240.0.0.0/4"),
        IPNetwork.Parse("::/128"),        IPNetwork.Parse("::1/128"),
        IPNetwork.Parse("fc00::/7"),      IPNetwork.Parse("fe80::/10"),
        IPNetwork.Parse("ff00::/8"),
    ];

    public static bool IsBlocked(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        return Blocked.Any(n => n.Contains(ip));
    }
}
```

(`System.Net.IPNetwork` is available from .NET 8.)

**Why the DNS check alone is not enough: DNS rebinding and TOCTOU**

A naive check resolves the hostname, verifies the IP, then calls `HttpClient`, which resolves the hostname **again**. An attacker-controlled DNS server can answer with a public IP the first time and an internal IP the second time (**DNS rebinding**). The check and the use happen at different times (time-of-check to time-of-use).

**Fix: check the IP you actually connect to**, using `SocketsHttpHandler.ConnectCallback`. The callback runs for every new connection, so the check applies to whatever address is really used.

```csharp
builder.Services.AddHttpClient("ExternalFetch", c =>
{
    c.Timeout = TimeSpan.FromSeconds(10);
    c.DefaultRequestHeaders.UserAgent.ParseAdd("ClaimsApi-Fetcher/1.0");
})
.ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,                         // see section 6
    ConnectTimeout = TimeSpan.FromSeconds(5),
    UseProxy = false,                                  // or a dedicated egress proxy, see section 7
    ConnectCallback = async (ctx, ct) =>
    {
        var addresses = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
        if (addresses.Length == 0 || addresses.Any(IpRules.IsBlocked))
            throw new HttpRequestException($"Destination not allowed: {ctx.DnsEndPoint.Host}");

        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(addresses, ctx.DnsEndPoint.Port, ct);

            // Belt and braces: verify the address actually connected
            if (socket.RemoteEndPoint is IPEndPoint ep && IpRules.IsBlocked(ep.Address))
                throw new HttpRequestException("Destination not allowed");

            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }
});
```

Because the same resolved addresses are used for the connection, there's no second lookup for a rebinding server to change.

## 6. Defence 3: Disable Redirects or Re-Validate Them

With `AllowAutoRedirect = true`, `https://allowed.example/logo` can answer `302 Location: http://169.254.169.254/`. Either disable redirects entirely or follow them manually, validating each hop.

```csharp
public async Task<byte[]> FetchAsync(Uri start, CancellationToken ct)
{
    var client = _factory.CreateClient("ExternalFetch");   // AllowAutoRedirect = false
    var current = start;

    for (var hop = 0; hop < 3; hop++)
    {
        if (!_validator.TryValidate(current.ToString(), out _))
            throw new InvalidOperationException("URL not allowed");

        using var res = await client.GetAsync(current, HttpCompletionOption.ResponseHeadersRead, ct);

        if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is { } loc)
        {
            current = loc.IsAbsoluteUri ? loc : new Uri(current, loc);
            continue;                                       // re-validate on next loop
        }

        res.EnsureSuccessStatusCode();
        return await ReadLimitedAsync(res, maxBytes: 1_000_000, ct);
    }
    throw new InvalidOperationException("Too many redirects");
}

private static async Task<byte[]> ReadLimitedAsync(HttpResponseMessage res, int maxBytes, CancellationToken ct)
{
    if (res.Content.Headers.ContentLength > maxBytes) throw new InvalidOperationException("Too large");
    await using var stream = await res.Content.ReadAsStreamAsync(ct);
    using var ms = new MemoryStream();
    var buffer = new byte[81920];
    int read;
    while ((read = await stream.ReadAsync(buffer, ct)) > 0)
    {
        if (ms.Length + read > maxBytes) throw new InvalidOperationException("Too large");
        ms.Write(buffer, 0, read);
    }
    return ms.ToArray();
}
```

**Fixed endpoint**

```csharp
[HttpPost("api/hospitals/{id:int}/logo/import")]
[Authorize(Policy = "HospitalAdmin")]
public async Task<IActionResult> ImportLogo(int id, ImportLogoRequest req, CancellationToken ct)
{
    if (!_validator.TryValidate(req.LogoUrl, out var uri))
        return ValidationProblem("Logo URL must be https on an approved host.");

    try
    {
        var bytes = await _fetcher.FetchAsync(uri!, ct);
        if (!ImageSignatures.IsPngOrJpeg(bytes))
            return ValidationProblem("Only PNG or JPEG images are allowed.");
        await _logoStore.SaveAsync(id, bytes, ct);
        return NoContent();
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException or TaskCanceledException)
    {
        _logger.LogWarning(ex, "Logo import blocked or failed for hospital {HospitalId}", id);
        return ValidationProblem("Could not import the logo from that URL.");   // generic: no oracle
    }
}
```

Return the **same generic error** for "blocked", "timed out" and "not found" so the endpoint isn't a port-scanning oracle, and never return the fetched body to the caller unless that's the feature.

## 7. Defence 4: Network Egress Controls

Application checks can have bugs. Network controls limit the blast radius.

| Control | Effect |
| --- | --- |
| Deny-by-default outbound rules (NSG / security groups / Kubernetes NetworkPolicy) | The API can reach only the database, Key Vault and named partners |
| Egress proxy / firewall with an allow-list (e.g. Azure Firewall, a forward proxy) | URL-fetching components go through a proxy that only allows public, approved destinations |
| Separate fetcher service | Put URL fetching in an isolated service with no access to internal networks or credentials |
| Authenticate internal services | "Internal" must not mean "trusted"; zero-trust internal APIs reduce SSRF impact |
| Least-privilege identity | Even if metadata credentials leak, the managed identity can do little |

## 8. Defence 5: Metadata Service Protections (IMDSv2, Azure IMDS)

Cloud metadata endpoints are the classic SSRF prize. Providers added protections that block simple `GET` requests:

| Provider | Protection | Why it helps against SSRF |
| --- | --- | --- |
| AWS EC2 | **IMDSv2**: session token obtained via a `PUT` with a special header, then sent on each request; response hop limit | A typical SSRF can only make `GET`s with no custom headers. Enforce "IMDSv2 required" and disable IMDSv1 |
| Azure | IMDS requires the `Metadata: true` header and rejects requests containing `X-Forwarded-For` | Simple SSRF that can't set headers can't query it |
| GCP | Requires `Metadata-Flavor: Google` header | Same idea |

These are **mitigations**, not fixes: an SSRF that lets the attacker control headers or method still gets through. Check your cloud provider's current documentation for exact behaviour and enforcement settings. Prefer managed identities scoped to minimal permissions, and block `169.254.169.254` in your fetcher regardless.

## 9. Webhook URL Validation

The Claims platform lets hospitals register webhook URLs to be notified when a claim is approved. That is SSRF by design, so harden it:

- Validate at **registration** (https, public host, default port) **and** at **every delivery** (DNS can change), using the connect-time check from section 5.
- Send only from the isolated fetcher/egress path; no redirects.
- Short timeouts, response body ignored or size-limited.
- Sign webhook payloads (HMAC header) so receivers can verify them; don't put PHI in the payload, send the claim ID and let the receiver fetch with its own credentials.
- Rate-limit deliveries and disable endpoints after repeated failures.
- Optionally verify ownership (a challenge request the receiver must echo).

```csharp
public async Task<IResult> RegisterWebhook(RegisterWebhookRequest req, WebhookValidator v, CancellationToken ct)
{
    if (!await v.IsPublicHttpsUrlAsync(req.Url, ct))
        return Results.ValidationProblem(new Dictionary<string, string[]>
        { ["url"] = ["Webhook URL must be a public https endpoint."] });
    // persist; delivery uses the "ExternalFetch" client with ConnectCallback checks
    return Results.Created();
}
```

## 10. How to Test Your App Safely

Test **only** in your own development or test environment. Never point SSRF tests at third-party systems or real cloud metadata of an environment you don't own.

**Unit tests for the validator and IP rules**

```csharp
[Theory]
[InlineData("http://cdn.claims.example/logo.png", false)]          // not https
[InlineData("https://cdn.claims.example:8443/logo.png", false)]    // non-default port
[InlineData("https://user:pw@cdn.claims.example/logo.png", false)] // userinfo
[InlineData("https://cdn.claims.example.evil.example/x", false)]   // suffix trick
[InlineData("https://cdn.claims.example/logo.png", true)]
public void Validator_enforces_allow_list(string url, bool ok) =>
    Assert.Equal(ok, _validator.TryValidate(url, out _));

[Theory]
[InlineData("127.0.0.1")] [InlineData("10.1.2.3")] [InlineData("169.254.169.254")]
[InlineData("192.168.1.10")] [InlineData("::1")] [InlineData("::ffff:10.0.0.1")]
public void Internal_addresses_are_blocked(string ip) =>
    Assert.True(IpRules.IsBlocked(IPAddress.Parse(ip)));
```

**Integration tests**

- Start a local test server (e.g. a `WebApplicationFactory` or a stub on `127.0.0.1`) and assert the fetcher refuses to connect to it.
- Stub server that returns `302` to `http://127.0.0.1/` and assert the redirect is refused.
- Assert that blocked, timed-out and 404 cases return the same error body.

**Other checks**

- Code review: search for `HttpClient`, `WebRequest`, `GetStringAsync`, `XmlReader` with resolvers, HTML-to-PDF libraries, and any place a URL comes from a request or tenant configuration.
- ZAP active scan against your local app includes SSRF-style checks for some parameters; use it as a supplement to targeted tests.
- Monitor egress logs/firewall denies for unexpected internal destinations.

**Checklist**

- [ ] Feature really needs server-side fetching (otherwise use uploads)
- [ ] https only, default port, no userinfo, exact host allow-list where possible
- [ ] IP checks in `ConnectCallback` (handles DNS rebinding), including IPv6 and mapped addresses
- [ ] Redirects disabled or re-validated per hop
- [ ] Timeouts and response size limits
- [ ] Generic errors (no port-scan oracle)
- [ ] Egress network restrictions; IMDSv2 required / metadata protections understood
- [ ] Tests for blocked ranges, suffix tricks and redirects

## 11. Practice

1. **Spot the vulnerability.**
   ```csharp
   var uri = new Uri(req.Url);
   var ips = await Dns.GetHostAddressesAsync(uri.Host);
   if (ips.Any(IpRules.IsBlocked)) return BadRequest();
   var html = await _http.GetStringAsync(uri);
   ```
   *Answer:* Time-of-check/time-of-use: `HttpClient` resolves again (DNS rebinding), and default redirect following can lead to an internal URL. Move the check into `ConnectCallback` and disable/re-validate redirects. Also add timeouts and size limits.

2. **Spot the vulnerability.**
   ```csharp
   if (!req.Url.StartsWith("https://cdn.claims.example")) return BadRequest();
   ```
   *Answer:* `https://cdn.claims.example.evil.example/` and `https://cdn.claims.example@evil.example/` pass. Parse with `Uri` and compare `IdnHost` exactly; reject userinfo.

3. **The import endpoint returns "Connection refused" for some URLs and "Timeout" for others.** Why is that a problem? *Answer:* It lets an attacker map internal hosts and ports (blind SSRF oracle). Return one generic error.

4. **The team enabled IMDSv2 and says SSRF is solved.** Response? *Answer:* IMDSv2 mitigates metadata theft via simple GET SSRF; internal services and localhost admin endpoints are still reachable. Fix the endpoint and add egress controls.

5. **Design question:** a PDF generator renders hospital-supplied HTML with images. What SSRF risks exist and how do you contain them? *Answer:* The renderer fetches image/CSS URLs from inside your network. Disable network access in the renderer or route through the restricted fetcher, allow-list asset hosts, run it in an isolated container with no internal network access.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- SSRF: the server fetches an attacker-influenced URL, reaching internal services, localhost and cloud metadata from a trusted network position.
- Avoid the feature (prefer uploads) or allow-list exact hosts; parse with `Uri`.
- When accepting arbitrary public URLs, block private, loopback, link-local, CGNAT, multicast and IPv6 equivalents.
- Check the address actually connected in `SocketsHttpHandler.ConnectCallback`; resolve-then-fetch is vulnerable to DNS rebinding.
- Disable automatic redirects or re-validate each hop.
- Add timeouts, size limits and generic errors to remove oracles.
- Network egress controls and an isolated fetcher limit the blast radius.
- IMDSv2 / Azure IMDS header requirements are mitigations, not fixes.
- Webhooks are SSRF by design; validate at registration and at each delivery.

**Cheat sheet**

```text
Validate URL      Uri.TryCreate; Scheme == https; IsDefaultPort; no UserInfo; IdnHost in allow-list
Block ranges      127/8 10/8 172.16/12 192.168/16 169.254/16 100.64/10 0/8 224/4 240/4
                  ::1 :: fc00::/7 fe80::/10 ff00::/8; MapToIPv4() for ::ffff:x.x.x.x
Connect-time      SocketsHttpHandler { ConnectCallback = resolve -> check -> connect -> verify RemoteEndPoint }
Redirects         AllowAutoRedirect = false; follow manually (max 3), re-validate each Location
Limits            ConnectTimeout, HttpClient.Timeout, max response bytes, content-type/signature check
Errors            one generic message; log details server-side
Network           deny-by-default egress; isolated fetcher; authenticate internal services
Cloud             AWS IMDSv2 required; Azure IMDS needs Metadata: true; least-privilege identity
Webhooks          validate on register + on every send; HMAC-signed payload; no PHI
Test              unit tests for validator/IpRules; local stub servers for redirects; own env only
```

**Checklist**

- [ ] Explain SSRF and list typical vulnerable features
- [ ] Explain why `169.254.169.254` and localhost are high-value targets
- [ ] Implement an exact-host allow-list using `Uri`
- [ ] Block internal IP ranges including IPv6 and IPv4-mapped addresses
- [ ] Explain DNS rebinding and use `ConnectCallback` to check the connected IP
- [ ] Disable or re-validate redirects
- [ ] Add timeouts, size limits and generic errors
- [ ] Describe egress controls and metadata-service protections
- [ ] Harden a webhook feature
- [ ] Write unit and integration tests against local stubs

**Interview questions (short answers)**

1. **What is SSRF?** A vulnerability where an attacker makes the server send requests to destinations of their choosing, typically internal ones.
2. **Why is `169.254.169.254` significant?** It's the cloud instance metadata address; on some configurations it exposes instance details and temporary credentials.
3. **Allow-list or block-list?** Allow-list exact hosts whenever possible; block-lists of IP ranges are a fallback for features that must reach arbitrary public hosts.
4. **What is DNS rebinding in SSRF?** A hostname resolves to a public IP during validation and to an internal IP when the request is made.
5. **How do you defeat DNS rebinding in .NET?** Validate the resolved and connected IP inside `SocketsHttpHandler.ConnectCallback`.
6. **Why are redirects a problem?** An allowed URL can redirect to an internal one; automatic following skips your validation.
7. **What is blind SSRF?** The response isn't returned, but timing/errors still reveal internal hosts or trigger internal actions.
8. **How does IMDSv2 help?** It requires a token obtained with a `PUT` and a custom header, which simple GET-only SSRF can't do.
9. **What does Azure IMDS require?** The `Metadata: true` header, and it rejects requests with `X-Forwarded-For`.
10. **Which IP ranges should be blocked?** Loopback, RFC 1918 private, link-local, CGNAT, unspecified, multicast/reserved and IPv6 equivalents, after normalising mapped addresses.
11. **Why check the port and userinfo?** Non-default ports reach internal services; userinfo tricks string-based checks.
12. **How do egress controls help?** They block outbound connections to anything not explicitly allowed, even if application checks fail.
13. **How do you secure webhooks?** Validate on registration and each delivery, no redirects, timeouts, HMAC-signed payloads, minimal data.
14. **What's the safest alternative to "import from URL"?** Let users upload the file directly.
15. **How do you test for SSRF safely?** Unit tests for validators, integration tests with local stub servers, and scans only against your own environments.
