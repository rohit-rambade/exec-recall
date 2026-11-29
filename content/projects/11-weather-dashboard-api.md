# Weather Dashboard API

An API that sits in front of a public weather service, reshapes its data into your own clean model, caches it, pre-fetches favourite cities and keeps working when the upstream service is down. Almost every real backend calls other APIs, and this project teaches how to do it reliably.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 2 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, `IHttpClientFactory`, Microsoft.Extensions.Http.Resilience, HybridCache, EF Core 10 with SQLite, SignalR (optional), xUnit |
| **You'll practise** | Typed `HttpClient`, resilience (retry, timeout, circuit breaker), caching with stale fallback, background services, mapping external DTOs, testing with a fake `HttpMessageHandler` |

## 1. What You'll Build

```text
Client ──► Weather Dashboard API ──► cache (fresh?) ──yes──► response
                    │                      │ no
                    │                      ▼
                    │             Open-Meteo (typed HttpClient + resilience)
                    │                      │ success: map, cache, return
                    │                      │ failure: serve stale cache with a warning
                    ▼
              SQLite: users' favourite cities
              BackgroundService: refresh favourites every 15 minutes
```

The upstream is **Open-Meteo**, a free weather API that needs no key for non-commercial use. It has a geocoding API (city name to latitude/longitude) and a forecast API (current conditions, hourly and daily data). The exact URLs, parameter names and response fields can change, so read the Open-Meteo documentation and build your request from what it says today. The examples below show the general shape, not a guaranteed contract. Check its terms of use and rate limits too.

Your API exposes its own stable model (`CityWeather`, `DailyForecast`), so clients never see Open-Meteo's field names. If you later switch providers, only the adapter changes.

## 2. Features

**Must have**

- Search cities by name (proxied geocoding, cached).
- Current weather and a 7-day forecast for a city or for coordinates.
- Typed `HttpClient` registered with `IHttpClientFactory`.
- Standard resilience pipeline: total timeout, retries with backoff and jitter, per-attempt timeout, circuit breaker.
- Cache forecasts per location (for example 10 minutes fresh) and keep a longer-lived "last known good" copy.
- If the upstream fails, serve the last known good data with `isStale: true` and its age; if there is none, return `503` with `ProblemDetails`.
- Favourites per user stored in SQLite (a simple `X-User-Id` header is enough here; real auth is in the Blog Platform API with Auth project).
- Background service that refreshes all favourite locations on a schedule.
- Map Open-Meteo weather codes to your own condition enum and description.
- Tests using a fake `HttpMessageHandler`; no real network calls in tests.

**Nice to have**

- Units option (`metric`/`imperial`).
- Dashboard endpoint returning all favourites in one call, fetched in parallel.
- SignalR hub pushing updates when the background refresh changes a favourite's data.
- Health check that reports the circuit breaker state / last upstream success.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| `IHttpClientFactory`, typed clients, resilience | Calling Other APIs |
| Memory/hybrid caching, expiry | Caching |
| `BackgroundService`, `PeriodicTimer` | Background Services |
| External vs internal DTOs | DTOs & Mapping |
| JSON deserialisation, `JsonPropertyName` | File I/O & Serialization |
| `ProblemDetails` for upstream failures | Error Handling |
| EF Core with SQLite | Entity Framework Core with SQL Server, EF Core in Depth |
| Parallel calls with `Task.WhenAll` | Tasks & the Task Parallel Library (TPL) |
| Testing with fakes | Testing Web APIs |
| SignalR hubs | Real-Time & Files |
| Logging upstream calls | Logging, Health Checks & Observability |

## 4. Data Model

Only favourites are stored. Weather data lives in the cache.

```mermaid
erDiagram
    USER_PROFILE ||--o{ FAVOURITE_CITY : saves
    USER_PROFILE {
        string Id PK
        string DisplayName
        string Units
    }
    FAVOURITE_CITY {
        int Id PK
        string UserId FK
        string Name
        string Country
        double Latitude
        double Longitude
        string TimeZone
        datetime AddedAt
    }
```

