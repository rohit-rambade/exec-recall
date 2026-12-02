# Introduction to DSA

What data structures and algorithms are, why they matter in interviews and in real .NET code, how this section is organised, a repeatable framework for solving problems, and how to set up a C# workspace to practise, test and benchmark your solutions.

## 1. What Are Data Structures and Algorithms?

A **data structure** is a way of organising data in memory so that certain operations are cheap. An **algorithm** is a finite, step-by-step procedure that turns an input into an output. The two always go together: the structure you choose decides which algorithms are fast.

| Term | Question it answers | Examples |
| --- | --- | --- |
| Data structure | How is the data stored and connected? | Array, linked list, hash table, tree, graph, heap |
| Algorithm | What steps transform the data? | Binary search, merge sort, BFS, Dijkstra, Kadane |
| Abstract data type (ADT) | What operations are allowed? (not how) | Stack, queue, map, set, priority queue |
| Implementation | Concrete code for an ADT | `Stack<T>` (array), `Dictionary<K,V>` (hash table), `SortedSet<T>` (red-black tree) |

**ADT vs implementation:** "Map" is an ADT (put, get, remove by key). `Dictionary<TKey,TValue>` implements it with a hash table (O(1) average), `SortedDictionary<TKey,TValue>` with a red-black tree (O(log n), ordered keys). Same contract, different costs.

**Every operation has a cost.** DSA is about knowing those costs and picking the structure whose cheap operations match what your code does most.

```csharp
// Same question, "is this claim ID known?", three structures, three costs
int[]           idsArray = [1001, 1002, 1003, 1004, 1005, 1006, 1007];
List<int>       idsList  = [.. idsArray];
HashSet<int>    idsSet   = [.. idsArray];

bool a = Array.IndexOf(idsArray, 1005) >= 0;   // O(n) linear scan
bool b = Array.BinarySearch(idsArray, 1005) >= 0; // O(log n), array must be sorted
bool c = idsSet.Contains(1005);                // O(1) average, hashing
```

## 2. Why DSA Matters

**Interviews.** Most technical interviews test whether you can pick the right structure, reason about complexity and write correct code under time pressure. The patterns repeat: two pointers, sliding window, hashing, BFS/DFS, DP.

**Real performance.** Complexity dominates once data grows. A classic production bug: checking membership against a `List<T>` inside a loop.

```csharp
// 1,000,000 claims, check which incoming IDs are already processed
List<int> processed = Enumerable.Range(1, 1_000_000).ToList();
int[] incoming = Enumerable.Range(500_000, 100_000).ToArray();

// Slow: List.Contains is O(n), so the loop is O(m * n) = 10^5 * 10^6 = 10^11 comparisons (worst case)
int dupSlow = 0;
foreach (var id in incoming)
    if (processed.Contains(id)) dupSlow++;

// Fast: build a HashSet once O(n), then each lookup O(1) -> O(n + m)
var processedSet = new HashSet<int>(processed);
int dupFast = 0;
foreach (var id in incoming)
    if (processedSet.Contains(id)) dupFast++;
```

```text
Rough numbers on a laptop (shape matters more than exact values):
List.Contains loop   -> tens of seconds to minutes
HashSet.Contains loop -> a few milliseconds (plus ~50 ms to build the set)
```

**Other reasons**

- Reading framework code and docs: knowing that `SortedList` inserts are O(n) or `PriorityQueue` is a heap tells you when to use them.
- Scalability conversations: "this endpoint is O(n²) in the number of line items" is a precise, useful statement.
- Memory: choosing `Span<T>` over substring copies, or a `BitArray` over `bool[]`.

## 3. Map of This Section

The section builds from foundations to advanced paradigms. Each later topic reuses earlier ones.

```mermaid
graph LR
    F[Foundations] --> L[Linear structures]
    L --> T[Techniques]
    T --> TR[Trees]
    TR --> G[Graphs]
    G --> P[Paradigms]
```

