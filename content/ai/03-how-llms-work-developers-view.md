# How LLMs Work (Developer's View)

What actually happens between sending a prompt and getting text back: tokens, the context window, next-token prediction, sampling settings, message roles, hallucinations, reasoning models, model sizes and the stateless API. Everything here is explained from the point of view of someone writing the calling code, with a small C# demo at the end.

**What you'll learn**

- What tokens are, why prices and limits are measured in tokens, and how to count them
- What the context window is and what happens when you exceed it
- Next-token prediction step by step, and how temperature and top-p change it
- System, user and assistant roles
- Why hallucinations happen and how to reduce them; knowledge cutoff
- Reasoning ("thinking") models and effort settings
- Multimodal input and choosing a model size
- Why the API is stateless and your app must resend history

**Prerequisites:** AI, ML, Deep Learning & LLMs Explained Simply (page 02).

## 1. Tokens and Tokenisation

A model does not read characters or whole words. It reads **tokens**: chunks of text from a fixed vocabulary of tens of thousands to a couple of hundred thousand entries. Common words are usually one token; rare words, names and numbers are split into several pieces. Spaces and punctuation are often part of tokens.

**Tokenisation** is the step that turns your text into a list of token IDs (integers) before the model sees it. A **tokenizer** is the component that does it. Each model family has its own tokenizer, so the same sentence gives different token counts on different models.

**Analogy:** Lego bricks. The model only has a fixed box of brick shapes. A common word is one big brick; an unusual word like "cholecystectomy" is built from several small bricks.

**A sentence split into tokens (illustrative; exact splits depend on the tokenizer):**

```text
Input:  Is cataract surgery covered under the Gold policy for Ravi Kumar?

Tokens: [Is] [ cat] [ar] [act] [ surgery] [ covered] [ under] [ the] [ Gold] [ policy] [ for] [ Ravi] [ Kumar] [?]
IDs:    [3957, 9059, 277, 533, 15344, 13083, 1641, 290, 7894, 7031, 395, 70895, 52102, 30]   (made-up IDs)

Roughly 14 tokens for 12 words.
```

Notice that the leading space belongs to the token (`[ surgery]`), and the less common word "cataract" splits into pieces.

**Rough rule of thumb:** for ordinary English prose, **1 token is about ¾ of a word** (so 100 tokens ≈ 75 words, or about 4 characters per token). This is only an estimate. Code, JSON, numbers, names and non-English text (Hindi, Tamil) often use noticeably more tokens per word. Always measure with the provider's token counter or the usage numbers the API returns.

### Why cost and limits are in tokens

- **Pricing** is per token, usually quoted per million tokens, with **input tokens** (what you send) and **output tokens** (what the model writes) priced separately. Output is usually more expensive. Prices are illustrative and change; check the provider's pricing page.
- **Limits** (the context window, the maximum output, and rate limits such as tokens per minute) are all counted in tokens.
- **Speed**: the model writes one token at a time, so long outputs take longer.

**Cost estimate example (illustrative prices, not real ones):** a claim summary sends 2,000 input tokens and gets 300 output tokens back. At an imaginary $1 per million input and $5 per million output: `2000/1e6 × 1 + 300/1e6 × 5 = $0.002 + $0.0015 = $0.0035` per summary. For 10,000 summaries a month, about $35. Small per call, but it adds up, and resending long histories multiplies it. Page 23, "Cost, Latency & Performance", goes deeper.

## 2. The Context Window

The **context window** is the maximum number of tokens the model can consider in one request: **everything you send plus everything it writes back**. That includes the system prompt, the whole conversation history, any documents you paste in (RAG chunks), tool definitions and the answer.

**Analogy:** a desk. Everything the model needs must fit on the desk at once. It cannot look anything up in a drawer; if it is not on the desk, it does not exist for this request.

Context windows range from a few thousand tokens on small local models to hundreds of thousands (or more) on large hosted models. Exact sizes vary by model and change often; check the model's documentation.

