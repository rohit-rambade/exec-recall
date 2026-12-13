# Classic Machine Learning with ML.NET

Not every AI problem needs an LLM. This page teaches classic machine learning in C# with ML.NET: the core concepts in plain English, a complete claim fraud-risk model trained on a small CSV, evaluation, serving predictions from ASP.NET Core, regression and anomaly detection, explaining predictions, fairness, and combining ML scores with LLM summaries for claims officers.

**What you'll learn**

- When a classic ML model beats an LLM
- Features, labels, train/test split, overfitting, and the metrics accuracy, precision, recall, F1 and AUC
- ML.NET building blocks: `MLContext`, `IDataView`, pipelines, trainers
- A full fraud-risk example: CSV → training → evaluation → saved model → `PredictionEnginePool` in an API
- Model Builder/AutoML, regression, anomaly detection, feature importance and fairness
- How to combine an ML score with an LLM explanation while a human decides

**Prerequisites:** "AI, ML, Deep Learning & LLMs Explained Simply" and "Adding AI to an ASP.NET Core API". No maths needed.

## 1. When an LLM Is the Wrong Tool

LLMs are brilliant with **language**: reading, summarising, drafting. But many business questions are about **numbers in tables**:

- "How likely is this claim to be fraudulent?" (from amount, hospital, policy age, prior claims)
- "What will this claim's final settled amount be?"
- "Is today's claim volume from City Care unusual?"

For these, a classic ML model trained on your own historical data is usually better:

| Concern | Classic ML model | LLM |
| --- | --- | --- |
| Input type | Rows and columns (tabular) | Text, images |
| Accuracy on tabular prediction | Strong, learned from *your* data | Weak; it guesses from general knowledge |
| Cost per prediction | Microseconds of CPU, effectively free | Tokens per call |
| Determinism | Same input → same score | Can vary between calls |
| Explainability | Feature importance, auditable | Hard to audit |
| Latency | Sub-millisecond | Hundreds of ms to seconds |
| Training data needed | Thousands of labelled historical rows | None (prompting) |
| Runs offline in-process | Yes (ML.NET in your API) | Needs a model server |

**Rule:** if the input is a table and the output is a number or category, try classic ML first. Use an LLM to explain the result in words.

## 2. ML Concepts, Simply

**Machine learning (ML):** instead of writing rules ("if amount > 100000 and policy < 30 days then suspicious"), you show the computer many past examples with the right answers and let it **learn** the rules.

**Analogy:** a new claims officer learns by reviewing hundreds of past claims with their outcomes. After a while they develop a "feel" for risky ones. A model does the same, with numbers.

| Term | Plain meaning | Fraud example |
| --- | --- | --- |
| **Feature** | An input column the model looks at | Amount, hospital, days since policy start, prior claims |
| **Label** | The answer you want to predict | `IsFraud` = true/false (from past investigations) |
| **Example / row** | One historical record | One past claim |
| **Training** | The model adjusting itself to fit the examples | Learning which patterns preceded fraud |
| **Model** | The learned result, saved to a file | `fraud-model.zip` |
| **Prediction / scoring** | Using the model on a new row | Score for claim 1002 |
| **Binary classification** | Predict one of two classes | Fraud / not fraud |
| **Regression** | Predict a number | Settled amount |
| **Anomaly detection** | Find unusual points | Spike in a hospital's daily claims |

**Train/test split.** You keep some data (say 20%) **hidden** during training and test on it afterwards. Testing on data the model already saw is like giving students the exam answers beforehand: high score, no real learning proven.

**Overfitting.** The model memorises the training rows (including noise) instead of learning general patterns. Sign: excellent on training data, poor on test data. Fixes: more data, simpler model, fewer features, regularisation.

### Metrics with the fraud example

Suppose the test set has 1,000 claims, 50 of which are truly fraud. The model flags 60 claims as fraud: 40 are really fraud, 20 are innocent; it misses 10 real frauds.

| | Predicted fraud | Predicted OK |
| --- | --- | --- |
| **Actually fraud (50)** | 40 (true positive) | 10 (false negative) |
| **Actually OK (950)** | 20 (false positive) | 930 (true negative) |

This 2×2 table is the **confusion matrix**.