| Stage | Pages |
| --- | --- |
| Foundations | Introduction to DSA, Big-O & Complexity Analysis, Recursion, Arrays in Depth, Strings & StringBuilder for DSA, .NET Collections Under the Hood |
| Linear structures | Linked Lists, Stacks, Queues & Deques, Hash Tables |
| Techniques | Two Pointers, Sliding Window, Prefix Sums & Difference Arrays, Binary Search, Sorting Algorithms I: Simple Sorts, Sorting Algorithms II: Efficient Sorts, Bit Manipulation |
| Trees | Trees & Binary Trees, Tree Traversals, Binary Search Trees, Balanced Trees, Heaps & Priority Queues, Tries, Advanced Trees: Segment Trees & Fenwick Trees |
| Graphs | Graphs Basics, BFS & DFS, Topological Sort & Cycle Detection, Shortest Paths, Union-Find & Minimum Spanning Trees |
| Paradigms | Backtracking, Greedy Algorithms, Dynamic Programming I: Foundations, Dynamic Programming II: Classic Problems, Divide & Conquer |
| Wrap-up | Problem-Solving Patterns Cheat Sheet, Capstone: Building a Mini Collections Library, DSA Interview Questions & Practice |

**Suggested order:** follow the numbering. If short on time, the highest-yield pages for interviews are Big-O, Arrays, Hash Tables, Two Pointers, Sliding Window, Binary Search, Tree Traversals, BFS & DFS and Dynamic Programming I.

## 4. A 5-Step Problem-Solving Framework

Use the same steps for every problem. In an interview, say each step out loud.

```mermaid
graph TD
    A[1. Understand and clarify] --> B[2. Examples and edge cases]
    B --> C[3. Brute force]
    C --> D[4. Optimise]
    D --> E[5. Code and test]
```

| Step | What you do | Typical questions |
| --- | --- | --- |
| 1. Understand & clarify | Restate the problem, confirm input/output types and constraints | Sorted? Duplicates? Negative numbers? Size of n? Return indices or values? |
| 2. Examples & edge cases | Work 1–2 normal examples by hand; list edge cases | Empty input, one element, all equal, max values, no answer |
| 3. Brute force | State the simplest correct solution and its complexity | "Try every pair: O(n²)" |
| 4. Optimise | Find the bottleneck; apply a pattern (hashing, sorting, two pointers, prefix sums) | "What repeated work can I remember?" |
| 5. Code & test | Write clean code, dry-run an example, then edge cases | Off-by-one, overflow, null |

### Worked example: pair of claims summing to a budget

**Problem.** Given claim amounts and a target budget, return the indices of two different claims whose amounts add up exactly to the target (similar to LeetCode-style "two sum"). Assume at most one valid pair; return `(-1, -1)` if none.

**Step 1: Understand & clarify.**
- Input: `int[] amounts`, `int target`. Output: two indices `(i, j)` with `i < j`.
- Can the same claim be used twice? No. Unsorted? Yes. Negative amounts? Not for claims, but the solution should not depend on it.

**Step 2: Examples & edge cases.**

```text
amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000]   (claims 1001..1007)
target  = 75000
45000 + 30000 = 75000  -> indices (0, 2)
60000 + 15000 = 75000  -> also valid, but we return the first found

Edge cases: empty array, one element, no pair, two equal values (target 90000 = 45000 + 45000 only if 45000 appears twice)
```

**Step 3: Brute force.** Check every pair.

```csharp
static (int, int) TwoSumBrute(int[] a, int target)
{
    for (int i = 0; i < a.Length; i++)
        for (int j = i + 1; j < a.Length; j++)
            if (a[i] + a[j] == target) return (i, j);
    return (-1, -1);
}
// Time O(n^2), space O(1)
```

**Step 4: Optimise.** The inner loop asks "does `target - a[i]` exist earlier?" That is a lookup question, so use a hash map from value to index.

```text
target = 75000
i  a[i]     need = target - a[i]   seen (value -> index)          result
0  45000    30000                  {}            -> add 45000:0
1  120000   -45000                 {45000:0}     -> add 120000:1
2  30000    45000                  45000 found!                   (0, 2)
```

**Step 5: Code & test.**

```csharp
static (int, int) TwoSum(int[] a, int target)
{
    var seen = new Dictionary<int, int>(a.Length);   // value -> index
    for (int i = 0; i < a.Length; i++)
    {
        int need = target - a[i];
        if (seen.TryGetValue(need, out int j)) return (j, i);
        seen.TryAdd(a[i], i);                         // keep the first index for duplicates
    }
    return (-1, -1);
}
// Time O(n), space O(n)
```

