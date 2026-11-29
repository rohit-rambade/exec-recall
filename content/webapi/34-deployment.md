# Deployment

How to take ClaimsApi from your machine to production: `dotnet publish` options, per-environment configuration and secrets, applying EF Core migrations safely, Docker images (Dockerfile and built-in SDK container support), docker compose with SQL Server, Azure App Service and Container Apps, reverse proxies and forwarded headers, a GitHub Actions CI/CD pipeline, health checks, zero-downtime tips and a checklist.

## 1. dotnet publish

`dotnet publish` compiles in Release and copies everything needed to run into one folder.

```bash
dotnet publish -c Release -o ./publish                       # Release is the default for publish in .NET 8+
dotnet ./publish/ClaimsApi.dll                               # run it
```

| Option | Command / property | Result | Use when |
| --- | --- | --- | --- |
| **Framework-dependent** (default) | `dotnet publish -c Release` | Small output; needs the ASP.NET Core runtime installed on the server | App Service, `mcr.microsoft.com/dotnet/aspnet` images |
| **Self-contained** | `--self-contained -r linux-x64` | Includes the runtime; no install needed; larger (around 100 MB before trimming) | Servers where you cannot install the runtime, pinning an exact runtime |
| **Single-file** | `-p:PublishSingleFile=true` (requires `-r`) | One executable (native libraries may still be separate) | Simple copy deployment, tools |
| **ReadyToRun** | `-p:PublishReadyToRun=true` (requires `-r`) | IL precompiled to native code; faster startup, larger files, JIT still available | Faster cold start without AOT restrictions |
| **Trimmed** | `-p:PublishTrimmed=true` (self-contained) | Removes unused code | Smaller size; test carefully (reflection) |
| **Native AOT** | `<PublishAot>true</PublishAot>` | Native executable, no JIT | Minimal APIs, fast startup (see the Performance page) |

`-r` is the **runtime identifier (RID)**: `linux-x64`, `linux-arm64`, `linux-musl-x64` (Alpine), `win-x64`, `osx-arm64`.

```xml
<!-- Or set publish options in ClaimsApi.csproj -->
<PropertyGroup>
  <RuntimeIdentifier>linux-x64</RuntimeIdentifier>
  <PublishReadyToRun>true</PublishReadyToRun>
  <SelfContained>false</SelfContained>
</PropertyGroup>
```

**Version stamping:** pass `-p:Version=1.4.0` (or `-p:InformationalVersion=1.4.0+<commit-sha>`) so logs, telemetry and `/health` can report which build is running.

## 2. Configuration per Environment

The environment comes from `ASPNETCORE_ENVIRONMENT` (or `DOTNET_ENVIRONMENT`). It defaults to **Production** when not set.

Configuration sources, later ones override earlier ones:

1. `appsettings.json`
2. `appsettings.{Environment}.json` (e.g. `appsettings.Production.json`)
3. User secrets (Development only)
4. Environment variables
5. Command-line arguments

Environment variables use `__` (double underscore) for nesting:

```bash
ASPNETCORE_ENVIRONMENT=Production
ConnectionStrings__ClaimsDb="Server=sql-prod;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True"
Jwt__Issuer=https://login.example.com
Logging__LogLevel__Default=Warning
```

**Environment-specific behaviour in code**

```csharp
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();                  // OpenAPI document and UI only in development (or behind auth)
}
else
{
    app.UseExceptionHandler();
    app.UseHsts();
}
```

**Validate configuration at startup** so a missing setting fails the deployment, not the first request:

```csharp
builder.Services.AddOptions<JwtOptions>()
    .BindConfiguration("Jwt")
    .ValidateDataAnnotations()
    .ValidateOnStart();
```

## 3. Connection Strings and Secrets in Production

| Do | Don't |
| --- | --- |
| Keep secrets out of source control and out of `appsettings*.json` | Commit passwords, JWT signing keys, storage keys |
| Use **managed identity** / Microsoft Entra authentication so there is no password at all (`Authentication=Active Directory Default`) | Use `sa` or a shared admin login |
| Store remaining secrets in **Azure Key Vault** (or AWS Secrets Manager, HashiCorp Vault) | Pass secrets as plain build arguments into Docker images |
| Inject via environment variables or a platform secret store (App Service settings, Container Apps secrets, Kubernetes secrets) | Bake secrets into the image layers |
| Give the app's database login only the permissions it needs | Use the same login for migrations and the running app |
| Rotate keys; support two signing keys during rotation | Use `TrustServerCertificate=True` in production |

