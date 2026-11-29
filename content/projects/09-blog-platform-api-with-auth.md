# Blog Platform API with Auth

A multi-author blogging backend (think a small Medium or dev.to) with users, posts, comments, tags and likes. Its real purpose is security: registration and login, JWT access and refresh tokens, roles, and rules like "only the author can edit this post", all backed by tests.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 3 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, ASP.NET Core Identity, JWT bearer, EF Core 10, SQL Server or SQLite, Markdig, xUnit |
| **You'll practise** | JWT access and refresh tokens, Identity, role and resource-based authorization, slugs, cursor pagination, output caching, rate limiting, auth testing |

## 1. What You'll Build

Three kinds of user:

| Role | Can do |
| --- | --- |
| **Reader** (default on sign-up) | Read published posts, comment, like |
| **Author** | Everything a Reader can, plus create posts and edit or delete *their own* posts |
| **Admin** | Everything, including editing any post, deleting any comment, changing roles |

Posts are written in Markdown, saved as drafts and published when ready. Published posts are public, served from an output cache, and addressed by a slug (`/api/posts/building-a-url-shortener`). Drafts are visible only to their author and admins.

You choose one of two auth approaches (or build both and compare):

- **Hand-rolled JWT:** your own `/auth/register`, `/auth/login`, `/auth/refresh` endpoints issuing a short-lived access token and a rotating refresh token stored in the database.
- **Identity API endpoints (.NET 8+):** `MapIdentityApi<TUser>()` gives `/register`, `/login`, `/refresh` and more out of the box. Note that its bearer tokens are ASP.NET Core's own protected tokens, not JWTs.

The plan below uses ASP.NET Core Identity for user storage and password hashing in both cases, and hand-rolled JWTs for tokens, because that teaches the most.

## 2. Features

**Must have**

- Register, login, refresh, logout (refresh token revocation).
- Roles: Reader, Author, Admin; admin endpoint to promote a user.
- Posts: create as draft, edit, publish, unpublish, delete. Unique slug generated from the title.
- Markdown stored as source; HTML rendered and sanitised on the way out (or cached on save).
- Comments on published posts; authors of the comment (and admins) can delete them.
- Likes: one per user per post, idempotent like/unlike.
- Tags; list posts by tag.
- Cursor-based pagination on the public post feed.
- Output caching for published post endpoints, evicted by tag when a post changes.
- Rate limiting on comment creation and on login.
- Integration tests for every authorization rule.

**Nice to have**

- Email confirmation and password reset (Identity supports both; use a fake email sender).
- Post view counts.
- Author profile pages with bio and post list.
- Search by title.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Issuing and validating JWTs, refresh tokens | Authentication with JWT |
| Roles, policies, `IAuthorizationHandler` | Authorization |
| Entity design, relationships, unique indexes | EF Core in Depth |
| Request/response contracts | DTOs & Mapping, Validation |
| Output caching, tag eviction | Caching |
| Per-user / per-IP limits | Rate Limiting |
| Cursor vs offset paging | Filtering, Sorting & Pagination |
| `WebApplicationFactory`, test auth | Testing Web APIs |
| Error responses | Error Handling |
| Slug generation with regex | DateTime, Math & Regular Expressions |

## 4. Data Model

```mermaid
erDiagram
    USER ||--o{ POST : writes
    USER ||--o{ COMMENT : writes
    USER ||--o{ POST_LIKE : gives
    USER ||--o{ REFRESH_TOKEN : owns
    POST ||--o{ COMMENT : has
    POST ||--o{ POST_LIKE : receives
    POST }o--o{ TAG : "tagged with"
    USER {
        string Id PK
        string UserName
        string Email
        string DisplayName
    }
    POST {
        int Id PK
        string AuthorId FK
        string Title
        string Slug UK
        string Markdown
        int Status
        datetime CreatedAt
        datetime PublishedAt
        datetime UpdatedAt
    }
    COMMENT {
        int Id PK
        int PostId FK
        string UserId FK
        string Body
        datetime CreatedAt
    }
    POST_LIKE {
        int PostId PK
        string UserId PK
        datetime CreatedAt
    }
    TAG {
        int Id PK
        string Name UK
    }
    REFRESH_TOKEN {
        int Id PK
        string UserId FK
        string TokenHash UK
        datetime ExpiresAt
        datetime RevokedAt
        string ReplacedByHash
    }
```