**What happens when you exceed it**

- The API returns an error (often HTTP 400 with a "context length" or "too many tokens" message), or
- Some tools silently cut off the oldest text, so the model "forgets" early instructions.

**Practical points**

- Bigger is not free: every token in the window costs money and adds latency on every call.
- Models can pay less attention to material buried in the middle of a very long context. Put key instructions at the start and the question near the end, and send only relevant chunks.
- Reserve room for the answer: if the window is 8,000 tokens and you send 7,900, the answer can be at most 100 tokens.

## 3. Next-Token Prediction, Step by Step

At its core, an LLM does one thing: **given the tokens so far, predict a probability for every possible next token**. Then one is picked, added to the text, and the process repeats.

```mermaid
graph LR
  A["Prompt tokens"] --> B["Model computes probabilities for every possible next token"]
  B --> C["Sampler picks one token"]
  C --> D["Append token to the text"]
  D --> E{"Stop token or max tokens?"}
  E -- No --> B
  E -- Yes --> F["Return the answer"]
```

**Worked example.** Prompt: `The claim was rejected because the hospital did not send the`

| Step | Text so far ends with... | Top candidates (illustrative probabilities) | Picked |
| --- | --- | --- | --- |
| 1 | "...did not send the" | ` discharge` 41%, ` final` 22%, ` bill` 15%, ` required` 9% | ` discharge` |
| 2 | "...the discharge" | ` summary` 83%, ` report` 9%, ` papers` 3% | ` summary` |
| 3 | "...discharge summary" | `.` 64%, ` and` 18%, ` on` 7% | `.` |
| 4 | "...summary." | (end of answer) 71%, ` The` 12% | end |

Key consequences for developers:

- **It generates left to right, one token at a time.** That is why streaming is possible (page 05): you can show each token as it is produced.
- **It has no plan stored anywhere you can inspect.** Each token is chosen from probabilities given the text so far.
- **It predicts plausible text, not verified truth.** If "discharge summary" is the most likely continuation, it will say so whether or not that is what happened. This is the root of hallucinations (section 6).
- **It stops** when it produces a special end token, hits your **max output tokens** limit, or hits a **stop sequence** you specified. The API's **finish reason** tells you which (for example "stop" vs "length"). A "length" finish means the answer was cut off.

**Where did the chat ability come from?** After training on huge amounts of text, the model is further trained on example conversations and human preference ratings so that its "most likely continuation" of a question is a helpful answer.

## 4. Sampling: Temperature and Top-p

After the model computes probabilities, a **sampler** picks the actual token. Two common settings control how adventurous it is.

**Temperature** controls randomness.

- **Low (0 to 0.3):** strongly favours the most likely tokens. Output is focused and more repeatable. Use for extraction, classification, factual summaries.
- **Medium (around 0.7, a common default):** a balance.
- **High (1.0 and above):** gives less likely tokens more chance. Output is more varied and creative, and more likely to wander or make things up. Use for brainstorming.

**Analogy:** temperature is how willing a restaurant regular is to try something new. At 0 they always order their favourite; at 1.5 they might order anything on the menu.

**Top-p** (nucleus sampling) keeps only the smallest set of top tokens whose probabilities add up to *p*, then picks among them. Top-p 0.9 means "ignore the long tail of unlikely tokens". Usually you adjust **either** temperature **or** top-p, not both. Some providers also offer **top-k** (consider only the k most likely tokens).

**Temperature 0 is not a guarantee of identical output.** Hosted models can still vary slightly between runs because of how computation is batched and parallelised. Design for small variations.

**Hedge: newer models.** Some newer models, especially reasoning models, fix these values, ignore them, restrict their range or reject requests that set them. Behaviour differs by provider and model and changes over time. If a request fails or the setting seems to have no effect, check the model's documentation and leave sampling at the default.

