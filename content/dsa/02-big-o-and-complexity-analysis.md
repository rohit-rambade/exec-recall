# Big-O & Complexity Analysis

How to measure and compare algorithms by how their running time and memory grow with input size: the common complexity classes, rules for simplifying, analysing loops and recursion, amortised cost, and the hidden costs of common .NET and LINQ operations.

## 1. What Big-O Measures

Big-O describes the **growth rate** of an algorithm's cost (time or memory) as the input size `n` grows, ignoring machine speed and constant factors. It answers: "if I double the input, what happens to the work?"

- It counts **basic operations** (comparisons, assignments, array accesses), not seconds.
- It describes an **upper bound** on growth: `f(n)` is O(g(n)) if, for large enough n, `f(n) <= c * g(n)` for some constant c.
- In practice "the Big-O" of an algorithm means its **tight worst-case** growth.

```csharp
// Counting operations
static int Sum(int[] a)
{
    int total = 0;                 // 1
    for (int i = 0; i < a.Length; i++)
        total += a[i];             // n times
    return total;                  // 1
}
// T(n) = n + 2  ->  O(n)
```

**Why ignore constants?** `3n + 10` and `n` grow in the same way; for large n the shape (linear, quadratic, exponential) decides everything. Constants still matter when comparing two algorithms of the same class.

## 2. Common Complexity Classes

| Big-O | Name | Typical example |
| --- | --- | --- |
| O(1) | Constant | Array index, `Dictionary` lookup (average), `Stack.Push` |
| O(log n) | Logarithmic | Binary search, balanced BST lookup, heap push/pop |
| O(n) | Linear | Scan an array, `List.Contains`, single loop |
| O(n log n) | Linearithmic | Merge sort, `Array.Sort`, LINQ `OrderBy` |
| O(n²) | Quadratic | Nested loops over all pairs, bubble/insertion sort |
| O(n³) | Cubic | Naive matrix multiplication, Floyd–Warshall |
| O(2ⁿ) | Exponential | All subsets, naive recursive Fibonacci |
| O(n!) | Factorial | All permutations, brute-force travelling salesman |

### Growth table

Approximate number of operations:

| n | O(1) | O(log n) | O(n) | O(n log n) | O(n²) | O(2ⁿ) | O(n!) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 1 | 3 | 10 | 33 | 100 | 1,024 | 3,628,800 |
| 1,000 | 1 | 10 | 1,000 | ~10,000 | 1,000,000 | ~10³⁰¹ | absurd |
| 1,000,000 | 1 | 20 | 10⁶ | ~2×10⁷ | 10¹² | absurd | absurd |

**Rule of thumb:** a modern CPU does roughly 10⁸–10⁹ simple operations per second. So for n = 10⁶, O(n log n) runs in milliseconds, but O(n²) (10¹² ops) takes minutes to hours.

### Picking a target complexity from constraints

| Constraint on n | Acceptable complexity |
| --- | --- |
| n ≤ 10 | O(n!), O(2ⁿ · n) |
| n ≤ 20 | O(2ⁿ) |
| n ≤ 500 | O(n³) |
| n ≤ 5,000 | O(n²) |
| n ≤ 10⁶ | O(n log n) or O(n) |
| n ≥ 10⁸ | O(log n) or O(1) |

### Real-world examples

- **O(1):** look up a claim by ID in a `Dictionary<int, Claim>`.
- **O(log n):** find a claim date in a sorted list with `BinarySearch`.
- **O(n):** total all claim amounts.
- **O(n log n):** sort claims by amount for a report.
- **O(n²):** compare every claim with every other to find suspicious near-duplicates.
- **O(2ⁿ):** try every subset of claims to hit an exact budget.

```mermaid
graph LR
    A[O 1] --> B[O log n] --> C[O n] --> D[O n log n] --> E[O n squared] --> F[O 2 to the n] --> G[O n factorial]
```

## 3. Simplification Rules

**Rule 1: drop constants.** O(2n) = O(n); O(n/2) = O(n); O(500) = O(1).

