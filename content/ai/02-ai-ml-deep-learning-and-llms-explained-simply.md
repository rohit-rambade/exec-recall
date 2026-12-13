# AI, ML, Deep Learning & LLMs Explained Simply

This page untangles the buzzwords: artificial intelligence, machine learning, deep learning, generative AI and large language models. No maths, just clear definitions, analogies and the handful of ideas you need to build AI features in C# with confidence.

**What you'll learn**

- How AI, ML, deep learning, generative AI and LLMs relate (they are nested, not competing)
- How a machine "learns from examples", using a spam filter
- The three main kinds of learning in one paragraph each
- What a neural network is, without maths
- Training vs inference, and what a model file actually contains
- Foundation models, open-weight vs closed models
- Where .NET fits: consuming models, ML.NET and ONNX
- Common myths, real limits and a 25-term glossary

**Prerequisites:** The AI Engineer Roadmap for .NET Developers (page 01).

## 1. The Big Picture: Nested Circles

These terms are not alternatives; each one is a smaller part of the one before it.

```mermaid
graph TD
  AI["Artificial Intelligence: machines doing tasks that seem to need intelligence"] --> ML["Machine Learning: learning patterns from examples instead of hand-written rules"]
  ML --> DL["Deep Learning: ML using large neural networks with many layers"]
  DL --> GEN["Generative AI: deep learning models that create new text, images, audio, code"]
  GEN --> LLM["Large Language Models: generative models trained on huge amounts of text"]
```

**Analogy:** vehicle → car → electric car → electric SUV → a specific model. Every LLM is generative AI, deep learning, ML and AI. Not every AI system is an LLM.

| Term | Plain-English definition | Example | Claims platform example |
| --- | --- | --- | --- |
| **Artificial intelligence (AI)** | Any technique that lets a computer do something we would call "intelligent" | Chess engine, route planner, rule-based expert system | A rule engine that flags claims over the policy limit |
| **Machine learning (ML)** | A subset of AI where the computer learns patterns from example data instead of following rules a person wrote | Spam filter, price prediction, fraud scoring | Predicting which claims are likely to be fraudulent from past claims |
| **Deep learning (DL)** | ML using **neural networks** with many layers, good at messy data like images, audio and text | Face recognition, speech-to-text | Reading a scanned hospital bill (OCR) |
| **Generative AI** | Deep learning models that **produce** new content rather than just a label or number | Image generators, music generators, chatbots | Drafting an email to a hospital asking for missing documents |
| **Large language model (LLM)** | A generative model trained on enormous amounts of text to predict the next piece of text; can chat, summarise, translate, write code | GPT family, Claude, Llama, Phi, Gemini | The Claims Assistant: summaries, Q&A, extraction |

**Why this matters for you:** most AI engineering today uses LLMs, but not every problem needs one. A rule (`if amount > limit`) or a small ML model can be cheaper, faster and more predictable. Page 28, "Classic Machine Learning with ML.NET", covers when to choose classic ML.

## 2. Rules vs Learning: How Machine Learning Works

**Traditional programming:** you write the rules, give the program data, and it produces answers.

**Machine learning:** you give the program data **and the answers** (examples), and it works out the rules (a model). Then you use that model on new data.

```mermaid
graph LR
  subgraph Traditional
    R1["Rules (your code)"] --> P1["Program"]
    D1["Data"] --> P1
    P1 --> A1["Answers"]
  end
  subgraph MachineLearning["Machine learning"]
    D2["Data"] --> T2["Training"]
    A2["Answers (labels)"] --> T2
    T2 --> M2["Model (learned rules)"]
  end
```

### The spam filter analogy

Imagine writing a spam filter by hand:

```csharp
bool IsSpam(string email) =>
    email.Contains("WIN A PRIZE") || email.Contains("click here now") || email.Contains("lottery");
```

Spammers change their wording, so you keep adding rules forever. The ML approach instead:

1. **Collect examples.** 10,000 emails, each **labelled** "spam" or "not spam" by people clicking "Report spam".
2. **Train.** An algorithm looks at the examples and learns which words, senders and patterns tend to appear in spam. It adjusts internal numbers (**weights**) until its guesses match the labels as often as possible.
3. **Predict.** A new email arrives; the model outputs "92% likely spam".
4. **Improve.** When users report mistakes, those become new examples for the next training run.

Nobody wrote "lottery means spam". The model discovered it from examples. That is the core idea of machine learning: **learning patterns from examples**.

**Key word: label.** A label is the correct answer attached to an example ("spam", "fraud", "45000"). Data with labels is called **labelled data**, and getting good labels is often the hardest part of ML.