Test it on: the example (expect `(0, 2)`), `[]` (expect `(-1, -1)`), `[45000, 45000]` with target 90000 (expect `(0, 1)`), and a case with no pair.

**Trade-off to mention:** we spent O(n) extra memory to save time. If the input were sorted, two pointers (see Two Pointers) would give O(n) time with O(1) space.

## 5. How to Practise

**Learn patterns, not answers.** Hundreds of problems collapse into ~20 patterns. When you solve one, write down the trigger ("sorted array + pair" means two pointers; "longest substring with condition" means sliding window). The Problem-Solving Patterns Cheat Sheet page collects them.

**Spaced repetition.** Re-solve a problem after 1 day, 1 week and 1 month without looking. Keep a log:

| Date | Problem | Pattern | Solved alone? | Re-try on |
| --- | --- | --- | --- | --- |
| 01 Dec | Two sum | Hash map lookup | Yes, 12 min | 08 Dec |
| 01 Dec | Max subarray | Kadane | No (hint) | 02 Dec |

**Time yourself.** Easy: aim for ~15 minutes. Medium: ~25–30 minutes. If stuck for 20+ minutes, read a hint (not the full solution), then try again.

**Write it, don't just read it.** Type the solution from scratch, run it against tests, and dry-run it on paper. Reading a solution feels like understanding; writing it proves it.

**Explain out loud.** Practise narrating the 5 steps. Interviewers grade communication as much as correctness.

**Review mistakes.** Most bugs fall into a small set: off-by-one, missing empty-input check, integer overflow, mutating a collection while iterating, wrong loop bounds in binary search.

## 6. Setting Up a C# Practice Workspace

### Scratch console project

```text
mkdir DsaPractice && cd DsaPractice
dotnet new sln -n DsaPractice
dotnet new classlib -n Dsa             # your solutions
dotnet new xunit    -n Dsa.Tests       # tests
dotnet new console  -n Dsa.Bench       # benchmarks
dotnet sln add Dsa Dsa.Tests Dsa.Bench
dotnet add Dsa.Tests reference Dsa
dotnet add Dsa.Bench reference Dsa
dotnet add Dsa.Bench package BenchmarkDotNet
```

For quick experiments, .NET 10 can run a single file directly: `dotnet run scratch.cs` (file-based apps, new in .NET 10). Top-level statements keep it short.

```csharp
// scratch.cs  (dotnet run scratch.cs, .NET 10+)
int[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
Console.WriteLine(string.Join(", ", amounts.Order()));   // Order() is .NET 7+
```

### Solutions as static methods

```csharp
namespace Dsa;

public static class ArrayProblems
{
    public static (int, int) TwoSum(int[] a, int target)
    {
        var seen = new Dictionary<int, int>(a.Length);
        for (int i = 0; i < a.Length; i++)
        {
            if (seen.TryGetValue(target - a[i], out int j)) return (j, i);
            seen.TryAdd(a[i], i);
        }
        return (-1, -1);
    }
}
```

### Testing with xUnit

`[Theory]` + `[InlineData]` lets you list many cases in one test, which is ideal for edge cases.

```csharp
using Dsa;
using Xunit;

namespace Dsa.Tests;

public class TwoSumTests
{
    [Theory]
    [InlineData(new[] { 45000, 120000, 30000 }, 75000, 0, 2)]
    [InlineData(new[] { 45000, 45000 }, 90000, 0, 1)]
    [InlineData(new int[0], 10, -1, -1)]
    [InlineData(new[] { 1, 2, 3 }, 100, -1, -1)]
    public void Finds_pair(int[] input, int target, int i, int j)
    {
        Assert.Equal((i, j), ArrayProblems.TwoSum(input, target));
    }

    [Fact]
    public void Brute_force_and_fast_agree_on_random_input()
    {
        for (int run = 0; run < 200; run++)
        {
            int[] a = Enumerable.Range(0, 20).Select(_ => Random.Shared.Next(-50, 50)).ToArray();
            int target = Random.Shared.Next(-100, 100);
            var fast = ArrayProblems.TwoSum(a, target);
            bool bruteFound = HasPair(a, target);
            Assert.Equal(bruteFound, fast != (-1, -1));
        }
    }

    private static bool HasPair(int[] a, int t)
    {
        for (int i = 0; i < a.Length; i++)
            for (int j = i + 1; j < a.Length; j++)
                if (a[i] + a[j] == t) return true;
        return false;
    }
}
```

