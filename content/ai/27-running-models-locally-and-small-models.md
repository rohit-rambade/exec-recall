# Running Models Locally & Small Models

How to run language models on your own machine from C#: why you would, which small models exist, what parameters and quantisation mean, what hardware you need, and how to use Ollama, LM Studio, Foundry Local, ONNX Runtime GenAI and .NET Aspire, ending with a hybrid local-plus-cloud design for the Claims Assistant.

**What you'll learn**

- When local models are the right choice, and their honest limits
- Small language model families and how to read names like "3B Q4_K_M"
- Quantisation explained simply, and a hardware sizing table
- Ollama in depth: pull, run, Modelfile, REST API, and `OllamaSharp` as an `IChatClient` and embedding generator
- LM Studio, Foundry Local and ONNX Runtime GenAI in brief
- Running Ollama in Docker and in .NET Aspire
- Benchmarking local vs cloud, a hybrid design, and open-weight licensing

**Prerequisites:** "Setting Up: Keys, Models & Local AI" (installing Ollama), "Your First Chat App with Microsoft.Extensions.AI" and "Embeddings & Semantic Search".

> Model names, sizes, tool versions and package APIs in this area change monthly. Names here are examples at the time of writing; check each project's model library and README.

## 1. Why Run Models Locally (and Why Not)

A **local model** is a model whose weights (the learned numbers) are downloaded to your machine and run there. Nothing is sent to a cloud provider.

**Reasons to go local:**

| Reason | What it means for the Claims Assistant |
| --- | --- |
| **Privacy** | Claim notes with PHI never leave your network; useful for redaction or classification before anything goes to the cloud |
| **Offline** | Works on a train, in a secure lab, or in an air-gapped environment |
| **Cost** | No per-token bill; good for experiments, unit tests and high-volume simple tasks (you pay in hardware and electricity) |
| **Learning** | Free, fast iteration; you can see how prompts behave on weaker models |
| **Control** | Pin an exact model version forever; no surprise retirement |

**Limits to be honest about:**

- **Quality:** a 3–8 billion parameter model on a laptop is noticeably weaker than frontier cloud models (such as `claude-opus-5-5` or large GPT models) at reasoning, long documents and reliable tool calling.
- **Speed:** on a CPU-only laptop, a few tokens per second is common for mid-size models.
- **Context size:** local runtimes often default to small context windows (a few thousand tokens) unless you raise them, which costs memory.
- **Operations:** in production you own the GPU servers, scaling, patching and monitoring.
- **Features:** structured output, tool calling and vision vary by model and runtime.

**Rule of thumb:** local for development, tests, privacy pre-processing and simple high-volume tasks; cloud for hard reasoning and user-facing quality.

## 2. Small Language Models

A **small language model (SLM)** is an LLM with relatively few parameters (roughly under ~15 billion), designed to run on modest hardware. **Parameters** are the adjustable numbers inside the model; more parameters generally means more knowledge and capability, but also more memory and slower answers.

**Analogy:** a pocket dictionary vs a 20-volume encyclopaedia. The pocket one is fast and portable and answers most everyday questions; for obscure or complex ones you need the big set.

Families you'll see (examples; sizes and versions change, check the model pages):

| Family | Publisher | Typical sizes (examples) | Notes |
| --- | --- | --- | --- |
| **Phi** (e.g. `phi4-mini`, Phi-4) | Microsoft | ~3.8B, ~14B | Strong for size at reasoning; MIT-licensed versions; also on Azure AI Foundry |
| **Llama** (e.g. `llama3.2`, Llama 3.1 8B) | Meta | 1B, 3B, 8B, 70B+ | Very popular; custom community licence |
| **Qwen** (e.g. Qwen 2.5 / Qwen 3 family) | Alibaba | 0.5B – 72B | Good multilingual and coding variants; check licence per size |
| **Gemma** | Google | ~1B – 27B | Gemma terms of use |
| **Mistral** (e.g. Mistral 7B, Mistral Small) | Mistral AI | 7B, ~24B | Several Apache 2.0 models |
| **Embedding models** (e.g. `nomic-embed-text`, `all-minilm`) | Various | tiny (tens to hundreds of millions) | Turn text into vectors; run fast even on CPU |