| Metric | Formula in words | Value | Meaning here |
| --- | --- | --- | --- |
| **Accuracy** | Correct / all | (40+930)/1000 = **97%** | Looks great, but a model saying "never fraud" scores 95%! Misleading for rare events |
| **Precision** | Of flagged, how many were really fraud | 40/60 = **67%** | How much officer time is wasted on false alarms |
| **Recall** | Of real fraud, how many we caught | 40/50 = **80%** | How much fraud slips through |
| **F1** | Balance of precision and recall | 2·(0.67·0.8)/(0.67+0.8) ≈ **73%** | One number when both matter |
| **AUC** | How well scores rank fraud above non-fraud, across all thresholds (0.5 = coin flip, 1.0 = perfect) | e.g. **0.92** | Quality of the ranking, independent of the cut-off |

**Threshold.** The model outputs a probability (e.g. 0.73). You choose the cut-off for "flag for review". Lower threshold → higher recall, lower precision (more alerts). For fraud triage, teams usually prefer higher recall because a human reviews every flag anyway.

## 3. ML.NET Basics

**ML.NET** is Microsoft's free, open-source ML library for .NET. Training and prediction run in-process in C#; no Python needed.

| Building block | What it is |
| --- | --- |
| `MLContext` | The starting point: catalogs of data loaders, transforms, trainers and metrics; also a random seed |
| `IDataView` | A lazy, table-like view of data (rows × typed columns), like a streaming `DataTable` |
| **Transforms** | Prepare columns: one-hot encode categories, normalise numbers, concatenate into a `Features` vector |
| **Trainer** | The algorithm that learns (e.g. `FastTree`, `LightGbm`, `SdcaLogisticRegression`) |
| **Pipeline / estimator** | Transforms + trainer chained with `.Append(...)`; calling `Fit` produces a trained **model** (`ITransformer`) |
| `PredictionEngine<TIn,TOut>` | Scores single rows (not thread-safe) |
| `PredictionEnginePool` | Thread-safe pool for ASP.NET Core |

```bash
dotnet new console -n FraudModel && cd FraudModel
dotnet add package Microsoft.ML
dotnet add package Microsoft.ML.FastTree
```

## 4. Full Example: Claim Fraud-Risk Score

### The data

Save as `claims-history.csv`. It's synthetic and tiny (real models need thousands of rows); fraud rows are deliberately patterned so you can see learning happen. Hospital names come from the sample database; **no patient names are used as features**.

```text
Amount,Hospital,DaysSincePolicyStart,PriorClaims,IsCashless,IsFraud
45000,City Care,820,1,true,false
120000,Lifeline,410,2,false,false
15000,City Care,1200,0,true,false
98000,Sunrise,12,0,false,true
22000,Lifeline,640,1,true,false
185000,Sunrise,25,3,false,true
8000,City Care,300,0,true,false
67000,Apollo Plus,900,2,true,false
142000,Sunrise,18,1,false,true
31000,Apollo Plus,150,0,true,false
5000,Lifeline,45,0,true,false
210000,Medline,9,4,false,true
54000,City Care,700,1,true,false
76000,Medline,33,2,false,true
12000,Apollo Plus,1500,0,true,false
39000,Lifeline,220,1,true,false
160000,Medline,20,0,false,true
28000,City Care,980,2,true,false
91000,Apollo Plus,60,3,false,true
47000,Lifeline,1100,1,true,false
17000,Sunrise,500,0,true,false
130000,City Care,1300,1,true,false
88000,Sunrise,40,2,false,true
25000,Medline,860,0,true,false
```

### The input and output classes

```csharp
using Microsoft.ML.Data;

public sealed class ClaimFeatures
{
    [LoadColumn(0)] public float Amount { get; set; }
    [LoadColumn(1)] public string Hospital { get; set; } = "";
    [LoadColumn(2)] public float DaysSincePolicyStart { get; set; }
    [LoadColumn(3)] public float PriorClaims { get; set; }
    [LoadColumn(4)] public bool IsCashless { get; set; }
    [LoadColumn(5), ColumnName("Label")] public bool IsFraud { get; set; }
}

public sealed class FraudPrediction
{
    [ColumnName("PredictedLabel")] public bool IsLikelyFraud { get; set; }
    public float Probability { get; set; }   // 0..1, calibrated by the trainer
    public float Score { get; set; }         // raw score
}
```

ML.NET uses `float` for numeric features. The label column must be named `Label` (or you tell the trainer its name).

### Training, evaluation and saving