**Rule 2: keep the dominant term.** O(n² + n) = O(n²); O(n + log n) = O(n); O(2ⁿ + n³) = O(2ⁿ).

**Rule 3: different inputs get different variables.** Never call two independent sizes both "n".

```csharp
// Sequential loops over different inputs: ADD -> O(a + b)
foreach (var x in claims) Process(x);          // a
foreach (var y in hospitals) Process(y);       // b

// Nested loops over different inputs: MULTIPLY -> O(a * b)
foreach (var x in claims)                      // a
    foreach (var y in hospitals)               // b
        Match(x, y);
```

**Rule 4: sequential steps add, nested steps multiply.** Sort (n log n) then scan (n) = O(n log n + n) = O(n log n).

## 4. Analysing Loops

**Single loop, step 1:** O(n).

```csharp
for (int i = 0; i < n; i++) { /* O(1) */ }               // O(n)
for (int i = 0; i < n; i += 2) { }                        // n/2 -> O(n)
```

**Nested loops:** multiply the iteration counts.

```csharp
for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) { }                       // n * n = O(n^2)

for (int i = 0; i < n; i++)
    for (int j = i + 1; j < n; j++) { }                   // (n-1) + (n-2) + ... + 0 = n(n-1)/2 -> O(n^2)
```

**Logarithmic loops:** the variable multiplies or divides by a constant each step.

```csharp
for (int i = 1; i < n; i *= 2) { }                        // 1,2,4,...,n -> log2(n) steps -> O(log n)
for (int i = n; i > 0; i /= 2) { }                        // n, n/2, ..., 1 -> O(log n)
```

```text
n = 16:  i = 1, 2, 4, 8  -> 4 iterations = log2(16)
n = 1,000,000 -> ~20 iterations
```

**Loop inside log loop:**

```csharp
for (int i = 1; i < n; i *= 2)                            // log n
    for (int j = 0; j < n; j++) { }                       // n
// O(n log n)

for (int i = 1; i < n; i *= 2)
    for (int j = 0; j < i; j++) { }                       // 1 + 2 + 4 + ... + n ≈ 2n
// O(n)  <- geometric series, a classic trick question
```

**Square-root loop:**

```csharp
for (int i = 1; i * i <= n; i++) { }                      // O(sqrt n), e.g. primality test
```

**Watch for hidden loops** inside calls: `list.Contains`, `list.Insert(0, x)`, `string.Substring`, `list.IndexOf`, `string +=` are all O(n).

```csharp
for (int i = 0; i < n; i++)
    if (list.Contains(i)) { }                             // O(n) * O(n) = O(n^2), not O(n)
```

## 5. Recursion Complexity via the Recursion Tree

For recursive code: **time = number of calls × work per call** (when work per call is uniform), or sum the work at each level of the recursion tree.

**Linear recursion:** one call per level.

```csharp
static int Factorial(int n) => n <= 1 ? 1 : n * Factorial(n - 1);
// n calls, O(1) each -> O(n) time, O(n) stack space
```

**Branching recursion:** naive Fibonacci makes two calls per level.

```mermaid
graph TD
    A[fib 4] --> B[fib 3]
    A --> C[fib 2]
    B --> D[fib 2]
    B --> E[fib 1]
    C --> F[fib 1]
    C --> G[fib 0]
    D --> H[fib 1]
    D --> I[fib 0]
```

```text
level 0: 1 call
level 1: 2 calls
level 2: 4 calls
...
level n: up to 2^n calls      -> total ≈ 2^(n+1) -> O(2^n) time
depth = n                      -> O(n) space (call stack)
```

**General shortcut:** O(branches^depth) for the number of calls.

**Divide and conquer:** merge sort splits in half and does O(n) work per level.

```text
level 0:  n                      work n
level 1:  n/2  n/2               work n
level 2:  n/4 n/4 n/4 n/4        work n
...       log n levels           -> O(n log n)
```