**Reading a model name:** `llama3.1:8b-instruct-q4_K_M` means family Llama 3.1, 8 billion parameters, **instruct** (tuned to follow chat instructions, which is what you want; "base" models just continue text), quantised to 4-bit with the K_M scheme.

## 3. Parameters and Quantisation, Simply

Each parameter is a number. Stored at full precision (16-bit floats, "FP16"), each takes 2 bytes:

- 8B parameters × 2 bytes ≈ **16 GB** just for the weights. Too big for most laptops.

**Quantisation** stores each number with fewer bits, accepting a small loss of precision.

**Analogy:** saving a photo as a high-quality JPEG instead of a RAW file. It's much smaller and looks almost the same; squeeze too hard and you see artefacts.

| Format | Bits per weight | 8B model size (approx.) | Quality vs FP16 |
| --- | --- | --- | --- |
| FP16 / BF16 | 16 | ~16 GB | Reference |
| Q8 (8-bit) | 8 | ~8.5 GB | Almost identical |
| Q6_K | ~6.5 | ~6.6 GB | Very close |
| Q5_K_M | ~5.5 | ~5.7 GB | Close |
| **Q4_K_M** (common default) | ~4.5–5 | ~4.9 GB | Small loss; the usual sweet spot |
| Q3 / Q2 | 3 / 2 | ~3–4 GB | Noticeable degradation |

(Sizes illustrative.) **GGUF** is the file format used by llama.cpp-based tools such as Ollama and LM Studio; it packs weights, tokenizer and metadata into one file.

**Memory needed ≈ model file size + context (KV cache) + overhead.** The **KV cache** is the model's working memory for the current conversation; it grows with context length. A 4K-token context adds a little; a 32K+ context can add several GB.

**Practical guidance:** prefer a **bigger model at Q4** over a **smaller model at Q8** when memory is the limit; quality usually tracks parameter count more than precision.

## 4. Hardware Guide

Illustrative; real speed depends on the exact chip, quantisation, context length and runtime version.

| Model size (Q4) | RAM/VRAM needed (approx.) | CPU-only laptop | Consumer GPU (8–12 GB VRAM) | Apple Silicon (unified memory) |
| --- | --- | --- | --- | --- |
| 1–3B | 2–4 GB | Usable (≈ 10–25 tok/s) | Fast | Fast |
| 7–8B | 6–8 GB | Slow (≈ 3–10 tok/s) | Fast (≈ 40–80 tok/s) | Good on 16 GB+ |
| 12–14B | 10–12 GB | Very slow | Fits on 12 GB, tight | Good on 24–32 GB |
| 30–34B | 20–24 GB | Impractical | Needs 24 GB card | 32–64 GB machines |
| 70B | 40–48 GB | Impractical | Multiple GPUs | 64–128 GB machines |

- **CPU vs GPU:** generation speed is mostly limited by **memory bandwidth** (how fast weights can be read). GPUs have far more bandwidth than system RAM, hence much faster.
- **Apple Silicon:** CPU and GPU share "unified memory", so a 32 GB Mac can load models that a 12 GB GPU can't.
- **Partial offload:** if a model doesn't fit in VRAM, runtimes split layers between GPU and CPU; it works but slows down.
- **NPUs:** newer "AI PC" chips include a neural processing unit. Support depends on the runtime (Foundry Local and ONNX Runtime target some NPUs; check current support).

**For learning on a typical 16 GB Windows laptop:** a 3–4B model (`llama3.2`, `phi4-mini`) for chat and `nomic-embed-text` / `all-minilm` for embeddings.

## 5. Ollama in Depth

**Ollama** is a free tool that downloads, manages and serves local models behind a simple REST API on `http://localhost:11434`. It uses llama.cpp under the hood.

