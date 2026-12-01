# Migrations in Teams & Production

How to keep EF Core migrations healthy when several developers change the model at once and when the schema has to change on a live TechNotesDb: snapshot conflicts, review, CI/CD with scripts and bundles, zero-downtime changes, rollback, and permissions.

## 1. The Two Problems

| Area | What goes wrong |
| --- | --- |
| Team | Two branches each add a migration; the model snapshot conflicts, or both merge cleanly but the migration order is wrong |
| Production | Migrations run at the wrong time, by the wrong identity, lock tables, fail half-way, or break the running app version |

The commands are the same as on the Migrations in Depth page; this page is about process.

## 2. Snapshot Merge Conflicts

Every migration rewrites `ClaimsDbContextModelSnapshot.cs`. Two developers branch from `main`:

```text
main                 InitialCreate
 ├─ feature-email-index   + AddEmployeeEmailIndex   (merged first)
 └─ feature-remarks       + AddClaimRemarks         (merged second -> snapshot conflict)
```

Merging the second branch gives a conflict in the snapshot (both changed it), or no textual conflict but a snapshot that does not match either migration's Designer file.

**Case 1: the changes are independent** (Remarks column vs Email index). Resolve the snapshot conflict by **keeping both changes**. The snapshot is just a description of the model; it must contain both. Then verify:

```bash
dotnet ef migrations has-pending-model-changes --project ClaimsData --startup-project ClaimsData.Playground   # EF Core 8+
# or: dotnet ef migrations add Check  -> should be EMPTY; then: dotnet ef migrations remove
```

**Case 2: the changes overlap or you are unsure** (both touch `Claims`). **Re-create your migration** on top of main:

```bash
# On your feature branch, BEFORE merging
dotnet ef database update AddEmployeeEmailIndex    # local DB back to the state of main (if you applied yours)
dotnet ef migrations remove                        # removes AddClaimRemarks, reverts the snapshot
git merge main                                     # take main's migration + snapshot cleanly
dotnet ef migrations add AddClaimRemarks           # regenerate on top of main's model
dotnet ef database update
```

**Migration order.** Migrations apply in timestamp order. A branch created earlier but merged later has an older timestamp, so it runs *before* a migration already deployed. If that migration has already run in some environment, `database update` still applies the missing one (history is by id, not position), but the schema is reached by a different path than in development. Re-creating the late migration gives it a fresh timestamp and avoids surprises.

**Team rules that prevent most conflicts**

- **One migration per feature/PR**, named after the change (`AddClaimRemarks`, not `Update5`).
- Rebase/merge `main` and re-create your migration just before merging.
- Never edit a migration that has left your machine (pushed and applied anywhere shared). Add a new one.
- A CI check that fails if the model has changes without a migration (section 4).

## 3. Squashing / Resetting Migrations

After years, hundreds of migrations slow down builds and `database update` on fresh databases. You can squash them into one new baseline.

```bash
# 1. Make sure every environment is fully up to date with the current migrations.
# 2. Delete the Migrations folder (all migrations + snapshot).
# 3. Create a new baseline from the current model.
dotnet ef migrations add Baseline_2026 --project ClaimsData --startup-project ClaimsData.Playground
```

Existing databases already have this schema, so the baseline must **not** run there. Mark it as applied:

```sql
INSERT INTO __EFMigrationsHistory (MigrationId, ProductVersion)
VALUES (N'20261201120000_Baseline_2026', N'10.0.0');
-- Optionally delete the old rows; EF ignores history rows with no matching migration
```

New databases run the baseline normally. Custom SQL from old migrations (views, procedures, data seeds) is **not** regenerated from the model: copy it into the baseline by hand. Squash rarely, and only when all environments are at the same version.

## 4. Reviewing Migrations in Pull Requests

Reviewers should see the **SQL**, not just the C#.

```bash
# Script only the migrations added by this PR
dotnet ef migrations script AddEmployeeEmailIndex AddClaimRemarks --output pr-migration.sql
```

```sql
-- pr-migration.sql (simplified)
ALTER TABLE [Claims] ADD [Remarks] varchar(200) NULL;
INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261205101500_AddClaimRemarks', N'10.0.0');
```

**Review checklist for a migration PR**

