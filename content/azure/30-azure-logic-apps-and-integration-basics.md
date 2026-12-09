# Azure Logic Apps & Integration Basics

What Azure Logic Apps is, how workflows are built from triggers, actions and connectors, and how a .NET team can use it for the Claims platform: a workflow that emails the claims team when a high-value claim is submitted, expressions and conditions, error handling, managed identity, monitoring, cost, and how Logic Apps compares with Functions and Power Automate.

Logic Apps plans, connector names and pricing change over time; check current Microsoft Learn docs and the pricing calculator.

## 1. What Logic Apps Is and When to Use It

**Azure Logic Apps** is a low-code workflow (integration) service. You design a workflow visually (or as JSON), starting with a **trigger** and followed by **actions**. Hundreds of prebuilt **connectors** talk to Office 365, Teams, SharePoint, SQL, Service Bus, Salesforce, SAP, SFTP and many more, handling auth, paging and retries for you.

Good fits for the Claims platform:

- Email the claims team when a high-value claim is submitted.
- Post a Teams message when a claim has been pending for more than 7 days.
- Copy approved claim documents to a SharePoint library for the finance team.
- Pick up a nightly CSV of claims from a hospital's SFTP server and push rows to Service Bus.
- Exchange EDI/X12 or EDIFACT messages with hospitals and TPAs (B2B).

Poor fits: core business logic (claim validation, premium calculation), very high-throughput or latency-sensitive processing, and anything that needs complex code and unit tests. Those belong in the Claims API or Azure Functions.

## 2. Consumption vs Standard

| | Consumption | Standard |
| --- | --- | --- |
| Hosting | Multi-tenant, serverless | Single-tenant, runs on the Logic Apps runtime (built on the Functions runtime) on a Workflow Standard plan or App Service Environment; can also run in containers/hybrid (check docs) |
| Workflows per resource | One workflow per logic app resource | Many workflows per logic app resource |
| Billing (hedged) | Pay per action/connector execution | Pay for the hosting plan (vCPU/memory) plus some connector usage |
| Connectors | Managed (shared) connectors | **Built-in** connectors running in-process (Service Bus, SQL, Blob, HTTP and others: faster, VNet-friendly) plus managed connectors |
| Networking | Limited; public endpoints | VNet integration and private endpoints |
| Stateful / stateless | Stateful | Both; stateless workflows are faster with less run history |
| Local development | Portal designer mainly | VS Code extension, local run and debug, source control as files |
| Best for | Low-volume, simple automations, getting started | Production integration, private networking, many workflows, DevOps |

For a production Claims platform that uses private endpoints, **Standard** is usually the right choice. For a quick notification workflow in dev, **Consumption** is cheapest.

## 3. Triggers, Actions and Connectors

**Triggers** start a run:

| Trigger type | Example |
| --- | --- |
| Polling | "When messages are available in a topic subscription" (Service Bus), "When a row is created" (SQL), checks every N seconds/minutes |
| Push / webhook | "When an HTTP request is received" (gives you a URL), Event Grid events |
| Recurrence | Every day at 09:00 IST |

**Actions** are the steps: call a connector, parse JSON, condition, switch, for each, until, scope, compose, set variable, HTTP call, call an Azure Function, terminate.

**Connectors used with the Claims platform**

| Connector | Typical action |
| --- | --- |
| Office 365 Outlook | Send an email (V2) from a shared mailbox |
| Microsoft Teams | Post a message or adaptive card to a channel |
| SharePoint | Create a file in a document library |
| SQL Server | Execute a query, get rows (against `TechNotesDb`) |
| Service Bus | Receive from queue/subscription, send message, complete/abandon |
| Azure Blob Storage | Read or create blobs in `claim-documents` |
| HTTP | Call the Claims API (`GET /claims/{id}`) with managed identity auth |
| Azure Functions | Call a function in `func-claims-dev` for custom code |

A **connection** stores how a connector authenticates (an OAuth sign-in for Office 365, managed identity for Azure services). Office 365 connections use a real mailbox account: use a dedicated shared or service mailbox, not a developer's personal account.