### Command line basics

```bash
ollama --version
ollama pull llama3.2              # download (default tag, usually a ~3B Q4 build)
ollama pull phi4-mini
ollama pull nomic-embed-text      # embedding model
ollama list                       # installed models and sizes
ollama run llama3.2               # interactive chat in the terminal (/bye to exit)
ollama run llama3.2 "Explain a cashless claim in one sentence."
ollama ps                         # loaded models, memory, CPU/GPU split
ollama show llama3.2              # parameters, template, licence, context length
ollama rm phi4-mini               # delete
```

Example `ollama ps` output (illustrative):

```text
NAME               ID              SIZE      PROCESSOR          UNTIL
llama3.2:latest    a80c4f17acd5    3.5 GB    100% GPU           4 minutes from now
```

Models stay loaded for a few minutes after use (configurable with `OLLAMA_KEEP_ALIVE`), so the first request is slow (loading) and later ones are fast.

### Modelfile: your own model variant

A **Modelfile** is like a Dockerfile for a model: start from a base model and bake in a system prompt and parameters.

```text
# Modelfile.claims
FROM llama3.2
PARAMETER temperature 0.2
PARAMETER num_ctx 8192
SYSTEM """
You are an assistant for an insurance claims team.
Answer only from the provided context. If the context does not contain the answer, say "I don't know".
Never approve or reject claims; you only draft notes for a human officer.
"""
```

```bash
ollama create claims-llama -f Modelfile.claims
ollama run claims-llama "Can you approve claim 1002?"
```

```text
I can't approve or reject claims. I can summarise claim 1002's details for a claims officer to review.
```

`num_ctx` raises the context window (default is small in many versions; check `ollama show`). More context = more memory.

### The REST API

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "llama3.2",
  "messages": [{ "role": "user", "content": "What is a TPA in health insurance? One sentence." }],
  "stream": false
}'

curl http://localhost:11434/api/embed -d '{ "model": "nomic-embed-text", "input": ["cataract surgery"] }'
```

Ollama also exposes an **OpenAI-compatible** endpoint at `http://localhost:11434/v1`, so the `OpenAI` SDK can talk to it by changing the base URL (handy for testing code written for OpenAI).

### OllamaSharp as IChatClient

`OllamaSharp`'s `OllamaApiClient` implements `IChatClient` and `IEmbeddingGenerator<string, Embedding<float>>` from Microsoft.Extensions.AI (check the current version), so your app code doesn't change when you switch from cloud to local.

```bash
dotnet new console -n LocalChat && cd LocalChat
dotnet add package OllamaSharp
dotnet add package Microsoft.Extensions.AI
```

```csharp
using Microsoft.Extensions.AI;
using OllamaSharp;

IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

List<ChatMessage> history =
[
    new(ChatRole.System, "You are a concise assistant for an insurance claims team."),
    new(ChatRole.User, "Explain 'sum insured' in two sentences.")
];

await foreach (var update in chat.GetStreamingResponseAsync(history))
    Console.Write(update.Text);
Console.WriteLine();

// Embeddings with a separate client for the embedding model
IEmbeddingGenerator<string, Embedding<float>> embedder =
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text");

var vectors = await embedder.GenerateAsync(["Cataract surgery is covered after 2 years.", "Dental is excluded."]);
Console.WriteLine($"Dimensions: {vectors[0].Vector.Length}");
```

Example output (wording will vary):

```text
Sum insured is the maximum amount the insurer will pay for covered claims in a policy year. Once claims reach this limit, further costs are paid by the policyholder unless the policy has a restore or top-up benefit.
Dimensions: 768
```

**In ASP.NET Core**, register it like any other provider and keep the rest of the code identical:

```csharp
builder.Services.AddChatClient(_ => new OllamaApiClient(
        new Uri(builder.Configuration["Ollama:Endpoint"] ?? "http://localhost:11434"),
        builder.Configuration["Ollama:ChatModel"] ?? "llama3.2"))
    .UseFunctionInvocation()
    .UseLogging();
```