```csharp
using Microsoft.ML;

var ml = new MLContext(seed: 42);   // fixed seed = repeatable results

IDataView data = ml.Data.LoadFromTextFile<ClaimFeatures>(
    "claims-history.csv", hasHeader: true, separatorChar: ',');

// Hold back 25% for testing (tiny data; normally 20%)
var split = ml.Data.TrainTestSplit(data, testFraction: 0.25, seed: 42);

var pipeline =
    ml.Transforms.Categorical.OneHotEncoding("HospitalEncoded", nameof(ClaimFeatures.Hospital))
      .Append(ml.Transforms.Conversion.ConvertType("IsCashlessF", nameof(ClaimFeatures.IsCashless), Microsoft.ML.Data.DataKind.Single))
      .Append(ml.Transforms.Concatenate("Features",
            nameof(ClaimFeatures.Amount),
            nameof(ClaimFeatures.DaysSincePolicyStart),
            nameof(ClaimFeatures.PriorClaims),
            "IsCashlessF",
            "HospitalEncoded"))
      .Append(ml.Transforms.NormalizeMinMax("Features"))
      .Append(ml.BinaryClassification.Trainers.FastTree(
            numberOfLeaves: 4, numberOfTrees: 50, minimumExampleCountPerLeaf: 2));   // small settings for tiny data

Console.WriteLine("Training...");
ITransformer model = pipeline.Fit(split.TrainSet);

// Evaluate on the unseen test set
IDataView testScores = model.Transform(split.TestSet);
var metrics = ml.BinaryClassification.Evaluate(testScores, labelColumnName: "Label");

Console.WriteLine($"Accuracy : {metrics.Accuracy:P1}");
Console.WriteLine($"AUC      : {metrics.AreaUnderRocCurve:F3}");
Console.WriteLine($"Precision: {metrics.PositivePrecision:P1}");
Console.WriteLine($"Recall   : {metrics.PositiveRecall:P1}");
Console.WriteLine($"F1       : {metrics.F1Score:P1}");
Console.WriteLine(metrics.ConfusionMatrix.GetFormattedConfusionTable());

// Cross-validation gives a more honest estimate on small data
var cv = ml.BinaryClassification.CrossValidate(data, pipeline, numberOfFolds: 4);
Console.WriteLine($"CV AUC (mean of 4 folds): {cv.Average(r => r.Metrics.AreaUnderRocCurve):F3}");

// Save model + input schema
ml.Model.Save(model, data.Schema, "fraud-model.zip");
Console.WriteLine("Saved fraud-model.zip");

// Score a new claim
var engine = ml.Model.CreatePredictionEngine<ClaimFeatures, FraudPrediction>(model);
var newClaim = new ClaimFeatures
{
    Amount = 175000, Hospital = "Sunrise", DaysSincePolicyStart = 15, PriorClaims = 1, IsCashless = false
};
var p = engine.Predict(newClaim);
Console.WriteLine($"New claim: likely fraud = {p.IsLikelyFraud}, probability = {p.Probability:P0}");
```

Illustrative output (with this tiny dataset, numbers will vary and are not meaningful as real performance):

```text
Training...
Accuracy : 100.0%
AUC      : 1.000
Precision: 100.0%
Recall   : 100.0%
F1       : 100.0%

TEST POSITIVE RATIO:    0.3333 (2.0/(2.0+4.0))
Confusion table
          ||======================
PREDICTED || positive | negative | Recall
TRUTH     ||======================
 positive ||        2 |        0 | 1.0000
 negative ||        0 |        4 | 1.0000
          ||======================
Precision ||   1.0000 |   1.0000 |
CV AUC (mean of 4 folds): 0.938
Saved fraud-model.zip
New claim: likely fraud = True, probability = 91%
```

**Don't celebrate 100%.** With 6 test rows and an obvious synthetic pattern, perfect scores mean nothing. Real fraud data is messy, rare (often under 2% of claims) and needs thousands of rows, cross-validation and careful metrics. This is exactly why the walkthrough also shows cross-validation.

**What happened in the pipeline:**

1. `OneHotEncoding` turns the text `Hospital` into numbers (one 0/1 column per hospital), because algorithms only understand numbers.
2. `ConvertType` turns the bool into a float.
3. `Concatenate` joins all inputs into one `Features` vector.
4. `NormalizeMinMax` scales features to similar ranges (helps many trainers; harmless for trees).
5. `FastTree` learns a set of decision trees (gradient-boosted trees), a strong default for tabular data.