| Task in the Claims Assistant | Suggested setting (where supported) |
| --- | --- |
| Extract fields from a hospital bill | Temperature 0 |
| Classify a complaint | Temperature 0 |
| Summarise claim notes | 0 to 0.3 |
| Draft a polite email to a hospital | 0.3 to 0.7 |
| Brainstorm FAQ questions for a policy | 0.8 to 1.0 |

## 5. Roles: System, User and Assistant

Chat APIs take a list of **messages**, each with a **role**.

| Role | Who writes it | Purpose | Example |
| --- | --- | --- | --- |
| **System** | You, the developer | Sets behaviour, persona, rules and output format for the whole conversation | "You are a claims assistant. Never recommend approval or rejection." |
| **User** | The end user (or your code on their behalf) | The question or task | "Summarise the notes for claim 1002." |
| **Assistant** | The model (earlier replies) | Previous answers, sent back so the model sees the conversation | "Claim 1002 is pending; the discharge summary is missing." |
| **Tool** | Your code | Results of a tool/function the model asked to call (page 14) | `{"claimId":1002,"status":"Pending"}` |

```text
System: You are the Claims Assistant for a health insurer. Be concise and factual.
        Never recommend approving or rejecting a claim.
User:   What does "cashless claim" mean?
Assistant: A cashless claim is one where the insurer pays the network hospital directly...
User:   And reimbursement?
```

The model treats system instructions as higher priority than user messages, but this is a strong tendency, not a security boundary. Users and documents can still try to override it (prompt injection, page 21).

Providers place the system prompt differently: OpenAI-style APIs use a message with role "system" (or "developer" in newer APIs), while Anthropic's Messages API takes a separate `system` parameter. `Microsoft.Extensions.AI` hides this: you add a `ChatMessage` with `ChatRole.System` and the adapter maps it.

## 6. Hallucinations: Why They Happen and How to Reduce Them

A **hallucination** is output that is fluent and confident but false: an invented policy clause, a wrong date, a citation to a document that does not exist.

**Why they happen**

1. The model predicts **plausible** text, not verified facts.
2. It has no built-in "I don't know" signal unless trained or instructed to use one.
3. It may lack the information (private data, events after its cutoff) and fill the gap with something likely-sounding.
4. Ambiguous prompts invite guessing.
5. High temperature increases the chance of unlikely, wrong tokens.

**How to reduce them**

| Technique | How | Page |
| --- | --- | --- |
| **Ground it in data** | Put the relevant policy text in the prompt (RAG) and say "answer only from the sources" | 11 |
| **Give it an out** | "If the sources do not contain the answer, say 'I don't know'." | 06 |
| **Ask for citations** | "Quote the clause and its source ID." Then check the IDs exist | 11, 12 |
| **Use tools for facts** | Let it call `GetClaimStatus` rather than guess | 14 |
| **Lower temperature** | 0–0.3 for factual tasks | this page |
| **Structured output + validation** | Parse into a C# record and validate amounts and dates in code | 07 |
| **Evaluate** | Test against known questions and answers | 20 |
| **Human review** | A claims officer checks before anything matters | all |

You cannot eliminate hallucinations completely. Design so that a wrong answer is caught or is harmless.

## 7. Knowledge Cutoff

Each model is trained on data up to a certain date, its **knowledge cutoff**. It knows nothing reliable after that, and it never knew your private data (claims, policies, internal procedures).

- Ask about a new regulation and it may answer from older rules, confidently.
- Ask "what is today's date?" and it can only guess, unless your app puts the date in the prompt.

**Fix:** send current, private facts in the prompt (RAG or tools). For the Claims Assistant, policy wording comes from your documents, and claim data comes from `TechNotesDb` via tools, never from the model's memory.

```csharp
// Give the model facts it cannot know
var system = $"""
    You are the Claims Assistant. Today's date is {DateTime.UtcNow:yyyy-MM-dd}.
    Answer only from the information provided in this conversation.
    """;
```