**Tool calling and structured output locally:** many recent local models support tools (`llama3.1+`, Qwen, Mistral variants), and Ollama supports JSON schema-constrained output. Smaller models get arguments wrong more often, so validate tool arguments and expect more retries.

## 6. LM Studio Briefly

**LM Studio** is a desktop app (Windows, macOS, Linux) with a GUI to browse, download and chat with GGUF models (and MLX models on Apple Silicon). It can run a **local server** with an OpenAI-compatible API (default `http://localhost:1234/v1`).

Use it when you want a visual way to compare models and quantisations, see memory use and tweak settings. From C#, point the OpenAI SDK at it:

```csharp
using System.ClientModel;
using Microsoft.Extensions.AI;
using OpenAI;

IChatClient chat = new OpenAIClient(
        new ApiKeyCredential("lm-studio"),                                 // any non-empty string
        new OpenAIClientOptions { Endpoint = new Uri("http://localhost:1234/v1") })
    .GetChatClient("<model-id-shown-in-LM-Studio>")
    .AsIChatClient();
```

Check LM Studio's licence terms for commercial/work use.

## 7. Foundry Local (Hedged)

**Foundry Local** is Microsoft's tool for running models on-device on Windows and macOS (in preview at the time of writing). It picks a model build optimised for your hardware (CPU, GPU or NPU) via ONNX Runtime and serves an OpenAI-compatible endpoint.

```bash
# Illustrative; command names and model aliases may change. Check the Foundry Local docs.
foundry model list
foundry model run phi-4-mini
foundry service status          # shows the local endpoint URL
```

From C#, there's a Foundry Local SDK/manager package to start the service and discover the endpoint (check the current package name), after which you use the OpenAI client with that endpoint, as with LM Studio. Its appeal for .NET shops: Microsoft-supported, hardware-aware, same models as in Azure AI Foundry's catalog for some families.

## 8. ONNX Runtime GenAI from C# (Hedged)

**ONNX** is an open format for ML models; **ONNX Runtime** is Microsoft's engine to run them, and **ONNX Runtime GenAI** adds the generation loop for LLMs. It runs in-process: no separate server, which suits desktop apps or services that must not open ports.

```bash
dotnet add package Microsoft.ML.OnnxRuntimeGenAI            # CPU
# or Microsoft.ML.OnnxRuntimeGenAI.Cuda / .DirectML for GPU (check current package names)
```

```csharp
// Illustrative: the API has changed between versions; check the ONNX Runtime GenAI C# samples.
using Microsoft.ML.OnnxRuntimeGenAI;

var modelPath = @"C:\models\phi-4-mini-onnx\cpu-int4";   // download an ONNX build of the model
using var model = new Model(modelPath);
using var tokenizer = new Tokenizer(model);

var prompt = "<|user|>What is a pre-authorisation in health insurance?<|end|><|assistant|>";
using var sequences = tokenizer.Encode(prompt);

using var options = new GeneratorParams(model);
options.SetSearchOption("max_length", 512);

using var generator = new Generator(model, options);
generator.AppendTokenSequences(sequences);
using var stream = tokenizer.CreateStream();

while (!generator.IsDone())
{
    generator.GenerateNextToken();
    Console.Write(stream.Decode(generator.GetSequence(0)[^1]));
}
```

Note the prompt includes the model's **chat template** tokens (`<|user|>`, etc.), which servers like Ollama normally apply for you. Microsoft has also published `IChatClient` integrations for ONNX Runtime GenAI (check whether this is current) so you can avoid hand-writing templates.

## 9. Ollama in Docker and .NET Aspire

### Docker

```bash
# CPU
docker run -d --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama

# NVIDIA GPU (needs the NVIDIA Container Toolkit / WSL2 GPU support)
docker run -d --gpus=all --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama

docker exec -it ollama ollama pull llama3.2
```

