# CI/CD with GitHub Actions & Azure DevOps

Build, test and deploy the Claims platform automatically: pipeline stages, a GitHub Actions workflow for the Claims API, secretless Azure login with OIDC workload identity federation, environments with approvals, Bicep `what-if` on pull requests, EF Core migrations against Azure SQL, slot deploy with smoke test and swap, the SPA on Static Web Apps, the Azure DevOps equivalent, and rollback.

## 1. Pipeline Stages

The Web API page "Deployment" shows a single workflow. A production pipeline separates concerns so each stage can fail fast and be reasoned about.

```mermaid
graph LR
    A["Pull request"] --> B["Build and unit test"]
    B --> C["Scan: deps, secrets, code"]
    C --> D["Bicep what-if"]
    E["Merge to main"] --> F["Build, test, package"]
    F --> G["Deploy infra"]
    G --> H["Migrate DB"]
    H --> I["Deploy to staging slot"]
    I --> J["Smoke test"]
    J --> K["Approval"]
    K --> L["Swap to production"]
```

| Stage | What runs | Fails when |
| --- | --- | --- |
| **Build** | `dotnet restore`, `dotnet build -c Release` | Compile errors, warnings-as-errors |
| **Test** | Unit tests, integration tests (Testcontainers), coverage | Any test fails, coverage below gate |
| **Scan** | Dependency audit (`dotnet list package --vulnerable`), CodeQL, secret scanning, container image scan | Known vulnerabilities, leaked secrets |
| **Package** | `dotnet publish`, container image, EF migration bundle, Bicep build | Packaging errors |
| **Deploy** | Infrastructure, database, app, front end, per environment | Deployment errors, failed smoke tests |

**Build once, deploy many.** Build the artifact (zip or image) once, then promote the *same* artifact through dev, test and prod. Rebuilding per environment means production runs something that was never tested.

## 2. Secretless Login: OIDC Workload Identity Federation

The old way stored a service principal **client secret** in GitHub (`AZURE_CREDENTIALS` JSON). Secrets expire, leak and are hard to rotate.

**Workload identity federation** lets GitHub's OIDC token be exchanged for an Entra ID token. Azure trusts tokens from `https://token.actions.githubusercontent.com` whose **subject** matches a specific repository and branch, environment or pull request. No secret exists to steal.

```mermaid
sequenceDiagram
    participant GH as GitHub Actions job
    participant OIDC as GitHub OIDC provider
    participant Entra as Microsoft Entra ID
    participant ARM as Azure Resource Manager
    GH->>OIDC: Request ID token (id-token write)
    OIDC-->>GH: JWT with sub repo and environment
    GH->>Entra: Exchange JWT for access token
    Entra->>Entra: Check federated credential issuer, subject, audience
    Entra-->>GH: Azure access token (short-lived)
    GH->>ARM: Deploy with access token
```

**Set it up (user-assigned managed identity or app registration both work)**

```bash
RG=rg-claims-dev
SUB=$(az account show --query id -o tsv)

# Option A: a user-assigned managed identity as the deployment identity
az identity create -n id-claims-deploy-dev -g $RG
CLIENT_ID=$(az identity show -n id-claims-deploy-dev -g $RG --query clientId -o tsv)
PRINCIPAL_ID=$(az identity show -n id-claims-deploy-dev -g $RG --query principalId -o tsv)

# Trust deployments that run in the GitHub environment "dev" of one repository
az identity federated-credential create \
  --name gh-claims-env-dev \
  --identity-name id-claims-deploy-dev -g $RG \
  --issuer https://token.actions.githubusercontent.com \
  --subject repo:contoso/claims-platform:environment:dev \
  --audiences api://AzureADTokenExchange

# Pull requests (for what-if) get their own credential, ideally a Reader-only identity
#   --subject repo:contoso/claims-platform:pull_request
# Branch-based subject (jobs without an environment):
#   --subject repo:contoso/claims-platform:ref:refs/heads/main

# Least privilege: Contributor on the resource group, plus the right to create role assignments
# only if the Bicep creates them (Role Based Access Control Administrator with conditions, or User Access Administrator)
az role assignment create --assignee-object-id $PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role Contributor --scope /subscriptions/$SUB/resourceGroups/$RG
```