## 8. Reasoning ("Thinking") Models and Effort Settings

Many providers now offer **reasoning models** (also called "thinking" models, or a thinking mode on a normal model). Before writing the final answer, the model produces intermediate reasoning tokens, working through the problem step by step. This tends to help with multi-step logic, maths, planning, code and tricky policy questions.

**What changes for you as a developer (provider-neutral, details vary):**

- **Effort or budget setting.** Many APIs let you choose how much the model thinks, through a setting such as "effort" (low/medium/high) or a token budget for thinking. More thinking usually means better answers on hard problems, at higher cost and latency. Names, ranges and defaults differ by provider and change over time; check the current docs.
- **You pay for reasoning tokens.** They usually count as output tokens even if you do not see them all. Watch `MaxOutputTokens`: set it too low and the model may run out before writing the answer.
- **Visibility varies.** Some APIs return a summary of the reasoning, some return it in full, some hide it.
- **Sampling settings may be fixed** (see section 4).
- **Prompting changes slightly.** You often do not need to say "think step by step"; the model already does. Clear goals and constraints matter more.

| Use a reasoning model / higher effort | Use a standard model / low effort |
| --- | --- |
| Checking a claim against several policy clauses | Summarising notes |
| Planning a multi-step agent task | Extracting fields from a bill |
| Debugging code | Classifying a complaint |
| Hard maths or logic | Chat small talk, drafting short emails |

## 9. Multimodal Input

**Multimodal** models accept more than text: images, scanned PDFs, sometimes audio or video. For the Claims Assistant this means you can send a photo of a hospital bill and ask for a `HospitalBill` record directly.

- Images and PDF pages are converted to tokens too, and can be **expensive** (hundreds to thousands of tokens per page or image, depending on size and provider).
- Accuracy on blurry scans, handwriting and tables varies; validate the extracted numbers.
- In `Microsoft.Extensions.AI`, images are added to a message as `DataContent` (bytes plus media type) or `UriContent` alongside `TextContent` (check the current package for exact types).

```csharp
using Microsoft.Extensions.AI;

byte[] bytes = await File.ReadAllBytesAsync("sample-bill.png");   // a fake bill, never a real one while learning
var message = new ChatMessage(ChatRole.User,
[
    new TextContent("Extract the hospital name and total amount from this bill."),
    new DataContent(bytes, "image/png")
]);
```

Page 30, "Multimodal AI", covers this properly.

## 10. Model Sizes and Trade-offs

Providers usually offer a family of models: a large, most capable one, a balanced middle one and a small, fast one. For example, at the time of writing Anthropic offers `claude-opus-5-5` (most capable), `claude-sonnet-5-5` (balanced) and `claude-haiku-5-5` (fast and cheap); check the provider's models list for current IDs. Other providers have similar tiers, and local open models come in sizes like 1B, 3B, 8B and larger.

| | Large model | Medium model | Small model (hosted mini or local) |
| --- | --- | --- | --- |
| Quality on hard tasks | Best | Good | Weaker on complex reasoning |
| Speed (latency) | Slowest | Medium | Fastest |
| Cost per token | Highest | Medium | Lowest (local: hardware only) |
| Context window | Often largest | Large | Often smaller (especially local) |
| Good for | Complex policy questions, agent planning, tricky drafting | Most everyday features | Classification, simple extraction, routing, high volume |

**How to choose:** start with a capable model to prove the feature works, build an evaluation set (page 20), then try smaller models and keep the smallest that passes. You can also **route**: a small model handles easy requests and escalates hard ones.

## 11. The API Is Stateless: Your App Sends the History

This surprises most beginners. **The model does not remember previous requests.** Each API call is independent. A chat "remembers" only because your app sends the entire conversation (system prompt + all previous user and assistant messages) with every new request.