The named volume `ollama` keeps downloaded models between container restarts (models are GBs; don't re-download each time).

### .NET Aspire

Aspire's community toolkit has an Ollama hosting integration (package `CommunityToolkit.Aspire.Hosting.Ollama`; API hedged, check its README). It starts the container, pulls models and injects the connection into your API.

```bash
dotnet add Claims.AppHost package CommunityToolkit.Aspire.Hosting.Ollama
dotnet add Claims.Api package CommunityToolkit.Aspire.OllamaSharp
```

```csharp
// Claims.AppHost/Program.cs (illustrative)
var builder = DistributedApplication.CreateBuilder(args);

var ollama = builder.AddOllama("ollama")
    .WithDataVolume()               // keep models between runs
    .WithGPUSupport();              // if available; check method name

var chatModel = ollama.AddModel("chat", "llama3.2");
var embedModel = ollama.AddModel("embed", "nomic-embed-text");

builder.AddProject<Projects.Claims_Api>("claims-api")
    .WithReference(chatModel).WaitFor(chatModel)
    .WithReference(embedModel).WaitFor(embedModel);

builder.Build().Run();
```

```csharp
// Claims.Api/Program.cs (illustrative)
builder.AddOllamaApiClient("chat").AddChatClient();
builder.AddOllamaApiClient("embed").AddEmbeddingGenerator();
```

A common pattern: local Ollama via Aspire in development, Azure AI Foundry in Azure, switched by configuration with the same `IChatClient` code.

## 10. Benchmarking Local vs Cloud

Never choose by vibes. Run the **same evaluation set** (see "Evaluating AI Apps") against each candidate. An illustrative result for the Claims Assistant on a 16 GB laptop with a mid-range GPU (your numbers will differ):

| Task | Local 3B (Q4) | Local 8B (Q4) | Cloud small model | Cloud frontier model |
| --- | --- | --- | --- | --- |
| Policy Q&A groundedness (0–5) | 3.1 | 3.8 | 4.2 | 4.7 |
| Bill extraction field accuracy | 78% | 88% | 93% | 97% |
| Tool-call argument accuracy | 70% | 85% | 95% | 98% |
| PII detection recall (names, phone) | 90% | 94% | 96% | 98% |
| Time to first token | 0.2 s | 0.4 s | 0.5 s | 0.9 s |
| Tokens/second | 60 | 35 | 90 | 50 |
| Cost per 1,000 requests | electricity | electricity | low | higher |

**A tiny timing harness:**

```csharp
using System.Diagnostics;
using Microsoft.Extensions.AI;

static async Task<(TimeSpan firstToken, TimeSpan total, int chars)> TimeAsync(IChatClient chat, string prompt)
{
    var sw = Stopwatch.StartNew();
    TimeSpan? first = null;
    var chars = 0;
    await foreach (var u in chat.GetStreamingResponseAsync(prompt))
    {
        if (first is null && !string.IsNullOrEmpty(u.Text)) first = sw.Elapsed;
        chars += u.Text?.Length ?? 0;
    }
    return (first ?? sw.Elapsed, sw.Elapsed, chars);
}
```

Run each prompt several times, discard the first (model loading), and report medians.

## 11. The Hybrid Approach

You don't have to choose one. Use each where it's strongest:

```mermaid
graph LR
    IN["Claim notes with PHI"] --> LOC["Local model: detect and mask PII"]
    LOC --> EMB["Local embedding model"]
    EMB --> VS["Vector store (on-prem or private)"]
    LOC --> CLOUD["Cloud model: reasoning and drafting on masked text"]
    VS --> CLOUD
    CLOUD --> OUT["Draft review note for a human officer"]
```

| Job | Where | Why |
| --- | --- | --- |
| PII/PHI masking of claim notes | Local SLM (or Azure AI Language PII detection) | Raw PHI never leaves the network |
| Embeddings of policy documents | Local embedding model or cloud | Cheap, high volume; local keeps documents in-house |
| Simple classification ("is this a bill or a discharge summary?") | Local SLM | Fast, free, good enough |
| Hard reasoning, long-context review drafts | Cloud frontier model | Quality matters most |
| Unit/integration tests | Local or a fake `IChatClient` | Free, offline, deterministic-ish |

**Routing in code** is just two registrations with keys:

```csharp
builder.Services.AddKeyedChatClient("local", _ => new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2"));
builder.Services.AddKeyedChatClient("cloud", sp => /* Azure OpenAI or Anthropic IChatClient */ CreateCloudClient(sp));

public sealed class ClaimNoteService(
    [FromKeyedServices("local")] IChatClient local,
    [FromKeyedServices("cloud")] IChatClient cloud)
{
    public async Task<string> DraftReviewAsync(string rawNotes, CancellationToken ct)
    {
        var masked = await local.GetResponseAsync(
            $"Replace every person name, phone number and address with [REDACTED]. Return only the text.\n\n{rawNotes}",
            cancellationToken: ct);

        // Belt and braces: also run deterministic regex masking for phone/ID patterns here.

        var draft = await cloud.GetResponseAsync(
            $"Draft a neutral review note for a claims officer from these masked notes:\n\n{masked.Text}",
            cancellationToken: ct);
        return draft.Text;
    }
}
```

A small model's masking will miss things sometimes; combine it with deterministic rules and keep the cloud provider's data-processing terms in place anyway (see "Responsible AI & Privacy").

## 12. Licensing of Open-Weight Models

"Open-weight" means the weights are downloadable; it does **not** automatically mean open source or free for any use.

| Licence type (examples) | What to check |
| --- | --- |
| Apache 2.0 / MIT (some Mistral, Phi, Qwen models) | Permissive; keep notices |
| Llama community licence | Usage thresholds for very large companies, attribution, acceptable-use policy |
| Gemma terms of use | Prohibited-use policy that passes down to your users |
| Research / non-commercial licences | Not allowed in a commercial claims product |

Before shipping: record the model, version and licence in your repo; have legal review non-standard licences; check that fine-tuned derivatives inherit the licence; check the tool's licence too (LM Studio terms differ from Ollama's MIT licence). `ollama show <model> --license` prints it.