## 4. Example: Email the Claims Team for High-Value Claims

**Requirement.** When a claim over 1,00,000 (100000) is submitted, email `claims-team@contoso.example` with the claim ID, patient, hospital and amount. Claim 1002 (Ravi Kumar, Lifeline, 120000) should trigger it; claim 1007 (Kavya Nair, City Care, 15000) should not.

**Design.** The Claims API already publishes a `ClaimSubmitted` message to the Service Bus topic `claims` on `sb-claims-dev`. Add a subscription `high-value-alerts` with a **SQL filter** so only high-value claims reach the Logic App. Filtering in Service Bus is cheaper than running the workflow for every claim and returning early.

```mermaid
graph LR
  API["Claims API"] -->|ClaimSubmitted| T["Topic: claims"]
  T --> S1["Subscription: claim-processing"]
  T --> S2["Subscription: high-value-alerts (Amount > 100000)"]
  S2 --> LA["Logic App: la-claims-highvalue-dev"]
  LA --> M["Email claims team"]
  LA --> TM["Teams message"]
```

**Publishing with an application property** (filters work on properties, not the JSON body):

```csharp
var message = new ServiceBusMessage(JsonSerializer.SerializeToUtf8Bytes(new
{
    claim.ClaimId, claim.PatientName, claim.HospitalName, claim.Amount, claim.SubmittedAt
}))
{
    Subject = "ClaimSubmitted",
    ContentType = "application/json",
    MessageId = $"claim-{claim.ClaimId}-submitted"
};
message.ApplicationProperties["Amount"] = claim.Amount;   // used by the subscription filter
await sender.SendMessageAsync(message, ct);
```

**Create the subscription and rule**

```bash
az servicebus topic subscription create -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims -n high-value-alerts

az servicebus topic subscription rule create -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims --subscription-name high-value-alerts \
  -n amount-over-1lakh --filter-sql-expression "Amount > 100000"

# Remove the default match-all rule so only the filter applies
az servicebus topic subscription rule delete -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims --subscription-name high-value-alerts -n '$Default'
```

**The workflow** (Standard, built-in Service Bus trigger). The designer generates this JSON in `workflow.json`; it is shown trimmed so you can read the structure. Exact trigger/action schema differs between built-in and managed connectors; build it in the designer and inspect the code view.

```json
{
  "definition": {
    "$schema": "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
    "triggers": {
      "When_messages_are_available_in_a_topic_subscription": {
        "type": "ServiceProvider",
        "inputs": {
          "parameters": { "topicName": "claims", "subscriptionName": "high-value-alerts", "isSessionsEnabled": false },
          "serviceProviderConfiguration": {
            "connectionName": "serviceBus", "operationId": "receiveTopicMessages", "serviceProviderId": "/serviceProviders/serviceBus"
          }
        },
        "splitOn": "@triggerOutputs()?['body']"
      }
    },
    "actions": {
      "Try": {
        "type": "Scope",
        "actions": {
          "Parse_claim": {
            "type": "ParseJson",
            "inputs": {
              "content": "@triggerBody()?['contentData']",
              "schema": {
                "type": "object",
                "properties": {
                  "claimId": { "type": "integer" }, "patientName": { "type": "string" },
                  "hospitalName": { "type": "string" }, "amount": { "type": "number" },
                  "submittedAt": { "type": "string" }
                }
              }
            }
          },
          "Is_high_value": {
            "type": "If",
            "runAfter": { "Parse_claim": ["Succeeded"] },
            "expression": { "and": [ { "greater": [ "@body('Parse_claim')?['amount']", 100000 ] } ] },
            "actions": {
              "Send_email": {
                "type": "ApiConnection",
                "inputs": {
                  "host": { "connection": { "referenceName": "office365" } },
                  "method": "post",
                  "path": "/v2/Mail",
                  "body": {
                    "To": "claims-team@contoso.example",
                    "Subject": "High-value claim @{body('Parse_claim')?['claimId']} submitted",
                    "Body": "<p>Claim <b>@{body('Parse_claim')?['claimId']}</b> for @{body('Parse_claim')?['patientName']} at @{body('Parse_claim')?['hospitalName']}.</p><p>Amount: @{formatNumber(body('Parse_claim')?['amount'], 'N0', 'en-IN')}</p>",
                    "Importance": "High"
                  }
                }
              }
            },
            "else": { "actions": {} }
          }
        }
      },
      "Catch": {
        "type": "Scope",
        "runAfter": { "Try": ["Failed", "TimedOut"] },
        "actions": {
          "Post_failure_to_Teams": {
            "type": "ApiConnection",
            "inputs": {
              "host": { "connection": { "referenceName": "teams" } },
              "method": "post",
              "path": "/beta/teams/conversation/message/poster/Flow bot/location/Channel",
              "body": {
                "recipient": { "groupId": "<team-id>", "channelId": "<channel-id>" },
                "messageBody": "High-value alert workflow failed: @{workflow().run.name}"
              }
            }
          }
        }
      }
    },
    "outputs": {}
  },
  "kind": "Stateful"
}
```