**Randomised testing against brute force** is the most powerful trick for DSA practice: write the slow obviously-correct version, generate random small inputs, and assert both agree. Run with `dotnet test`.

### Measuring with BenchmarkDotNet

Never measure with a single `Stopwatch` run: JIT warm-up, tiered compilation and GC noise distort results. BenchmarkDotNet handles warm-up, multiple iterations and statistics.

```csharp
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Running;

BenchmarkRunner.Run<ContainsBench>();

[MemoryDiagnoser]
public class ContainsBench
{
    private List<int> _list = [];
    private HashSet<int> _set = [];
    private int[] _queries = [];

    [Params(1_000, 100_000)]
    public int N;

    [GlobalSetup]
    public void Setup()
    {
        _list = Enumerable.Range(0, N).ToList();
        _set = [.. _list];
        _queries = Enumerable.Range(0, 1_000).Select(_ => Random.Shared.Next(N)).ToArray();
    }

    [Benchmark(Baseline = true)]
    public int ListContains() { int c = 0; foreach (var q in _queries) if (_list.Contains(q)) c++; return c; }

    [Benchmark]
    public int SetContains() { int c = 0; foreach (var q in _queries) if (_set.Contains(q)) c++; return c; }
}
```

Run in Release: `dotnet run -c Release --project Dsa.Bench`. Return a value from each benchmark so the JIT cannot eliminate the work. `[MemoryDiagnoser]` adds allocated bytes per operation.

## 7. Practice Problems

### 1. Find the largest claim (Easy)

Given a non-empty array of claim amounts, return the largest amount without using LINQ `Max()`.

**Approach:** single pass, keep the best seen so far.

```csharp
static int Largest(int[] amounts)
{
    ArgumentOutOfRangeException.ThrowIfZero(amounts.Length);
    int best = amounts[0];
    for (int i = 1; i < amounts.Length; i++)
        if (amounts[i] > best) best = amounts[i];
    return best;
}
// [45000, 120000, 30000, 85000, 250000, 60000, 15000] -> 250000
```

**Complexity:** O(n) time, O(1) space.

### 2. Count claims above a threshold (Easy)

Return how many amounts are strictly greater than a threshold.

```csharp
static int CountAbove(int[] amounts, int threshold)
{
    int count = 0;
    foreach (int x in amounts)
        if (x > threshold) count++;
    return count;
}
// threshold 60000 -> 120000, 85000, 250000 -> 3
```

**Complexity:** O(n) time, O(1) space. If you had to answer many threshold queries on the same data, sort once and binary search each query: O(n log n + q log n).

### 3. Contains duplicate claim ID (Easy)

Return `true` if any claim ID appears more than once.

**Approach:** brute force compares every pair, O(n²). Better: a `HashSet<int>`; `Add` returns `false` when the value is already present.

```csharp
static bool HasDuplicate(int[] ids)
{
    var seen = new HashSet<int>(ids.Length);
    foreach (int id in ids)
        if (!seen.Add(id)) return true;
    return false;
}
// [1001, 1002, 1003, 1002] -> true ; [1001, 1002, 1003] -> false
```

**Complexity:** O(n) time, O(n) space. Alternative: sort then check neighbours, O(n log n) time, O(1) extra space if sorting in place.

### 4. Reverse an array in place (Easy)

Reverse the array without allocating a new one.

**Approach:** two indices from both ends, swap, move inward.

```text
[1001, 1002, 1003, 1004]
 L                 R     swap -> [1004, 1002, 1003, 1001]
       L     R           swap -> [1004, 1003, 1002, 1001]
       R  L              stop (L >= R)
```

```csharp
static void ReverseInPlace(int[] a)
{
    for (int l = 0, r = a.Length - 1; l < r; l++, r--)
        (a[l], a[r]) = (a[r], a[l]);       // tuple swap
}
```