```csharp
// Domain/Entities.cs
namespace Blog.Domain;

public class AppUser : IdentityUser
{
    public required string DisplayName { get; set; }
}

public enum PostStatus { Draft, Published }

public class Post
{
    public int Id { get; set; }
    public required string AuthorId { get; set; }
    public AppUser? Author { get; set; }
    public required string Title { get; set; }
    public required string Slug { get; set; }
    public required string Markdown { get; set; }
    public PostStatus Status { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? PublishedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<Tag> Tags { get; set; } = [];
    public List<Comment> Comments { get; set; } = [];
    public int LikeCount { get; set; }   // denormalised counter
}

public class RefreshToken
{
    public int Id { get; set; }
    public required string UserId { get; set; }
    public required string TokenHash { get; set; }   // SHA-256 of the token, never the token itself
    public DateTime ExpiresAt { get; set; }
    public DateTime? RevokedAt { get; set; }
    public string? ReplacedByHash { get; set; }
    public bool IsActive(DateTime now) => RevokedAt is null && ExpiresAt > now;
}

// Comment, PostLike (composite key PostId + UserId) and Tag follow the diagram.
```

## 5. API Endpoints

| Verb | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Anonymous | Create account (Reader) |
| `POST` | `/api/auth/login` | Anonymous, rate limited | Returns access + refresh token |
| `POST` | `/api/auth/refresh` | Anonymous (refresh token in body or cookie) | Rotate tokens |
| `POST` | `/api/auth/logout` | Authenticated | Revoke refresh token |
| `GET` | `/api/me` | Authenticated | Current user and roles |
| `PUT` | `/api/admin/users/{id}/roles` | Admin | Change roles |
| `GET` | `/api/posts?cursor=&limit=&tag=` | Anonymous | Published feed, cursor paged, output cached |
| `GET` | `/api/posts/{slug}` | Anonymous | One published post (HTML + metadata), cached |
| `GET` | `/api/me/posts` | Author | My drafts and posts |
| `POST` | `/api/posts` | Author | Create draft |
| `PUT` | `/api/posts/{id}` | Owner or Admin | Edit |
| `POST` | `/api/posts/{id}/publish` | Owner or Admin | Publish |
| `POST` | `/api/posts/{id}/unpublish` | Owner or Admin | Back to draft |
| `DELETE` | `/api/posts/{id}` | Owner or Admin | Delete |
| `GET` | `/api/posts/{slug}/comments` | Anonymous | List comments |
| `POST` | `/api/posts/{slug}/comments` | Authenticated, rate limited | Add comment |
| `DELETE` | `/api/comments/{id}` | Comment owner or Admin | Delete comment |
| `PUT` / `DELETE` | `/api/posts/{id}/like` | Authenticated | Like / unlike (idempotent) |

Expected status codes for auth: `401` when there is no valid token, `403` when the token is valid but the user may not do this. For drafts, return `404` (not `403`) to non-owners so you do not reveal that the post exists.

## 6. Step-by-Step Build Plan

### Milestone 1: Identity, EF Core and roles

```csharp
builder.Services.AddDbContext<BlogDbContext>(o => o.UseSqlServer(builder.Configuration.GetConnectionString("Blog")));
builder.Services.AddIdentityCore<AppUser>(o =>
    {
        o.Password.RequiredLength = 10;
        o.User.RequireUniqueEmail = true;
        o.Lockout.MaxFailedAccessAttempts = 5;
    })
    .AddRoles<IdentityRole>()
    .AddEntityFrameworkStores<BlogDbContext>();
```