## 3. Three Ways Machines Learn

**Supervised learning.** The model learns from labelled examples: inputs paired with correct answers. It is like a student with an answer key. Spam detection, predicting a claim amount from the treatment type, and classifying complaints into "billing / delay / rejection" are all supervised. Most business ML is supervised, and it is what ML.NET's "classification" and "regression" tasks do.

**Unsupervised learning.** The model gets data **without** labels and finds structure on its own, such as groups of similar items or unusual outliers. It is like sorting a pile of mixed photos into piles without being told the categories. Grouping hospitals by billing patterns, or spotting claims that look unlike any others (anomaly detection), are unsupervised. Embeddings, which you will use for semantic search on page 09, are closely related to this idea of "finding similarity without labels".

**Reinforcement learning.** The model (an **agent**) takes actions, receives rewards or penalties, and learns a strategy that earns the most reward over time. It is like training a dog with treats or learning a video game by trial and error. Game-playing AIs and robotics use it heavily. A variant using human feedback (people rating which answers are better) is part of how chat models are tuned to be helpful and polite.

| Type | Has labels? | Typical question | Example |
| --- | --- | --- | --- |
| Supervised | Yes | "What is the right answer for this input?" | Is this claim fraudulent? |
| Unsupervised | No | "What groups or oddities are in this data?" | Which hospitals bill similarly? |
| Reinforcement | Rewards instead | "Which action gets the best long-term result?" | Tuning a chatbot from human ratings |

**Where do LLMs fit?** They are first trained with **self-supervised learning**: the "label" is simply the next word in real text, so no human labelling is needed. That is why they can learn from trillions of words. They are then fine-tuned with supervised examples and human feedback to follow instructions.

## 4. Neural Networks Without Maths

A **neural network** is a function made of many simple, connected units arranged in layers. Each connection has a **weight** (a number) that says how much one unit influences the next.

**Analogy: a committee of committees.** Imagine deciding whether a photo shows a cat.

- The first layer is a room of junior clerks. Each looks for one tiny thing: an edge here, a patch of colour there.
- The second layer is supervisors who combine clerks' reports: "these edges form a curve", "this looks like fur".
- Later layers are managers combining those: "pointy ears", "whiskers".
- The final layer is the director who says "87% cat".

Each person's "trust" in each report is a weight. **Training** means showing thousands of labelled photos and nudging every weight slightly each time the committee gets it wrong, until it is usually right. Nobody tells the clerks what to look for; useful patterns emerge from the adjustments.

```mermaid
graph LR
  I["Input (pixels, words)"] --> L1["Layer 1: simple patterns"]
  L1 --> L2["Layer 2: combinations"]
  L2 --> L3["Layer 3: higher-level features"]
  L3 --> O["Output (cat 87%)"]
```

**"Deep"** learning just means many layers. Modern LLMs have dozens to over a hundred layers and billions of weights. They use an architecture called the **transformer** (introduced in 2017), whose key trick, **attention**, lets every word look at every other word in the text to decide what matters. When you read "The claim was rejected because **it** lacked a discharge summary", attention is what lets the model work out that "it" means "the claim".

You do not need to know more than this to build applications. Page 03 explains what an LLM does at the moment you call it.

## 5. Training vs Inference

These two words come up constantly.

| | Training | Inference |
| --- | --- | --- |
| What happens | The model's weights are adjusted using lots of example data | The finished model is used to produce an answer; weights do not change |
| Who does it | Model providers (OpenAI, Anthropic, Meta, Microsoft...) or ML engineers | You, every time you call the API |
| Cost | Very high for LLMs: huge GPU clusters for weeks or months | Small per call: priced per token |
| How often | Rarely (new model versions) | Millions of times a day |
| Analogy | Years at medical school | A doctor seeing one patient |

As an AI engineer you almost always do **inference**. When you call `GetResponseAsync`, the model reads your prompt and produces an answer using fixed weights. It does not "learn" from your call.

**Fine-tuning** sits in between: you take an already-trained model and train it a little more on your own examples. It is covered on page 29, "Fine-Tuning vs RAG vs Prompting". For most business problems, prompting and RAG come first.

## 6. What Is a "Model" File, Actually?

A trained model is mostly **a very large list of numbers (the weights)** plus a description of the network shape that uses them.

**Analogy:** a recipe book (the architecture: "mix these, then bake") plus a giant table of exact quantities (the weights). The same recipe with different quantities gives a very different cake.

What you would see if you downloaded an open model:

| File | What it contains |
| --- | --- |
| `model.safetensors` or `.gguf` or `.onnx` | The weights: billions of numbers, often several GB |
| `config.json` | Architecture details: number of layers, sizes |
| `tokenizer.json` | How to split text into tokens (page 03) |
| Licence file | What you are allowed to do with it |