## 13. Practice

1. **Easy: first local model.** Pull `llama3.2` and `nomic-embed-text`, chat in the terminal, and check `ollama ps`.
   *Hints:* first run is slow while loading. *Solution sketch:* `ollama pull`, `ollama run`, `ollama ps` shows size and CPU/GPU split.
2. **Easy: swap providers.** Take your console chat app from "Your First Chat App with Microsoft.Extensions.AI" and switch it to `OllamaApiClient` by changing one line.
   *Hints:* both implement `IChatClient`. *Solution sketch:* replace the client construction; everything else unchanged.
3. **Medium: Modelfile.** Create `claims-llama` with a system prompt that refuses to approve claims and a larger `num_ctx`; test three tricky prompts.
   *Hints:* `ollama create -f`. *Solution sketch:* refusal works for direct requests; log failures for adversarial ones.
4. **Medium: Aspire.** Add Ollama to an Aspire AppHost with a data volume and reference it from the API.
   *Hints:* `CommunityToolkit.Aspire.Hosting.Ollama`. *Solution sketch:* dashboard shows the container; API gets the connection string.
5. **Hard: benchmark.** Run 20 policy questions against a local 3B, a local 8B and a cloud model; record groundedness and latency medians in a table.
   *Hints:* reuse your eval set and `TimeAsync`. *Solution sketch:* table like section 10; decide which tasks are "good enough" locally.