Notes:

- The condition repeats the `> 100000` check. It is cheap defence in case someone changes the subscription rule.
- Depending on the connector, the message body may arrive base64-encoded (`ContentData`); then use `@base64ToString(triggerBody()?['ContentData'])` or `@json(base64ToString(...))` before parsing.
- `splitOn` (debatching) starts one run per message so one failure does not affect others.
- With **peek-lock** triggers, add explicit "Complete message" / "Dead-letter message" actions; with auto-complete triggers, a failed run does not return the message to the queue. Choose deliberately.
- The Teams `path` shown is illustrative; the designer generates the real one.

## 5. Expressions and Conditions

Logic Apps uses the **Workflow Definition Language**. Expressions start with `@` and can be embedded in strings with `@{...}`.

| Expression | Meaning |
| --- | --- |
| `@triggerBody()` | The trigger's output body |
| `@body('Parse_claim')?['amount']` | Output of a previous action; `?` is null-safe |
| `@outputs('Get_claim')?['statusCode']` | Full outputs including headers and status |
| `@items('For_each')` | Current item inside a loop |
| `@variables('total')` | Workflow variable |
| `@parameters('alertThreshold')` | Workflow parameter (set per environment) |
| `@greater(a, b)`, `@equals(a, b)`, `@and(...)`, `@or(...)`, `@not(...)` | Logic |
| `@concat('claim-', string(...))` | String building |
| `@formatDateTime(utcNow(), 'yyyy-MM-dd')`, `@convertFromUtc(utcNow(), 'India Standard Time')` | Dates |
| `@coalesce(x, 'n/a')` | First non-null |
| `@json(...)`, `@base64ToString(...)` | Conversions |

Put environment-specific values (threshold, email address) in **parameters** rather than hard-coding them, so the same workflow deploys to dev and prod. In Standard, parameters can reference app settings: `@appsetting('AlertEmail')`.

**Control actions**: `If` (condition), `Switch` (by claim status), `For each` (runs in parallel by default; set concurrency to 1 when order matters), `Until` (poll with a limit), `Terminate` (end the run as Failed/Cancelled/Succeeded with a message).

## 6. Error Handling

**Retry policies.** Each action that calls a service has a retry policy (default: a few exponential retries; check docs for exact values). Override per action: `"retryPolicy": { "type": "exponential", "count": 4, "interval": "PT10S" }`, or `none` for non-idempotent calls.

**Run after.** By default an action runs only if the previous one **Succeeded**. Configure `runAfter` with `Failed`, `Skipped`, `TimedOut` to build handlers.

**Scopes for try/catch/finally.** Group actions in a `Try` scope; a `Catch` scope runs after `Try` has `Failed` or `TimedOut`; a `Finally` scope runs after both regardless. Inside `Catch`, `@result('Try')` returns the status and errors of each action in the scope, which you can filter to find the failing step:

```text
@first(filter(result('Try'), item => item['status'] == 'Failed'))   // pseudo; use a Filter array action in practice
```

In the designer: add a **Filter array** on `@result('Try')` where `status` equals `Failed`, then include its output in the alert.

