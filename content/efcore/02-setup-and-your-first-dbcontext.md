# Setup & Your First DbContext

From an empty folder to a working EF Core 10 data layer over `TechNotesDb`: packages and the `dotnet-ef` tool, the `ClaimsData` and `ClaimsData.Playground` projects, `ClaimsDbContext`, connection strings, the first query and insert, seeing the generated SQL, registering the context in a minimal Web API, and the setup errors everyone hits once.

## 1. Prerequisites and Packages

- **.NET 10 SDK** (`dotnet --version` shows `10.0.x`). EF Core 10 requires .NET 10.
- **SQL Server** (Developer, Express or LocalDB, or a Docker container) with `TechNotesDb` created and seeded from the SQL section's "Sample Database" page.

| Package / tool | Where it goes | Why |
| --- | --- | --- |
| `Microsoft.EntityFrameworkCore.SqlServer` | `ClaimsData` | The SQL Server provider; pulls in `Microsoft.EntityFrameworkCore` and `.Relational` |
| `Microsoft.EntityFrameworkCore.Design` | Startup project used by the tools (`ClaimsData.Playground`) | Design-time services for `migrations` and `dbcontext scaffold` |
| `dotnet-ef` | Your machine (global) or the repo (local tool) | The `dotnet ef` CLI |
| `Microsoft.Extensions.Configuration.Json`, `.UserSecrets` | `ClaimsData.Playground` | Read the connection string in a console app |
| `Microsoft.Extensions.Logging.Console` | `ClaimsData.Playground` (optional) | Console logger for `UseLoggerFactory` |

```bash
# The CLI tool, once per machine...
dotnet tool install --global dotnet-ef
dotnet tool update --global dotnet-ef
dotnet ef --version          # Entity Framework Core .NET Command-line Tools 10.0.x

# ...or pinned per repository (recommended for teams and CI)
dotnet new tool-manifest
dotnet tool install dotnet-ef
dotnet tool restore          # teammates/CI run this
```

Keep the tool, the runtime packages and the provider on the **same major version**. A 9.x tool against 10.x packages gives warnings or odd errors.

## 2. Creating the Projects

```bash
mkdir ClaimsData && cd ClaimsData
dotnet new sln -n ClaimsData                      # .NET 10 SDK creates ClaimsData.slnx
dotnet new classlib -n ClaimsData
dotnet new console  -n ClaimsData.Playground
dotnet sln add ClaimsData ClaimsData.Playground
dotnet add ClaimsData.Playground reference ClaimsData

dotnet add ClaimsData package Microsoft.EntityFrameworkCore.SqlServer
dotnet add ClaimsData.Playground package Microsoft.EntityFrameworkCore.Design
dotnet add ClaimsData.Playground package Microsoft.Extensions.Configuration.Json
dotnet add ClaimsData.Playground package Microsoft.Extensions.Configuration.UserSecrets
dotnet add ClaimsData.Playground package Microsoft.Extensions.Logging.Console
```

```xml
<!-- ClaimsData/ClaimsData.csproj -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />
  </ItemGroup>
</Project>
```

```xml
<!-- ClaimsData.Playground/ClaimsData.Playground.csproj (excerpt) -->
<ItemGroup>
  <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.0">
    <PrivateAssets>all</PrivateAssets>
    <IncludeAssets>runtime; build; native; contentfiles; analyzers; buildtransitive</IncludeAssets>
  </PackageReference>
  <PackageReference Include="Microsoft.Extensions.Configuration.Json" Version="10.0.0" />
  <PackageReference Include="Microsoft.Extensions.Configuration.UserSecrets" Version="10.0.0" />
  <PackageReference Include="Microsoft.Extensions.Logging.Console" Version="10.0.0" />
</ItemGroup>
<ItemGroup>
  <None Update="appsettings.json" CopyToOutputDirectory="PreserveNewest" />
</ItemGroup>
<ItemGroup>
  <ProjectReference Include="..\ClaimsData\ClaimsData.csproj" />
</ItemGroup>
```

**Layout**

```text
ClaimsData/
  ClaimsData.slnx
  ClaimsData/
    ClaimsDbContext.cs
    Entities/          Claim.cs, Policy.cs, Patient.cs, Hospital.cs, Department.cs, Employee.cs
    Configurations/    ClaimConfiguration.cs, ... (one per entity)
    Migrations/        (later)
  ClaimsData.Playground/
    Program.cs
    appsettings.json
```