```csharp
// Domain/Favourites.cs
namespace WeatherDash.Domain;

public class UserProfile
{
    public required string Id { get; set; }
    public string? DisplayName { get; set; }
    public Units Units { get; set; } = Units.Metric;
    public List<FavouriteCity> Favourites { get; set; } = [];
}

public class FavouriteCity
{
    public int Id { get; set; }
    public required string UserId { get; set; }
    public required string Name { get; set; }
    public string? Country { get; set; }
    public double Latitude { get; set; }
    public double Longitude { get; set; }
    public string? TimeZone { get; set; }
    public DateTime AddedAt { get; set; }
}

public enum Units { Metric, Imperial }
```

Your public model, separate from anything the upstream returns:

```csharp
// Contracts/Weather.cs
namespace WeatherDash.Contracts;

public enum Condition { Clear, PartlyCloudy, Cloudy, Fog, Drizzle, Rain, Snow, Showers, Thunderstorm, Unknown }

public record CurrentWeather(double Temperature, double ApparentTemperature, int HumidityPercent,
    double WindSpeed, Condition Condition, string Description, DateTimeOffset ObservedAt);

public record DailyForecast(DateOnly Date, double Min, double Max, double PrecipitationMm, Condition Condition);

public record CityWeather(string Location, double Latitude, double Longitude, CurrentWeather Current,
    IReadOnlyList<DailyForecast> Daily, DateTimeOffset FetchedAt, bool IsStale);
```

## 5. API Endpoints

| Verb | Route | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET` | `/api/cities/search?q=pune` | Geocoding search | `200` | `400`, `503` |
| `GET` | `/api/weather?lat=18.52&lon=73.86` | Current + 7-day forecast | `200` | `400`, `503` |
| `GET` | `/api/weather/favourites` | Dashboard: all favourites in one response | `200` | `401` no user |
| `GET` | `/api/favourites` | List my favourites | `200` | `401` |
| `POST` | `/api/favourites` | Add (`name`, `lat`, `lon`) | `201` | `400`, `409` duplicate |
| `DELETE` | `/api/favourites/{id}` | Remove | `204` | `404` |
| `GET` | `/health` | Includes upstream status | `200` / `503` | - |
| Hub | `/hubs/weather` | Optional live updates per location | - | - |

Validate coordinates (`lat` between -90 and 90, `lon` between -180 and 180) and round them to 2 decimal places. Rounding makes nearby requests share one cache entry and stops the cache filling with near-duplicate keys.

## 6. Step-by-Step Build Plan

### Milestone 1: Explore the upstream and write external DTOs

Call Open-Meteo by hand first (browser, `.http` file or curl) and save a real response as a JSON fixture in your test project. The request will look roughly like this; confirm the parameter names in the docs:

```http
### Geocoding (check current docs)
GET https://geocoding-api.open-meteo.com/v1/search?name=Pune&count=5

### Forecast (check current docs for variable names)
GET https://api.open-meteo.com/v1/forecast?latitude=18.52&longitude=73.86&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_min,temperature_2m_max,precipitation_sum,weather_code&timezone=auto
```

Write records that mirror only the fields you use. Keep them `internal` to the adapter.

```csharp
// Upstream/OpenMeteoDtos.cs
namespace WeatherDash.Upstream;

internal record OpenMeteoForecast(
    [property: JsonPropertyName("current")] OpenMeteoCurrent? Current,
    [property: JsonPropertyName("daily")] OpenMeteoDaily? Daily,
    [property: JsonPropertyName("timezone")] string? TimeZone);