| Recurrence | Example | Complexity |
| --- | --- | --- |
| T(n) = T(n-1) + O(1) | Factorial, linked list traversal | O(n) |
| T(n) = T(n/2) + O(1) | Binary search | O(log n) |
| T(n) = 2T(n/2) + O(n) | Merge sort | O(n log n) |
| T(n) = 2T(n/2) + O(1) | Tree traversal | O(n) |
| T(n) = T(n-1) + O(n) | Selection sort (recursive) | O(n²) |
| T(n) = 2T(n-1) + O(1) | Naive Fibonacci, Tower of Hanoi | O(2ⁿ) |

The Master Theorem generalises T(n) = aT(n/b) + O(n^d): if d > log_b(a) the answer is O(n^d); if equal, O(n^d log n); if less, O(n^(log_b a)). See Divide & Conquer for details.

## 6. Best, Average and Worst Case

The same algorithm can behave differently on different inputs of the same size.

| Algorithm | Best | Average | Worst |
| --- | --- | --- | --- |
| Linear search | O(1) (first element) | O(n) | O(n) (absent) |
| Binary search | O(1) | O(log n) | O(log n) |
| Insertion sort | O(n) (already sorted) | O(n²) | O(n²) (reverse sorted) |
| Quick sort | O(n log n) | O(n log n) | O(n²) (bad pivots) |
| Hash table lookup | O(1) | O(1) | O(n) (all keys collide) |

**Interviews default to worst case** unless you say otherwise. For hashing, say "O(1) average, O(n) worst".

## 7. Big-O vs Big-Θ vs Big-Ω

| Notation | Meaning | Analogy |
| --- | --- | --- |
| O (Big-O) | Upper bound: grows no faster than | ≤ |
| Ω (Big-Omega) | Lower bound: grows at least as fast as | ≥ |
| Θ (Big-Theta) | Tight bound: both O and Ω | = |

- Merge sort is Θ(n log n): it always does that much work.
- Linear search is O(n) and Ω(1); its worst case is Θ(n).
- Comparison-based sorting has a lower bound of Ω(n log n) for the worst case.
- Industry usage: people say "Big-O" but mean the tight bound. Saying bubble sort is O(n³) is technically true but useless.

Note that best/average/worst case and O/Ω/Θ are independent ideas: you can give a tight bound (Θ) for the worst case.

## 8. Space Complexity

Space complexity counts **extra memory** an algorithm uses as a function of n (auxiliary space), usually excluding the input itself.

```csharp
// O(1) extra space
static int Max(int[] a) { int m = a[0]; foreach (var x in a) m = Math.Max(m, x); return m; }

// O(n) extra space
static int[] Doubled(int[] a) { var r = new int[a.Length]; for (int i = 0; i < a.Length; i++) r[i] = a[i] * 2; return r; }

// O(n^2) extra space
static int[,] Table(int n) => new int[n, n];
```

**The call stack counts.** Each active recursive call holds a stack frame.

```csharp
static int SumRec(int[] a, int i) => i == a.Length ? 0 : a[i] + SumRec(a, i + 1);
// O(n) time, O(n) space (n frames deep), even though no array is allocated
```

| Code | Time | Space |
| --- | --- | --- |
| Iterative sum | O(n) | O(1) |
| Recursive sum | O(n) | O(n) stack |
| Binary search iterative | O(log n) | O(1) |
| Binary search recursive | O(log n) | O(log n) stack |
| Merge sort | O(n log n) | O(n) buffer + O(log n) stack |
| DFS on a tree of height h | O(n) | O(h) |

**Hidden allocations in C#:** LINQ chains, closures capturing variables, `ToList()`/`ToArray()` copies, `Substring`, string concatenation and boxing all allocate.

## 9. Amortised Analysis

**Amortised cost** is the average cost per operation over a worst-case sequence of operations. One operation may be expensive, but it happens rarely enough that the average stays low.

**`List<T>.Add`:** the backing array doubles when full.

```text
capacity: 4 -> 8 -> 16 -> 32 ...
Add #1..#4    : O(1) each
Add #5        : copy 4 elements into new array of 8, then add   (O(n) once)
Add #6..#8    : O(1)
Add #9        : copy 8 into 16
...
Total copies for n adds: 4 + 8 + 16 + ... + n < 2n  -> O(n) total -> O(1) amortised per Add
```