**Data leakage warning.** Never use a feature that is only known **after** the outcome, such as "investigation opened" or "settled amount". The model would look brilliant in testing and be useless in real life.

## 5. Serving Predictions in ASP.NET Core

`PredictionEngine` isn't thread-safe; in a web API use `PredictionEnginePool`, which keeps a pool of engines and can reload the model file when it changes.

```bash
dotnet add package Microsoft.Extensions.ML
```

```csharp
using Microsoft.Extensions.ML;

builder.Services.AddPredictionEnginePool<ClaimFeatures, FraudPrediction>()
    .FromFile(modelName: "FraudModel", filePath: "Models/fraud-model.zip", watchForChanges: true);

app.MapGet("/api/claims/{id:int}/fraud-risk", async (
        int id, ClaimsDbContext db, PredictionEnginePool<ClaimFeatures, FraudPrediction> pool) =>
{
    var c = await db.Claims
        .Where(x => x.ClaimId == id)
        .Select(x => new
        {
            x.Amount,
            Hospital = x.Hospital.Name,
            PolicyStart = x.Policy.StartDate,
            x.ClaimDate,
            PriorClaims = db.Claims.Count(o => o.Policy.PatientId == x.Policy.PatientId && o.ClaimDate < x.ClaimDate),
            x.IsCashless   // not in the base sample schema: an extra column assumed for this feature
        })
        .SingleOrDefaultAsync();
    if (c is null) return Results.NotFound();

    var input = new ClaimFeatures
    {
        Amount = (float)c.Amount,
        Hospital = c.Hospital,
        DaysSincePolicyStart = (float)(c.ClaimDate - c.PolicyStart).TotalDays,
        PriorClaims = c.PriorClaims,
        IsCashless = c.IsCashless
    };

    var p = pool.Predict(modelName: "FraudModel", example: input);

    return Results.Ok(new
    {
        claimId = id,
        riskScore = Math.Round(p.Probability, 2),
        band = p.Probability switch { >= 0.7f => "High", >= 0.4f => "Medium", _ => "Low" },
        note = "Risk score is a triage aid for a claims officer, not a decision.",
        modelVersion = "fraud-2026-11"   // log the version with every prediction
    });
}).RequireAuthorization("ClaimsOfficer");
```

(Columns `Amount`, `ClaimDate`, `Policies.StartDate`, `Policies.PatientId` and `Hospitals.Name` follow the sample database in "Sample Database"; `IsCashless` is an extra column assumed for this feature. Adjust to your schema.)

Example response for claim 1002:

```json
{ "claimId": 1002, "riskScore": 0.18, "band": "Low",
  "note": "Risk score is a triage aid for a claims officer, not a decision.",
  "modelVersion": "fraud-2026-11" }
```

**Training is a separate job**, not part of the API: a console app or scheduled pipeline reads historical claims, trains, evaluates, and only publishes the new `fraud-model.zip` if metrics beat the current model.

## 6. Model Builder and AutoML

Choosing a trainer and its settings by hand is trial and error. **AutoML** tries many trainers and settings for you and picks the best by your metric.

- **Model Builder** (Visual Studio extension): right-click project → Add → Machine Learning Model, choose the scenario (e.g. "Data classification"), point it at a CSV or SQL table, pick the label column, set a training time, and it generates training and consumption code. Great for learning what works.
- **ML.NET CLI** (`mlnet`): the same from the command line.
- **AutoML API** in code (`Microsoft.ML.AutoML` package):

```bash
dotnet tool install -g mlnet-win-x64      # tool name varies by OS; check docs
mlnet classification --dataset claims-history.csv --label-col IsFraud --train-time 60
```

```csharp
// dotnet add package Microsoft.ML.AutoML   (API hedged; check current docs)
using Microsoft.ML.AutoML;

var experiment = ml.Auto().CreateBinaryClassificationExperiment(maxExperimentTimeInSeconds: 60);
var result = experiment.Execute(split.TrainSet, labelColumnName: "Label");
Console.WriteLine($"Best trainer: {result.BestRun.TrainerName}, AUC {result.BestRun.ValidationMetrics.AreaUnderRocCurve:F3}");
```

Treat AutoML output as a starting point: still check for leakage, use a proper test set, and review fairness.