```bash
# Option B: app registration + service principal
az ad app create --display-name sp-claims-deploy-prod
az ad sp create --id <appId>
az ad app federated-credential create --id <appId> --parameters '{
  "name": "gh-claims-env-prod",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:contoso/claims-platform:environment:prod",
  "audiences": ["api://AzureADTokenExchange"]
}'
```

Store `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` as GitHub **variables** (or environment secrets). They are identifiers, not secrets. The subject must match exactly; a mismatch gives `AADSTS70021: No matching federated identity record found`. Recent Entra versions also support flexible/claims-matching expressions for subjects; check current docs.

**One identity per environment** (`id-claims-deploy-dev`, `id-claims-deploy-prod`) means a compromised dev workflow cannot touch production.

## 3. GitHub Actions Workflow for the Claims API

```yaml
# .github/workflows/claims-api.yml
name: Claims API

on:
  pull_request:
    branches: [main]
    paths: ['src/**', 'tests/**', 'infra/**', '.github/workflows/claims-api.yml']
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  id-token: write            # required for OIDC
  pull-requests: write       # to comment what-if output on PRs

concurrency:
  group: claims-api-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

env:
  DOTNET_VERSION: '10.0.x'
  API_PROJECT: src/ClaimsApi/ClaimsApi.csproj

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: ${{ env.DOTNET_VERSION }}
          cache: true
          cache-dependency-path: '**/packages.lock.json'

      - run: dotnet restore --locked-mode
      - run: dotnet build --no-restore -c Release -warnaserror
      - run: dotnet test --no-build -c Release --logger trx --collect:"XPlat Code Coverage"

      - name: Vulnerable packages
        run: |
          dotnet list package --vulnerable --include-transitive 2>&1 | tee vuln.txt
          ! grep -q -i "has the following vulnerable packages" vuln.txt

      - name: Publish API
        run: dotnet publish ${{ env.API_PROJECT }} -c Release -o out/api -p:Version=1.4.${{ github.run_number }}

      - name: EF Core migration bundle and idempotent script
        run: |
          dotnet tool install --global dotnet-ef
          dotnet ef migrations bundle --project ${{ env.API_PROJECT }} -r linux-x64 --self-contained -o out/db/efbundle --force
          dotnet ef migrations script --project ${{ env.API_PROJECT }} --idempotent -o out/db/migrate.sql

      - name: Build Bicep
        run: az bicep build --file infra/main.bicep --outdir out/infra

      - uses: actions/upload-artifact@v4
        with:
          name: claims-api
          path: out/
          retention-days: 14

  infra-whatif:
    if: github.event_name == 'pull_request'
    needs: build
    runs-on: ubuntu-latest
    environment: dev-readonly          # federated credential for a Reader identity
    steps:
      - uses: actions/checkout@v4
      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - name: what-if
        run: |
          az deployment group what-if -g rg-claims-dev \
            --template-file infra/main.bicep --parameters infra/main.dev.bicepparam \
            --no-pretty-print > whatif.json
          az deployment group what-if -g rg-claims-dev \
            --template-file infra/main.bicep --parameters infra/main.dev.bicepparam > whatif.txt
      - name: Comment on PR
        uses: actions/github-script@v7
        with:
          script: |
            const body = require('fs').readFileSync('whatif.txt', 'utf8').slice(0, 60000);
            await github.rest.issues.createComment({ ...context.repo, issue_number: context.issue.number,
              body: '### Bicep what-if (dev)\n```\n' + body + '\n```' });

  deploy-dev:
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    needs: build
    uses: ./.github/workflows/deploy-api.yml
    with:
      environment: dev
      resource-group: rg-claims-dev
      app-name: app-claims-api-dev
    secrets: inherit

  deploy-prod:
    needs: deploy-dev
    uses: ./.github/workflows/deploy-api.yml
    with:
      environment: prod                # has required reviewers configured
      resource-group: rg-claims-prod
      app-name: app-claims-api-prod
    secrets: inherit
```

`dev-readonly`, `dev` and `prod` are GitHub environments, each with its own `AZURE_CLIENT_ID` variable pointing at a different identity. Action major versions change over time; pin to current versions or commit SHAs.

## 4. Reusable Deploy Workflow: Infra, Migrations, Slot, Smoke Test, Swap