**Key Vault as a configuration source**

```csharp
// dotnet add package Azure.Extensions.AspNetCore.Configuration.Secrets
// dotnet add package Azure.Identity
if (builder.Environment.IsProduction())
{
    builder.Configuration.AddAzureKeyVault(
        new Uri($"https://{builder.Configuration["KeyVaultName"]}.vault.azure.net/"),
        new DefaultAzureCredential());
}
// A secret named "ConnectionStrings--ClaimsDb" maps to ConnectionStrings:ClaimsDb
```

App Service and Container Apps can also reference Key Vault secrets directly in app settings, so the app just reads an environment variable.

## 4. Applying EF Core Migrations in Deployment

You need the production database schema to match the code being deployed. Options, from most to least recommended for production:

| Approach | How | Notes |
| --- | --- | --- |
| **SQL script** | `dotnet ef migrations script --idempotent -o migrate.sql` | Reviewable by a DBA, run by the pipeline with `sqlcmd` or a deployment tool; `--idempotent` checks `__EFMigrationsHistory` so it is safe to re-run |
| **Migration bundle** | `dotnet ef migrations bundle --self-contained -r linux-x64 -o efbundle` then `./efbundle --connection "<cs>"` | Single executable, no SDK or source needed on the deploy agent |
| `dotnet ef database update` | From the pipeline with the SDK and source | Simple, but needs the SDK and project at deploy time |
| `Database.Migrate()` at app startup | In `Program.cs` | **Avoid in production** |

**Why not migrate on startup in production?**

- Several instances start at once and race to apply the same migration.
- The app's runtime login needs DDL permissions (`ALTER`, `CREATE`), which it should not have.
- A failed or slow migration takes the app down or blocks startup and health checks.
- No review step for destructive changes (dropped columns).

Startup migration is fine for development, demos and test containers.

**Pipeline step with a bundle**

```bash
dotnet tool install --global dotnet-ef
dotnet ef migrations bundle --project src/ClaimsApi --self-contained -r linux-x64 -o artifacts/efbundle --force
# later, in the deploy job (connection string from a secret)
./efbundle --connection "$CLAIMSDB_MIGRATIONS_CONNECTION"
```

**Backward-compatible migrations (expand/contract):** during a rolling or slot deployment, old and new code run against the same database. Make schema changes in steps: add the new column as nullable (expand), deploy code that writes both, backfill, then remove the old column in a later release (contract). Never rename or drop a column in the same release that stops using it.

## 5. Docker

### Multi-stage Dockerfile for ClaimsApi

```dockerfile
# syntax=docker/dockerfile:1

# ---- build stage: full SDK ----
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Copy project files first so restore is cached when only code changes
COPY ["src/ClaimsApi/ClaimsApi.csproj", "src/ClaimsApi/"]
RUN dotnet restore "src/ClaimsApi/ClaimsApi.csproj"

COPY . .
RUN dotnet publish "src/ClaimsApi/ClaimsApi.csproj" -c Release -o /app/publish /p:UseAppHost=false

# ---- runtime stage: ASP.NET Core runtime only ----
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app
COPY --from=build /app/publish .

# .NET 8+ images include a non-root user "app"; APP_UID holds its id
USER $APP_UID

# .NET 8+ images listen on port 8080 by default (ASPNETCORE_HTTP_PORTS=8080)
EXPOSE 8080
ENTRYPOINT ["dotnet", "ClaimsApi.dll"]
```

```text
# .dockerignore
**/bin
**/obj
**/.vs
**/node_modules
.git
*.user
**/appsettings.Development.json
```

```bash
docker build -t claimsapi:1.4.0 .
docker run -d -p 8080:8080 \
  -e ASPNETCORE_ENVIRONMENT=Production \
  -e ConnectionStrings__ClaimsDb="Server=host.docker.internal;Database=TechNotesDb;User ID=claims_app;Password=...;Encrypt=True;TrustServerCertificate=True" \
  claimsapi:1.4.0
```

**Key points about the .NET 8+ images**