```csharp
var list = new List<int>();          // capacity 0, first Add allocates 4
for (int i = 0; i < 1_000_000; i++)
    list.Add(i);                     // ~18 resizes total, O(1) amortised each

var presized = new List<int>(1_000_000);   // no resizes at all when size is known
```

**Why doubling and not +10?** Growing by a constant k gives n/k resizes each copying up to n items, so O(n²) total; doubling keeps it O(n).

Other amortised O(1) examples: `Dictionary.Add` (rehash on growth), `StringBuilder.Append`, `Stack<T>.Push`, `Queue<T>.Enqueue`, dynamic array in a hash table, union-find with path compression (nearly O(1)).

## 10. Complexity of Common .NET Operations

| Operation | Complexity | Notes |
| --- | --- | --- |
| `array[i]`, `list[i]` | O(1) | Contiguous memory |
| `list.Add(x)` | O(1) amortised | O(n) when resizing |
| `list.Insert(0, x)` / `RemoveAt(0)` | O(n) | Shifts elements |
| `list.RemoveAt(list.Count - 1)` | O(1) | No shift |
| `list.Contains(x)` / `IndexOf` / `Remove(x)` | O(n) | Linear scan |
| `list.Sort()` / `Array.Sort` | O(n log n) | Introsort, not stable |
| `list.BinarySearch(x)` | O(log n) | List must be sorted |
| `dict[key]`, `TryGetValue`, `ContainsKey`, `Add`, `Remove` | O(1) average | O(n) worst |
| `dict.ContainsValue(v)` | O(n) | Scans all entries |
| `hashSet.Add/Contains/Remove` | O(1) average | |
| `SortedDictionary` / `SortedSet` add/remove/lookup | O(log n) | Red-black tree |
| `SortedList` add/remove | O(n) | Sorted arrays; lookup O(log n) |
| `Stack.Push/Pop/Peek` | O(1) | Push amortised |
| `Queue.Enqueue/Dequeue/Peek` | O(1) | Enqueue amortised |
| `LinkedList.AddFirst/AddLast/Remove(node)` | O(1) | `Remove(value)` is O(n) |
| `PriorityQueue.Enqueue/Dequeue` | O(log n) | `Peek` O(1) |
| `string.Concat`, `+`, `Substring`, `Replace` | O(n) | New string every time |
| `StringBuilder.Append` | O(1) amortised | `ToString()` O(n) |
| `string.GetHashCode` | O(length) | Hashing a string reads every char |

The .NET Collections Under the Hood page explains why each of these holds.

## 11. LINQ Hidden Costs

LINQ is convenient but hides loops, allocations and repeated work.

**Multiple enumeration.** A deferred query re-runs every time you enumerate it.

```csharp
IEnumerable<Claim> big = claims.Where(c => c.Amount > 50_000);   // nothing runs yet
int count = big.Count();          // runs the filter: O(n)
decimal max = big.Max(c => c.Amount); // runs it AGAIN: O(n)
foreach (var c in big) { }        // and AGAIN

var bigList = claims.Where(c => c.Amount > 50_000).ToList();      // materialise once
```

If the source is a database query (`IQueryable`), each enumeration is a new round trip.

**`Count()` vs `Count` vs `Any()`.**

```csharp
list.Count                // property: O(1)
list.Count()              // LINQ: O(1) for ICollection<T> (it checks), but O(n) for a lazy sequence
query.Count() > 0         // O(n): counts everything
query.Any()               // O(1) to first match: stops early
```

**`OrderBy` is O(n log n)** and buffers the whole sequence. To get the max or top item, don't sort.

```csharp
var top  = claims.OrderByDescending(c => c.Amount).First();   // O(n log n)
var top2 = claims.MaxBy(c => c.Amount);                        // O(n), .NET 6+
```

**`ElementAt(i)` on a non-list** is O(i). In a loop it becomes O(n²).

**`Contains` inside `Where`.**