## 7. Regression: Predicting the Settled Amount

**Regression** predicts a number. Example: estimate the final settled amount from the claimed amount and context, to help with reserving (setting aside money for open claims).

```csharp
public sealed class SettlementInput
{
    [LoadColumn(0)] public float ClaimedAmount { get; set; }
    [LoadColumn(1)] public string Hospital { get; set; } = "";
    [LoadColumn(2)] public string PolicyType { get; set; } = "";     // Silver/Gold/Platinum
    [LoadColumn(3)] public float LengthOfStayDays { get; set; }
    [LoadColumn(4), ColumnName("Label")] public float SettledAmount { get; set; }
}
public sealed class SettlementPrediction { [ColumnName("Score")] public float SettledAmount { get; set; } }

var pipeline = ml.Transforms.Categorical.OneHotEncoding([
                    new InputOutputColumnPair("HospitalEnc", "Hospital"),
                    new InputOutputColumnPair("PolicyEnc", "PolicyType")])
    .Append(ml.Transforms.Concatenate("Features", "ClaimedAmount", "LengthOfStayDays", "HospitalEnc", "PolicyEnc"))
    .Append(ml.Regression.Trainers.FastTree());

var model = pipeline.Fit(trainSet);
var m = ml.Regression.Evaluate(model.Transform(testSet));
Console.WriteLine($"R²: {m.RSquared:F2}   MAE: {m.MeanAbsoluteError:N0}   RMSE: {m.RootMeanSquaredError:N0}");
```

| Regression metric | Meaning |
| --- | --- |
| **MAE** (mean absolute error) | Average size of the miss, in rupees. "Off by 6,200 on average" |
| **RMSE** | Like MAE but punishes big misses more |
| **R²** | Share of variation explained (1.0 perfect, 0 no better than guessing the average) |

## 8. Anomaly Detection Briefly

**Anomaly detection** finds data points that don't fit the usual pattern, without needing fraud labels. Example: City Care normally submits ~40 claims a day; one day it submits 180.

```bash
dotnet add package Microsoft.ML.TimeSeries
```

```csharp
public sealed class DailyCount { public float Count { get; set; } }
public sealed class SpikePrediction { [VectorType(3)] public double[] Prediction { get; set; } = []; }  // [alert, score, p-value]

var counts = new List<DailyCount> { new() { Count = 41 }, new() { Count = 38 }, /* ... */ new() { Count = 180 }, new() { Count = 44 } };
var dv = ml.Data.LoadFromEnumerable(counts);

var spike = ml.Transforms.DetectIidSpike(
    outputColumnName: nameof(SpikePrediction.Prediction),
    inputColumnName: nameof(DailyCount.Count),
    confidence: 95, pvalueHistoryLength: counts.Count / 4);

var results = ml.Data.CreateEnumerable<SpikePrediction>(spike.Fit(dv).Transform(dv), reuseRowObject: false);
int day = 0;
foreach (var r in results)
{
    if (r.Prediction[0] == 1) Console.WriteLine($"Day {day}: spike (count {counts[day].Count})");
    day++;
}
```

Other options: `DetectSpikeBySsa`, change-point detection, and `ml.AnomalyDetection.Trainers.RandomizedPca` for multi-feature outliers. Anomalies are **leads** to investigate, not proof of wrongdoing.

## 9. Explaining Predictions

Officers and auditors will ask "why is this claim high risk?"

**Global feature importance:** which features matter most overall. **Permutation Feature Importance (PFI)** shuffles one feature at a time and measures how much the metric drops.

```csharp
// ML.NET 2.0+ overload that takes the whole model and returns importance per feature column (check current docs)
var transformedTest = model.Transform(split.TestSet);

var pfi = ml.BinaryClassification.PermutationFeatureImportance(
    model, transformedTest, labelColumnName: "Label", permutationCount: 10);

foreach (var (feature, stats) in pfi.OrderByDescending(kv => Math.Abs(kv.Value.AreaUnderRocCurve.Mean)))
    Console.WriteLine($"{feature,-25} AUC drop {Math.Abs(stats.AreaUnderRocCurve.Mean):F3}");
```

Illustrative output:

```text
DaysSincePolicyStart      AUC drop 0.210
Amount                    AUC drop 0.140
PriorClaims               AUC drop 0.030
IsCashlessF               AUC drop 0.020
HospitalEncoded           AUC drop 0.010
```

