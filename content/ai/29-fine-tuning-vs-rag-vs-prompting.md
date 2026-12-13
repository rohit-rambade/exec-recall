# Fine-Tuning vs RAG vs Prompting

Three ways to make a model do what you need: change the instructions (prompting), change the knowledge it sees (RAG), or change the model itself (fine-tuning). This page explains each in plain English, when each one wins, what fine-tuning really costs, and works through the decisions for the Claims Assistant.

**What you'll learn**

- What prompting, RAG, tools and fine-tuning each change
- How fine-tuning works (supervised fine-tuning, LoRA) without maths
- What fine-tuning is good and bad for, the data it needs, and the JSONL training format
- Costs, maintenance, provider support and distillation
- A decision table and flowchart, applied to the Claims Assistant
- How to evaluate before and after any change

**Prerequisites:** "Prompt Engineering Fundamentals", "Structured Output", "Retrieval-Augmented Generation (RAG)", "Function Calling (Tools)" and "Evaluating AI Apps".

## 1. What Each Technique Changes

**Analogy:** you hire a capable new graduate as a claims assistant.

- **Prompting** = giving clear written instructions each morning: "Answer in three bullet points, cite the policy section, never approve claims."
- **RAG (Retrieval-Augmented Generation)** = handing them the relevant pages of the policy binder with each question. They don't memorise the binder; they read what you hand them.
- **Tools (function calling)** = giving them access to the claims system so they can look up live data ("status of claim 1002").
- **Fine-tuning** = sending them on a training course with hundreds of worked examples until the house style and judgement become habit.

| Technique | What it changes | Analogy | Changes model weights? |
| --- | --- | --- | --- |
| **Prompting** | Instructions and examples in each request | Morning briefing | No |
| **RAG** | Knowledge available for this request | Handing over the right pages | No |
| **Tools** | Access to live data and actions | System login | No |
| **Fine-tuning** | Behaviour: style, format, narrow skills | Training course | Yes (creates a new model version) |

The key idea: **RAG changes knowledge; fine-tuning changes behaviour; prompting changes instructions.** Most mistakes come from using fine-tuning to add knowledge.

## 2. Fine-Tuning Explained Simply

A pre-trained LLM has already learned language from enormous amounts of text. **Fine-tuning** continues training it on a small, focused dataset of your examples so it adjusts to your task.

**Supervised fine-tuning (SFT):** you provide pairs of *input → ideal output*. The training process nudges the model's weights so that, given similar inputs, it produces outputs more like yours.

```text
Input:  "Hospital note: Pt admitted 12/03 c/o chest pain, ECG normal, discharged 13/03."
Ideal:  {"admissionDate":"2026-03-12","dischargeDate":"2026-03-13","primaryComplaint":"chest pain","procedures":["ECG"]}
```

After a few hundred such examples, the model reliably produces that shape and style, even with a short prompt.

**LoRA (Low-Rank Adaptation), briefly:** instead of changing all billions of weights, LoRA trains a small set of extra "adapter" weights that sit alongside the original model. **Analogy:** clip-on lenses for a camera rather than rebuilding the camera. It's cheaper, faster and you can keep several adapters for different tasks on one base model. Many hosted fine-tuning services use LoRA-style methods behind the scenes.

**Other variants you'll hear about** (no need to use them yet): preference tuning (DPO, "this answer is better than that one"), reinforcement fine-tuning for reasoning models, and continued pre-training on large domain text. Provider support varies.

## 3. What Fine-Tuning Is Good and Bad For

**Good for:**

| Use | Example in claims |
| --- | --- |
| Consistent **format and style** | Review notes always in the house template, tone and length |
| **Narrow classification** at scale | Classify 200,000 documents a month into 12 document types |
| **Shorter prompts** | Bake in instructions and examples you'd otherwise send on every call (fewer tokens) |
| A **smaller, cheaper model** matching a bigger one on one task | Fine-tuned small model doing bill-line categorisation as well as a frontier model |
| Domain **jargon and abbreviations** | "c/o", "LAMA", "TPA", "pre-auth" handled correctly |