```yaml
# .github/workflows/deploy-api.yml
name: Deploy Claims API

on:
  workflow_call:
    inputs:
      environment:    { type: string, required: true }
      resource-group: { type: string, required: true }
      app-name:       { type: string, required: true }

permissions:
  contents: read
  id-token: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: ${{ inputs.environment }}
      url: https://${{ inputs.app-name }}.azurewebsites.net
    steps:
      - uses: actions/checkout@v4          # for infra/*.bicepparam
      - uses: actions/download-artifact@v4
        with: { name: claims-api, path: out }

      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}

      # 1. Infrastructure (idempotent; no change when nothing changed)
      - name: Deploy Bicep
        run: |
          az deployment group create -g ${{ inputs.resource-group }} \
            -n claims-${{ github.run_number }} \
            --template-file infra/main.bicep \
            --parameters infra/main.${{ inputs.environment }}.bicepparam

      # 2. Database: the deploy identity is an Entra user in the DB with DDL rights.
      #    After azure/login, "Active Directory Default" picks up the Azure CLI credential.
      - name: Apply EF Core migrations
        env:
          MIGRATIONS_CS: >-
            Server=tcp:${{ vars.SQL_SERVER_FQDN }},1433;Database=TechNotesDb;
            Authentication=Active Directory Default;Encrypt=True;
        run: |
          chmod +x out/db/efbundle
          ./out/db/efbundle --connection "$MIGRATIONS_CS"

      # Alternative: run the reviewed idempotent script
      # - uses: azure/sql-action@v2
      #   with:
      #     connection-string: ${{ secrets.SQL_DEPLOY_CS }}   # Entra auth variant
      #     path: out/db/migrate.sql

      # 3. App: deploy to the staging slot
      - uses: azure/webapps-deploy@v3
        with:
          app-name: ${{ inputs.app-name }}
          slot-name: staging
          package: out/api

      # 4. Smoke test the staging slot
      - name: Smoke test
        run: |
          base=https://${{ inputs.app-name }}-staging.azurewebsites.net
          curl --fail --retry 10 --retry-delay 6 --retry-all-errors "$base/health/ready"
          curl --fail "$base/api/version"

      # 5. Swap staging into production (warm-up happens before the switch)
      - name: Swap
        run: |
          az webapp deployment slot swap -g ${{ inputs.resource-group }} \
            -n ${{ inputs.app-name }} --slot staging --target-slot production

      - name: Post-swap check
        run: curl --fail --retry 5 --retry-delay 5 https://${{ inputs.app-name }}.azurewebsites.net/health/ready
```

**Notes on the migration step**

- The SQL firewall must allow the runner (temporarily add its IP, or use a self-hosted runner inside the VNet for private SQL). Hosted runner IPs change.
- The **deploy identity** (`id-claims-deploy-prod`) needs a database user with schema-change rights; the **runtime identity** (`id-claims-api`) gets only read/write. Never give the app DDL rights.
- Migrations must be **backward compatible** (expand/contract): after the migration, the *old* code is still serving production until the swap.
- Hostnames: newer App Service apps may get unique default hostnames with a random suffix and region (`<name>-<hash>.<region>.azurewebsites.net`). Read the hostname from `az webapp show --query defaultHostName` rather than assuming.

**Deploying to Container Apps instead of App Service**

```yaml
      - name: Build and push image (ACR, identity-based)
        run: |
          az acr login -n acrclaimsdev
          docker build -t acrclaimsdev.azurecr.io/claims-api:${{ github.sha }} .
          docker push acrclaimsdev.azurecr.io/claims-api:${{ github.sha }}

      - name: Deploy new revision with 0% traffic
        run: |
          az containerapp update -n ca-claims-api -g ${{ inputs.resource-group }} \
            --image acrclaimsdev.azurecr.io/claims-api:${{ github.sha }} \
            --revision-suffix r${{ github.run_number }}
          # In multiple-revision mode: test the revision URL, then shift traffic
          az containerapp ingress traffic set -n ca-claims-api -g ${{ inputs.resource-group }} \
            --revision-weight ca-claims-api--r${{ github.run_number }}=100
```

The `azure/container-apps-deploy-action` can also build and deploy in one step. See "Azure Container Apps" for revision modes.

## 5. Environments with Required Reviewers

GitHub **environments** (repository Settings → Environments) add:

| Feature | Use |
| --- | --- |
| Required reviewers | Someone from `claims-leads` must approve before the `prod` job starts |
| Wait timer | Delay production deploys (for example 15 minutes after dev) |
| Deployment branches/tags | Only `main` (or release tags) can deploy to `prod` |
| Environment variables/secrets | Different `AZURE_CLIENT_ID`, resource names per environment |
| Prevent self-review | The person who triggered the run cannot approve it (check availability for your plan) |

The federated credential subject `repo:contoso/claims-platform:environment:prod` means **only jobs that run in the `prod` environment** can obtain the production token, so the approval gate is also a security boundary.

## 6. Deploying the SPA to Static Web Apps

```yaml
# .github/workflows/claims-portal.yml
name: Claims Portal
on:
  push:
    branches: [main]
    paths: ['portal/**']
  pull_request:
    paths: ['portal/**']

permissions:
  contents: read
  id-token: write
  pull-requests: write

jobs:
  build-deploy:
    runs-on: ubuntu-latest
    environment: prod
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm, cache-dependency-path: portal/package-lock.json }
      - run: npm ci && npm run build -- --configuration production
        working-directory: portal

      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}

      # Fetch the deployment token at run time instead of storing it in GitHub
      - name: Get SWA token
        id: swa
        run: |
          token=$(az staticwebapp secrets list -n swa-claims-portal --query properties.apiKey -o tsv)
          echo "::add-mask::$token"
          echo "token=$token" >> "$GITHUB_OUTPUT"

      - uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ steps.swa.outputs.token }}
          action: upload
          app_location: portal/dist/claims-portal/browser   # prebuilt output (Angular 17+ layout)
          skip_app_build: true
          output_location: ''
```

Static Web Apps creates **preview environments** for pull requests automatically when the workflow runs on `pull_request` (close the PR to delete them). See "Azure Static Web Apps".

## 7. Azure DevOps Pipelines Equivalent (Briefly)

Azure DevOps uses **service connections** to reach Azure. Create an "Azure Resource Manager" service connection with **workload identity federation** (the recommended option; it replaces client secrets the same way OIDC does in GitHub).

```yaml
# azure-pipelines.yml
trigger:
  branches: { include: [ main ] }
pr:
  branches: { include: [ main ] }

variables:
  dotnetVersion: '10.0.x'
  azureServiceConnection: 'sc-claims-prod-wif'     # workload identity federation

stages:
- stage: Build
  jobs:
  - job: build
    pool: { vmImage: ubuntu-latest }
    steps:
    - task: UseDotNet@2
      inputs: { version: $(dotnetVersion) }
    - script: dotnet restore && dotnet build -c Release --no-restore
    - script: dotnet test -c Release --no-build --logger trx
    - task: PublishTestResults@2
      inputs: { testResultsFormat: VSTest, testResultsFiles: '**/*.trx' }
    - script: dotnet publish src/ClaimsApi -c Release -o $(Build.ArtifactStagingDirectory)/api
    - publish: $(Build.ArtifactStagingDirectory)/api
      artifact: api

- stage: DeployProd
  dependsOn: Build
  condition: and(succeeded(), eq(variables['Build.SourceBranch'], 'refs/heads/main'))
  jobs:
  - deployment: deploy
    environment: claims-prod              # approvals and checks configured on the environment
    pool: { vmImage: ubuntu-latest }
    strategy:
      runOnce:
        deploy:
          steps:
          - task: AzureCLI@2
            displayName: Bicep deploy
            inputs:
              azureSubscription: $(azureServiceConnection)
              scriptType: bash
              scriptLocation: inlineScript
              inlineScript: |
                az deployment group create -g rg-claims-prod \
                  --template-file $(Pipeline.Workspace)/s/infra/main.bicep \
                  --parameters $(Pipeline.Workspace)/s/infra/main.prod.bicepparam
          - task: AzureWebApp@1
            inputs:
              azureSubscription: $(azureServiceConnection)
              appType: webAppLinux
              appName: app-claims-api-prod
              deployToSlotOrASE: true
              resourceGroupName: rg-claims-prod
              slotName: staging
              package: $(Pipeline.Workspace)/api
          - task: AzureAppServiceManage@0
            inputs:
              azureSubscription: $(azureServiceConnection)
              action: Swap Slots
              webAppName: app-claims-api-prod
              resourceGroupName: rg-claims-prod
              sourceSlot: staging
```