- Default port is **8080** (was 80 before .NET 8), so the container does not need root to bind it. Configure with `ASPNETCORE_HTTP_PORTS`.
- A non-root `app` user exists; `USER $APP_UID` runs as it. Running as non-root limits damage if the app is compromised.
- Terminate TLS at the load balancer/ingress; inside the container serve HTTP on 8080.
- Smaller variants: `-alpine`, and **chiseled** Ubuntu images (`aspnet:10.0-noble-chiseled`) with no shell or package manager, smaller and with less attack surface. Exact tags vary by release; check the image documentation.

### Built-in SDK container support (no Dockerfile)

Since .NET 7/8 the SDK can build an OCI image directly:

```bash
dotnet publish src/ClaimsApi -c Release /t:PublishContainer \
  -p:ContainerRepository=claimsapi -p:ContainerImageTag=1.4.0
# Recent SDKs also accept: dotnet publish --os linux --arch x64 /t:PublishContainer
```

```xml
<PropertyGroup>
  <ContainerRepository>claimsapi</ContainerRepository>
  <ContainerImageTags>1.4.0;latest</ContainerImageTags>
  <ContainerFamily>noble-chiseled</ContainerFamily>   <!-- optional smaller base -->
</PropertyGroup>
```

It picks the right base image, runs as the non-root user and exposes 8080 by default. Use `-p:ContainerRegistry=myregistry.azurecr.io` to push directly. A Dockerfile is still useful when you need extra OS packages or custom build steps.

## 6. docker compose with SQL Server

```yaml
# compose.yaml
services:
  sql:
    image: mcr.microsoft.com/mssql/server:2022-latest
    environment:
      ACCEPT_EULA: "Y"
      MSSQL_SA_PASSWORD: "${SA_PASSWORD}"        # from a .env file, not committed
    ports:
      - "1433:1433"
    volumes:
      - sqldata:/var/opt/mssql
    healthcheck:
      test: ["CMD-SHELL", "/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P \"$${MSSQL_SA_PASSWORD}\" -C -Q 'SELECT 1' || exit 1"]
      interval: 10s
      retries: 10

  api:
    build: .
    ports:
      - "8080:8080"
    environment:
      ASPNETCORE_ENVIRONMENT: Development
      ConnectionStrings__ClaimsDb: "Server=sql;Database=TechNotesDb;User ID=sa;Password=${SA_PASSWORD};Encrypt=True;TrustServerCertificate=True"
    depends_on:
      sql:
        condition: service_healthy

volumes:
  sqldata:
```

```bash
docker compose up -d --build
docker compose logs -f api
docker compose down          # add -v to delete the database volume
```

Inside the compose network, the API reaches SQL Server by service name (`Server=sql`), not `localhost`. This setup (with `sa` and `TrustServerCertificate`) is for local development and testing only. For orchestrating .NET projects locally, .NET Aspire is an alternative (see the Health Checks & Observability page).

## 7. Azure App Service

**App Service** is a managed PaaS for web apps: you deploy code or a container; Azure runs, patches and scales the servers.

```bash
az login
az group create -n rg-claims -l centralindia
az appservice plan create -n plan-claims -g rg-claims --sku P0V3 --is-linux
az webapp create -n claimsapi-prod -g rg-claims -p plan-claims --runtime "DOTNETCORE:10.0"

# App settings become environment variables
az webapp config appsettings set -n claimsapi-prod -g rg-claims --settings \
  ASPNETCORE_ENVIRONMENT=Production KeyVaultName=kv-claims

# Managed identity for SQL and Key Vault
az webapp identity assign -n claimsapi-prod -g rg-claims

# Deploy a zip of the publish folder
dotnet publish src/ClaimsApi -c Release -o publish
cd publish && zip -r ../app.zip . && cd ..
az webapp deploy -n claimsapi-prod -g rg-claims --src-path app.zip --type zip
```

Runtime string formats change over time; `az webapp list-runtimes --os linux` shows current values.

**Useful App Service features**

| Feature | Purpose |
| --- | --- |
| Deployment slots (staging/production) | Deploy to staging, warm up, then **swap** with no downtime; swap back to roll back |
| Health check path | App Service pings `/health/ready` and replaces unhealthy instances |
| Always On | Keeps the app loaded (avoids cold starts) |
| Scale out / autoscale | More instances based on CPU, memory or schedule |
| Key Vault references | `@Microsoft.KeyVault(SecretUri=...)` in app settings |
| Log stream, Application Insights | Diagnostics |

## 8. Azure Container Apps (Briefly)

**Azure Container Apps** runs containers on a managed Kubernetes-based platform without you managing a cluster. It suits containerised APIs, microservices and background workers.