**Bad for:**

| Misuse | Why it fails | Use instead |
| --- | --- | --- |
| Adding **fresh facts** (new policy wording) | Models memorise facts unreliably and still hallucinate; facts go stale the day the policy changes; no citations | RAG |
| **Live data** (claim status) | Changes every minute | Tools |
| Fixing **bad prompts** | Training data inherits the confusion | Improve the prompt first |
| Teaching **rules that must never be broken** ("never approve a claim") | Fine-tuning shifts probabilities; it doesn't guarantee | Code-level guardrails and human decision |
| A **small dataset** (20 examples) | Not enough signal; may overfit | Few-shot prompting |

## 4. The Data You Need

Fine-tuning quality is almost entirely about data quality.

- **Quantity:** usually **hundreds to thousands** of high-quality examples (providers often accept as few as 10, but meaningful gains typically need far more; illustrative).
- **Quality:** each example must be exactly what you want the model to produce. Ten inconsistent examples teach inconsistency.
- **Coverage:** include edge cases (missing fields, handwritten scans' OCR noise, multi-page bills, "I don't know" cases).
- **Split:** keep a held-out validation set (10–20%) that is never trained on.
- **Privacy:** training data often contains PHI. Mask or synthesise it, get approval, and check the provider's data handling for training data and the resulting model. See "Responsible AI & Privacy".

**JSONL format.** Most providers use **JSON Lines**: one JSON object per line, each a complete chat example (format follows the OpenAI-style chat schema; check your provider's docs).

```json
{"messages":[{"role":"system","content":"Write claim review notes in the house format."},{"role":"user","content":"Claim 1007, City Care, 15000, cataract surgery, Gold policy, pre-auth PA-5531 present, bill total matches."},{"role":"assistant","content":"Summary: Cataract surgery at City Care, 15,000.\nChecks: Pre-auth PA-5531 present. Bill total matches claim.\nOpen questions: None.\nNote: Draft for officer decision."}]}
{"messages":[{"role":"system","content":"Write claim review notes in the house format."},{"role":"user","content":"Claim 1002, Lifeline, 120000, cardiac admission, pre-auth missing, discharge summary attached."},{"role":"assistant","content":"Summary: Cardiac admission at Lifeline, 120,000.\nChecks: Discharge summary attached. Pre-auth not found.\nOpen questions: Was this an emergency admission exempt from pre-auth?\nNote: Draft for officer decision."}]}
```

(Each example is one line in the real file; shown here as two lines.)

**Building the file from C#** (from historical, officer-approved notes, masked first):

```csharp
using System.Text.Json;

record Msg(string role, string content);
record Example(Msg[] messages);

var examples = approvedNotes.Select(n => new Example(
[
    new("system", "Write claim review notes in the house format."),
    new("user", Mask(n.ClaimFacts)),
    new("assistant", Mask(n.OfficerApprovedNote))
]));

await using var file = File.CreateText("train.jsonl");
foreach (var ex in examples)
    await file.WriteLineAsync(JsonSerializer.Serialize(ex));   // one object per line
```

## 5. Costs and Maintenance

Fine-tuning has more costs than the training bill (all figures illustrative; check provider pricing):

| Cost | Notes |
| --- | --- |
| Data preparation | Usually the biggest cost: collecting, cleaning, masking, reviewing hundreds of examples |
| Training run | Charged per training token or per hour of compute |
| Hosting | Some providers charge an hourly fee to keep a fine-tuned deployment available, even when idle; others charge per token only |
| Inference | Per-token price of a fine-tuned model can differ from the base model |
| Evaluation | Building and running evals before and after |
| **Maintenance** | When the base model is retired or upgraded, you must re-train on the new base and re-evaluate. Your style rules change? Re-train. |

Prompts and RAG indexes can be updated in minutes; a fine-tuned model takes a data cycle, a training run and an evaluation cycle. That agility gap is why the usual advice is: **fine-tune last.**

## 6. Provider Support

Support varies a lot and changes often (hedged; check current docs):

- **Azure AI Foundry / Azure OpenAI:** supports fine-tuning for selected OpenAI models and some other catalog models (for example certain Phi, Llama or Mistral models) in selected regions, via the portal, REST API or SDK. Fine-tuned models are deployed like other models.
- **OpenAI platform:** fine-tuning API for selected models.
- **Anthropic:** not all providers offer self-serve fine-tuning for their models, and Claude fine-tuning availability has been limited to specific platforms and models; check Anthropic's and your cloud platform's current documentation before planning on it.
- **Open-weight models** (Llama, Qwen, Phi, Mistral): you can fine-tune them yourself with LoRA using Python tooling on rented GPUs, then serve them with Ollama, vLLM or Azure. Doing this in-house means owning the ML pipeline.

A typical hosted flow (Azure, illustrative):

```bash
# Illustrative only: command shape and supported models change; use the Foundry portal or current REST/SDK docs.
# 1. Upload training and validation files (JSONL)
# 2. Create a fine-tuning job: base model + files + hyperparameters (epochs, learning-rate multiplier)
# 3. Watch training/validation loss; job produces a fine-tuned model ID
# 4. Create a deployment of the fine-tuned model, then call it by deployment name like any other model
```

Your C# code doesn't change: point `IChatClient` at the new deployment name.

## 7. Distillation

**Distillation:** use a large, expensive "teacher" model to generate high-quality outputs, then fine-tune a small "student" model on those outputs. **Analogy:** a senior officer writes model answers for 1,000 cases; a junior studies them until they can handle that task alone.

```mermaid
graph LR
    D["Masked real inputs"] --> T["Large teacher model"]
    T --> R["Human review of outputs"]
    R --> J["train.jsonl"]
    J --> S["Fine-tune small student model"]
    S --> E["Evaluate against teacher and humans"]
```

Good when you have a high-volume, narrow task (document classification, bill-line categorisation) and the big model's cost or latency hurts. Always have humans review a sample of the teacher's outputs, and check the provider's terms: some prohibit using outputs to train competing models.

## 8. Decision Table and Flowchart

| Need | Prompting | RAG | Tools | Fine-tuning |
| --- | --- | --- | --- | --- |
| Follow instructions, tone, format | Yes, first | | | If prompts can't get consistency |
| Answer from your documents with citations | | **Yes** | | No |
| Up-to-date / live data | | Partly (re-index) | **Yes** | No |
| Take actions (look up claim, create task) | | | **Yes** | No |
| Narrow high-volume task, cheaper model | Try first | | | **Yes** |
| Domain jargon | Few-shot examples | Glossary in context | | Yes, if pervasive |
| Hard rules (never approve) | Helps | | | Helps |
| Time to change | Minutes | Hours (re-index) | Days (code) | Weeks (data + train + eval) |

Hard rules need code-level guardrails and a human decision whichever technique you use.

```mermaid
graph TD
    A["Start: define the task and build an eval set"] --> B["Good prompt with clear instructions and examples"]
    B --> C{"Good enough on evals?"}
    C -->|Yes| Z["Ship and monitor"]
    C -->|"No: missing knowledge"| D["Add RAG"]
    C -->|"No: needs live data or actions"| E["Add tools"]
    D --> F{"Good enough?"}
    E --> F
    F -->|Yes| Z
    F -->|"No: format, style or cost issue with many examples available"| G["Fine-tune or distil"]
    G --> H{"Better on evals?"}
    H -->|Yes| Z
    H -->|No| B
```

**Order of attack: prompting → RAG → tools → fine-tune.** Each step is cheaper and more reversible than the next.

## 9. The Claims Assistant Decisions, Worked Through

| Feature | Problem | Decision | Why |
| --- | --- | --- | --- |
| **Policy Q&A** ("Is cataract surgery covered under the Gold policy?") | Model doesn't know our policies; policies change yearly | **RAG** with citations | Knowledge problem; needs citations and freshness |
| **Claim status** ("What's the status of claim 1002?") | Live data | **Tool** `GetClaimStatus` | Data changes constantly |
| **Bill extraction** into `HospitalBill` | Messy formats | **Prompting + structured output** (JSON schema), maybe Document Intelligence for OCR | Schema enforcement solves format; no training needed |
| **Review note style** | Officers want a consistent template | **Prompting** with a template and 2–3 examples first | Cheap; only fine-tune if consistency stays poor |
| **Document type classification** (500K docs/year) | Big model works but costs add up | **Distil** to a fine-tuned small model, *if* evals match | High-volume, narrow, stable task |
| **"Never approve or reject"** | Must never happen | **Code guardrails + no approve tool + human decision** | Neither prompting nor fine-tuning guarantees a rule |

**Walking through document classification:**

1. Prompt a frontier model with 12 labels and definitions: 96% accuracy on 300 labelled docs, cost is high at volume (illustrative).
2. Try a small model with the same prompt: 84%. Not good enough.
3. Add 3 examples per label (few-shot): 89%.
4. Generate 3,000 labelled examples with the frontier model, have officers spot-check 10%, fine-tune the small model: 95% on the same held-out set, at a fraction of the cost.
5. Decision: ship the fine-tuned small model, keep monitoring, and route low-confidence documents to the big model or a human.

## 10. Evaluating Before and After

Never fine-tune (or change prompts, or add RAG) without measuring. From "Evaluating AI Apps":

1. **Build the eval set first**: 100–300 realistic, masked inputs with expected outputs or grading criteria, **never** used for training.
2. **Baseline**: run the current approach (prompt-only) and record scores, cost per call and latency.
3. **Change one thing** (add RAG, or fine-tune) and re-run the **same** eval set.
4. **Compare** on quality, cost and latency together; also check for regressions on things you didn't target (a fine-tuned model can get worse at following new instructions).
5. **Keep the eval in CI** so future model or prompt changes are checked automatically.

```csharp
// Sketch: compare two IChatClients on the same eval set
public sealed record EvalCase(string Input, string ExpectedLabel);

static async Task<double> AccuracyAsync(IChatClient chat, IReadOnlyList<EvalCase> cases, string systemPrompt)
{
    int correct = 0;
    foreach (var c in cases)
    {
        var r = await chat.GetResponseAsync(
            [new(ChatRole.System, systemPrompt), new(ChatRole.User, c.Input)],
            new ChatOptions { Temperature = 0 });
        if (string.Equals(r.Text.Trim(), c.ExpectedLabel, StringComparison.OrdinalIgnoreCase)) correct++;
    }
    return (double)correct / cases.Count;
}

var baseline  = await AccuracyAsync(bigModel,       evalSet, ClassifierPrompt);
var finetuned = await AccuracyAsync(fineTunedSmall, evalSet, ShortClassifierPrompt);
Console.WriteLine($"Baseline {baseline:P1}  Fine-tuned {finetuned:P1}");
```

```text
Baseline 96.0%  Fine-tuned 95.3%
```

Then decide with cost and latency alongside: here a 0.7-point drop may be acceptable for a large cost saving, but only if the errors aren't concentrated in an important category.

## 11. Practice

1. **Easy: classify the need.** For each, choose prompting, RAG, tools or fine-tuning: (a) answer from the 2027 Platinum policy; (b) list pending claims for City Care; (c) always reply in the house note format; (d) classify 1M documents cheaply.
   *Hints:* knowledge vs live data vs behaviour. *Solution sketch:* (a) RAG, (b) tool, (c) prompting first then fine-tune if needed, (d) distil/fine-tune.
2. **Easy: write JSONL.** Write three training examples for the review-note format using claims 1001, 1002 and 1007 (masked).
   *Hints:* one JSON object per line, system/user/assistant. *Solution sketch:* like section 4.
3. **Medium: why not fine-tune facts?** Explain in five sentences why fine-tuning the Gold policy wording into a model is a bad idea.
   *Hints:* staleness, hallucination, citations, retraining cost. *Solution sketch:* cover all four and propose RAG.
4. **Medium: baseline eval.** Build a 30-case eval set for document type classification and measure a prompt-only approach with two models.
   *Hints:* `Temperature = 0`; exact-match label. *Solution sketch:* accuracy table + cost per 1,000 docs.
5. **Hard: distillation plan.** Write a one-page plan: data source, masking, teacher prompts, human review sampling, training/validation split, success criteria, rollback.
   *Hints:* success = matches teacher within N points on held-out set at X% cost. *Solution sketch:* plan with explicit thresholds and a fallback to the big model.
6. **Hard: regression check.** After "fine-tuning" (or switching to a different model), re-run your Policy Q&A evals and instruction-following tests. What would you do if style improved but groundedness dropped?
   *Hints:* don't ship regressions on core quality. *Solution sketch:* keep the fine-tuned model for notes only; route Q&A to the base model with RAG.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Prompting changes instructions, RAG changes knowledge, tools give live data and actions, fine-tuning changes behaviour.
- Fine-tuning is good for format, style, narrow classification and making small models cheaper; bad for facts and fresh data.
- It needs hundreds+ of high-quality, consistent, privacy-safe examples in JSONL, plus a held-out set.
- Costs include data prep, training, possible hosting fees, re-training when base models change, and evals.
- Provider support varies; not all providers offer fine-tuning for all models.
- Distillation trains a small model on a big model's reviewed outputs.
- Order: prompting → RAG → tools → fine-tune; evaluate before and after every change.
- Hard rules (never approve claims) need code guardrails and human decisions, not training.

**Cheat sheet**

```text
Knowledge missing?          -> RAG (with citations, re-index when docs change)
Live data / actions?        -> Tools (function calling)
Instructions / format?      -> Prompting + structured output
Consistent style at scale,  -> Fine-tune (SFT, LoRA under the hood)
  narrow task, cheaper model
Big model too costly for    -> Distil: teacher outputs -> human review -> fine-tune student
  a narrow task
JSONL line: {"messages":[{"role":"system",...},{"role":"user",...},{"role":"assistant",...}]}
Always: eval set first, baseline, change one thing, compare quality + cost + latency
```

**Checklist**

- [ ] Explain the difference between behaviour, knowledge and instructions
- [ ] List what fine-tuning is good and bad for
- [ ] Write a JSONL training example
- [ ] Estimate the full cost of a fine-tuned model including maintenance
- [ ] Check provider support for the model you want to fine-tune
- [ ] Describe distillation and its risks
- [ ] Use the flowchart to decide for a new feature
- [ ] Run a before/after evaluation on a held-out set

**Interview questions (short answers)**

1. **Fine-tuning vs RAG in one line?** Fine-tuning changes how the model behaves; RAG changes what information it sees at request time.
2. **Why not fine-tune to add policy knowledge?** Facts are memorised unreliably, go stale, give no citations and need retraining for every change.
3. **What is supervised fine-tuning?** Further training on input-output example pairs so the model imitates them.
4. **What is LoRA?** Training small adapter weights alongside a frozen base model; cheaper and swappable.
5. **How much data do you need?** Typically hundreds to thousands of high-quality examples, plus a held-out validation set.
6. **What format is training data?** Usually JSONL: one chat example (system/user/assistant messages) per line.
7. **What ongoing costs come with fine-tuning?** Possible hosting fees, re-training when the base model is retired, data upkeep and evals.
8. **What is distillation?** Fine-tuning a small model on outputs from a larger model to get similar quality cheaper.
9. **In what order should you try techniques?** Prompting, then RAG, then tools, then fine-tuning.
10. **Can fine-tuning guarantee the model never approves a claim?** No; enforce it in code and keep a human decision.
11. **When is fine-tuning clearly worth it?** High-volume, narrow, stable tasks where a smaller tuned model matches quality at lower cost or latency.
12. **How do you know fine-tuning helped?** Compare against a baseline on the same held-out eval set for quality, cost and latency, and check for regressions.
13. **Does every provider offer fine-tuning?** No; support varies by provider and model, so check current docs.