```csharp
var flagged = claims.Where(c => blockedIds.Contains(c.Id));    // O(n * m) if blockedIds is a List
var blocked = blockedIds.ToHashSet();
var flagged2 = claims.Where(c => blocked.Contains(c.Id));      // O(n + m)
```

**`Distinct`, `GroupBy`, `ToDictionary`, `Join`** use hash sets/maps internally: O(n) average time and O(n) extra space.

**`Last()` on a lazy sequence** walks everything: O(n).

| LINQ call | Cost |
| --- | --- |
| `Where`, `Select` | O(1) to build, O(n) when enumerated |
| `First`, `Any` | O(k) to first match |
| `Count()` on lazy query | O(n) |
| `OrderBy`, `ThenBy` | O(n log n), buffers all |
| `Distinct`, `GroupBy`, `ToHashSet` | O(n) average, O(n) space |
| `Max`, `Min`, `Sum`, `MaxBy` | O(n) |
| `ToList`, `ToArray` | O(n) time and space |
| `Skip(k).Take(m)` | O(k + m) on lazy sources |

## 12. Practice Problems

For each snippet, state time and space complexity. Answers follow each one.

### 1. Two sequential loops (Easy)

```csharp
void F(int[] a, int[] b)
{
    foreach (var x in a) Console.WriteLine(x);
    foreach (var y in b) Console.WriteLine(y);
}
```

**Answer:** O(a + b) time, O(1) space. Different inputs, sequential, so add.

### 2. Triangle loop (Easy)

```csharp
int count = 0;
for (int i = 0; i < n; i++)
    for (int j = 0; j < i; j++)
        count++;
```

**Answer:** O(n²) time, O(1) space. Total = 0 + 1 + ... + (n-1) = n(n-1)/2.

### 3. Halving with an inner loop (Medium)

```csharp
int ops = 0;
for (int i = n; i >= 1; i /= 2)
    for (int j = 0; j < i; j++)
        ops++;
```

**Answer:** O(n) time, O(1) space. Total = n + n/2 + n/4 + ... < 2n (geometric series).

### 4. List contains in a loop (Medium)

```csharp
var result = new List<int>();
foreach (var x in a)
    if (!result.Contains(x)) result.Add(x);
```

**Answer:** O(n²) time worst case (`Contains` scans up to n items each time), O(n) space. Fix: use a `HashSet<int>` for O(n).

### 5. Recursive with two calls on half (Medium)

```csharp
int G(int n) => n <= 1 ? 1 : G(n / 2) + G(n / 2);
```

**Answer:** O(n) time, O(log n) space. T(n) = 2T(n/2) + O(1): the tree has log n levels and doubles each level, so 1 + 2 + 4 + ... + n ≈ 2n calls. Depth is log n.

### 6. Strings and sorting (Medium)

```csharp
// words: m strings, each of length up to k
var groups = words.GroupBy(w => new string(w.Order().ToArray()));
```

**Answer:** O(m · k log k) time to sort each word's letters, O(m · k) space for the keys and groups. Hashing each key costs O(k), dominated by the sort.

### 7. Binary search inside a loop (Easy)

```csharp
Array.Sort(sorted);
foreach (var q in queries) Array.BinarySearch(sorted, q);
```

**Answer:** O(n log n + q log n) time, O(log n) space for the sort's recursion (introsort). Different inputs: n for the array, q for queries.

### 8. Naive power set (Hard)

```csharp
void Subsets(int[] a, int i, List<int> cur, List<List<int>> all)
{
    if (i == a.Length) { all.Add([.. cur]); return; }
    Subsets(a, i + 1, cur, all);
    cur.Add(a[i]); Subsets(a, i + 1, cur, all); cur.RemoveAt(cur.Count - 1);
}
```