**Size intuition (illustrative):** a "7B" model has about 7 billion weights. Stored as 16-bit numbers that is about 14 GB; **quantised** (compressed to 4-bit numbers with a small quality loss) it shrinks to roughly 4 GB, which is why it can run on a laptop with Ollama. The largest hosted models are much bigger, and their exact sizes are usually not published.

**Important:** the model file contains no database of facts, no copy of the internet and no code you can read. Knowledge is spread across the weights as patterns. That is why you cannot "look up" what a model knows, and why it can produce confident but wrong answers.

## 7. Foundation Models, Open-Weight and Closed Models

A **foundation model** is a large model trained on broad data that can be adapted to many tasks: chat, summarising, coding, translation. LLMs like Claude, GPT and Llama are foundation models. Before them, you trained one model per task; now one model does hundreds of tasks from instructions alone.

| | Closed (hosted) models | Open-weight models |
| --- | --- | --- |
| Examples | Claude (Anthropic), GPT family (OpenAI), Gemini (Google) | Llama (Meta), Phi (Microsoft), Mistral, Qwen family (names at the time of writing) |
| How you use them | Call the provider's API (or a cloud like Azure / Microsoft Foundry) | Download the weights and run them yourself (Ollama, ONNX, your own GPU server) or use a hosted version |
| Quality | Usually the most capable | Improving fast; small ones are good for simple tasks |
| Cost model | Pay per token | Pay for your hardware and electricity |
| Privacy | Data goes to the provider (check their data-processing terms) | Data can stay on your machine or network |
| Ops effort | Low: no servers | Higher: you run and scale it |
| Licence | Terms of service | Model licence (some restrict commercial use; read it) |

**"Open-weight" vs "open source":** open-weight means you can download the weights. It does not always mean the training data or code is public, or that any use is allowed. Read the licence.

**For the Claims Assistant:** use a capable hosted model (for example Claude or an Azure OpenAI deployment) for complex reasoning and drafting, and consider a small local model for cheap tasks or when data must not leave your network. Page 27 covers local models in depth.

## 8. Where .NET Fits

There are three main ways a .NET developer works with AI models:

| Approach | What it is | When to use | Page |
| --- | --- | --- | --- |
| **Consume hosted or local LLMs** | Call models through `Microsoft.Extensions.AI` (`IChatClient`) with provider SDKs: `OpenAI`, `Azure.AI.OpenAI`, `Anthropic`, `OllamaSharp` | Chat, summaries, extraction, RAG, agents: most AI engineering | 04, 05 onwards |
| **ML.NET** | Microsoft's library for training and running classic ML models in C# (classification, regression, anomaly detection, recommendations) | Structured, tabular data with labels: fraud scores, claim amount prediction | 28 |
| **ONNX Runtime** | Runs models saved in the open ONNX format inside your .NET process (CPU or GPU) | Run a specific model locally without a separate server, e.g. a small embedding model or a model exported from Python | 27 |

```csharp
// The shape you will use most: one interface, any provider (full setup on pages 04 and 05)
using Microsoft.Extensions.AI;

IChatClient chat = /* Ollama, OpenAI, Azure OpenAI or Claude, from configuration */;
ChatResponse response = await chat.GetResponseAsync("Explain 'cashless claim' in one sentence.");
Console.WriteLine(response.Text);
```

```csharp
// ML.NET shape (page 28): train a classic model on labelled rows
// dotnet add package Microsoft.ML
using Microsoft.ML;

var ml = new MLContext();
// IDataView data = ml.Data.LoadFromTextFile<ClaimRow>("claims.csv", hasHeader: true, separatorChar: ',');
// var pipeline = ml.Transforms.Concatenate("Features", "Amount", "HospitalId")
//     .Append(ml.BinaryClassification.Trainers.SdcaLogisticRegression(labelColumnName: "IsFraud"));
// var model = pipeline.Fit(data);   // training
```

The first snippet is inference on a foundation model; the second is training your own small model. Both are AI, but they solve different problems.

## 9. Common Myths