```bash
az containerapp up -n claimsapi -g rg-claims \
  --image myregistry.azurecr.io/claimsapi:1.4.0 \
  --target-port 8080 --ingress external \
  --env-vars ASPNETCORE_ENVIRONMENT=Production
```

Features: HTTP-based autoscaling including **scale to zero**, revisions with traffic splitting (blue/green, canary), built-in ingress with TLS, secrets, managed identity, Dapr integration, and liveness/readiness probes. Choose App Service for the simplest web app hosting; Container Apps when you already ship containers or need scale to zero and multiple services; AKS when you need full Kubernetes control.

## 9. Reverse Proxies and Forwarded Headers

In production Kestrel usually sits behind a reverse proxy or load balancer (Nginx, YARP, IIS, Azure Front Door, App Service front ends, Kubernetes ingress). The proxy terminates TLS, so the app sees plain HTTP from the proxy's IP.

**Problem:** without help, `HttpContext.Request.Scheme` is `http` (breaking HTTPS redirects and generated `Location` URLs) and `Connection.RemoteIpAddress` is the proxy (breaking rate limiting per IP and logging).

**Fix:** the proxy sends `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`; the Forwarded Headers middleware applies them.

```csharp
using Microsoft.AspNetCore.HttpOverrides;
using System.Net;

builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    // Only trust headers from your proxy; otherwise clients can spoof their IP
    o.KnownProxies.Add(IPAddress.Parse("10.0.0.4"));
});

var app = builder.Build();
app.UseForwardedHeaders();     // first, before HSTS, auth, rate limiting and logging
```

By default only loopback proxies are trusted. In containers and cloud platforms where proxy IPs are not fixed, configure the known networks for your environment (or clear the lists deliberately if the network guarantees only the proxy can reach the app). Setting the environment variable `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true` enables the middleware for `For` and `Proto` with no code, as App Service and many containers expect.

**Nginx example**

```nginx
server {
    listen 443 ssl;
    server_name claims.example.com;
    client_max_body_size 20m;               # default 1m would block document uploads

    location / {
        proxy_pass         http://claimsapi:8080;
        proxy_http_version 1.1;
        proxy_set_header   Host $host;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   Upgrade $http_upgrade;     # WebSockets for SignalR
        proxy_set_header   Connection "upgrade";
    }
}
```

**YARP** (Yet Another Reverse Proxy) is Microsoft's reverse proxy library built on ASP.NET Core. You configure routes and clusters in `appsettings.json` and can add C# middleware (auth, rate limiting, header transforms). It is a good fit for an API gateway in front of several .NET services.

```csharp
builder.Services.AddReverseProxy().LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"));
app.MapReverseProxy();
```

## 10. CI/CD with GitHub Actions

A pipeline that builds, tests, publishes and deploys on every push to `main`:

```yaml
# .github/workflows/claimsapi.yml
name: ClaimsApi CI/CD

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read
  id-token: write        # for OIDC login to Azure (no stored password)

env:
  DOTNET_VERSION: '10.0.x'

jobs:
  build-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: ${{ env.DOTNET_VERSION }}

      - name: Restore
        run: dotnet restore

      - name: Build
        run: dotnet build --no-restore -c Release

      - name: Test
        run: dotnet test --no-build -c Release --collect:"XPlat Code Coverage" --logger trx

      - name: Publish
        run: dotnet publish src/ClaimsApi -c Release -o publish -p:Version=1.4.${{ github.run_number }}

      - name: Build migration bundle
        run: |
          dotnet tool install --global dotnet-ef
          dotnet ef migrations bundle --project src/ClaimsApi --self-contained -r linux-x64 -o publish-migrations/efbundle --force

      - uses: actions/upload-artifact@v4
        with:
          name: claimsapi
          path: |
            publish
            publish-migrations

  deploy:
    needs: build-test
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    runs-on: ubuntu-latest
    environment: production          # GitHub environment: can require manual approval
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: claimsapi

      - uses: azure/login@v2
        with:
          client-id: ${{ secrets.AZURE_CLIENT_ID }}
          tenant-id: ${{ secrets.AZURE_TENANT_ID }}
          subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}

      - name: Apply migrations
        run: |
          chmod +x publish-migrations/efbundle
          ./publish-migrations/efbundle --connection "${{ secrets.CLAIMSDB_MIGRATIONS_CONNECTION }}"

      - name: Deploy to staging slot
        uses: azure/webapps-deploy@v3
        with:
          app-name: claimsapi-prod
          slot-name: staging
          package: publish

      - name: Smoke test staging
        run: curl --fail --retry 10 --retry-delay 6 https://claimsapi-prod-staging.azurewebsites.net/health/ready

      - name: Swap staging into production
        run: az webapp deployment slot swap -g rg-claims -n claimsapi-prod --slot staging --target-slot production
```