**Complexity:** O(n) time, O(1) space. Built-in: `Array.Reverse(a)` or `a.AsSpan().Reverse()`.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A data structure organises data; an algorithm processes it. The structure decides which operations are cheap.
- An ADT (map, stack, queue) defines operations; an implementation (hash table, array, tree) defines their cost.
- Complexity matters more than micro-optimisation once n is large: O(n·m) membership checks with `List.Contains` are a classic production slowdown.
- Follow the 5 steps every time: understand, examples, brute force, optimise, code and test.
- Always state the brute force and its complexity before optimising.
- Most optimisations trade memory for time (hash maps, memo tables, prefix sums).
- Practise patterns with spaced repetition; time yourself; write code, don't just read it.
- Test with xUnit `[Theory]` and randomised comparison against a brute-force solution.
- Benchmark with BenchmarkDotNet in Release mode, never with a single Stopwatch run.

**Cheat sheet**

```csharp
// Problem-solving skeleton
// 1) clarify  2) examples + edge cases  3) brute force + Big-O  4) optimise  5) code + test

// Membership: HashSet instead of List.Contains in loops
var set = new HashSet<int>(items);
bool known = set.Contains(x);                       // O(1) average

// Value -> index lookup
var index = new Dictionary<int, int>();
if (index.TryGetValue(key, out int i)) { /* found */ }
index.TryAdd(key, pos);

// Edge-case guards
if (a is null || a.Length == 0) return -1;
ArgumentOutOfRangeException.ThrowIfNegative(k);

// Swap
(a[i], a[j]) = (a[j], a[i]);

// xUnit
[Theory, InlineData(new[] { 1, 2 }, 3, 0, 1)]
public void Works(int[] a, int t, int i, int j) => Assert.Equal((i, j), Solve(a, t));

// BenchmarkDotNet
[MemoryDiagnoser] public class Bench { [Benchmark] public int Run() => Solve(); }
// dotnet run -c Release
```

**Checklist**

- [ ] Explain the difference between a data structure, an algorithm and an ADT
- [ ] Give a real example where choosing `HashSet<T>` over `List<T>` changes complexity
- [ ] Recite the 5-step framework and apply it to two sum
- [ ] State brute force complexity before optimising, every time
- [ ] List 5 common edge cases (empty, single, duplicates, negatives, overflow)
- [ ] Set up a solution with a class library, xUnit tests and a BenchmarkDotNet project
- [ ] Write a randomised test comparing a fast solution with brute force
- [ ] Keep a spaced-repetition log of solved problems and patterns

**Interview questions (short answers)**

1. **What is a data structure?** A way of organising data in memory so certain operations (access, search, insert, delete) are efficient.
2. **What is an algorithm?** A finite sequence of well-defined steps that transforms input into output.
3. **What is an abstract data type?** A specification of operations and their behaviour without implementation details, for example a stack's push/pop/peek.
4. **Why not always use a `List<T>`?** Its search and middle insert/remove are O(n); hash sets, dictionaries, heaps or trees make specific operations much cheaper.
5. **How do you approach a problem you have not seen?** Clarify, work examples and edge cases, state brute force with complexity, look for the bottleneck and apply a pattern, then code and test.
6. **Why state brute force first?** It proves you understand the problem, gives a correct baseline and shows exactly what to optimise.
7. **What is the time-space trade-off?** Using extra memory (a hash map, cache, table) to avoid repeated work and reduce time.
8. **What edge cases do you always check?** Empty input, single element, duplicates, negative or zero values, very large values (overflow), no valid answer.
9. **How do you verify a solution without a judge?** Dry-run by hand, unit tests for edge cases, and randomised tests against a brute-force version.
10. **Why use BenchmarkDotNet instead of Stopwatch?** It handles JIT warm-up, runs many iterations, reports statistics and allocations, and avoids dead-code elimination.
11. **What is the complexity of two sum with a dictionary?** O(n) time and O(n) space.
12. **When would you choose the brute force in production?** When n is tiny and fixed, clarity matters more, or the optimised version needs memory you cannot spare.
13. **How do you practise efficiently?** Learn patterns, re-solve with spaced repetition, time yourself and review recurring mistakes.