```mermaid
sequenceDiagram
    participant U as Claims officer
    participant A as Claims API
    participant M as Model API
    U->>A: What is a cashless claim?
    A->>M: System + User1
    M-->>A: Assistant1
    A-->>U: Assistant1
    U->>A: And reimbursement?
    A->>M: System + User1 + Assistant1 + User2
    M-->>A: Assistant2
    A-->>U: Assistant2
```

**Consequences**

- **Cost grows with conversation length.** Message 20 resends messages 1–19. Trim or summarise old turns (page 05 shows trimming; page 19 covers memory).
- **You control the memory.** You can edit, remove or summarise history, for example to drop sensitive data.
- **Scaling is easy.** Any server instance can handle the next request, as long as the history is stored somewhere (database, cache) or sent by the client.
- **"It forgot what I said"** usually means your app did not send it, or it was trimmed.

Some providers offer server-side conversation state or **prompt caching** (reusing an already-processed prefix to save cost and time). These are optimisations; conceptually, the model still needs the full context for every call.

## 12. Demo: Counting Tokens and Seeing Temperature in Action

This console app (1) compares character, word and token counts using the `Microsoft.ML.Tokenizers` library, and (2) asks a local Ollama model the same question three times at temperature 0 and at 1.2.

```bash
dotnet new console -n TokenDemo
cd TokenDemo
dotnet add package Microsoft.ML.Tokenizers
dotnet add package Microsoft.ML.Tokenizers.Data.O200kBase   # vocabulary data for an OpenAI-style tokenizer (package name hedged)
dotnet add package Microsoft.Extensions.AI
dotnet add package OllamaSharp
ollama pull llama3.2                                         # small local chat model (name at the time of writing)
```

```csharp
// Program.cs
using Microsoft.Extensions.AI;
using Microsoft.ML.Tokenizers;
using OllamaSharp;

// ---------- Part 1: tokens vs characters vs words ----------
// This tokenizer matches one OpenAI model family. Claude, Llama and others use different tokenizers,
// so counts are an approximation for them. Check the current Microsoft.ML.Tokenizers API.
Tokenizer tokenizer = TiktokenTokenizer.CreateForModel("gpt-4o");

string[] samples =
[
    "Is cataract surgery covered under the Gold policy?",
    "Claim 1002 for Ravi Kumar at Lifeline Hospital: INR 120000, status Pending.",
    """{"claimId":1007,"patient":"Kavya Nair","amount":15000}""",
    "Post-operative physiotherapy following cholecystectomy."
];

foreach (string text in samples)
{
    int chars = text.Length;
    int words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
    int tokens = tokenizer.CountTokens(text);

    IReadOnlyList<EncodedToken> pieces = tokenizer.EncodeToTokens(text, out _);
    string split = string.Join("|", pieces.Select(p => p.Value));

    Console.WriteLine($"{text}");
    Console.WriteLine($"  chars={chars}, words={words}, tokens={tokens}, chars/token={(double)chars / tokens:F1}");
    Console.WriteLine($"  {split}\n");
}

// ---------- Part 2: temperature ----------
IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

string prompt = "Suggest a short, friendly name for an insurance claims chatbot. Reply with the name only.";

foreach (float temperature in new[] { 0f, 1.2f })
{
    Console.WriteLine($"Temperature {temperature}:");
    for (int run = 1; run <= 3; run++)
    {
        ChatResponse response = await chat.GetResponseAsync(prompt,
            new ChatOptions { Temperature = temperature, MaxOutputTokens = 20 });

        Console.WriteLine($"  run {run}: {response.Text.Trim()}  " +
                          $"(in={response.Usage?.InputTokenCount}, out={response.Usage?.OutputTokenCount})");
    }
}
```

**Expected output (yours will differ; token splits and names are illustrative):**