internal record OpenMeteoCurrent(
    [property: JsonPropertyName("time")] string Time,
    [property: JsonPropertyName("temperature_2m")] double Temperature,
    [property: JsonPropertyName("apparent_temperature")] double ApparentTemperature,
    [property: JsonPropertyName("relative_humidity_2m")] int Humidity,
    [property: JsonPropertyName("wind_speed_10m")] double WindSpeed,
    [property: JsonPropertyName("weather_code")] int WeatherCode);

// Daily data arrives as parallel arrays: time[], temperature_2m_max[], ... zip them by index.
internal record OpenMeteoDaily(
    [property: JsonPropertyName("time")] string[] Time,
    [property: JsonPropertyName("temperature_2m_min")] double[] Min,
    [property: JsonPropertyName("temperature_2m_max")] double[] Max,
    [property: JsonPropertyName("precipitation_sum")] double[] Precipitation,
    [property: JsonPropertyName("weather_code")] int[] WeatherCode);
```

**Done when:** a unit test deserialises the saved fixture into these records without nulls where you expect data.

### Milestone 2: Typed client and mapping

```csharp
// Upstream/OpenMeteoClient.cs
internal sealed class OpenMeteoClient(HttpClient http) : IWeatherProvider
{
    public async Task<CityWeather> GetForecastAsync(double lat, double lon, CancellationToken ct)
    {
        var url = string.Create(CultureInfo.InvariantCulture,
            $"v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature," +
            $"relative_humidity_2m,wind_speed_10m,weather_code" +
            $"&daily=temperature_2m_min,temperature_2m_max,precipitation_sum,weather_code&timezone=auto");

        var dto = await http.GetFromJsonAsync<OpenMeteoForecast>(url, ct)
                  ?? throw new UpstreamException("Empty response from weather provider.");
        return OpenMeteoMapper.ToCityWeather(dto, lat, lon);
    }
}
```

`string.Create(CultureInfo.InvariantCulture, ...)` matters: on a machine with a German or French culture, `18.52` would otherwise format as `18,52` and break the query.

The mapper zips the daily arrays (`Enumerable.Zip` or a `for` loop with a length check) and maps WMO weather codes with a `switch` expression:

```csharp
public static Condition ToCondition(int code) => code switch
{
    0           => Condition.Clear,
    1 or 2      => Condition.PartlyCloudy,
    3           => Condition.Cloudy,
    45 or 48    => Condition.Fog,
    >= 51 and <= 57 => Condition.Drizzle,
    >= 61 and <= 67 => Condition.Rain,
    >= 71 and <= 77 => Condition.Snow,
    >= 80 and <= 86 => Condition.Showers,
    >= 95       => Condition.Thunderstorm,
    _           => Condition.Unknown
};
```

Verify the code table against the Open-Meteo docs (it follows the WMO code list).

**Done when:** mapping the fixture produces 7 `DailyForecast` items with sensible values, tested without HTTP.

### Milestone 3: Registration and resilience

```csharp
builder.Services.AddHttpClient<IWeatherProvider, OpenMeteoClient>(c =>
    {
        c.BaseAddress = new Uri(builder.Configuration["OpenMeteo:ForecastBaseUrl"]!);   // ends with "/"
        c.DefaultRequestHeaders.UserAgent.ParseAdd("WeatherDashboard/1.0");
    })
    .AddStandardResilienceHandler(o =>
    {
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(10);
        o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(3);
        o.Retry.MaxRetryAttempts = 2;
        o.CircuitBreaker.SamplingDuration = TimeSpan.FromSeconds(30);   // must be at least 2x AttemptTimeout
        o.CircuitBreaker.BreakDuration = TimeSpan.FromSeconds(30);
    });