**Timeouts.** Actions and runs have limits (run duration differs between Consumption and Standard; check docs). For long waits use asynchronous patterns (HTTP 202 polling, webhooks).

**Idempotency.** Service Bus may deliver a message more than once. Sending a duplicate email is usually acceptable for alerts; for actions with side effects (creating SharePoint files, calling payment APIs) check whether the work was done already, using the `MessageId`.

## 7. Managed Identity in Connectors

Logic Apps (both plans) can have a system- or user-assigned **managed identity**. Use it for Azure connectors instead of connection strings:

- **Service Bus** connection: authentication type "Managed identity" with the namespace `sb-claims-dev.servicebus.windows.net`; grant `Azure Service Bus Data Receiver` on the `high-value-alerts` subscription (or topic).
- **Blob Storage**: `Storage Blob Data Reader` on `claim-documents`.
- **SQL**: Entra auth with a contained user `CREATE USER [la-claims-highvalue-dev] FROM EXTERNAL PROVIDER`.
- **HTTP action to the Claims API**: authentication "Managed identity" with audience set to the API's app ID URI (`api://claims-api`), and the API accepting that app role.
- **Key Vault**: read secrets (third-party API keys) with `Key Vault Secrets User`.

```bash
az logic workflow identity assign -g rg-claims-dev -n la-claims-highvalue-dev --system-assigned   # Consumption (CLI extension)
az webapp identity assign -g rg-claims-dev -n la-claims-std-dev                                    # Standard logic app (app-service based)

az role assignment create --assignee-object-id <logic-app-principal-id> \
  --assignee-principal-type ServicePrincipal --role "Azure Service Bus Data Receiver" \
  --scope "$(az servicebus namespace show -g rg-claims-dev -n sb-claims-dev --query id -o tsv)/topics/claims/subscriptions/high-value-alerts"
```

Office 365, Teams and SharePoint connectors use delegated OAuth connections (a user or service account), not managed identity. Protect those accounts with MFA/Conditional Access policies suitable for service accounts and document who owns them.

## 8. Logic Apps vs Functions vs Power Automate