```text
Is cataract surgery covered under the Gold policy?
  chars=50, words=8, tokens=10, chars/token=5.0
  Is| cat|ar|act| surgery| covered| under| the| Gold| policy?   (exact split depends on the tokenizer)

Claim 1002 for Ravi Kumar at Lifeline Hospital: INR 120000, status Pending.
  chars=75, words=12, tokens=19, chars/token=3.9
  ...

{"claimId":1007,"patient":"Kavya Nair","amount":15000}
  chars=54, words=2, tokens=17, chars/token=3.2
  ...

Post-operative physiotherapy following cholecystectomy.
  chars=55, words=4, tokens=11, chars/token=5.0
  ...

Temperature 0:
  run 1: ClaimBuddy  (in=38, out=4)
  run 2: ClaimBuddy  (in=38, out=4)
  run 3: ClaimBuddy  (in=38, out=4)
Temperature 1.2:
  run 1: ClaimPal  (in=38, out=4)
  run 2: Clara  (in=38, out=3)
  run 3: QuickClaim Helper  (in=38, out=5)
```

**What to notice**

- Words badly predict tokens for JSON and numbers; JSON has only 2 "words" but many tokens.
- Medical terms split into several tokens.
- Temperature 0 gives the same (or nearly the same) answer each run; 1.2 varies.
- `Usage` reports real token counts from the model's own tokenizer, which is the number you are billed on. Some providers or local runtimes may not report usage for every call, hence the `?.`.

## 13. Practice

1. **Easy: Estimate tokens.** Using the ¾-word rule, estimate the tokens in a 600-word policy document. Then count with the demo tokenizer and compare.
   *Solution sketch:* about 800 tokens; the real count may be 10–30% different, more if the text has numbers and codes.
2. **Easy: Explain statelessness.** Write two sentences explaining to a teammate why the chatbot "forgot" the user's name after a restart.
   *Solution sketch:* the model keeps no memory; the history lived in an in-memory list that was lost on restart, so it was not sent with the next request.
3. **Medium: Finish reasons.** Call a model with `MaxOutputTokens = 15` asking for a 200-word summary. Print `response.FinishReason`. Then raise the limit and compare.
   *Hint:* a truncated answer shows a "length" finish reason (`ChatFinishReason.Length`).
4. **Medium: Temperature table.** Run the same "draft a one-line apology email to a hospital" prompt five times each at 0, 0.7 and 1.2. Describe the differences.
5. **Hard: Context budget.** A model has an (illustrative) 8,000-token window. Your system prompt is 500 tokens, each policy chunk is 400 tokens, and you need up to 800 tokens for the answer and about 1,500 for conversation history. How many chunks can you send?
   *Solution sketch:* 8000 − 500 − 800 − 1500 = 5200 → 13 chunks (5200 / 400). Leave a safety margin, so send about 10.
6. **Hard: Hallucination hunt.** Ask a model (without any documents) "What is the room rent limit under the Gold policy of TechNotes Health Insurance?" Record the answer, then explain why it is unreliable and which two techniques from section 6 fix it.
   *Solution sketch:* the model cannot know a fictional insurer's policy; it will invent or refuse. Fix with RAG over the policy PDF plus a "say I don't know" instruction and citations.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Models read and write **tokens**; prices, context windows and rate limits are measured in tokens. Roughly 1 token ≈ ¾ English word, but measure.
- The **context window** holds everything in one request: system prompt, history, documents, tools and the answer.
- LLMs predict the next token repeatedly; they generate plausible text, not verified truth.
- **Temperature/top-p** control randomness; low for factual tasks. Some newer models fix or ignore them.
- **Roles:** system (your rules), user (the request), assistant (model replies), tool (tool results).
- Hallucinations are inherent; reduce them with grounding, an "I don't know" option, citations, tools, validation and human review.
- Models have a **knowledge cutoff** and never know your private data unless you send it.
- **Reasoning models** think before answering; control cost with effort/budget settings and leave room in max output tokens.
- Bigger models are smarter but slower and pricier; choose the smallest that passes your evaluations.
- The API is **stateless**: your app resends the history every time, so cost grows with conversation length.