```

`AddStandardResilienceHandler` (package `Microsoft.Extensions.Http.Resilience`, built on Polly v8) stacks: rate limiter, total timeout, retry (exponential backoff with jitter, on 5xx, 408, 429 and network errors), circuit breaker, attempt timeout. The library validates some option combinations at startup (for example the sampling duration rule above), so if the app throws on start, read the message. Register a second typed client for geocoding with its own base address.

Never `new HttpClient()` per request (socket exhaustion) and never hold one in a singleton without the factory (stale DNS). The factory handles both.

**Done when:** with the base URL pointed at a closed port, logs show the retries, then the circuit opening, and calls fail fast while it is open.

### Milestone 4: Caching with a stale fallback

Two cache entries per location: a short-lived **fresh** entry and a long-lived **last known good** entry.

```csharp
public sealed class WeatherService(IWeatherProvider provider, HybridCache cache, IMemoryCache lastGood,
    TimeProvider clock, ILogger<WeatherService> log)
{
    public async Task<CityWeather?> GetAsync(double lat, double lon, CancellationToken ct)
    {
        (lat, lon) = (Math.Round(lat, 2), Math.Round(lon, 2));
        var key = FormattableString.Invariant($"wx:{lat}:{lon}");
        try
        {
            var fresh = await cache.GetOrCreateAsync(key,
                async token => await provider.GetForecastAsync(lat, lon, token),
                new HybridCacheEntryOptions { Expiration = TimeSpan.FromMinutes(10) },
                cancellationToken: ct);
            lastGood.Set(key, fresh, TimeSpan.FromHours(24));
            return fresh;
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException
                                      or BrokenCircuitException or TimeoutRejectedException or UpstreamException)
        {
            log.LogWarning(ex, "Upstream failed for {Key}; trying stale data", key);
            return lastGood.TryGetValue(key, out CityWeather? stale) ? stale! with { IsStale = true } : null;
        }
    }
}
```

The endpoint returns `200` with `isStale: true` (and perhaps a `Warning`-style custom header with the data's age) when serving stale data, and `503 ProblemDetails` with a `Retry-After` header when it returns `null`. `HybridCache` also stops a stampede: 100 concurrent requests for an uncached city cause one upstream call. A stricter design stores the last good copy in Redis or SQLite so it survives restarts.

**Done when:** after one successful call, stopping the upstream (wrong base URL via config) still returns data marked stale.

### Milestone 5: Favourites in SQLite

`DbContext` with `UserProfiles` and `FavouriteCities`, a unique index on `(UserId, Latitude, Longitude)`, and endpoints that read the user from an `X-User-Id` header via a small endpoint filter returning `401` if it is missing. Limit each user to, say, 20 favourites.

The dashboard endpoint loads favourites and fetches weather in parallel with bounded concurrency:

```csharp
var results = new CityWeather?[favs.Count];
await Parallel.ForEachAsync(Enumerable.Range(0, favs.Count),
    new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = ct },
    async (i, token) => results[i] = await weather.GetAsync(favs[i].Latitude, favs[i].Longitude, token));
```

**Done when:** adding, listing and removing favourites works, and the dashboard returns one entry per favourite, some possibly stale.

### Milestone 6: Background pre-fetch

A `BackgroundService` with a `PeriodicTimer` (for example every 15 minutes) loads the distinct set of favourite coordinates across all users and refreshes their cache entries, so dashboard requests are nearly always cache hits.

Points to handle: create a scope per run for the `DbContext`; de-duplicate locations; space out calls (small delay or `MaxDegreeOfParallelism = 2`) to respect the upstream's limits; force a refresh rather than reading a still-fresh entry (remove the key first, or call the provider directly and `SetAsync` both entries); catch and log per-location failures so one bad city does not stop the rest; and skip the run while the circuit is open.

**Done when:** logs show a refresh cycle, and dashboard requests right after it make no upstream calls.

### Milestone 7: Optional SignalR live updates

```csharp
public sealed class WeatherHub : Hub
{
    public Task Watch(double lat, double lon) =>
        Groups.AddToGroupAsync(Context.ConnectionId, FormattableString.Invariant($"{Math.Round(lat, 2)}:{Math.Round(lon, 2)}"));
}
```

After the background service refreshes a location, it calls `IHubContext<WeatherHub>.Clients.Group(key).SendAsync("weatherUpdated", data)`. A tiny HTML page with the SignalR JavaScript client is enough to demo it.

**Done when:** an open browser page updates without refreshing after the next background cycle.

## 7. Stretch Goals

- Add a second provider and fail over to it when the first circuit is open (an `IWeatherProvider` composite).
- Persist last-known-good data in Redis so stale fallback survives restarts and is shared across instances.
- Hedging strategy (`AddStandardHedgingHandler`) and a comparison of latency with and without it.
- OpenTelemetry tracing showing cache hits, upstream calls and retries in .NET Aspire's dashboard.
- Weather alerts: notify a user via SignalR when tomorrow's forecast for a favourite includes thunderstorms.
- A Blazor or React dashboard with charts of the 7-day forecast.

## 8. Testing & Deployment

Tests must never call the real API. Inject a fake handler into the typed client.

```csharp
public sealed class FakeHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
{
    public List<HttpRequestMessage> Requests { get; } = [];
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Requests.Add(request);
        return Task.FromResult(respond(request));
    }
}