| Myth | Reality | What to do |
| --- | --- | --- |
| **"It knows facts like a database."** | It learned patterns of text. It often reproduces facts correctly, but it can blend, misremember or invent them. | Give it the facts in the prompt (RAG, page 11) and ask for citations. |
| **"It's always right if it sounds confident."** | Fluency is not accuracy. A wrong answer is written in the same confident style as a right one. These invented answers are called **hallucinations**. | Validate outputs, use low temperature for factual tasks, keep a human in the loop. |
| **"It learns from every chat."** | The API model's weights do not change when you call it. Within a conversation it only "remembers" what your app sends back each time. Some consumer apps may use conversations to improve future models, depending on settings and terms; business APIs usually do not by default. | Check the provider's data-use terms. Build memory yourself (page 19). |
| **"It understands like a person."** | It is very good at language, but has no experiences, goals or awareness of your business. | Give explicit context and rules. |
| **"Bigger model is always better."** | Bigger is usually smarter but slower and more expensive. Many tasks work fine on small models. | Measure with an evaluation set (page 20) and choose the smallest model that passes. |
| **"AI will replace the need for code."** | Real products still need auth, data access, validation, testing, monitoring and security. | That is your job as an AI engineer. |
| **"It can do maths and counting reliably."** | LLMs can slip on arithmetic and counting because they work with tokens, not numbers. | Do calculations in C#; let the model call a tool for exact maths. |

## 10. Real Limits to Design Around

- **Hallucinations.** Models can produce plausible but false statements, citations or numbers.
- **Knowledge cutoff.** A model knows nothing about events after its training data ended, and nothing about your private data unless you send it.
- **Context window.** It can only "see" a limited amount of text per request (page 03).
- **Non-determinism.** The same prompt can give different answers on different runs.
- **Bias.** Models reflect patterns, including unfair ones, from their training data. Watch for this in anything affecting people, such as claims decisions.
- **Prompt injection.** Text inside a document can contain instructions that try to hijack the model (page 21, "AI Safety & Security").
- **Cost and latency.** Every call costs money and can take seconds.
- **Privacy.** Anything you send leaves your system (unless the model is local). Claims data contains PII/PHI; minimise and mask it.

**Design consequence for the Claims Assistant:** the model drafts, summarises and suggests; C# code checks numbers and rules; a human makes decisions.

## 11. Glossary (25 Terms)

| Term | Meaning |
| --- | --- |
| **Artificial intelligence (AI)** | Computers doing tasks that seem to need intelligence |
| **Machine learning (ML)** | Learning patterns from example data instead of hand-written rules |
| **Deep learning** | ML using neural networks with many layers |
| **Generative AI** | Models that create new content: text, images, audio, code |
| **Large language model (LLM)** | A generative model trained on huge amounts of text to predict the next token |
| **Model** | The trained artefact: architecture plus learned weights |
| **Weights (parameters)** | The numbers inside a model that are adjusted during training |
| **Neural network** | Layers of simple connected units whose connections have weights |
| **Transformer** | The neural network architecture behind modern LLMs, built around attention |
| **Attention** | The mechanism letting each token weigh how relevant every other token is |
| **Training** | Adjusting weights using example data |
| **Inference** | Using a trained model to produce output; weights stay fixed |
| **Label** | The correct answer attached to a training example |
| **Supervised learning** | Learning from labelled examples |
| **Unsupervised learning** | Finding structure in unlabelled data |
| **Reinforcement learning** | Learning from rewards for actions |
| **Foundation model** | A large general model adaptable to many tasks |
| **Open-weight model** | A model whose weights you can download and run |
| **Fine-tuning** | Training an existing model further on your own examples |
| **Token** | A chunk of text (part of a word, a word or punctuation) that models read and write |
| **Context window** | The maximum number of tokens a model can consider in one request |
| **Prompt** | The input text and instructions you send to a model |
| **Hallucination** | A confident but false or invented output |
| **Embedding** | A list of numbers representing the meaning of text, used for similarity search |
| **Quantisation** | Compressing weights to fewer bits so a model is smaller and faster, with some quality loss |

## 12. Practice

1. **Easy: Classify the systems.** For each, say AI only, ML, deep learning or LLM: (a) a rule that rejects claims older than 90 days, (b) a model trained on past claims to score fraud, (c) OCR on a scanned bill, (d) a chatbot answering policy questions.
   *Solution sketch:* (a) AI (rule-based, not ML), (b) ML (supervised), (c) deep learning, (d) LLM (generative AI).
2. **Easy: Spam filter in your own words.** Explain to a non-technical colleague, in five sentences, how a spam filter learns.
   *Hint:* examples, labels, adjusting, predicting, improving.
3. **Medium: Supervised or unsupervised?** For the claims platform, write one supervised and one unsupervised problem, stating the input and (if any) the label.
   *Solution sketch:* supervised: input = claim fields, label = "was fraud"; unsupervised: cluster hospitals by average bill per procedure and look for outliers.