| Check | Red flag |
| --- | --- |
| Data loss | `DropColumn`, `DropTable`, drop + add that is really a rename |
| Locking | Index on a large table without `ONLINE = ON`, `ALTER COLUMN` on a big table |
| Nullability | New `NOT NULL` column without a default on a populated table |
| Compatibility | Does the **currently deployed** app still work after this schema change? |
| Down method | Present and correct, or explicitly not supported |
| Custom SQL | Idempotent-safe (`EXEC` for `CREATE VIEW`), batch-safe |
| Size of data change | `UPDATE` of millions of rows inside the migration |

**CI check for forgotten migrations**

```bash
dotnet ef migrations has-pending-model-changes --project ClaimsData --startup-project ClaimsData.Playground
# exit code != 0 when the model differs from the snapshot (EF Core 8+)
```

## 5. Applying Migrations in CI/CD

**The flow**

```mermaid
flowchart LR
    A["Build + tests"] --> B["Generate idempotent script<br/>and/or bundle"]
    B --> C["Publish artifacts"]
    C --> D["Staging: backup, run migrator, deploy app, smoke test"]
    D --> E{"Approval"}
    E --> F["Production: backup, run migrator, deploy app"]
```

The migration step runs **before** the new app version is deployed, with its own credentials, exactly once per environment.

**GitHub Actions (bundle)**

```yaml
# .github/workflows/deploy.yml
name: deploy
on:
  push:
    branches: [ main ]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: '10.0.x'
      - run: dotnet tool install --global dotnet-ef
      - run: dotnet build --configuration Release
      - run: dotnet test --configuration Release --no-build
      - name: Fail if a migration is missing
        run: dotnet ef migrations has-pending-model-changes --project ClaimsData --startup-project ClaimsData.Playground
      - name: Build migration bundle
        run: dotnet ef migrations bundle --project ClaimsData --startup-project ClaimsData.Playground --self-contained -r linux-x64 --output artifacts/efbundle --force
      - name: Idempotent script (for the record / DBA)
        run: dotnet ef migrations script --idempotent --project ClaimsData --startup-project ClaimsData.Playground --output artifacts/migrate.sql
      - uses: actions/upload-artifact@v4
        with:
          name: migrations
          path: artifacts/

  migrate-staging:
    needs: build
    runs-on: ubuntu-latest
    environment: staging
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: migrations
      - run: chmod +x efbundle && ./efbundle --connection "${{ secrets.MIGRATOR_CONNECTION }}"

  migrate-production:
    needs: migrate-staging              # plus deploy + smoke tests of staging in a real pipeline
    runs-on: ubuntu-latest
    environment: production             # protection rule: required reviewers
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: migrations
      - run: chmod +x efbundle && ./efbundle --connection "${{ secrets.MIGRATOR_CONNECTION }}"
```

`MIGRATOR_CONNECTION` is a secret defined per GitHub environment, so staging and production use different servers and credentials.

**Script variant:** instead of the bundle, run `artifacts/migrate.sql` with `sqlcmd -S <server> -d TechNotesDb -i migrate.sql -b` (`-b` stops on error), or hand it to the DBA for a change window.

| | Script | Bundle |
| --- | --- | --- |
| DBA approval culture | Best fit | Attach the script for review |
| Runner needs | `sqlcmd` + network access | Network access only |
| Same artifact to every environment | Yes (idempotent) | Yes |

## 6. Why Not Migrate on App Startup in Production

```csharp
// Common in samples; avoid in production
var app = builder.Build();
using (var scope = app.Services.CreateScope())
    await scope.ServiceProvider.GetRequiredService<ClaimsDbContext>().Database.MigrateAsync();
```

| Problem | Detail |
| --- | --- |
| Multiple instances | Several pods/instances start together and all try to migrate. EF Core 9+ locks to serialize, but every instance waits; older versions can fail or double-apply |
| Permissions | The app identity needs DDL rights all the time, so a SQL injection or bug can drop tables |
| Failures | A failed migration means the app cannot start; orchestrators restart it in a loop, retrying a half-done change |
| Timeouts | Health checks kill the instance while a long migration runs |
| No gate | No review, no backup step, no approval before schema changes |
| Old + new versions | During a rolling deploy the new schema appears while old instances are still serving |

Acceptable exceptions: development, test environments, and single-instance internal tools where you accept the risks.

## 7. Zero-Downtime: Expand / Contract

During a rolling deploy, **old and new app versions run against the same schema**. Every migration must therefore be compatible with the version still running. Split breaking changes into steps across releases.

**Example: rename `Claims.Amount` to `ClaimedAmount` without downtime**

