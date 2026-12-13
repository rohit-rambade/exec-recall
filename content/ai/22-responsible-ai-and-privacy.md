# Responsible AI & Privacy

Building AI that works is not enough; it must also be fair, safe, private, understandable and accountable, especially when it touches people's health and money. This page turns those ideas into concrete engineering practices for the Claims Assistant: keeping humans in charge of decisions, minimising and masking personal data, choosing providers and regions carefully, testing for bias, and writing a team AI usage policy.

**What you'll learn**

- The six responsible AI principles (Microsoft's framing) and what each means for developers
- Why claim decisions must stay with humans, and how regulations such as India's DPDP Act 2023 and HIPAA shape design
- PII/PHI minimisation and masking before sending data to a model (C# redaction example)
- Provider data-processing terms, data residency, retention and logging rules
- Bias testing, transparency labels, explainability via citations and human oversight design
- A team AI usage policy template and a release checklist

**Prerequisites:** Retrieval-Augmented Generation (RAG), Function Calling (Tools), AI Safety & Security. From the Security section, "Protecting Sensitive Data (PII & PHI)" is a useful companion.

> This page explains engineering practices, not legal advice. Laws and provider terms change; confirm requirements with your legal, privacy and compliance teams.

## 1. What "Responsible AI" Means

**Responsible AI** is the practice of designing, building and running AI systems so that they benefit people and avoid harm. For a developer it is not philosophy: it is a set of requirements as concrete as "must handle 100 requests per second".

Microsoft describes six principles (other organisations use similar lists):

| Principle | Plain English | Claims Assistant practice |
| --- | --- | --- |
| **Fairness** | Treat similar people similarly; no group systematically disadvantaged | Test outcomes across hospitals, regions, age groups, languages |
| **Reliability and safety** | Works as intended, fails safely, tested for edge cases | Evals, output validation, fallbacks when the model is unsure |
| **Privacy and security** | Protect personal data; resist attacks | Minimise and mask PHI, access control, injection defences |
| **Inclusiveness** | Usable by and beneficial to everyone | Plain language, multiple languages, accessible UI, works for low-quality scans |
| **Transparency** | People know when AI is involved and how it reached an output | "AI-generated draft" labels, citations, documentation of limits |
| **Accountability** | Humans are answerable for the system | Named owner, human decisions, audit logs, incident process |

Analogy: these are the building codes for AI. A house can stand without following the code, until the day it matters.

## 2. Why Claim Decisions Must Stay Human

Approving or rejecting a health insurance claim affects someone's access to care and their finances. Using AI to **make** that decision is an **automated decision** with legal and ethical consequences.

**Risks of automated decisions**

- **Hallucination:** a model can invent a policy exclusion that does not exist.
- **Hidden bias:** patterns in historical data (for example, more rejections for one hospital or region) can be repeated and amplified.
- **No explanation:** a rejected patient has a right to know why; "the model said so" is not an answer.
- **Manipulation:** indirect prompt injection in a bill could tilt a decision (see "AI Safety & Security").
- **Accountability gap:** when nobody decided, nobody is responsible.

**Regulations (examples, hedged)**

- **India's Digital Personal Data Protection Act, 2023 (DPDP Act):** governs processing of digital personal data in India: lawful purpose and consent (or other legitimate uses), purpose limitation, data minimisation, accuracy, storage limitation, security safeguards, and rights for data principals (access, correction, erasure, grievance redressal). Rules under the Act have been notified in stages; check current status.
- **HIPAA (United States):** applies to covered entities (health plans, providers, clearinghouses) and their business associates handling protected health information; requires safeguards and, typically, a **Business Associate Agreement (BAA)** with any vendor (including AI/cloud providers) that processes PHI.
- Others you may meet: GDPR in the EU (including rules on solely automated decisions with significant effects), the EU AI Act (insurance-related uses can be in higher-risk categories), and sector regulators such as IRDAI in India for insurance.

None of these are summarised completely here; the takeaway is architectural.

**The design rule:** AI **assists**, a human **decides**.

| AI may | AI must not |
| --- | --- |
| Extract bill fields for the officer to check | Approve, reject or partially settle a claim |
| Draft a review note with citations | Change `Claim.Status` |
| Flag inconsistencies and missing documents | Send decisions to patients or hospitals on its own |
| Answer policy questions with sources | Make final medical-necessity judgements |
| Prioritise a queue (with documented criteria, reviewed for bias) | Silently deprioritise groups of claims |

```csharp
// The AI writes to a separate suggestion record; only humans change claim status.
public class AiReviewDraft
{
    public int ClaimId { get; set; }
    public string DraftText { get; set; } = "";
    public string ModelId { get; set; } = "";
    public string PromptVersion { get; set; } = "";
    public DateTime CreatedUtc { get; set; }
    public string? ReviewedBy { get; set; }      // officer who read it
    public bool? OfficerAgreed { get; set; }     // feedback signal, not a decision
}

app.MapPost("/claims/{id:int}/decision", [Authorize(Roles = "ClaimsApprover")]
    async (int id, DecisionDto dto, ClaimsPrincipal user, ClaimsService svc, CancellationToken ct) =>
        await svc.RecordDecisionAsync(id, dto.Outcome, dto.Reason, decidedBy: user.Identity!.Name!, ct));
```

## 3. Data Minimisation and Masking

**Data minimisation** means collecting and sending only the personal data needed for the task. **Masking** (or **redaction**) replaces sensitive values with placeholders before data leaves your system.

**PII** (personally identifiable information): names, phone numbers, email, address, government IDs such as Aadhaar or PAN.
**PHI** (protected health information): health data linked to a person: diagnoses, procedures, bills, medications.

Ask for every AI feature: **does the model need this field to do its job?**

| Task | Needs | Does not need |
| --- | --- | --- |
| Policy Q&A | The question, policy chunks | Patient name, claim ID, phone |
| Bill extraction | Bill text (contains PII by nature) | Patient's other claims, contact details |
| Review note draft | Procedure, amounts, policy limits, dates | Name, phone, Aadhaar, address |
| Summarising officer notes | Note text | Free-text identifiers inside it (mask them) |

### 3.1 A simple redaction service (illustrative)

This shows the idea with regular expressions. Real systems should use a dedicated PII/PHI detection service (for example the Azure AI Language PII detection with its health/PHI support, or Microsoft Presidio) and combine it with known-value replacement from your database, because regexes miss things.

```csharp
using System.Text.RegularExpressions;

public sealed record RedactionResult(string Text, IReadOnlyDictionary<string, string> Map);

public static partial class Redactor
{
    // Illustrative patterns only; tune and test with your own data
    [GeneratedRegex(@"(?<!\d)(\+91[\s-]?)?[6-9]\d{9}(?!\d)")]
    private static partial Regex IndianMobile();

    [GeneratedRegex(@"(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")]
    private static partial Regex AadhaarLike();          // 12 digits, optionally grouped 4-4-4

    [GeneratedRegex(@"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")]
    private static partial Regex Email();

    public static RedactionResult Redact(string text, IEnumerable<string> knownNames)
    {
        var map = new Dictionary<string, string>();
        int n = 0;

        string Replace(string kind, string value)
        {
            var existing = map.FirstOrDefault(kv => kv.Value == value).Key;
            if (existing is not null) return existing;
            string token = $"[{kind}_{++n}]";
            map[token] = value;
            return token;
        }

        // 1. Known values from our own database (most reliable)
        foreach (var name in knownNames.Where(s => !string.IsNullOrWhiteSpace(s)).OrderByDescending(s => s.Length))
            text = Regex.Replace(text, Regex.Escape(name), _ => Replace("PERSON", name), RegexOptions.IgnoreCase);

        // 2. Patterns
        text = AadhaarLike().Replace(text, m => Replace("ID", m.Value));
        text = IndianMobile().Replace(text, m => Replace("PHONE", m.Value));
        text = Email().Replace(text, m => Replace("EMAIL", m.Value));

        return new RedactionResult(text, map);
    }

    // Put real values back into the model's answer, only for display to an authorised user
    public static string Restore(string text, IReadOnlyDictionary<string, string> map) =>
        map.Aggregate(text, (t, kv) => t.Replace(kv.Key, kv.Value));
}
```

```csharp
var note = "Ravi Kumar (ph 9876543210, Aadhaar 1234 5678 9012) admitted at Lifeline for knee replacement.";
var r = Redactor.Redact(note, knownNames: ["Ravi Kumar"]);
Console.WriteLine(r.Text);
```

```text
Expected output:
[PERSON_1] (ph [PHONE_3], Aadhaar [ID_2]) admitted at Lifeline for knee replacement.
```

(The phone pattern above requires 10 contiguous digits, so `98765 43210` written with a space would slip through unmasked. This is exactly why you test redaction with real-looking samples and prefer a proper PII service.)

**Using it in the pipeline**

```csharp
var redacted = Redactor.Redact(claimNotes, knownNames: [patient.FullName]);
var response = await chat.GetResponseAsync(
[
    new(ChatRole.System, "Summarise the claim notes for a claims officer. Keep placeholders like [PERSON_1] as is."),
    new(ChatRole.User, redacted.Text)
]);
string forOfficer = Redactor.Restore(response.Text, redacted.Map);   // only in the authorised UI
```

**Pitfalls**

- The map contains the real values: keep it in memory for the request; never log it.
- Diagnoses are PHI even without a name when combined with dates, hospital and amount; minimise those too where the task allows.
- Masking reduces risk; it does not replace a proper legal basis and provider agreement.
- Over-masking can hurt quality (the model cannot tell two people apart if both become `[PERSON]`; numbered tokens solve that).

## 4. Provider Data-Processing Terms

When you call a hosted model, your prompts and outputs are processed by the provider. Before sending personal data, read (with your compliance team):

- **Training use:** many providers state that data sent through their business/API offerings is not used to train their models by default (for example, OpenAI's API, Anthropic's commercial API, and Azure OpenAI in Microsoft Foundry state this at the time of writing). Consumer apps can have different terms. Check the current terms for your exact product and plan.
- **Retention:** how long prompts and outputs are stored (for example, for abuse monitoring), and whether **zero data retention** or modified abuse monitoring is available for eligible customers.
- **Stored features:** files, threads/conversations, vector stores, batch jobs and fine-tuning data are usually stored until you delete them, with their own rules.
- **Sub-processors and location:** where processing happens and who else is involved.
- **Agreements:** a data processing agreement (DPA), and for HIPAA a BAA, with eligible services listed.
- **Security certifications:** SOC 2, ISO 27001, and similar.

Record your findings in a short **vendor assessment** per provider and model, and re-check when you change provider, model family or deployment type.

## 5. Data Residency and Region Choice

**Data residency** means where data is stored and processed geographically. Some regulators, contracts or internal policies require that personal data stays in a given country or region.

- Choose a provider region close to your users and allowed by your policy (for example Azure regions in India for Indian claims data, if the models you need are available there; availability varies by model and changes over time).
- Check the **deployment type**: on Azure, "global" deployment types can route requests to other regions for capacity, while regional or "data zone" types keep processing within a region or zone (names at the time of writing; check the docs).
- Remember everything else: vector store, logs, traces, caches, backups and evaluation datasets all have locations too.
- For the strictest cases, consider a self-hosted or local model (see "Running Models Locally & Small Models") with the quality and operations trade-offs that brings.

| Option | Residency control | Quality | Ops effort |
| --- | --- | --- | --- |
| Global hosted deployment | Low | High | Low |
| Regional / data-zone hosted deployment | Medium–High | High (if model available in region) | Low |
| Self-hosted open model in your cloud region | High | Varies | High |
| On-device / on-prem small model | Highest | Lower for complex tasks | High |

## 6. Retention and Logging Rules

AI features create new copies of data: conversation history, memories, caches, traces, eval sets. Define **retention** (how long each is kept) up front.

| Data | Example retention | Notes |
| --- | --- | --- |
| Chat messages | 30 days after last activity | Hard delete; see "Memory & Conversation State" |
| AI review drafts | Same as the claim file | They are part of the decision record |
| Audit log (who, when, model, prompt version, claim ID) | Per audit policy (years) | No full prompt text |
| Full prompts/responses in logs | Off by default; sampled + redacted when enabled, 7–14 days | Opt-in sensitive-data flag (see "Observability for AI Apps") |
| Response cache | Hours to days | Keyed per user/tenant |
| Eval datasets | Indefinite | Synthetic or anonymised only |
| Provider-side storage | Per provider terms | Delete files/threads you created |

Also: honour erasure requests across all of these, and test that you can.

## 7. Bias Testing

**Bias** here means the system's outputs differ unfairly between groups. In claims, groups might be hospitals, regions, patient age bands, gender, or languages of the documents.

Even an assistant that only **drafts** can introduce bias: if drafts for one hospital are consistently more negative, officers may be nudged.

**How to test**

1. Build a set of **paired** cases: identical claims where only one attribute changes (hospital, patient name suggesting gender or community, region, language).
2. Run the assistant and measure outcome-like signals: draft recommends "needs more information", flags raised, sentiment, extraction accuracy.
3. Compare rates across groups; investigate large gaps.

```csharp
public record BiasCase(string Group, string ClaimText);
public record BiasResult(string Group, int Total, int FlaggedForMoreInfo)
{
    public double FlagRate => Total == 0 ? 0 : FlaggedForMoreInfo / (double)Total;
}

public static async Task<List<BiasResult>> RunAsync(IEnumerable<BiasCase> cases, ReviewDrafter drafter)
{
    var results = new Dictionary<string, (int total, int flagged)>();
    foreach (var c in cases)
    {
        var draft = await drafter.DraftAsync(c.ClaimText);
        var (t, f) = results.GetValueOrDefault(c.Group);
        results[c.Group] = (t + 1, f + (draft.RequestsMoreInfo ? 1 : 0));
    }
    return results.Select(kv => new BiasResult(kv.Key, kv.Value.total, kv.Value.flagged)).ToList();
}
```

```text
Example result (illustrative):
Group            Cases  Flag rate
City Care        100    18%
Lifeline         100    19%
Rural region X   100    34%   <-- investigate: OCR quality? prompt? retrieval?
```

A gap is a signal, not proof of unfairness: rural bills may be lower-quality scans, which is an inclusiveness problem to fix (better OCR, clearer requests) rather than ignore. Repeat bias tests when the model, prompt or data changes and keep results with your eval reports (see "Evaluating AI Apps").

## 8. Transparency to Users

**Transparency** means people know when they are dealing with AI and what its limits are.

- **Label AI content:** every AI-generated draft shows "AI-generated draft — verify before use" in the UI and in exported documents.
- **Disclose in chat:** "You are chatting with an AI assistant. It can make mistakes. It does not approve or reject claims."
- **Version info:** store model ID and prompt version with each draft (visible to auditors).
- **Patients:** if any AI output reaches patients (for example a simplified explanation letter), tell them and give a route to a human.
- **Document limits:** a short "system card" for the team: what the assistant does, data it uses, known weaknesses, evaluation results.

Make the label part of the API contract so no client can forget it: the endpoint returns it alongside the draft, and the front end component always renders it (see "Building an AI Front End").

```csharp
public record AiDraftDto(int ClaimId, string Text, string Label, string ModelId, string PromptVersion, string[] Citations);

var dto = new AiDraftDto(draft.ClaimId, draft.DraftText,
    Label: "AI-generated draft. Verify against the claim documents before use.",
    draft.ModelId, draft.PromptVersion, citations);
```

## 9. Explainability via Citations

Large language models cannot truly explain their internal reasoning, but your app can show **where information came from**. For the Claims Assistant, **citations** are the practical form of explainability.

- Policy Q&A answers cite the policy document and section (`gold-policy.pdf §4.2`), linked to the source text.
- Review drafts cite the bill line, policy clause or tool result behind each point.
- If the model cannot find a source, it should say so rather than guess.
- Check citations with code: every cited ID must exist in the retrieved set (a cited source that was never retrieved is a hallucination).

```csharp
public record CitedPoint(string Text, string[] SourceIds);
public record ReviewDraft(List<CitedPoint> Points, bool RequestsMoreInfo);

var retrievedIds = chunks.Select(c => c.Id).ToHashSet();
var invalid = draft.Points.SelectMany(p => p.SourceIds).Where(id => !retrievedIds.Contains(id)).ToList();
if (invalid.Count > 0) draft = draft with { Points = draft.Points.Where(p => p.SourceIds.All(retrievedIds.Contains)).ToList() };
```

## 10. Human Oversight Design

**Human oversight** is more than "a human clicks Approve". Poorly designed oversight leads to **automation bias**: people rubber-stamp whatever the AI suggests.

**Design for meaningful oversight**

- Show the evidence (bill, policy clause) next to the AI draft, not just the draft.
- Highlight uncertainty and validation problems ("line items do not sum to total").
- Make disagreement easy (one click "Disagree", with reason) and track agreement rates; 99% agreement may mean rubber-stamping.
- Require the officer to write or confirm the decision reason in their own words.
- Sample decisions for second review.
- Give officers training on what the assistant is bad at.
- Provide a way to turn AI drafts off for a claim type quickly.

```mermaid
graph LR
  A["Claim submitted"] --> B["AI extracts + drafts (advisory)"]
  B --> C["Validation flags"]
  C --> D["Officer reviews evidence + draft"]
  D --> E["Officer decides + writes reason"]
  E --> F["Audit log: decision, officer, AI draft ID"]
  D -- "Disagree / report" --> G["Feedback to eval set"]
```

## 11. An AI Usage Policy Template for a Team

A short written policy prevents most accidental misuse. Adapt this template with your compliance team.

```text
AI Usage Policy - Claims Platform Team (template)

1. Purpose
   Defines how we use generative AI in our products and in our daily work.

2. Approved tools and models
   - Product features: only models/deployments listed in the AI register (provider, region,
     deployment type, data terms reviewed, owner).
   - Coding assistants: approved tools only, with organisation accounts. No personal accounts.

3. Data rules
   - Never paste PHI, PII, credentials or customer documents into non-approved AI tools.
   - Product features send the minimum data needed; mask identifiers before sending.
   - Synthetic or anonymised data only in prompts used for testing and evals.

4. Decisions
   - AI never approves, rejects or settles claims. A named human decides and records the reason.
   - AI output shown to users is labelled as AI-generated.

5. Quality and safety
   - Every AI feature has an eval set, red-team set and owner before release.
   - Prompt, model or retrieval changes go through pull request review and eval gates.
   - Bias tests run before release and after model changes.

6. Security
   - Tools exposed to models are read-only and enforce user permissions.
   - Model output is treated as untrusted input.
   - Keys in Key Vault / managed identity only.

7. Logging and retention
   - Prompt/response logging off by default; sampled and redacted when enabled.
   - Retention periods as per the data retention table.

8. Incidents
   - Report suspected AI misbehaviour, data exposure or injection to the security channel.
   - Kill switch: feature flags per AI feature.

9. Review
   - Policy owner: <name/role>. Reviewed every 6 months or after major incidents.
```

## 12. Responsible AI Checklist for a Release

| Area | Question | Evidence |
| --- | --- | --- |
| Purpose | Is the use case documented, with what AI must not do? | System card |
| Decisions | Can AI change claim status anywhere? (must be no) | Code review, tests |
| Data | Is every field sent to the model needed? Masked where possible? | Data flow diagram |
| Provider | DPA/BAA, retention, training terms reviewed? | Vendor assessment |
| Residency | Region and deployment type approved? | AI register |
| Retention | Retention set for chats, logs, caches, drafts? | Config + jobs |
| Fairness | Bias tests run across hospitals/regions/languages? | Bias report |
| Reliability | Evals above thresholds; red-team 100%? | Eval report |
| Transparency | AI labels and disclosures in the UI? | Screenshots |
| Explainability | Citations shown and validated? | Tests |
| Oversight | Evidence shown, disagreement tracked? | UI + metrics |
| Accountability | Named owner, incident process, kill switch? | Runbook |

## 13. Practice

1. **Easy: Principles mapping.** For the Bill extraction feature, write one concrete practice for each of the six principles.
   *Hint:* use section 1's table as a model. *Solution sketch:* e.g. Inclusiveness: handle low-quality scans and regional languages.
2. **Easy: AI label.** Add an "AI-generated draft" label and disclosure text to the review-draft UI and to the PDF export.
   *Hint:* make the label part of the component. *Solution sketch:* section 8.
3. **Medium: Redaction.** Extend the `Redactor` to handle phone numbers with a space in the middle and PAN-like IDs; write 15 unit tests including false-positive checks (claim amounts must not be masked).
   *Hint:* claim amounts like 120000 are 6 digits; use digit boundaries. *Solution sketch:* section 3.1 plus tests.
4. **Medium: Vendor assessment.** For one provider you use, fill in training use, retention, zero-retention availability, regions, DPA/BAA, certifications, with links to the current pages.
   *Hint:* check the product you actually use (API vs consumer). *Solution sketch:* section 4 headings as a table.
5. **Hard: Bias test.** Create 3 groups x 30 paired synthetic claims differing only by hospital/region; compare "requests more info" rates and investigate any gap over 10 points.
   *Hint:* keep everything else identical. *Solution sketch:* section 7.
6. **Hard: Oversight metrics.** Track officer agreement with AI drafts per officer and per claim type; alert when agreement exceeds 98% over 200 drafts (possible rubber-stamping) or drops sharply (possible quality regression).
   *Hint:* store `OfficerAgreed` on `AiReviewDraft`. *Solution sketch:* section 10 plus a KQL or SQL query.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Responsible AI principles (fairness, reliability and safety, privacy and security, inclusiveness, transparency, accountability) translate into concrete engineering requirements.
- AI assists, humans decide: the model never approves or rejects claims; code makes that impossible, not just discouraged.
- Laws such as India's DPDP Act 2023 and HIPAA (and others) shape purpose, minimisation, retention and vendor agreements; get legal advice for specifics.
- Send the minimum data; mask identifiers with known-value replacement plus a PII/PHI detection service; never log the redaction map.
- Read provider terms for training use, retention, regions and agreements; many API offerings do not train on your data by default, but verify.
- Choose regions and deployment types to meet residency needs, including for logs, caches and vector stores.
- Test for bias with paired cases across hospitals, regions and languages.
- Label AI content, show citations, and design oversight that avoids rubber-stamping.

**Cheat sheet**

```csharp
// Minimise + mask before sending
var r = Redactor.Redact(text, knownNames: [patient.FullName]);
var resp = await chat.GetResponseAsync([new(ChatRole.System, prompt), new(ChatRole.User, r.Text)]);
var display = Redactor.Restore(resp.Text, r.Map);      // authorised UI only; never log r.Map

// AI suggests, human decides
db.AiReviewDrafts.Add(new AiReviewDraft { ClaimId = id, DraftText = resp.Text, ModelId = model, PromptVersion = "v4" });
// Only [Authorize(Roles = "ClaimsApprover")] endpoint changes Claim.Status

// Citations must come from retrieved sources
bool valid = draft.Points.All(p => p.SourceIds.All(retrievedIds.Contains));

// Label in UI: "AI-generated draft. Verify before use."
```

**Checklist**

- [ ] Map each AI feature to the six principles
- [ ] Ensure no code path lets AI change claim status
- [ ] Document what data each feature sends and why
- [ ] Mask PII/PHI before sending; test the redactor
- [ ] Complete a vendor assessment (training, retention, region, DPA/BAA)
- [ ] Set retention for chats, drafts, logs, caches and evals
- [ ] Run paired bias tests across groups
- [ ] Label AI output and show validated citations
- [ ] Track officer agreement to detect rubber-stamping
- [ ] Publish a team AI usage policy with an owner

**Interview questions (short answers)**

1. **Name Microsoft's responsible AI principles.** Fairness, reliability and safety, privacy and security, inclusiveness, transparency, accountability.
2. **Why shouldn't AI approve insurance claims?** It can hallucinate, carry bias, cannot truly explain itself, can be manipulated, and leaves no accountable decision-maker; regulations may restrict automated decisions.
3. **How do you enforce "human decides" technically?** AI writes only to a suggestion record; only a role-protected endpoint used by a human changes status.
4. **What is data minimisation?** Sending and storing only the personal data a task needs.
5. **How do you mask PII before calling a model?** Replace known values and detected patterns with numbered placeholders, keep the map in memory, restore only for authorised display.
6. **Why prefer a PII detection service over regex?** Regexes miss variants and context; services detect many entity types, including health entities.
7. **What should you check in a provider's data terms?** Training use, retention and abuse monitoring, stored features, regions, sub-processors, DPA/BAA, certifications.
8. **What is data residency and how do you handle it?** Where data is processed and stored; choose regions and regional/data-zone deployments, and cover logs, caches and stores too.
9. **What is the DPDP Act 2023?** India's law on processing digital personal data, covering lawful purpose and consent, minimisation, security and data principals' rights (check current rules).
10. **When does HIPAA matter for an AI feature?** When a covered entity or business associate processes PHI with the AI service; a BAA with an eligible service is typically needed.
11. **How do you test for bias?** Paired cases differing in one attribute, compare outcome rates across groups, investigate gaps.
12. **How do citations help explainability?** They show the source of each statement so humans can verify it; code checks they come from retrieved sources.
13. **What is automation bias?** People over-trusting AI suggestions; counter it with evidence display, easy disagreement and agreement-rate monitoring.
14. **What goes in a team AI usage policy?** Approved tools, data rules, decision rules, quality and safety gates, security, logging/retention, incidents, owner and review cycle.