The entity classes are exactly those on the Introduction to EF Core page (`Claim`, `Policy`, `Patient`, `Hospital`, `Department`, `Employee`, `ClaimStatus`) in the `ClaimsData.Entities` namespace.

**Why a class library?** The data layer is reused by the console playground, a Web API and tests. Keeping the `DbContext` out of the startup project is also how real solutions are structured, so you meet the "migrations assembly" and "design-time factory" issues early (section 9).

## 3. Writing ClaimsDbContext

```csharp
// ClaimsData/ClaimsDbContext.cs
using ClaimsData.Entities;
using Microsoft.EntityFrameworkCore;

namespace ClaimsData;

public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<Employee>   Employees   => Set<Employee>();
    public DbSet<Patient>    Patients    => Set<Patient>();
    public DbSet<Policy>     Policies    => Set<Policy>();
    public DbSet<Hospital>   Hospitals   => Set<Hospital>();
    public DbSet<Claim>      Claims      => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // One IEntityTypeConfiguration<T> class per entity, picked up automatically
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
    }
}
```

- The constructor takes `DbContextOptions<ClaimsDbContext>`, so the provider and connection string come from outside (DI or a factory). That keeps the context testable and poolable.
- `DbSet<T> => Set<T>()` avoids "non-nullable property must contain a non-null value" warnings. `{ get; set; }` also works; EF assigns it.
- `DbSet` property names become table names by convention (`Claims`, `Policies`), which already match `TechNotesDb`.

**Minimum configuration to match the existing tables.** Conventions handle most of the model, but a few things must be stated because the SQL script differs from EF defaults. The complete configuration is on the Conventions, Data Annotations & Fluent API page; this is the part needed now:

```csharp
// ClaimsData/Configurations/ClaimConfiguration.cs
public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.Property(c => c.ClaimId).ValueGeneratedNever();            // not an IDENTITY column
        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
        b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10).IsUnicode(false);
    }
}

// DeptId and EmpId do not match the "Id" / "<Type>Id" key convention, so declare them
public class DepartmentConfiguration : IEntityTypeConfiguration<Department>
{
    public void Configure(EntityTypeBuilder<Department> b)
    {
        b.HasKey(d => d.DeptId);
        b.Property(d => d.DeptId).ValueGeneratedNever();
    }
}

public class EmployeeConfiguration : IEntityTypeConfiguration<Employee>
{
    public void Configure(EntityTypeBuilder<Employee> b)
    {
        b.HasKey(e => e.EmpId);
        b.Property(e => e.EmpId).ValueGeneratedNever();
        b.Property(e => e.Salary).HasPrecision(10, 2);
        b.HasOne(e => e.Department).WithMany(d => d.Employees).HasForeignKey(e => e.DeptId);
        b.HasOne(e => e.Manager).WithMany(m => m.Reports).HasForeignKey(e => e.ManagerId);
    }
}
// Patient, Policy, Hospital: ValueGeneratedNever() on the key, HasPrecision(12, 2) on SumInsured,
// HasColumnType("char(1)") on Gender.
```

Without the key configuration you get *"The entity type 'Department' requires a primary key to be defined."* when the model is built.

## 4. The Connection String

```json
// ClaimsData.Playground/appsettings.json
{
  "ConnectionStrings": {
    "TechNotesDb": "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True"
  }
}
```

| Part | Meaning |
| --- | --- |
| `Server=localhost` | Default instance; use `localhost\SQLEXPRESS`, `(localdb)\MSSQLLocalDB` or `localhost,1433` as needed |
| `Trusted_Connection=True` | Windows authentication (no password in the string) |
| `TrustServerCertificate=True` | Accept the dev server's self-signed certificate. `Microsoft.Data.SqlClient` encrypts by default, so without this you get a certificate-chain error locally. Do not use in production |

**Secrets do not belong in `appsettings.json`.** With SQL authentication (a password), keep the string in **user secrets** during development and in environment variables / Key Vault in production:

```bash
cd ClaimsData.Playground
dotnet user-secrets init
dotnet user-secrets set "ConnectionStrings:TechNotesDb" "Server=localhost,1433;Database=TechNotesDb;User Id=sa;Password=<your-dev-password>;TrustServerCertificate=True"
```