| Release | Migration | App code |
| --- | --- | --- |
| 1. Expand | Add `ClaimedAmount decimal(12,2) NULL`; backfill `UPDATE Claims SET ClaimedAmount = Amount` (in batches) | Writes **both** columns, reads `Amount` |
| 2. Switch | Make `ClaimedAmount NOT NULL`; backfill rows written in between | Reads and writes `ClaimedAmount`, still writes `Amount` |
| 3. Contract | Drop `Amount` | Uses only `ClaimedAmount` |

```csharp
// Release 1 migration
migrationBuilder.AddColumn<decimal>(name: "ClaimedAmount", table: "Claims",
    type: "decimal(12,2)", precision: 12, scale: 2, nullable: true);
migrationBuilder.Sql("UPDATE dbo.Claims SET ClaimedAmount = Amount WHERE ClaimedAmount IS NULL;");
// 7 rows; SUM(ClaimedAmount) = 605,000, same as SUM(Amount)
```

**Patterns for common changes**

| Change | Safe approach |
| --- | --- |
| Add nullable column | Safe in one step |
| Add `NOT NULL` column | Add with a default (or nullable + backfill + alter) |
| Rename column/table | Expand/contract as above (or a view/synonym for the old name) |
| Drop column | First release stops using it, a later release drops it |
| Change type (`varchar(10)` to `varchar(20)`) | Widening is usually safe; narrowing needs data checks first |
| Add index on a big table | `CREATE INDEX ... WITH (ONLINE = ON)` (Enterprise/Azure SQL) via `migrationBuilder.Sql` |
| Add FK on existing data | Clean the data first; consider `WITH NOCHECK` then validate later |

Removing a property makes the next `migrations add` scaffold a `DropColumn`. To let the contract step lag behind the code change, delete that operation from the generated migration and drop the column with `migrationBuilder.Sql` in a later release (the snapshot already treats the column as gone, so EF will not generate it again).

## 8. Rollback Strategies and Backups

**Roll forward is the default.** `Down` methods are written once and rarely tested; after new data is written, reversing can lose it. Fix problems with a new migration.

| Strategy | When | How |
| --- | --- | --- |
| Roll forward | Most failures | New migration that fixes or undoes the change |
| Down migration | Change is purely additive and no data written yet | `./efbundle <PreviousMigration>` or `dotnet ef migrations script Latest Previous` |
| Restore backup | Data corruption, destructive change gone wrong | Full backup or point-in-time restore taken before the migration |
| App rollback only | Schema change was backward compatible (expand) | Redeploy the previous app version; leave the schema |

```bash
# Rollback script for DBA review: from AddClaimRemarks back to AddEmployeeEmailIndex
dotnet ef migrations script AddClaimRemarks AddEmployeeEmailIndex --output rollback.sql
```

**Before every production migration:** a backup (or confirmed point-in-time restore window on Azure SQL), the tested rollback plan written down, and the migration already run successfully on staging with production-like data volume.

**Transactions:** on SQL Server each migration normally runs in a transaction, so a failing statement rolls that migration back. Operations with `suppressTransaction: true`, and earlier migrations in the same run that already committed, are **not** rolled back. Know where you stand by checking `__EFMigrationsHistory` after a failure.

## 9. Database Permissions: Migrator vs App

Use two identities.

```sql
-- Migrator: owns schema changes, used only by the pipeline
CREATE USER claims_migrator FOR LOGIN claims_migrator;     -- or an Entra ID identity on Azure SQL
ALTER ROLE db_ddladmin ADD MEMBER claims_migrator;
ALTER ROLE db_datareader ADD MEMBER claims_migrator;
ALTER ROLE db_datawriter ADD MEMBER claims_migrator;       -- data migrations, __EFMigrationsHistory

-- App: data only, no DDL
CREATE USER claims_app FOR LOGIN claims_app;
ALTER ROLE db_datareader ADD MEMBER claims_app;
ALTER ROLE db_datawriter ADD MEMBER claims_app;
GRANT EXECUTE ON SCHEMA::dbo TO claims_app;                 -- if you call stored procedures
```

| | Migrator | App |
| --- | --- | --- |
| Used by | CI/CD migration step | Running API / service |
| Rights | DDL + data (`db_ddladmin`, reader, writer) | Data only (reader, writer, execute) |
| Credential storage | Pipeline secret / managed identity of the runner | App configuration / managed identity of the app |
| Can drop tables | Yes | No |

Creating the database itself (first deploy) needs higher rights still (`dbcreator` or a DBA); usually done once outside the pipeline.

## 10. Production Migration Checklist