A deployment job does not check out source by default; add `- checkout: self` if it needs the Bicep files, or publish `infra/` as an artifact.

| GitHub Actions | Azure DevOps |
| --- | --- |
| Workflow, job, step | Pipeline, stage, job, step/task |
| `azure/login` with OIDC | Service connection with workload identity federation |
| Environment with required reviewers | Environment with approvals and checks |
| Reusable workflow (`workflow_call`) | Templates (`template: deploy.yml`) |
| Artifacts (`upload-artifact`) | Pipeline artifacts (`publish`) |
| Repository/environment variables | Variable groups (can link to Key Vault) |

## 8. Rollback Strategies

| Strategy | How | Speed | Caveat |
| --- | --- | --- | --- |
| **Swap back** (App Service) | Swap production and staging again; the previous version is still in staging | Seconds | Only until the next deploy overwrites staging |
| **Shift traffic** (Container Apps) | Set traffic back to the previous revision | Seconds | Keep old revisions active (multiple-revision mode) |
| **Redeploy previous artifact** | Re-run the deploy workflow for an older run or tag | Minutes | Requires immutable, retained artifacts |
| **Feature flag off** | Turn off `AutoApproveSmallClaims` in App Configuration | Seconds | Only for code behind a flag (see "Configuration: App Configuration & Feature Flags") |
| **Roll forward** | Fix and deploy quickly | Minutes | Needs a fast, trusted pipeline |
| **Database** | Expand/contract means old code still works; avoid down-migrations in production | n/a | Destructive migrations cannot be undone by code rollback; restore with PITR as last resort |

Rehearse rollback. A rollback you have never practised is a theory.

## 9. Secrets and Least Privilege in Pipelines

- No client secrets: OIDC / workload identity federation everywhere.
- One deploy identity per environment, scoped to that environment's resource group.
- Pull-request jobs use a **Reader** identity (what-if only). Workflows triggered from forks do not get secrets or `id-token` by default; keep it that way.
- The deploy identity creates role assignments only if needed, with constrained delegation (Role Based Access Control Administrator with conditions) rather than Owner.
- Set `permissions:` at the top of each workflow; default to `contents: read`.
- Pin third-party actions to commit SHAs; enable Dependabot for actions.
- Mask any value fetched at run time (`::add-mask::`); never `echo` tokens.
- Protect `main` with required reviews and status checks so nobody bypasses the pipeline.

For supply-chain security, artifact signing, SBOMs and pipeline threat models, see the Security page "DevSecOps & CI/CD Security".

## 10. Common Mistakes

| Mistake | Fix |
| --- | --- |
| Storing `AZURE_CREDENTIALS` with a client secret | Federated credentials with `azure/login` and `id-token: write` |
| Missing `id-token: write` | Login fails with an OIDC token error |
| Subject mismatch (branch vs environment) | Match the job's context exactly: `environment:prod` when the job uses `environment: prod` |
| Rebuilding per environment | Build once, promote the artifact |
| App runtime identity applies migrations | Separate deploy identity with DDL rights |
| Non-backward-compatible migration before swap | Expand/contract |
| Swapping without a smoke test | Health and version checks on the staging slot first |
| One Owner identity for all environments | Per-environment, least-privilege identities |

## 11. Practice

1. **OIDC login.** Create `id-claims-deploy-dev` with a federated credential for `environment:dev`, and a workflow that runs `az group show -n rg-claims-dev`. Break the subject on purpose and read the error.
2. **Build once.** Write a build job that publishes the API, a migration bundle and compiled Bicep as one artifact; download it in a deploy job.
3. **what-if on PR.** Add a job that runs `az deployment group what-if` on pull requests with a Reader identity and comments the output.
   *Hint:* Reader is enough for what-if in most cases; some resource providers need more. Test it.
4. **Slot deployment.** Deploy to the `staging` slot, smoke test `/health/ready`, swap, then practise rolling back by swapping again.
5. **Azure DevOps.** Recreate the build stage in Azure DevOps with a workload identity federation service connection and an environment approval.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Stages: build, test, scan, package, deploy; build once and promote the same artifact.
- OIDC workload identity federation removes stored Azure secrets; the federated credential trusts a specific issuer, subject and audience.
- GitHub environments add required reviewers, branch rules and per-environment identities; the subject ties the Azure token to the environment.
- Pull requests: build, test, scan and Bicep `what-if`; main: deploy infra, migrate, deploy to slot, smoke test, swap.
- Run migrations with a separate deploy identity using an idempotent script or bundle; keep them backward compatible.
- Static Web Apps deploys with a deployment token that can be fetched at run time after OIDC login.
- Azure DevOps uses service connections with workload identity federation and environments with approvals.
- Rollback options: swap back, traffic shift, redeploy artifact, feature flag off, roll forward.