User secrets override `appsettings.json` because they are added later. Environment variable form: `ConnectionStrings__TechNotesDb`.

**Building the context in the console app**

```csharp
// ClaimsData.Playground/Program.cs
using ClaimsData;
using ClaimsData.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

var config = new ConfigurationBuilder()
    .AddJsonFile("appsettings.json")
    .AddUserSecrets<Program>(optional: true)
    .AddEnvironmentVariables()
    .Build();

var options = new DbContextOptionsBuilder<ClaimsDbContext>()
    .UseSqlServer(config.GetConnectionString("TechNotesDb"))
    .Options;

await using var db = new ClaimsDbContext(options);

Console.WriteLine(await db.Database.CanConnectAsync() ? "Connected" : "Cannot connect");
Console.WriteLine($"Claims: {await db.Claims.CountAsync()}");
```

```text
Connected
Claims: 7
```

## 5. Your First Query

List every claim with its hospital name. Navigations in a `Select` become joins; nothing extra is loaded.

```csharp
var claims = await db.Claims
    .AsNoTracking()
    .OrderBy(c => c.ClaimId)
    .Select(c => new
    {
        c.ClaimId,
        Hospital = c.Hospital.Name,
        c.Amount,
        c.ApprovedAmount,
        c.Status
    })
    .ToListAsync();

foreach (var c in claims)
    Console.WriteLine($"{c.ClaimId}  {c.Hospital,-12} {c.Amount,10:N0}  {c.ApprovedAmount?.ToString("N0") ?? "NULL",8}  {c.Status}");
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [h].[Name] AS [Hospital], [c].[Amount], [c].[ApprovedAmount], [c].[Status]
FROM [Claims] AS [c]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
ORDER BY [c].[ClaimId]
```

```text
1001  City Care        45,000    40,000  Settled
1002  Lifeline        120,000      NULL  Pending
1003  Lifeline         30,000    30,000  Approved
1004  City Care        85,000         0  Rejected
1005  Apollo Plus     250,000   230,000  Settled
1006  Apollo Plus      60,000    60,000  Settled
1007  City Care        15,000      NULL  Pending
```

- `INNER JOIN` because `HospitalId` is a required (non-nullable) FK.
- The `Status` column holds `'Settled'`, `'Pending'`...; the value converter turns it back into `ClaimStatus`.
- `AsNoTracking()` is redundant for an anonymous-type projection (nothing to track), but it documents intent.

**A filtered and aggregated query**

```csharp
var pendingTotal = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .SumAsync(c => c.Amount);
Console.WriteLine(pendingTotal);    // 135000.00  (1002: 120000 + 1007: 15000)
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT COALESCE(SUM([c].[Amount]), 0.0)
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending'
```

## 6. Your First Insert

Keys are not identity columns in `TechNotesDb`, so you supply the id.

```csharp
var hospital = new Hospital { HospitalId = 5, Name = "Metro Health", City = "Nagpur" };

db.Hospitals.Add(hospital);                         // state: Added (nothing sent yet)
Console.WriteLine(db.Entry(hospital).State);        // Added

int rows = await db.SaveChangesAsync();             // INSERT runs now
Console.WriteLine($"{rows} row(s), state {db.Entry(hospital).State}");
Console.WriteLine($"Hospitals: {await db.Hospitals.CountAsync()}");
```

```sql
-- Generated SQL (SQL Server, simplified)
SET NOCOUNT ON;
INSERT INTO [Hospitals] ([HospitalId], [City], [Name])
VALUES (@p0, @p1, @p2);
```

```text
Added
1 row(s), state Unchanged
Hospitals: 5
```

Clean up so other pages' results stay correct:

```csharp
db.Hospitals.Remove(hospital);
await db.SaveChangesAsync();        // DELETE FROM [Hospitals] WHERE [HospitalId] = @p0
```

If the key were an identity column, you would leave `HospitalId` as 0 and EF would read the generated value back (`OUTPUT INSERTED.[HospitalId]`) into the entity after the save.

## 7. Seeing the Generated SQL

**`LogTo`: simplest, no logging framework needed**