[Fact]
public async Task Maps_fixture_into_seven_daily_forecasts()
{
    var json = await File.ReadAllTextAsync("Fixtures/forecast-pune.json");
    var handler = new FakeHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new StringContent(json, Encoding.UTF8, "application/json") });
    var client = new OpenMeteoClient(new HttpClient(handler) { BaseAddress = new Uri("https://fake/") });

    var result = await client.GetForecastAsync(18.52, 73.86, CancellationToken.None);

    Assert.Equal(7, result.Daily.Count);
    Assert.Contains("latitude=18.52", handler.Requests[0].RequestUri!.Query);
}
```

Also test: invariant-culture formatting (run a test under `de-DE`), weather-code mapping, stale fallback (handler succeeds once, then returns `500`), `503` when nothing is cached, and that 10 concurrent requests for one location make one upstream call. In integration tests with `WebApplicationFactory`, replace the primary handler using `ConfigureHttpClientDefaults` or `services.AddHttpClient<...>().ConfigurePrimaryHttpMessageHandler(...)`.

Deploy as a container or App Service. SQLite is fine for a demo on a single instance with a persistent volume; move favourites to SQL Server or Postgres if you scale out. Keep upstream base URLs in configuration.

## 9. Show It Off

- README: the flow diagram, the resilience settings with a sentence explaining each, and a screenshot of logs showing retries and the circuit opening.
- Demo: the dashboard working, then the upstream "unplugged" (bad URL in config) and responses switching to `isStale: true`.
- Credit Open-Meteo as its terms require.

Interview talking points:

1. Why `IHttpClientFactory` and typed clients, and what goes wrong with `new HttpClient()` per call.
2. The order of strategies in the standard resilience pipeline and why retries need jitter and a total timeout.
3. Fresh cache vs last-known-good cache, and choosing when stale data is acceptable.
4. Anti-corruption layer: external DTOs mapped to your own model so a provider change is local.
5. Testing HTTP code with a fake `HttpMessageHandler` instead of mocking `HttpClient`.

## 10. Checklist

- [ ] Explored Open-Meteo docs and saved real JSON fixtures
- [ ] Internal upstream DTOs and a mapper to your own contracts
- [ ] Weather-code mapping with a `switch` expression and tests
- [ ] Typed clients for forecast and geocoding via `IHttpClientFactory`
- [ ] Standard resilience handler configured and observed in logs
- [ ] Invariant-culture URL building
- [ ] Fresh cache plus last-known-good fallback; `503` when nothing cached
- [ ] Favourites in SQLite with per-user header and limits
- [ ] Dashboard endpoint with bounded parallel fetches
- [ ] Background pre-fetch of distinct favourite locations
- [ ] Tests with a fake `HttpMessageHandler`, no real network
- [ ] Optional SignalR live updates
- [ ] README with diagram, resilience explanation and Open-Meteo credit