4. **Medium: Myth-buster.** Ask a chat model (any provider or Ollama) "What is the claim status of claim 1002?". Explain why its answer cannot be trusted and what the app must do instead.
   *Solution sketch:* the model has no access to `TechNotesDb`; it will refuse or invent. The app must look up the status in the database, or give the model a tool (page 14).
5. **Hard: Choose the approach.** For each task pick rules, ML.NET, or an LLM and justify: (a) flag claims over the policy limit, (b) predict claim amount from treatment code, (c) draft a polite email to a hospital, (d) detect duplicate claims with slightly different wording.
   *Solution sketch:* (a) rules (exact and auditable), (b) ML.NET regression, (c) LLM, (d) embeddings similarity plus rules, possibly an LLM to explain.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- AI ⊃ ML ⊃ deep learning ⊃ generative AI ⊃ LLMs: nested, not competing.
- ML learns rules from labelled examples; traditional code follows rules you write.
- Supervised (labels), unsupervised (no labels), reinforcement (rewards).
- Neural networks are layers of weighted connections; training nudges the weights.
- Training is expensive and rare; inference is what you do on every API call, and it does not change the model.
- A model file is mostly weights; it is not a database of facts.
- Open-weight models can run locally; closed models are called through APIs. Check licences and data terms.
- In .NET: `IChatClient` for LLMs, ML.NET for classic ML, ONNX Runtime for running exported models in-process.
- Design around hallucinations, cutoffs, context limits, non-determinism, bias, injection, cost and privacy.

**Cheat sheet**

```text
AI            any "intelligent" behaviour (even rules)
 ML           learns patterns from examples
  Deep        many-layer neural networks (images, audio, text)
   GenAI      creates new content
    LLM       text in -> next tokens out (chat, summarise, extract, code)

Supervised    examples + labels      -> fraud yes/no, claim amount
Unsupervised  examples, no labels    -> clusters, anomalies
Reinforcement actions + rewards      -> strategies, tuning from human ratings

Training  = adjust weights (provider, expensive, rare)
Inference = use weights   (you, per token, every call)
Model     = architecture + weights (GB of numbers), not a fact database

.NET: IChatClient (LLMs) | ML.NET (classic ML) | ONNX Runtime (local models in-process)
Never trust: facts without sources, maths without code, decisions without a human
```

**Checklist**

- [ ] Draw the nested AI → ML → DL → GenAI → LLM diagram from memory
- [ ] Explain ML with the spam filter analogy
- [ ] Define supervised, unsupervised and reinforcement learning with one example each
- [ ] Explain a neural network and training without maths
- [ ] Explain training vs inference and why your API calls do not change the model
- [ ] Describe what is inside a model file
- [ ] Compare open-weight and closed models (cost, privacy, quality, ops)
- [ ] Name the three ways .NET works with models
- [ ] Correct three common myths about LLMs

**Interview questions (short answers)**

1. **What is the difference between AI and ML?** AI is the broad goal of intelligent behaviour (including rules); ML is the subset where behaviour is learned from data.
2. **What is deep learning?** ML using neural networks with many layers, especially good for unstructured data like text, images and audio.
3. **What is an LLM?** A large transformer-based model trained on huge text corpora to predict the next token, which lets it chat, summarise, extract and write code.
4. **Supervised vs unsupervised learning?** Supervised learns from labelled examples to predict answers; unsupervised finds structure such as clusters or anomalies in unlabelled data.
5. **What is a neural network weight?** A number on a connection between units that controls its influence; training adjusts weights to reduce errors.
6. **Training vs inference?** Training adjusts a model's weights using data; inference uses the fixed weights to produce outputs.
7. **Does an LLM learn from my API calls?** Not during the call; the weights are fixed. Conversation memory exists only because your app resends history. Data-retention and training policies depend on the provider's terms.
8. **What is a foundation model?** A large general-purpose model trained on broad data that can be adapted to many tasks through prompting or fine-tuning.
9. **Open-weight vs closed model?** Open-weight models can be downloaded and run yourself (subject to licence); closed models are accessed only through the provider's API.
10. **What is quantisation?** Storing weights with fewer bits (e.g. 4-bit) to shrink memory and speed up inference at some quality cost.
11. **What is a hallucination?** A fluent, confident output that is false or invented; reduce it with grounding (RAG), clear instructions, validation and human review.
12. **When would you use ML.NET instead of an LLM?** For structured, tabular prediction tasks with labelled data, like fraud scores or amount prediction, where a small model is cheaper, faster and more predictable.
13. **What is the transformer's key idea?** Attention: each token weighs the relevance of every other token, capturing context across the whole input.
14. **Why can't you look up facts inside a model?** Knowledge is spread across billions of weights as statistical patterns, not stored as records.