**Answer:** O(n · 2ⁿ) time (2ⁿ leaves, each copies up to n items), O(n · 2ⁿ) space for the output, O(n) recursion depth.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Big-O measures growth of work as n grows, not wall-clock time.
- Drop constants and lower-order terms; keep different inputs as different variables.
- Sequential steps add; nested steps multiply.
- A loop that multiplies or divides its variable by a constant is O(log n).
- Recursion: count calls × work per call, or sum work per level of the recursion tree; O(branches^depth) for naive branching.
- Recursion uses O(depth) stack space even with no allocations.
- O = upper bound, Ω = lower bound, Θ = tight bound; worst case is the default in interviews.
- Amortised O(1): `List.Add`, `Dictionary.Add`, `StringBuilder.Append` because capacity doubles.
- Hidden O(n): `List.Contains`, `Insert(0)`, `Substring`, string `+`, LINQ `Count()` on lazy queries.
- Materialise LINQ queries you enumerate more than once; use `Any()` over `Count() > 0`, `MaxBy` over `OrderBy().First()`.

**Cheat sheet**

```csharp
for (int i = 0; i < n; i++) { }                     // O(n)
for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) { }   // O(n^2)
for (int i = 1; i < n; i *= 2) { }                  // O(log n)
for (int i = 1; i * i <= n; i++) { }                // O(sqrt n)
for (int i = 1; i < n; i *= 2) for (int j = 0; j < i; j++) { } // O(n) geometric
// T(n)=T(n/2)+1 -> log n | 2T(n/2)+n -> n log n | 2T(n-1)+1 -> 2^n | T(n-1)+n -> n^2

var list = new List<int>(expectedCount);            // avoid resizes
var set = items.ToHashSet();                        // O(1) Contains
bool any = query.Any();                             // not Count() > 0
var top = claims.MaxBy(c => c.Amount);              // O(n), not OrderBy O(n log n)
var materialised = query.ToList();                  // enumerate once
```

**Checklist**

- [ ] Recite the complexity classes in order with an example of each
- [ ] Use the growth table to explain why O(n²) fails at n = 10⁶
- [ ] Apply the four simplification rules, including O(a + b) vs O(a · b)
- [ ] Analyse a geometric-series loop and get O(n), not O(n log n)
- [ ] Draw the recursion tree for fib and derive O(2ⁿ)
- [ ] Explain O vs Θ vs Ω and best/average/worst case
- [ ] Explain why `List<T>.Add` is amortised O(1)
- [ ] Name 5 hidden O(n) operations in .NET
- [ ] Spot multiple enumeration of a LINQ query

**Interview questions (short answers)**

1. **What does Big-O describe?** How an algorithm's time or space grows with input size, as an upper bound ignoring constants.
2. **Why drop constants?** For large n the growth shape dominates; constants depend on hardware and implementation.
3. **What is the complexity of binary search and why?** O(log n): each step halves the search space.
4. **Two nested loops over the same array, is it always O(n²)?** No; if the inner loop is bounded by something else (constant, log n, or a shrinking geometric range) the total differs.
5. **What is O(a + b) vs O(a · b)?** Sequential work over two inputs adds; nested work multiplies.
6. **What is the space complexity of a recursive function?** At least O(max recursion depth) for the stack frames, plus any allocations.
7. **What is amortised O(1)?** Average cost per operation over a sequence is constant, even if occasional operations are expensive, as in `List<T>.Add` doubling.
8. **Big-O vs Big-Theta?** O is an upper bound; Θ is tight (upper and lower).
9. **Worst case of a hash table lookup?** O(n) when all keys collide; average O(1).
10. **Complexity of naive recursive Fibonacci?** O(2ⁿ) time (more precisely about O(1.618ⁿ)), O(n) space.
11. **Why is `list.Insert(0, x)` slow?** It shifts every existing element one position: O(n).
12. **`Count()` vs `Count`?** `Count` is an O(1) property; `Count()` is LINQ and may enumerate the whole sequence (O(n)) unless the source is an `ICollection<T>`.
13. **What is the lower bound for comparison sorting?** Ω(n log n).
14. **Why is `OrderBy(...).First()` wasteful?** It sorts everything in O(n log n) when a single O(n) pass (`MaxBy`/`MinBy`) suffices.
15. **What is the complexity of sorting then scanning?** O(n log n + n) = O(n log n).