(The PFI API's exact return shape has changed across ML.NET versions; check the current docs.)

**Per-prediction explanations:** `ml.Transforms.CalculateFeatureContribution` adds per-row contributions for supported (linear and tree) models, so the API can return "Top reasons: policy started 15 days ago; amount well above average for this hospital". Show the reasons next to the score.

## 10. Fairness Concerns

A model learns from history, including historical bias.

- **Proxy features:** `Hospital` or a postcode can act as a proxy for income, region or community. If past investigations focused on certain hospitals, the model will too, and the bias reinforces itself.
- **Don't use protected attributes** (religion, caste, gender, etc.) as features, and check for proxies.
- **Measure by group:** compare false-positive rates across hospitals, regions or age bands. If small rural hospitals get flagged 3× more with the same true fraud rate, that's a problem.
- **Label bias:** "fraud" labels only exist where someone investigated. Uninvestigated claims aren't proven clean.
- **Human in the loop and appeals:** a flag means "review carefully", never "reject". Officers must be able to override, and the override should be recorded.
- Document the model: purpose, data, metrics by group, known limits (a "model card"). See "Responsible AI & Privacy". Tools like Fairlearn are Python-based; in .NET you can compute group metrics yourself by filtering the test set.

## 11. Combining ML Scores with LLM Summaries

The strongest design uses each tool for what it's good at: ML for the **score**, an LLM to **explain** the score and the claim's facts in plain language, and a human to **decide**.

```mermaid
sequenceDiagram
    participant O as Claims officer
    participant API as Claims API
    participant ML as Fraud model
    participant LLM as Chat model
    O->>API: Open claim 1002
    API->>ML: Score features
    ML-->>API: 0.18 Low, top reasons
    API->>LLM: Claim facts plus score plus reasons, draft a review note
    LLM-->>API: Draft note
    API-->>O: Score, reasons, draft note marked AI-generated
    O->>API: Officer decides and records decision
```

```csharp
public sealed class ClaimReviewDraftService(
    PredictionEnginePool<ClaimFeatures, FraudPrediction> fraud, IChatClient chat)
{
    public async Task<string> DraftAsync(ClaimFeatures f, string maskedClaimFacts, CancellationToken ct)
    {
        var p = fraud.Predict("FraudModel", f);

        var prompt = $"""
            Claim facts (masked):
            {maskedClaimFacts}

            Fraud-risk model output: probability {p.Probability:P0}.
            Top contributing factors: days since policy start = {f.DaysSincePolicyStart}, amount = {f.Amount:N0}, prior claims = {f.PriorClaims}.

            Draft a short, neutral review note for a claims officer. Explain what the score means and which facts to verify.
            Do not recommend approval or rejection. Do not speculate beyond the facts.
            """;

        var response = await chat.GetResponseAsync(prompt, cancellationToken: ct);
        return response.Text;
    }
}
```

```text
Draft (AI-generated, for officer review):
The fraud-risk model rates this claim as low risk (18%). The policy has been active for over a year and the
amount is within the typical range for Lifeline Hospital. Suggested checks: confirm the pre-authorisation
reference and that the itemised bill matches the 120,000 total. Decision rests with the claims officer.
```

The LLM never computes the score (it would guess); it only explains a score the ML model produced.

## 12. Practice

1. **Easy: metrics by hand.** A model flags 30 claims; 18 are fraud; 12 real frauds were missed. Compute precision, recall and F1.
   *Hints:* TP=18, FP=12, FN=12. *Solution sketch:* precision 60%, recall 60%, F1 60%.
2. **Easy: run the example.** Train the fraud model on the CSV, print metrics, and score two new claims of your own.
   *Hints:* fixed seed. *Solution sketch:* high amount + new policy → high probability; old policy + small amount → low.
3. **Medium: threshold tuning.** Print precision/recall for thresholds 0.3, 0.5 and 0.7 on the test set.
   *Hints:* `ml.BinaryClassification.ChangeModelThreshold` or compute from `Probability`. *Solution sketch:* lower threshold raises recall and lowers precision.
4. **Medium: API endpoint.** Add `/api/claims/{id}/fraud-risk` with `PredictionEnginePool` and an integration test.
   *Hints:* copy the model into the test output folder. *Solution sketch:* test asserts `band` is one of Low/Medium/High and `note` is present.
5. **Hard: fairness check.** Generate 2,000 synthetic rows, train, then compare false-positive rates by hospital.
   *Hints:* group test predictions with LINQ where label is false. *Solution sketch:* table of FPR per hospital; investigate any outlier and consider removing or constraining the feature.
6. **Hard: score + LLM.** Implement `ClaimReviewDraftService` and write a test (fake `IChatClient`) asserting the prompt includes the score and forbids recommendations.
   *Hints:* record the prompt in the fake. *Solution sketch:* assert contains "probability" and "Do not recommend approval".

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- For tabular predictions, classic ML is cheaper, faster, deterministic and more accurate than an LLM.
- Features are inputs, the label is the answer; always evaluate on held-out data; beware overfitting and leakage.
- Accuracy misleads for rare events; use precision, recall, F1 and AUC, and choose the threshold deliberately.
- ML.NET: `MLContext` → load `IDataView` → pipeline (transforms + trainer) → `Fit` → evaluate → `Save`.
- Serve with `PredictionEnginePool` (thread-safe, hot reload); train in a separate job.
- Explain with feature importance and per-row contributions; check fairness by group.
- The ML model scores, the LLM explains, the human decides.

**Cheat sheet**

```csharp
var ml = new MLContext(seed: 42);
var data = ml.Data.LoadFromTextFile<ClaimFeatures>("claims.csv", hasHeader: true, separatorChar: ',');
var split = ml.Data.TrainTestSplit(data, testFraction: 0.2);
var pipeline = ml.Transforms.Categorical.OneHotEncoding("HospitalEncoded", "Hospital")
    .Append(ml.Transforms.Concatenate("Features", "Amount", "DaysSincePolicyStart", "PriorClaims", "HospitalEncoded"))
    .Append(ml.BinaryClassification.Trainers.FastTree());
var model = pipeline.Fit(split.TrainSet);
var m = ml.BinaryClassification.Evaluate(model.Transform(split.TestSet));   // AUC, F1, Precision, Recall
ml.Model.Save(model, data.Schema, "fraud-model.zip");
// API: services.AddPredictionEnginePool<ClaimFeatures, FraudPrediction>().FromFile("FraudModel", "fraud-model.zip", true);
// Regression: ml.Regression.Trainers.FastTree(); metrics MAE, RMSE, R²
// Anomaly:    ml.Transforms.DetectIidSpike(...)
```

**Checklist**

- [ ] Decide LLM vs classic ML for a given problem
- [ ] Explain features, labels, split, overfitting and leakage
- [ ] Compute precision, recall and F1 from a confusion matrix
- [ ] Train, evaluate and save an ML.NET binary classifier
- [ ] Serve it with `PredictionEnginePool` and log the model version
- [ ] Use Model Builder or AutoML to compare trainers
- [ ] Build a regression model and read MAE/R²
- [ ] Show feature importance and check fairness by group
- [ ] Combine score + LLM draft with a human decision

**Interview questions (short answers)**

1. **When is classic ML better than an LLM?** Tabular inputs with numeric or categorical outputs: cheaper, faster, deterministic, more accurate.
2. **Feature vs label?** Feature is an input column; label is the value to predict.
3. **Why split train and test?** To measure performance on unseen data and detect overfitting.
4. **What is overfitting?** Memorising training data noise; great on training, poor on new data.
5. **Why is accuracy misleading for fraud?** Fraud is rare; predicting "never fraud" scores high accuracy while catching nothing.
6. **Precision vs recall?** Precision: share of flags that are real; recall: share of real cases flagged.
7. **What is AUC?** How well the model ranks positives above negatives across all thresholds; 0.5 random, 1.0 perfect.
8. **What is `IDataView`?** ML.NET's lazy, schema-typed tabular data abstraction.
9. **Why `PredictionEnginePool` in ASP.NET Core?** `PredictionEngine` isn't thread-safe; the pool is, and can reload models.
10. **What is one-hot encoding?** Turning a category into 0/1 columns so algorithms can use it.
11. **What is data leakage?** Using information at training time that wouldn't be available at prediction time.
12. **How do you explain a model's predictions?** Permutation feature importance globally; feature contributions per prediction.
13. **How can a fraud model be unfair?** Proxy features and biased historical labels; measure error rates by group.
14. **How do ML and LLMs work together here?** ML produces the risk score; the LLM explains it in a draft; the officer decides.