`BlogDbContext` inherits `IdentityDbContext<AppUser>`. Seed the three roles and one admin user at startup (read the admin password from user secrets, never from source code).

**Done when:** the migration creates the `AspNet*` tables plus your own, and the roles exist.

### Milestone 2: Register, login and JWT access tokens

```csharp
public sealed class TokenService(IOptions<JwtOptions> opt, TimeProvider clock)
{
    public string CreateAccessToken(AppUser user, IEnumerable<string> roles)
    {
        var o = opt.Value;
        List<Claim> claims =
        [
            new(JwtRegisteredClaimNames.Sub, user.Id),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
            new("name", user.DisplayName),
            .. roles.Select(r => new Claim(ClaimTypes.Role, r))
        ];
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(o.SigningKey));   // 32+ bytes
        var token = new JwtSecurityToken(o.Issuer, o.Audience, claims,
            expires: clock.GetUtcNow().UtcDateTime.AddMinutes(15),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
```

Login: find the user, call `UserManager.CheckPasswordAsync` (or `SignInManager.CheckPasswordSignInAsync` to honour lockout), then issue tokens. Return the same `401` message for "no such user" and "wrong password" so attackers cannot enumerate accounts.

Validation in `Program.cs`:

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o => o.TokenValidationParameters = new()
    {
        ValidIssuer = jwt.Issuer, ValidAudience = jwt.Audience,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SigningKey)),
        ValidateIssuer = true, ValidateAudience = true, ValidateLifetime = true,
        ClockSkew = TimeSpan.FromSeconds(30)
    });
builder.Services.AddAuthorization();
```

**Done when:** login returns a token, `/api/me` works with it and returns `401` without it.

### Milestone 3: Refresh tokens with rotation

A refresh token is a random 64-byte value, sent to the client once and stored as a hash. Every refresh revokes the old token and issues a new one. If a *revoked* token is presented again, someone stole it: revoke the whole chain for that user.

```csharp
var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(request.RefreshToken)));
var stored = await db.RefreshTokens.SingleOrDefaultAsync(t => t.TokenHash == hash, ct);

if (stored is null) return TypedResults.Unauthorized();
if (stored.RevokedAt is not null)
{
    await RevokeAllForUserAsync(stored.UserId, ct);   // reuse detected
    return TypedResults.Unauthorized();
}
if (!stored.IsActive(now)) return TypedResults.Unauthorized();

var (newToken, newHash) = CreateRefreshToken();
stored.RevokedAt = now;
stored.ReplacedByHash = newHash;
db.RefreshTokens.Add(new RefreshToken { UserId = stored.UserId, TokenHash = newHash, ExpiresAt = now.AddDays(14) });
await db.SaveChangesAsync(ct);
```

Browser clients are safer with the refresh token in an `HttpOnly; Secure; SameSite=Strict` cookie; mobile clients send it in the body. Pick one and explain why. Two simultaneous refreshes from the same client will race; a short grace period for the just-replaced token is a common fix.

**Done when:** refresh returns new tokens, the old refresh token then fails, and reusing it revokes the newer one too.

### Milestone 4: Posts, slugs and Markdown

Slugs: lower-case, strip accents, replace non-alphanumerics with `-`, collapse repeats, trim to 80 characters, then add `-2`, `-3` if taken. The unique index is the final guard against two authors publishing "Hello World" at the same moment.

```csharp
public static partial class Slug
{
    [GeneratedRegex("[^a-z0-9]+")] private static partial Regex NonAlnum();

    public static string From(string title)
    {
        var normalized = title.Normalize(NormalizationForm.FormD);
        var ascii = string.Concat(normalized.Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark));
        var slug = NonAlnum().Replace(ascii.ToLowerInvariant(), "-").Trim('-');
        return slug.Length > 80 ? slug[..80].TrimEnd('-') : slug;
    }
}
```

Decide whether a slug changes when the title changes after publishing (usually no: it breaks links). Render Markdown with Markdig and **sanitise** the HTML (for example with HtmlSanitizer), or disable raw HTML in Markdig; otherwise authors can inject scripts that run in readers' browsers.

**Done when:** an author can create, edit and publish a post, and `GET /api/posts/{slug}` returns rendered HTML.

### Milestone 5: Role and resource-based authorization

Roles answer "may this kind of user create posts?". Ownership needs the resource, so use an `IAuthorizationHandler` that receives the post.

```csharp
public static class Policies { public const string CanWrite = "CanWrite"; }

builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.CanWrite, p => p.RequireRole("Author", "Admin"));
builder.Services.AddSingleton<IAuthorizationHandler, PostOwnerHandler>();

public sealed class EditPostRequirement : IAuthorizationRequirement;

public sealed class PostOwnerHandler : AuthorizationHandler<EditPostRequirement, Post>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx,
        EditPostRequirement req, Post post)
    {
        var userId = ctx.User.FindFirstValue(JwtRegisteredClaimNames.Sub)
                     ?? ctx.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (ctx.User.IsInRole("Admin") || post.AuthorId == userId) ctx.Succeed(req);
        return Task.CompletedTask;
    }
}
```

```csharp
posts.MapPut("/{id:int}", async (int id, UpdatePostRequest req, ClaimsPrincipal user,
    IAuthorizationService auth, BlogDbContext db, IOutputCacheStore cache, CancellationToken ct) =>
{
    var post = await db.Posts.FindAsync([id], ct);
    if (post is null) return Results.NotFound();

    var result = await auth.AuthorizeAsync(user, post, new EditPostRequirement());
    if (!result.Succeeded)
        return post.Status == PostStatus.Draft ? Results.NotFound() : Results.Forbid();

    // apply changes, save, then evict cache (Milestone 7)
    return Results.NoContent();
}).RequireAuthorization(Policies.CanWrite);
```

The JWT handler maps `sub` to `ClaimTypes.NameIdentifier` by default; set `MapInboundClaims = false` on the bearer options if you want claim names exactly as issued, and be consistent everywhere.

**Done when:** author A gets `403` editing author B's published post, `404` for B's draft, and an admin succeeds on both.

### Milestone 6: Comments, likes and cursor pagination

Likes: `PUT` inserts if missing, `DELETE` removes if present; both return `204` either way (idempotent). Use the composite primary key to reject duplicates and update `LikeCount` in the same transaction.

Cursor pagination on the feed avoids the "items shift when new posts arrive" problem and stays fast at depth. Order by `(PublishedAt DESC, Id DESC)` and encode the last item's pair as an opaque cursor.

```csharp
public record FeedCursor(DateTime PublishedAt, int Id)
{
    public string Encode() => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(this));
    public static FeedCursor? Decode(string? s) =>
        string.IsNullOrEmpty(s) ? null : JsonSerializer.Deserialize<FeedCursor>(Convert.FromBase64String(s));
}

var q = db.Posts.AsNoTracking().Where(p => p.Status == PostStatus.Published);
if (cursor is { } c)
    q = q.Where(p => p.PublishedAt < c.PublishedAt || (p.PublishedAt == c.PublishedAt && p.Id < c.Id));
var page = await q.OrderByDescending(p => p.PublishedAt).ThenByDescending(p => p.Id)
                  .Take(limit + 1).Select(p => new PostSummaryDto(...)).ToListAsync(ct);
var next = page.Count > limit ? new FeedCursor(page[limit - 1].PublishedAt, page[limit - 1].Id).Encode() : null;
```

Fetching `limit + 1` tells you whether there is a next page without a `COUNT`. Wrap a malformed cursor in a `try`/`catch` and return `400`. Add an index on `(Status, PublishedAt DESC, Id DESC)`.

**Done when:** walking the feed with `nextCursor` visits every published post exactly once, even if a new post is published mid-walk.

### Milestone 7: Output caching with tag eviction, and rate limiting

```csharp
builder.Services.AddOutputCache(o =>
    o.AddPolicy("posts", p => p.Expire(TimeSpan.FromMinutes(10)).Tag("posts").SetVaryByQuery("cursor", "limit", "tag")));