| | Logic Apps | Azure Functions | Power Automate |
| --- | --- | --- | --- |
| Style | Low-code designer + JSON | Code (C#) | Low-code, citizen developer |
| Owner | Developers / integration team | Developers | Business users |
| Connectors | Hundreds, enterprise + B2B | Triggers/bindings for Azure services; anything else via SDKs | Same connector family as Logic Apps, licensed per user/flow |
| Testing | Run history, limited unit testing (Standard has test support; check docs) | Full unit/integration testing | Manual |
| DevOps | ARM/Bicep, Standard as files in git | Full CI/CD | Solutions, environments |
| Best for | Orchestrating SaaS systems, B2B/EDI, notifications | Custom logic, high throughput, complex processing | Personal or team productivity flows |
| Claims example | Email/Teams alert on high-value claim | Generate a PDF letter on `ClaimApproved` | Manager's own approval reminder flow |

They combine well: a Logic App orchestrates and calls a Function for the piece that needs real code. **Durable Functions** is the code-first alternative for long-running orchestrations.

## 9. Integration Account and B2B (Pointer)

Hospitals and TPAs may exchange claims using healthcare EDI standards (for example X12 837 claims and 835 remittances in the US; other countries use other formats). Logic Apps supports B2B scenarios with:

- **Integration account** (Consumption) or built-in B2B features in Standard: stores trading partners, agreements, schemas (XSD), maps (XSLT/Liquid) and certificates.
- **AS2, X12, EDIFACT** connectors to encode/decode and acknowledge messages.
- **XML validation and transforms**, flat-file decode, Liquid templates for JSON transforms.

A typical flow: a hospital sends an EDI file over AS2 or SFTP → decode → transform to the Claims API JSON → post to Service Bus → the Claims API processes it. Integration accounts have their own tiered pricing. If you need full-scale B2B, look at **Azure Integration Services** guidance (Logic Apps + Service Bus + API Management + Event Grid together).

## 10. Monitoring Runs

- **Run history** in the portal shows each run, each action's inputs/outputs and timing. Resubmit a failed run after fixing the cause.
- Mark sensitive inputs/outputs as **secure** (`"runtimeConfiguration": { "secureData": { "properties": ["inputs", "outputs"] } }`) so PHI and tokens do not appear in run history.
- Add **tracked properties** (for example claim ID) to make runs searchable.
- Send **diagnostic settings** to `log-claims-dev`; Standard workflows also emit to Application Insights.
- Alert on failed runs with an Azure Monitor alert (metric "Runs Failed" > 0 over 5 minutes) to the on-call action group.

```kusto
// Failed Logic App runs (Consumption diagnostic logs; table and column names vary by plan, check your workspace)
AzureDiagnostics
| where ResourceProvider == "MICROSOFT.LOGIC" and status_s == "Failed"
| project TimeGenerated, resource_workflowName_s, resource_runId_s, error_code_s
| order by TimeGenerated desc
```

## 11. Cost

- **Consumption**: billed per trigger and action execution, with standard and enterprise connector rates and a small free allowance (amounts hedged). **Polling triggers bill every poll**, even when there is nothing to do: a trigger checking every 10 seconds runs thousands of times a day. Increase the interval for non-urgent workflows.
- **Standard**: billed for the Workflow Standard plan (vCPU/memory, always running) plus managed connector calls. Cheaper per execution at volume, but you pay for the plan even when idle.
- Integration accounts are billed by tier per hour.
- Reduce cost: filter in Service Bus (as in section 4) instead of in the workflow, avoid loops over large arrays (batch instead), use built-in connectors in Standard, stop or disable dev workflows when not needed.

Use the pricing calculator; for a few hundred high-value alerts a month, Consumption costs very little.

## 12. When Low-Code Helps a .NET Team

Use a Logic App when:

- The work is mostly **gluing SaaS systems** together (email, Teams, SharePoint, Dynamics, Salesforce) and a connector already exists.
- **Business users or support staff** need to see the flow and change simple things (recipient, threshold).
- You need **B2B/EDI** protocols that would take weeks to code.
- You want built-in **retry, run history and resubmit** without writing it.

Stay in C# when:

- The logic is core to the domain and needs unit tests and code review.
- Throughput or latency matters.
- The flow would need many expressions and nested conditions; a "designer full of code" is harder to maintain than code.

Treat Logic Apps like code anyway: Standard workflows in git, deployed with Bicep and CI/CD, parameters per environment, peer review of changes.

## 13. Practice

1. **High-value alert.** Build the workflow in section 4 on a Consumption Logic App. Submit claims 1002 (120000) and 1007 (15000) through the Claims API and confirm only 1002 triggers an email.
   *Hint:* check the subscription's message count after each submit with `az servicebus topic subscription show --query countDetails`.
2. **Teams digest.** Create a Recurrence workflow that runs every weekday at 09:00 IST, queries `TechNotesDb` for claims pending more than 7 days, and posts a list to a Teams channel.
   *Hint:* SQL connector "Execute a query", then a "Create HTML table" action.
3. **Try/catch.** Break the email action (invalid address or removed connection), confirm the `Catch` scope posts the failure with the failing action name from `result('Try')`.
4. **Managed identity.** Switch the Service Bus connection from a connection string to managed identity and disable local auth on `sb-claims-dev`.
5. **Decide.** For each of these, choose Logic Apps, Functions or Power Automate and justify: (a) resize uploaded images, (b) receive EDI 837 files from a hospital, (c) a manager's personal reminder to review claims on Fridays.
   *Model answer:* (a) Functions, (b) Logic Apps with B2B, (c) Power Automate.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Logic Apps = trigger + actions + connectors; low-code integration with run history and retries built in.
- Consumption is serverless and per-execution; Standard is single-tenant, supports many workflows, VNet and local development.
- Filter with Service Bus subscription rules so workflows run only for relevant messages.
- Use expressions (`@body()`, `@triggerBody()`, `@parameters()`) and parameters per environment.
- Error handling: retry policies, `runAfter`, Try/Catch scopes and `result()`.
- Use managed identity for Azure connectors; Office 365/Teams use delegated service accounts.
- Polling triggers cost money even when idle on Consumption.
- Keep domain logic in C#; use Logic Apps for glue, notifications and B2B.

**Cheat sheet**

```bash
# Service Bus filter so the Logic App only sees high-value claims
az servicebus topic subscription create -g rg-claims-dev --namespace-name sb-claims-dev --topic-name claims -n high-value-alerts
az servicebus topic subscription rule create -g rg-claims-dev --namespace-name sb-claims-dev --topic-name claims --subscription-name high-value-alerts -n amount-over-1lakh --filter-sql-expression "Amount > 100000"
az servicebus topic subscription rule delete -g rg-claims-dev --namespace-name sb-claims-dev --topic-name claims --subscription-name high-value-alerts -n '$Default'

# Logic Apps (Consumption needs the 'logic' CLI extension)
az logic workflow list -g rg-claims-dev -o table
az logic workflow show -g rg-claims-dev -n la-claims-highvalue-dev
```

```text
Expressions
@triggerBody()?['contentData']                 trigger payload
@body('Parse_claim')?['amount']                action output (null-safe)
@greater(body('Parse_claim')?['amount'], 100000)
@{formatNumber(body('Parse_claim')?['amount'], 'N0', 'en-IN')}
@convertFromUtc(utcNow(), 'India Standard Time')
@result('Try')                                 statuses of actions in a scope
runAfter: { "Try": ["Failed", "TimedOut"] }    catch pattern
```

**Checklist**

- [ ] Explain triggers, actions and connectors
- [ ] Choose between Consumption and Standard with reasons
- [ ] Build a Service Bus-triggered workflow with a condition and email
- [ ] Use a subscription SQL filter to reduce runs
- [ ] Implement Try/Catch with scopes and `runAfter`
- [ ] Use managed identity for Service Bus, Storage and HTTP actions
- [ ] Secure inputs/outputs that contain PHI in run history
- [ ] Compare Logic Apps, Functions and Power Automate
- [ ] Estimate cost, including polling trigger executions

**Interview questions (short answers)**

1. **What is Azure Logic Apps?** A low-code workflow service that runs triggers and actions using prebuilt connectors to integrate apps and services.
2. **Consumption vs Standard?** Consumption: multi-tenant, one workflow per resource, pay per execution. Standard: single-tenant runtime, many workflows, VNet support, local dev, pay for the plan.
3. **What is a connector?** A prebuilt wrapper around an API (Office 365, SQL, Service Bus) providing triggers and actions and handling auth.
4. **Built-in vs managed connectors?** Built-in run inside the Logic Apps runtime (faster, VNet-friendly, Standard); managed run in shared Microsoft infrastructure.
5. **What is a polling trigger?** A trigger that checks a source on a schedule; on Consumption each check is billed.
6. **How do you implement try/catch?** Put actions in a Scope, add a second Scope with `runAfter` Failed/TimedOut, and inspect `result()`.
7. **How do you avoid running a workflow for every claim?** Use a Service Bus subscription SQL filter on an application property.
8. **How does a Logic App authenticate to Azure services?** With a system- or user-assigned managed identity and RBAC roles.
9. **Logic Apps vs Azure Functions?** Logic Apps for low-code orchestration and SaaS integration; Functions for custom code, high throughput and testable logic.
10. **Logic Apps vs Power Automate?** Same designer family; Logic Apps is an Azure resource for developers/IT with DevOps; Power Automate is for business users under Microsoft 365/Power Platform licensing.
11. **What is an integration account?** A store for B2B artefacts (partners, agreements, schemas, maps, certificates) used for EDI/AS2/X12/EDIFACT scenarios.
12. **How do you hide PHI from run history?** Enable secure inputs/outputs on the relevant triggers and actions.
13. **What is `splitOn`?** Debatching: one run per item in a trigger's array output.
14. **How do you make a workflow reusable across environments?** Workflow parameters and app settings, deployed with Bicep/ARM per environment.