```csharp
var options = new DbContextOptionsBuilder<ClaimsDbContext>()
    .UseSqlServer(config.GetConnectionString("TechNotesDb"))
    .LogTo(Console.WriteLine,
           [DbLoggerCategory.Database.Command.Name],     // only SQL commands
           LogLevel.Information)
    .EnableSensitiveDataLogging()                         // show parameter values (dev only)
    .EnableDetailedErrors()                               // better messages for materialisation errors
    .Options;
```

```text
info: 01/12/2026 10:15:02.123 RelationalEventId.CommandExecuted[20101] (Microsoft.EntityFrameworkCore.Database.Command)
      Executed DbCommand (14ms) [Parameters=[@p0='5', @p1='Nagpur' (Nullable = false), @p2='Metro Health' (Nullable = false)], CommandType='Text', CommandTimeout='30']
      SET NOCOUNT ON;
      INSERT INTO [Hospitals] ([HospitalId], [City], [Name])
      VALUES (@p0, @p1, @p2);
```

Without `EnableSensitiveDataLogging` the parameters appear as `@p0='?'`. Parameter values can contain personal data (patient names), so keep it out of production.

| Option | Effect | Use |
| --- | --- | --- |
| `LogTo(Action<string>, ...)` | Simple logging to any delegate (console, debug window, file) | Console apps, quick debugging |
| `UseLoggerFactory(ILoggerFactory)` | Send EF events to `Microsoft.Extensions.Logging` | Apps with a logging pipeline |
| `EnableSensitiveDataLogging()` | Include parameter values and key values in logs and exceptions | Development only |
| `EnableDetailedErrors()` | Extra checks during materialisation for clearer errors (small cost) | Development |
| `ToQueryString()` | Returns the SQL for a query without running it | Unit tests, debugging |
| `TagWith("...")` | Adds a `-- comment` to the SQL | Find queries in logs, Query Store, Profiler |

**`ILoggerFactory` in a console app**

```csharp
using Microsoft.Extensions.Logging;

// Create once and reuse: a new factory per context leaks memory and rebuilds internal services
public static class EfLogging
{
    public static readonly ILoggerFactory Factory = LoggerFactory.Create(b => b
        .AddConsole()
        .AddFilter(DbLoggerCategory.Database.Command.Name, LogLevel.Information)
        .AddFilter("Microsoft.EntityFrameworkCore", LogLevel.Warning));
}

optionsBuilder.UseLoggerFactory(EfLogging.Factory);
```

In ASP.NET Core you do nothing: `AddDbContext` uses the app's logger factory, and you control EF output with configuration:

```json
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.EntityFrameworkCore.Database.Command": "Information"
    }
  }
}
```

## 8. Registering in a Minimal Web API

```bash
dotnet new web -n ClaimsData.Api
dotnet add ClaimsData.Api reference ClaimsData
dotnet add ClaimsData.Api package Microsoft.EntityFrameworkCore.Design   # if you run dotnet ef against it
```

```csharp
// ClaimsData.Api/Program.cs
using ClaimsData;
using ClaimsData.Entities;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<ClaimsDbContext>(options =>
{
    options.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"),
        sql => sql.EnableRetryOnFailure());

    if (builder.Environment.IsDevelopment())
        options.EnableSensitiveDataLogging().EnableDetailedErrors();
});

var app = builder.Build();

app.MapGet("/claims", async (ClaimsDbContext db, CancellationToken ct) =>
    await db.Claims
        .OrderBy(c => c.ClaimId)
        .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name, c.Amount, Status = c.Status.ToString() })
        .ToListAsync(ct));

app.MapGet("/claims/{id:int}", async (int id, ClaimsDbContext db, CancellationToken ct) =>
    await db.Claims.AsNoTracking().FirstOrDefaultAsync(c => c.ClaimId == id, ct) is { } claim
        ? Results.Ok(claim)
        : Results.NotFound());

app.Run();
```

- `AddDbContext` registers `ClaimsDbContext` as **scoped**: one instance per HTTP request, disposed at the end of the request.
- The context is injected straight into the endpoint delegate; in larger apps inject it into a scoped service.
- Return DTOs or projections rather than entities: returning `Claim` with navigations can cause serialization cycles. The DbContext Lifetime & Configuration page covers `AddDbContextPool` and `AddDbContextFactory`.

## 9. Common Setup Errors