app.UseOutputCache();

posts.MapGet("/", GetFeed).CacheOutput("posts");
posts.MapGet("/{slug}", GetBySlug).CacheOutput(p => p.Expire(TimeSpan.FromMinutes(10)).Tag("posts"));

// after publish/edit/delete:
await cache.EvictByTagAsync("posts", ct);
```

By default output caching skips authenticated requests and responses that set cookies, which is what you want for public pages. A finer design tags each post (`post:{slug}`) as well as the feed. With multiple instances, configure the Redis output cache store so eviction reaches all of them.

Rate limiting: a sliding window per user for comments (for example 5 per minute) and a fixed window per IP for login (for example 10 per 5 minutes), on top of Identity's account lockout.

**Done when:** a second feed request is served from cache (no SQL in the logs), editing a post shows the change immediately, and the sixth comment in a minute gets `429`.

## 7. Stretch Goals

- Replace hand-rolled login with `MapIdentityApi<AppUser>()` on a branch and write up the differences.
- External login (GitHub OAuth) linked to local accounts.
- Store signing keys in Azure Key Vault and support key rotation (`kid` header, multiple validation keys).
- Full-text search across posts.
- Comment threads (self-referencing `ParentCommentId`) and moderation queue.
- A front end in Blazor or React that keeps the access token in memory and refreshes silently.
- RSS feed endpoint with output caching.

## 8. Testing & Deployment

Authorization rules are where bugs hide, so test them through HTTP.

- Add a test authentication handler (or mint real JWTs with the test signing key) so a test can act as Reader, Author A, Author B or Admin.
- Write a test matrix: for each protected endpoint and each role/ownership case, assert `200/204`, `401`, `403` or `404`.

```csharp
[Theory]
[InlineData("reader",  HttpStatusCode.Forbidden)]
[InlineData("authorB", HttpStatusCode.Forbidden)]
[InlineData("authorA", HttpStatusCode.NoContent)]
[InlineData("admin",   HttpStatusCode.NoContent)]
public async Task Editing_a_published_post(string who, HttpStatusCode expected)
{
    var client = factory.CreateClientAs(who);
    var res = await client.PutAsJsonAsync($"/api/posts/{SeededPosts.AuthorAPublishedId}", ValidUpdate);
    Assert.Equal(expected, res.StatusCode);
}
```

- Test refresh-token rotation and reuse detection, login lockout, the slug generator and cursor encoding.
- **Deploy:** signing key and connection strings from environment variables or Key Vault, HTTPS only, HSTS on, CORS restricted to your front-end origin.

## 9. Show It Off

- README: role/permission table, a sequence diagram of login and refresh with rotation, and the authorization test matrix.
- Publish the Scalar UI with the JWT bearer security scheme configured so reviewers can click "Authorize" and try it.

Interview talking points:

1. Short-lived access token plus rotating, hashed refresh token, and what reuse detection buys you.
2. Role-based vs resource-based authorization, and why ownership checks need `IAuthorizationService` with the loaded resource.
3. `401` vs `403` vs `404` for drafts.
4. Cursor vs offset pagination and the composite sort key.
5. Output caching with tag eviction, and why authenticated responses are not cached by default.

## 10. Checklist

- [ ] Identity with EF Core stores, roles seeded, admin from secrets
- [ ] Register and login with uniform failure messages and lockout
- [ ] JWT access tokens issued and validated
- [ ] Refresh tokens hashed, rotated, with reuse detection and logout
- [ ] Posts with drafts, publish/unpublish and unique slugs
- [ ] Markdown rendered and HTML sanitised
- [ ] Role policy for writers and resource-based owner handler
- [ ] Comments with owner/admin delete
- [ ] Idempotent likes with denormalised counter
- [ ] Cursor-paged public feed with supporting index
- [ ] Output caching with tag eviction on change
- [ ] Rate limits on login and comments
- [ ] Authorization test matrix through `WebApplicationFactory`
- [ ] README with role table and auth sequence diagram