| Step | Done when |
| --- | --- |
| Migration reviewed | SQL script attached to the PR and approved |
| No pending model changes | CI check green |
| Backward compatible | Currently deployed app version works with the new schema |
| Data volume tested | Ran on staging with production-sized data; duration known |
| Locks considered | Big index/alter operations online or scheduled |
| Backup | Taken or point-in-time restore confirmed |
| Rollback plan | Roll forward fix or rollback script prepared |
| Run by pipeline | Bundle or idempotent script with the migrator identity |
| Verify | `__EFMigrationsHistory` has the new row; smoke tests pass |
| Contract step tracked | Follow-up ticket to drop old columns later |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The snapshot is the usual conflict point; keep both sides if changes are independent, otherwise remove and re-create your migration on top of main.
- One migration per feature, created just before merging; never edit a migration that has been shared.
- Squash by creating a new baseline and inserting its id into `__EFMigrationsHistory` on existing databases.
- Review the generated SQL in PRs and fail CI on pending model changes.
- Apply migrations from the pipeline (bundle or idempotent script), staging first, before deploying the app.
- Do not migrate on startup in production: concurrency, permissions, crash loops, no gate.
- Zero downtime needs expand/contract so old and new app versions both work.
- Prefer roll forward; keep backups and a tested rollback plan.
- Separate migrator (DDL) and app (data only) identities.

**Cheat sheet**

```bash
# Conflict: redo my migration on top of main
dotnet ef database update <MainLatestMigration>
dotnet ef migrations remove
git merge main
dotnet ef migrations add <MyMigration>

# CI
dotnet ef migrations has-pending-model-changes
dotnet ef migrations script --idempotent --output migrate.sql
dotnet ef migrations bundle --self-contained -r linux-x64 --output efbundle --force

# Deploy / rollback
./efbundle --connection "$MIGRATOR_CONNECTION"
./efbundle <PreviousMigration> --connection "$MIGRATOR_CONNECTION"
dotnet ef migrations script <Latest> <Previous> --output rollback.sql
sqlcmd -S <server> -d TechNotesDb -i migrate.sql -b
```

**Checklist**

- [ ] Resolve a snapshot conflict by keeping both sides and confirm no pending model changes
- [ ] Re-create a migration on top of main after an overlapping change
- [ ] Add the `has-pending-model-changes` check to CI
- [ ] Produce a per-PR SQL script for review
- [ ] Build a pipeline that creates a bundle and runs it on staging, then production with approval
- [ ] Plan an expand/contract rename across three releases
- [ ] Write a rollback plan: roll forward, down script, or backup restore
- [ ] Create separate migrator and app database users
- [ ] Squash migrations into a baseline and mark it applied on an existing DB

**Interview questions (short answers)**

1. **Why do migrations conflict in teams?** Every migration rewrites the model snapshot, so parallel migrations change the same file.
2. **How do you resolve a snapshot conflict?** Keep both sides if independent and verify with an empty check migration; otherwise remove your migration, merge main, and re-add it.
3. **Why one migration per feature?** Small, reviewable changes that are easy to re-create and order.
4. **How do you squash migrations?** Delete old migrations, create a baseline from the current model, and insert its id into `__EFMigrationsHistory` on existing databases.
5. **How do you catch a forgotten migration?** `dotnet ef migrations has-pending-model-changes` in CI (EF Core 8+), or `Migrate` erroring in EF Core 9+.
6. **Script or bundle for production?** Idempotent script where DBAs review SQL; bundle for a self-contained step in the pipeline. Both are fine.
7. **Why not call `Migrate()` at startup in production?** Instance races, DDL rights for the app, crash loops on failure, timeouts and no review gate.
8. **What is expand/contract?** Splitting a breaking change into additive steps (add, backfill, switch, drop) across releases so old and new app versions keep working.
9. **How do you add a NOT NULL column safely?** Add with a default, or nullable then backfill then make it NOT NULL.
10. **How do you roll back a bad migration?** Usually roll forward with a fix; otherwise run a down script/bundle to the previous migration, or restore a backup for data loss.
11. **Why separate migrator and app identities?** Least privilege: the running app cannot change or drop schema.
12. **Should migrations run before or after the app deploys?** Before, and the schema change must be compatible with the app version still running.
13. **What happens if a migration fails half-way?** That migration's transaction rolls back, but earlier committed migrations and non-transactional statements stay; check `__EFMigrationsHistory`.
14. **How do you avoid long locks when indexing big tables?** Online index operations via custom SQL, or schedule in a maintenance window.