| Error (shortened) | Cause | Fix |
| --- | --- | --- |
| *No database provider has been configured for this DbContext* | No `UseSqlServer` anywhere, or the constructor does not pass `options` to `base(options)` | Call `UseSqlServer` in `AddDbContext`/options builder; check the constructor |
| *Unable to resolve service for type 'DbContextOptions\`1[ClaimsDbContext]'* | Context used without being registered | `AddDbContext<ClaimsDbContext>(...)` |
| *Unable to create a 'DbContext' of type 'ClaimsDbContext'* (from `dotnet ef`) | The tools cannot build the context at design time | Add an `IDesignTimeDbContextFactory<T>` or point `--startup-project` at an app that registers it |
| *Your target project 'ClaimsData.Playground' doesn't match your migrations assembly 'ClaimsData'* | Migrations go to the context's assembly by default | Use `--project ClaimsData`, or set `MigrationsAssembly(...)` |
| *Your startup project 'ClaimsData' doesn't reference Microsoft.EntityFrameworkCore.Design* | Design package missing in the startup project | Add `Microsoft.EntityFrameworkCore.Design` to the startup project |
| *The certificate chain was issued by an authority that is not trusted* | SqlClient encrypts by default | `TrustServerCertificate=True` locally; a real certificate in production |
| *Login failed for user* / *Cannot open database "TechNotesDb"* | Wrong server, auth, or the DB does not exist | Check the instance name; run the Sample Database script |
| *The entity type 'X' requires a primary key to be defined* | Key name does not match conventions (`DeptId`) | `HasKey` or `[Key]` |
| *No type was specified for the decimal property 'Amount'* (warning) | No precision set | `HasPrecision(12, 2)` |

**The `dotnet ef` project flags.** The *target project* (`--project`) is where migrations are written; the *startup project* (`--startup-project`) is built and run to create the context.

```bash
dotnet ef migrations add InitialCreate --project ClaimsData --startup-project ClaimsData.Playground
dotnet ef dbcontext info               --project ClaimsData --startup-project ClaimsData.Playground
```

**Migrations in a different assembly** (for example a separate `ClaimsData.Migrations` project):

```csharp
options.UseSqlServer(cs, sql => sql.MigrationsAssembly("ClaimsData.Migrations"));
```

**Design-time factory.** A console app with no host builder gives the tools no way to construct the context. `IDesignTimeDbContextFactory<T>` is the explicit answer, and the tools use it in preference to anything else:

```csharp
// ClaimsData/ClaimsDbContextFactory.cs
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace ClaimsData;

public class ClaimsDbContextFactory : IDesignTimeDbContextFactory<ClaimsDbContext>
{
    public ClaimsDbContext CreateDbContext(string[] args)
    {
        // Used only by dotnet ef; read from an environment variable to keep secrets out of code
        var cs = Environment.GetEnvironmentVariable("ConnectionStrings__TechNotesDb")
                 ?? "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True";

        var options = new DbContextOptionsBuilder<ClaimsDbContext>()
            .UseSqlServer(cs)
            .Options;

        return new ClaimsDbContext(options);
    }
}
```

How the tools find a context, in order: an `IDesignTimeDbContextFactory<T>` in the target or startup project; then the startup project's host (`WebApplication.CreateBuilder` / `Host.CreateDefaultBuilder`, which runs `Program` up to `Build()`); then a parameterless constructor. Arguments after `--` reach the factory's `args`: `dotnet ef database update -- --environment Staging`.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Provider package in the data project; `Microsoft.EntityFrameworkCore.Design` in the startup project; `dotnet-ef` as a global or local tool; all on the same major version (10.x).
- Give `ClaimsDbContext` a `DbContextOptions<ClaimsDbContext>` constructor; configure the provider outside the class.
- `DbSet` names become table names; keys like `DeptId`/`EmpId` need explicit `HasKey`.
- `TechNotesDb` keys are not identity: `ValueGeneratedNever()` and supply ids on insert.
- Connection string name `TechNotesDb`; passwords go in user secrets or environment variables, never in source.
- See SQL with `LogTo` or the app's logger; `EnableSensitiveDataLogging` only in development.
- `AddDbContext` registers the context as scoped (one per request).
- Separate data project means `--project`/`--startup-project` flags and often a design-time factory.

**Cheat sheet**