**Cheat sheet**

```bash
az identity federated-credential create --name gh-env-prod --identity-name id-claims-deploy-prod -g rg-claims-prod \
  --issuer https://token.actions.githubusercontent.com \
  --subject repo:contoso/claims-platform:environment:prod --audiences api://AzureADTokenExchange
az deployment group what-if -g rg-claims-dev --template-file infra/main.bicep --parameters infra/main.dev.bicepparam
dotnet ef migrations bundle --project src/ClaimsApi -r linux-x64 --self-contained -o efbundle --force
dotnet ef migrations script --idempotent -o migrate.sql
az webapp deployment slot swap -g rg-claims-prod -n app-claims-api-prod --slot staging --target-slot production
az containerapp ingress traffic set -n ca-claims-api -g rg-claims-prod --revision-weight ca-claims-api--r42=100
az staticwebapp secrets list -n swa-claims-portal --query properties.apiKey -o tsv
```

```yaml
permissions: { contents: read, id-token: write }
- uses: azure/login@v2
  with:
    client-id: ${{ vars.AZURE_CLIENT_ID }}
    tenant-id: ${{ vars.AZURE_TENANT_ID }}
    subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
```

**Checklist**

- [ ] No Azure client secrets in GitHub or Azure DevOps; federated credentials only
- [ ] Separate deploy identities per environment with least privilege
- [ ] PRs run build, tests, vulnerability scan and Bicep what-if
- [ ] One artifact built per commit and promoted through environments
- [ ] Production environment requires reviewers and only deploys from `main`
- [ ] Migrations run by the deploy identity, idempotent and backward compatible
- [ ] Staging slot or zero-traffic revision, smoke test, then swap/shift
- [ ] Rollback procedure documented and rehearsed
- [ ] Actions pinned and updated by Dependabot; workflow `permissions` set explicitly

**Interview questions (short answers)**

1. **What is CI vs CD?** CI builds and tests every change automatically; CD automatically deploys validated builds to environments, often with approvals for production.
2. **Why "build once, deploy many"?** So the artifact tested in lower environments is exactly what reaches production.
3. **What is workload identity federation?** Trusting an external OIDC token (GitHub, Azure DevOps) in Entra ID so a pipeline gets short-lived Azure tokens without stored secrets.
4. **What does the federated credential subject contain?** The repository plus the context, such as `ref:refs/heads/main`, `environment:prod` or `pull_request`.
5. **Why is `id-token: write` needed?** It allows the job to request a GitHub OIDC token for the exchange.
6. **How do GitHub environments improve security?** Required reviewers and branch rules gate the job, and per-environment credentials mean only approved jobs can get production tokens.
7. **How do you review infrastructure changes?** Run Bicep `what-if` in the pull request and post the output for reviewers.
8. **How should EF Core migrations run in CI/CD?** As an idempotent script or migration bundle, by a separate deploy identity, before the app deploy, and backward compatible.
9. **Why deploy to a staging slot?** To warm up and smoke test the new version, then swap with no downtime and swap back to roll back.
10. **How does Container Apps do blue/green?** Deploy a new revision with zero traffic in multiple-revision mode, test its URL, then shift traffic weights.
11. **How do you deploy a SPA to Static Web Apps without storing its token?** Log in with OIDC and fetch the deployment token with `az staticwebapp secrets list` at run time.
12. **What is an Azure DevOps service connection?** A stored, scoped connection to Azure used by tasks; use workload identity federation instead of secrets.
13. **What permissions should a PR workflow have?** Read-only: `contents: read`, a Reader identity for what-if, no production access.
14. **How do you roll back a bad release?** Swap back or shift traffic, turn off the feature flag, or redeploy the previous artifact; avoid database down-migrations.
15. **Why separate deploy and runtime identities?** The runtime app should not have DDL or infrastructure rights; separating them limits blast radius.