**Cheat sheet**

```text
1 token ~ 3/4 English word ~ 4 characters (rough; code, JSON, numbers, non-English use more)
Cost   = input_tokens x input_price + output_tokens x output_price  (output usually pricier)
Window = system + history + documents + tool defs + answer  <= context limit

Loop: tokens -> probabilities -> sample one -> append -> repeat until stop/max tokens
Finish reason: stop (done) | length (cut off: raise MaxOutputTokens) | tool call | content filter

Temperature: 0-0.3 extract/classify/summarise | 0.3-0.7 drafting | 0.8+ brainstorming
             (some models fix or ignore it; check docs)

Roles: System (rules) | User (task) | Assistant (previous replies) | Tool (results)
Hallucinations: ground (RAG) + "say I don't know" + cite + tools + validate + human review
Stateless: send full history every call; trim or summarise long chats
Models: large (smart, slow, costly) | medium | small (fast, cheap) -> smallest that passes evals
```

```csharp
var r = await chat.GetResponseAsync(prompt, new ChatOptions { Temperature = 0, MaxOutputTokens = 300 });
Console.WriteLine($"{r.FinishReason} in={r.Usage?.InputTokenCount} out={r.Usage?.OutputTokenCount}");
int tokens = TiktokenTokenizer.CreateForModel("gpt-4o").CountTokens(text);   // approximate for other model families
```

**Checklist**

- [ ] Explain what a token is and why billing uses tokens
- [ ] Estimate token counts and measure them in C#
- [ ] Explain the context window and what must fit in it
- [ ] Walk through next-token prediction for a short sentence
- [ ] Choose temperature for extraction vs drafting, and know some models ignore it
- [ ] Name the four message roles and their purpose
- [ ] List five ways to reduce hallucinations
- [ ] Explain knowledge cutoff and how RAG/tools work around it
- [ ] Explain when to use a reasoning model and what effort settings do
- [ ] Explain why the API is stateless and its cost implications

**Interview questions (short answers)**

1. **What is a token?** A chunk of text from the model's vocabulary (word, part of a word or punctuation); models process and are billed in tokens.
2. **Why do different models give different token counts for the same text?** Each model family has its own tokenizer and vocabulary.
3. **What is a context window?** The maximum tokens per request, covering the input (system prompt, history, documents, tools) and the output.
4. **How does an LLM generate text?** It repeatedly predicts a probability distribution over the next token, samples one, appends it and continues until a stop condition.
5. **What does temperature do?** It scales randomness in token selection: low is focused and repeatable, high is varied and creative.
6. **Temperature vs top-p?** Temperature reshapes all probabilities; top-p restricts choice to the smallest set of tokens covering probability p. Usually tune one, not both.
7. **What is a system prompt?** Developer instructions that set the model's role, rules and output format for the conversation.
8. **Why do LLMs hallucinate?** They generate plausible continuations without a built-in fact check, especially when information is missing or the prompt is vague.
9. **How do you reduce hallucinations?** Ground answers in retrieved data, allow "I don't know", require citations, use tools for facts, lower temperature, validate output and keep humans in the loop.
10. **What is a knowledge cutoff?** The date the training data ends; the model knows nothing reliable after it.
11. **What is a reasoning model?** A model that generates intermediate reasoning before answering, improving complex tasks at higher cost and latency, often controlled by an effort or budget setting.
12. **Is the chat API stateful?** No. Each call is independent; the app sends the conversation history every time.
13. **What does finish reason "length" mean?** The output hit the max token limit and was cut off.
14. **How do you choose a model size?** Prove the feature with a capable model, then evaluate smaller ones and use the smallest that meets the quality bar, possibly routing hard cases to a larger model.
15. **Why might output differ at temperature 0?** Hosted inference can be slightly non-deterministic due to batching and parallel computation, so design for small variations.