```csharp
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> o) : DbContext(o)
{
    public DbSet<Claim> Claims => Set<Claim>();
    protected override void OnModelCreating(ModelBuilder mb) =>
        mb.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
}

// Console
var opts = new DbContextOptionsBuilder<ClaimsDbContext>()
    .UseSqlServer(config.GetConnectionString("TechNotesDb"))
    .LogTo(Console.WriteLine, [DbLoggerCategory.Database.Command.Name], LogLevel.Information)
    .EnableSensitiveDataLogging()
    .Options;
await using var db = new ClaimsDbContext(opts);

// Web API
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));

// Query, insert
var list = await db.Claims.Select(c => new { c.ClaimId, H = c.Hospital.Name }).ToListAsync();
db.Hospitals.Add(new Hospital { HospitalId = 5, Name = "Metro Health", City = "Nagpur" });
await db.SaveChangesAsync();
string sql = db.Claims.Where(c => c.Amount > 50000).ToQueryString();
```

```bash
dotnet tool install --global dotnet-ef
dotnet add package Microsoft.EntityFrameworkCore.SqlServer
dotnet add package Microsoft.EntityFrameworkCore.Design
dotnet user-secrets set "ConnectionStrings:TechNotesDb" "<connection string>"
dotnet ef dbcontext info --project ClaimsData --startup-project ClaimsData.Playground
```

**Checklist**

- [ ] Install the .NET 10 SDK and `dotnet-ef` 10.x
- [ ] Create `ClaimsData` (class library) and `ClaimsData.Playground` (console) and reference one from the other
- [ ] Add the SQL Server provider and the Design package to the right projects
- [ ] Write `ClaimsDbContext` with six `DbSet`s and an options constructor
- [ ] Configure `DeptId`/`EmpId` keys, `ValueGeneratedNever`, decimal precision and `Status` as string
- [ ] Store the connection string as `TechNotesDb` in appsettings or user secrets
- [ ] Run the claims-with-hospital query and match the 7 rows above
- [ ] Insert and then remove hospital 5, watching the SQL with `LogTo`
- [ ] Register the context with `AddDbContext` in a minimal API
- [ ] Run `dotnet ef dbcontext info` successfully (add a design-time factory if needed)

**Interview questions (short answers)**

1. **Which packages do you need for EF Core with SQL Server?** `Microsoft.EntityFrameworkCore.SqlServer`, plus `Microsoft.EntityFrameworkCore.Design` and the `dotnet-ef` tool for migrations and scaffolding.
2. **Why should a DbContext take `DbContextOptions<T>` in its constructor?** So the provider and connection string are supplied by DI or a factory, which enables testing, pooling and per-environment configuration.
3. **What does `DbSet<T>` represent?** A queryable collection for one entity type, usually one table; LINQ on it becomes SQL.
4. **Where should the connection string live?** Configuration: appsettings for non-secret values, user secrets in development, environment variables or Key Vault in production.
5. **Why does SqlClient complain about certificates locally?** `Microsoft.Data.SqlClient` encrypts connections by default; a dev server's self-signed cert is not trusted unless you set `TrustServerCertificate=True`.
6. **How do you see the SQL EF generates?** `LogTo`, the app's logging with the `Microsoft.EntityFrameworkCore.Database.Command` category, or `ToQueryString()`.
7. **What does `EnableSensitiveDataLogging` do and why is it risky?** It logs parameter and key values, which may include personal data; use it only in development.
8. **What lifetime does `AddDbContext` give the context?** Scoped: one instance per request (or per DI scope).
9. **When does an inserted entity's state become Unchanged?** After `SaveChanges` succeeds; before that it is Added.
10. **What is `IDesignTimeDbContextFactory<T>` for?** Telling the `dotnet ef` tools how to create the context when they cannot get it from the app's host or a parameterless constructor.
11. **What is the difference between `--project` and `--startup-project`?** Target project receives migrations; the startup project is built and executed to configure and create the context.
12. **What causes "No database provider has been configured"?** No `Use<Provider>` call, or a constructor that does not pass the options to the base `DbContext`.
13. **Why might `Department` fail with "requires a primary key"?** `DeptId` does not match the `Id`/`DepartmentId` conventions, so you must configure the key.
14. **Global vs local `dotnet-ef` tool?** Global is per machine; a local tool manifest pins the version per repository so CI and teammates use the same one.