6. **Hard: hybrid masking.** Implement `ClaimNoteService` with local masking + regex, and write a test proving no phone number or name from a sample note reaches the cloud client.
   *Hints:* a fake cloud `IChatClient` that records the prompt. *Solution sketch:* assert the recorded prompt has no `9876543210` and no "Ravi Kumar".

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Local models give privacy, offline use, cost control and pinned versions, at the price of quality, speed and ops work.
- Parameters ≈ capability and memory; instruct models follow chat; Q4 quantisation is the usual sweet spot.
- Memory ≈ model file + KV cache (grows with context) + overhead; bandwidth drives speed, so GPUs and unified memory win.
- Ollama serves models on port 11434; `OllamaSharp` implements `IChatClient` and embeddings, so app code doesn't change.
- LM Studio and Foundry Local expose OpenAI-compatible endpoints; ONNX Runtime GenAI runs in-process.
- Use Docker volumes or Aspire data volumes to keep downloaded models.
- Benchmark with the same eval set; choose per task.
- Hybrid: local for masking, embeddings, simple classification and tests; cloud for hard reasoning.
- Open-weight is not the same as open source: check each licence.

**Cheat sheet**

```text
ollama pull llama3.2 | ollama run llama3.2 | ollama list | ollama ps | ollama show llama3.2 --license
ollama create claims-llama -f Modelfile      (FROM, PARAMETER temperature/num_ctx, SYSTEM """...""")
REST: POST :11434/api/chat, /api/embed ; OpenAI-compatible: :11434/v1
C#:  IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");
     IEmbeddingGenerator<string, Embedding<float>> e = new OllamaApiClient(uri, "nomic-embed-text");
LM Studio: OpenAI client with Endpoint http://localhost:1234/v1
Docker: docker run -d -p 11434:11434 -v ollama:/root/.ollama ollama/ollama
Aspire: builder.AddOllama("ollama").WithDataVolume().AddModel("chat", "llama3.2")
Size: 8B @ Q4 ≈ 5 GB, @ Q8 ≈ 8.5 GB, @ FP16 ≈ 16 GB (+ KV cache)
```

**Checklist**

- [ ] Explain when local beats cloud and when it doesn't
- [ ] Read a model tag (size, instruct, quantisation)
- [ ] Estimate memory for a model at Q4 and Q8
- [ ] Run Ollama chat and embeddings from C# via `IChatClient`
- [ ] Create a Modelfile with a system prompt and context size
- [ ] Run Ollama in Docker with a persistent volume, or via Aspire
- [ ] Benchmark local vs cloud on your eval set
- [ ] Design a hybrid flow that masks PHI locally
- [ ] Record model licences before shipping

**Interview questions (short answers)**

1. **Why run an LLM locally?** Privacy, offline use, no per-token cost, learning, and version control.
2. **Main downsides?** Lower quality than frontier models, slower on weak hardware, smaller context by default, and you own operations.
3. **What is a small language model?** An LLM with relatively few parameters (roughly under ~15B) designed for modest hardware.
4. **What is quantisation?** Storing weights with fewer bits (e.g. 4-bit) to cut memory and speed up inference with small quality loss.
5. **Bigger model at Q4 or smaller at Q8?** Usually the bigger model at Q4.
6. **What determines local generation speed?** Mainly memory bandwidth; GPUs and unified memory help.
7. **What is the KV cache?** The model's working memory for the current context; it grows with context length.
8. **What is GGUF?** The single-file model format used by llama.cpp-based tools like Ollama and LM Studio.
9. **How do you use Ollama from .NET?** `OllamaSharp`'s `OllamaApiClient`, which implements `IChatClient` and `IEmbeddingGenerator`.
10. **What is a Modelfile?** A recipe to create a model variant from a base with a system prompt and parameters.
11. **Instruct vs base model?** Instruct is tuned to follow chat instructions; base just continues text.
12. **What is ONNX Runtime GenAI good for?** In-process inference in .NET apps without a separate server, with CPU/GPU/NPU builds.
13. **Give a hybrid local/cloud design.** Mask PII and create embeddings locally; send masked text to a cloud model for reasoning.
14. **Is an open-weight model free to use commercially?** Not necessarily; check its licence (Apache/MIT vs community or non-commercial terms).