Notes:

- Pull requests run build and test only; deployment runs on `main`.
- **OIDC federated credentials** (`id-token: write` + `azure/login`) avoid storing long-lived Azure passwords.
- GitHub **environments** add protection rules (required reviewers) and environment-scoped secrets.
- Action major versions (`@v4`, `@v2`, `@v3`) move over time; pin to current versions, or to commit SHAs for stricter supply-chain security.
- Integration tests that use Testcontainers work on `ubuntu-latest` because Docker is available there.

## 11. Health Checks in Deployment

Health checks (see the Health Checks & Observability page) connect the app to the platform:

| Platform | Setting |
| --- | --- |
| Kubernetes | `livenessProbe` -> `/health/live`, `readinessProbe` -> `/health/ready`, `startupProbe` for slow starts |
| Azure Container Apps | Liveness/readiness/startup probes on port 8080 |
| App Service | Health check path (e.g. `/health/ready`); unhealthy instances are replaced |
| Load balancers | Probe path; instance removed from rotation when failing |
| CI/CD | Smoke test the new deployment before swapping or shifting traffic |
| Docker | `HEALTHCHECK` instruction (needs `curl`/`wget` in the image; chiseled images have none, so rely on the orchestrator's probes) |

```yaml
# Kubernetes snippet
livenessProbe:
  httpGet: { path: /health/live, port: 8080 }
  periodSeconds: 10
readinessProbe:
  httpGet: { path: /health/ready, port: 8080 }
  periodSeconds: 5
  failureThreshold: 3
```

## 12. Zero-Downtime Deployment Tips

- **Run at least two instances** so one can be replaced while the other serves traffic.
- **Rolling, blue/green or slot swaps:** bring up the new version, check readiness, then shift traffic. Keep the old version available for quick rollback.
- **Backward-compatible database changes** (expand/contract) so old and new code both work during the switch.
- **Backward-compatible API changes:** add fields, do not remove or rename them; version breaking changes (see the API Versioning page).
- **Graceful shutdown:** on SIGTERM the host stops accepting new requests and waits for in-flight ones (`HostOptions.ShutdownTimeout`, default 30 seconds in recent versions). Background services must honour their `CancellationToken`.
- **Warm-up:** readiness should report ready only after startup work (caches, connections) is done; App Service slot swap warms up before switching.
- **Shared state outside the process:** distributed cache, data protection keys persisted to shared storage (otherwise cookies and antiforgery tokens break across instances), SignalR backplane.
- **Feature flags** let you deploy code dark and enable it separately from deployment.

```csharp
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, new DefaultAzureCredential())
    .ProtectKeysWithAzureKeyVault(keyUri, new DefaultAzureCredential());
```

## 13. Deployment Checklist

| Area | Item |
| --- | --- |
| Build | Release build, version stamped, tests pass in CI |
| Config | `ASPNETCORE_ENVIRONMENT=Production`; options validated on start; no dev settings in production |
| Secrets | None in source or images; Key Vault / platform secrets; managed identity for SQL |
| Database | Migrations applied by script or bundle before the app; backward compatible; backups verified |
| Security | HTTPS at the edge, HSTS, CORS restricted, OpenAPI UI not public, detailed errors off |
| Container | Multi-stage or SDK-built image, non-root user, port 8080, small base image, image scanned |
| Proxy | Forwarded headers configured with trusted proxies; body size and timeouts aligned |
| Health | Liveness and readiness endpoints wired to the platform |
| Observability | OpenTelemetry / Application Insights, alerts on errors and latency |
| Scale | 2+ instances, data protection keys shared, distributed cache/backplane where needed |
| Release | Staging slot or rolling deployment, smoke test, rollback plan |

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Framework-dependent publish needs the runtime on the host; self-contained bundles it; single-file and ReadyToRun need a RID.
- The environment defaults to Production; configuration layers are appsettings, environment-specific file, user secrets (dev), environment variables, command line.
- Secrets belong in Key Vault/platform secrets or are removed entirely with managed identity.
- Apply migrations with an idempotent script or a migration bundle in the pipeline, not on startup in production.
- .NET 8+ container images listen on 8080 and include a non-root `app` user; `dotnet publish /t:PublishContainer` builds images without a Dockerfile.
- Behind a proxy, `UseForwardedHeaders` with trusted proxies fixes scheme and client IP.
- CI/CD: build, test, publish, migrate, deploy to staging, smoke test, swap.
- Zero downtime needs multiple instances, backward-compatible schema and API changes, graceful shutdown and shared state.

**Cheat sheet**

```bash
dotnet publish -c Release -o publish                                  # framework-dependent
dotnet publish -c Release -r linux-x64 --self-contained -p:PublishSingleFile=true -p:PublishReadyToRun=true
dotnet publish -c Release /t:PublishContainer -p:ContainerRepository=claimsapi
dotnet ef migrations script --idempotent -o migrate.sql
dotnet ef migrations bundle --self-contained -r linux-x64 -o efbundle && ./efbundle --connection "$CS"
docker build -t claimsapi:1.4.0 . && docker run -p 8080:8080 claimsapi:1.4.0
docker compose up -d --build
az webapp deploy -n claimsapi-prod -g rg-claims --src-path app.zip --type zip
az containerapp up -n claimsapi -g rg-claims --image <image> --target-port 8080 --ingress external
```

```csharp
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownProxies.Add(IPAddress.Parse("10.0.0.4"));
});
app.UseForwardedHeaders();
builder.Services.AddOptions<JwtOptions>().BindConfiguration("Jwt").ValidateDataAnnotations().ValidateOnStart();
```

**Checklist**

- [ ] Publish framework-dependent, self-contained and single-file builds and compare sizes
- [ ] Configure Production settings via environment variables using `__` nesting
- [ ] Load secrets from Key Vault with `DefaultAzureCredential`
- [ ] Generate an idempotent migration script and a migration bundle
- [ ] Write a multi-stage Dockerfile that runs as non-root on port 8080
- [ ] Build an image with `/t:PublishContainer`
- [ ] Run ClaimsApi and SQL Server with docker compose
- [ ] Configure forwarded headers behind Nginx and explain why
- [ ] Write a GitHub Actions workflow that builds, tests, publishes and deploys to a staging slot
- [ ] List the steps for a zero-downtime release with a schema change

**Interview questions (short answers)**

1. **Framework-dependent vs self-contained?** Framework-dependent needs the .NET runtime installed and is small; self-contained includes the runtime and runs anywhere for that RID, but is larger.
2. **What is ReadyToRun?** Precompiling IL to native code at publish time to reduce JIT work and improve startup, while keeping the JIT.
3. **What is the default environment if `ASPNETCORE_ENVIRONMENT` is not set?** Production.
4. **How do environment variables map to nested configuration?** Double underscore: `ConnectionStrings__ClaimsDb` maps to `ConnectionStrings:ClaimsDb`.
5. **Where should production secrets live?** In a secret store like Azure Key Vault or platform secrets, ideally replaced by managed identity; never in source or images.
6. **Why not run `Database.Migrate()` on startup in production?** Race conditions across instances, the app needs DDL rights, failures block startup, and there is no review step.
7. **What is an EF Core migration bundle?** A self-contained executable that applies migrations to a given connection string without the SDK or source code.
8. **What port do .NET 8+ container images use?** 8080 by default, so the container can run as the non-root `app` user.
9. **Why use a multi-stage Dockerfile?** Build with the large SDK image, ship only the small runtime image with the published output.
10. **What does `dotnet publish /t:PublishContainer` do?** Builds an OCI container image directly from the project using the SDK, no Dockerfile needed.
11. **Why do you need forwarded headers behind a proxy?** So the app sees the original scheme (HTTPS) and client IP instead of the proxy's.
12. **What are deployment slots?** Separate live environments in App Service (e.g. staging) that you can warm up and swap with production for zero-downtime releases and rollback.
13. **What is expand/contract for database changes?** Add new schema first (compatible with old code), migrate code and data, then remove the old schema in a later release.
14. **App Service vs Container Apps?** App Service: simplest PaaS for web apps (code or container). Container Apps: serverless containers with scale to zero, revisions and multi-service setups.
15. **How do you avoid storing Azure credentials in GitHub?** Use OIDC federated credentials with `azure/login` and `id-token: write`.
