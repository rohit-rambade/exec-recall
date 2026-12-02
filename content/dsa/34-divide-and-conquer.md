# Divide & Conquer

Split a problem into independent smaller pieces, solve each recursively, and combine the results: the pattern behind merge sort, quick sort, binary search, fast exponentiation, quickselect and counting inversions. This page also covers the Master theorem for analysing such recursions, how D&C differs from DP, and a quick look at running the halves in parallel.

## 1. The Pattern: Divide, Conquer, Combine

| Step | What happens | Merge sort example |
| --- | --- | --- |
| **Divide** | Split the input into smaller subproblems of the same kind | Split the array into two halves |
| **Conquer** | Solve each subproblem recursively; tiny ones directly (base case) | Sort each half; size 1 is already sorted |
| **Combine** | Merge sub-answers into the answer for the whole | Merge two sorted halves in O(n) |

```mermaid
graph TD
    A[8 3 5 1] --> B[8 3]
    A --> C[5 1]
    B --> D[8]
    B --> E[3]
    C --> F[5]
    C --> G[1]
    D --> H[3 8]
    E --> H
    F --> I[1 5]
    G --> I
    H --> J[1 3 5 8]
    I --> J
```

**Generic shape in C#**

```csharp
static TResult Solve(TInput problem)
{
    if (IsSmall(problem)) return SolveDirectly(problem);    // base case
    var (left, right) = Split(problem);                    // divide
    var a = Solve(left);                                   // conquer
    var b = Solve(right);
    return Combine(a, b);                                  // combine
}
```

**Where the work lives** differs by algorithm: merge sort does its real work in **combine** (merge); quick sort does it in **divide** (partition) and has a trivial combine; binary search discards one half entirely.

## 2. Recursion Trees and the Master Theorem

A D&C algorithm's time is a **recurrence**: `T(n) = a·T(n/b) + f(n)` where

- `a` = number of subproblems,
- `n/b` = size of each,
- `f(n)` = cost of dividing + combining at one level.

**Recursion tree for merge sort, `T(n) = 2T(n/2) + n`:**

```text
level 0:            n                       work n
level 1:      n/2       n/2                 work n
level 2:   n/4  n/4  n/4  n/4               work n
...         (log2 n levels)
level k:   n leaves of size 1               work n
total = n per level x log n levels = O(n log n)
```

### Master theorem (simplified)

For `T(n) = a·T(n/b) + O(n^d)`, compare `d` with `log_b(a)` (the "leaf exponent"):

| Case | Condition | Result | Intuition |
| --- | --- | --- | --- |
| 1 | `d > log_b a` | `O(n^d)` | Root's combine work dominates |
| 2 | `d = log_b a` | `O(n^d log n)` | Every level does equal work |
| 3 | `d < log_b a` | `O(n^(log_b a))` | The many leaves dominate |

**Worked examples**

| Algorithm | Recurrence | a, b, d | log_b a | Case | Time |
| --- | --- | --- | --- | --- | --- |
| Binary search | `T(n/2) + O(1)` | 1, 2, 0 | 0 | 2 | O(log n) |
| Merge sort | `2T(n/2) + O(n)` | 2, 2, 1 | 1 | 2 | O(n log n) |
| Tree traversal / max of array by halves | `2T(n/2) + O(1)` | 2, 2, 0 | 1 | 3 | O(n) |
| Karatsuba multiplication | `3T(n/2) + O(n)` | 3, 2, 1 | ≈1.585 | 3 | O(n^1.585) |
| Strassen matrix multiply | `7T(n/2) + O(n²)` | 7, 2, 2 | ≈2.807 | 3 | O(n^2.807) |
| Combine is quadratic | `2T(n/2) + O(n²)` | 2, 2, 2 | 1 | 1 | O(n²) |

**Karatsuba idea:** multiplying two n-digit numbers naively takes 4 half-size multiplications (`T = 4T(n/2) + n` → O(n²)). Karatsuba reuses one product: `(a+b)(c+d) - ac - bd = ad + bc`, so only **3** multiplications are needed, giving O(n^log2(3)). .NET's `BigInteger` uses Karatsuba-style multiplication for large values.

**Not covered by the Master theorem:** unequal splits (`T(n) = T(n-1) + n` → O(n²), the quick sort worst case) and recurrences like `T(n) = T(n/3) + T(2n/3) + n` (use a recursion tree: O(n log n)).

## 3. Merge Sort and Quick Sort Revisited

Both are covered in depth in Sorting Algorithms II: Efficient Sorts. Here they are seen through the D&C lens.

| | Merge sort | Quick sort |
| --- | --- | --- |
| Divide | Trivial: middle index | Partition around a pivot: O(n) |
| Combine | Merge: O(n) | Trivial: nothing |
| Split balance | Always halves | Depends on pivot |
| Time | O(n log n) always | O(n log n) average, O(n²) worst |
| Extra space | O(n) | O(log n) stack |
| Stable | Yes | No |

```csharp
static void MergeSort(int[] a, int[] tmp, int lo, int hi)        // [lo, hi)
{
    if (hi - lo < 2) return;
    int mid = lo + (hi - lo) / 2;
    MergeSort(a, tmp, lo, mid);
    MergeSort(a, tmp, mid, hi);
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi) tmp[k++] = a[i] <= a[j] ? a[i++] : a[j++];   // <= keeps it stable
    while (i < mid) tmp[k++] = a[i++];
    while (j < hi) tmp[k++] = a[j++];
    Array.Copy(tmp, lo, a, lo, hi - lo);
}
```

## 4. Quickselect: k-th Element in Average O(n)

Find the k-th smallest (or largest) **without** fully sorting. Partition like quick sort, then recurse into **only one side**, the side that contains index `k`.

**Why average O(n):** with a good pivot the work is `n + n/2 + n/4 + ... ≈ 2n`. Worst case (bad pivots every time) is O(n²); a random pivot makes that astronomically unlikely. Median-of-medians guarantees O(n) worst case but is slower in practice.

**Dry run:** 2nd largest claim amount in `[45000, 120000, 30000, 85000, 250000, 60000, 15000]`. 2nd largest = index `n - 2 = 5` in ascending order.

```text
target index 5
partition with pivot 60000 (Lomuto, smaller to the left):
[45000, 30000, 15000, 60000, 250000, 120000, 85000]   pivot lands at 3
5 > 3 -> recurse on right part [4..6] = [250000, 120000, 85000]
partition with pivot 85000:
[.., 85000, 120000, 250000]   pivot lands at 4
5 > 4 -> recurse on [5..6] = [120000, 250000]
partition with pivot 250000: lands at 6
5 < 6 -> recurse on [5..5] -> single element 120000   <- answer
```

```csharp
public static int QuickSelect(int[] a, int k)          // k-th smallest, 0-based
{
    ArgumentOutOfRangeException.ThrowIfNegative(k);
    ArgumentOutOfRangeException.ThrowIfGreaterThanOrEqual(k, a.Length);
    int lo = 0, hi = a.Length - 1;
    while (lo < hi)
    {
        int p = Partition(a, lo, hi);
        if (p == k) return a[p];
        if (p < k) lo = p + 1; else hi = p - 1;        // keep only one side
    }
    return a[lo];
}

static int Partition(int[] a, int lo, int hi)
{
    int r = Random.Shared.Next(lo, hi + 1);            // random pivot avoids O(n^2) on sorted input
    (a[r], a[hi]) = (a[hi], a[r]);
    int pivot = a[hi], store = lo;
    for (int i = lo; i < hi; i++)
        if (a[i] < pivot)
        {
            (a[i], a[store]) = (a[store], a[i]);
            store++;                                   // increment AFTER the swap
        }
    (a[store], a[hi]) = (a[hi], a[store]);
    return store;
}
```

Note: the dry run above uses fixed pivots for readability; the code chooses random pivots, so its intermediate arrays differ but the answer is the same.

| Approach | Time | Space | Notes |
| --- | --- | --- | --- |
| Sort then index | O(n log n) | O(1)–O(n) | Simplest |
| Min-heap of size k | O(n log k) | O(k) | Streaming friendly (see Heaps & Priority Queues) |
| Quickselect | O(n) avg, O(n²) worst | O(1) iterative | Mutates the array |

## 5. Fast Power (Exponentiation by Squaring)

`x^n` naively takes n multiplications. Split the exponent in half: `x^n = (x^(n/2))²`, times `x` if `n` is odd. That gives `T(n) = T(n/2) + O(1)` = O(log n).

**Dry run: 3^13 (13 = 1101 in binary), iterative**

```text
n (binary)   bit   result            base
1101         1     1*3 = 3           3^2 = 9
110          0     3                 9^2 = 81
11           1     3*81 = 243        81^2 = 6561
1            1     243*6561 = 1594323
answer 3^13 = 1,594,323
```

```csharp
// Recursive D&C form
static double PowRec(double x, long n)
{
    if (n == 0) return 1;
    double half = PowRec(x, n / 2);
    return n % 2 == 0 ? half * half : half * half * x;
}

// Iterative binary form with modulus (common in interviews)
static long ModPow(long b, long e, long mod)
{
    long result = 1;
    b %= mod;
    while (e > 0)
    {
        if ((e & 1) == 1) result = result * b % mod;
        b = b * b % mod;
        e >>= 1;
    }
    return result;
}
```

The same idea powers matrix exponentiation (Fibonacci in O(log n)) and `BigInteger.ModPow`.

## 6. Counting Inversions via Merge Sort

An **inversion** is a pair `i < j` with `a[i] > a[j]`. It measures how unsorted an array is (Kendall tau distance, ranking similarity). Brute force is O(n²). During merge, when an element from the **right** half is placed before remaining **left** elements, it forms an inversion with **every** remaining left element.

**Dry run: [2, 4, 1, 3, 5] → 3 inversions (2,1), (4,1), (4,3)**

```text
split [2, 4, 1] | [3, 5]
  split [2, 4] | [1]
    [2] [4] merge -> [2, 4]          +0
    merge [2, 4] with [1]:
      1 < 2 -> take 1, left remaining {2, 4} -> +2
      -> [1, 2, 4]                   running 2
  [3] [5] merge -> [3, 5]            +0
merge [1, 2, 4] with [3, 5]:
  take 1, take 2
  3 < 4 -> take 3, left remaining {4} -> +1     running 3
  take 4, take 5
total = 3
```

```csharp
public static long CountInversions(int[] input)
{
    var a = (int[])input.Clone();
    var tmp = new int[a.Length];
    return SortCount(a, tmp, 0, a.Length);
}

static long SortCount(int[] a, int[] tmp, int lo, int hi)
{
    if (hi - lo < 2) return 0;
    int mid = lo + (hi - lo) / 2;
    long count = SortCount(a, tmp, lo, mid) + SortCount(a, tmp, mid, hi);
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi)
    {
        if (a[i] <= a[j]) tmp[k++] = a[i++];
        else
        {
            count += mid - i;            // a[j] is smaller than all of a[i..mid)
            tmp[k++] = a[j++];
        }
    }
    while (i < mid) tmp[k++] = a[i++];
    while (j < hi) tmp[k++] = a[j++];
    Array.Copy(tmp, lo, a, lo, hi - lo);
    return count;
}
```

Time O(n log n), space O(n). Use `long`: a reversed array of n elements has n(n-1)/2 inversions. Alternative: a Fenwick tree over compressed values (see Advanced Trees: Segment Trees & Fenwick Trees).

## 7. Maximum Subarray: D&C vs Kadane

**Problem:** Largest sum of a contiguous subarray. `[-2, 1, -3, 4, -1, 2, 1, -5, 4]` → 6 (`[4, -1, 2, 1]`).

**D&C idea:** the best subarray is entirely in the left half, entirely in the right half, or **crosses the middle**. The crossing one is the best suffix of the left plus the best prefix of the right, found in O(n).

```text
lo=0, hi=8, mid=4 (value -1)
best suffix ending at mid, walking left:  -1, 3, 0, 1, -1   -> 3  (4, -1)
best prefix starting at mid+1, walking right: 2, 3, -2, 2   -> 3  (2, 1)
crossing = 3 + 3 = 6;  left and right halves give less -> answer 6
```

```csharp
public static int MaxSubarrayDc(int[] a) => Best(a, 0, a.Length - 1);

static int Best(int[] a, int lo, int hi)
{
    if (lo == hi) return a[lo];
    int mid = lo + (hi - lo) / 2;

    int sum = 0, leftBest = int.MinValue;
    for (int i = mid; i >= lo; i--) { sum += a[i]; leftBest = Math.Max(leftBest, sum); }
    sum = 0;
    int rightBest = int.MinValue;
    for (int i = mid + 1; i <= hi; i++) { sum += a[i]; rightBest = Math.Max(rightBest, sum); }

    int cross = leftBest + rightBest;
    return Math.Max(cross, Math.Max(Best(a, lo, mid), Best(a, mid + 1, hi)));
}

// Kadane: O(n), O(1). Best subarray ending here = max(x, previous best + x)
public static int MaxSubarrayKadane(int[] a)
{
    int cur = a[0], best = a[0];
    for (int i = 1; i < a.Length; i++)
    {
        cur = Math.Max(a[i], cur + a[i]);
        best = Math.Max(best, cur);
    }
    return best;
}
```

| | D&C | Kadane |
| --- | --- | --- |
| Time | O(n log n) (`2T(n/2) + n`) | O(n) |
| Space | O(log n) stack | O(1) |
| Strength | Generalises to segment trees (range max-subarray queries) | Simplest and fastest for one query |

## 8. Closest Pair of Points (outline)

Given n points in a plane, find the two closest. Brute force O(n²); D&C gets O(n log n).

1. Sort points by x.
2. Split at the median x into left and right halves; recursively find `dL` and `dR`. Let `d = min(dL, dR)`.
3. **Combine:** only pairs crossing the dividing line can beat `d`, and both points must lie within a vertical strip of width `2d`.
4. Sort the strip by y (or keep a y-sorted list from the recursion). For each point, compare only with the next few points (at most 7) whose y differs by less than `d`. A geometric packing argument bounds this.
5. Return the minimum. Recurrence `T(n) = 2T(n/2) + O(n)` → O(n log n) when y-order is maintained by merging.

```csharp
public readonly record struct Point(double X, double Y)
{
    public double DistanceTo(Point o) => Math.Sqrt((X - o.X) * (X - o.X) + (Y - o.Y) * (Y - o.Y));
}
// Strip check (heart of the combine step):
// for i in strip: for j = i+1 while j < strip.Count && strip[j].Y - strip[i].Y < d: d = min(d, dist)
```

## 9. Divide & Conquer vs Dynamic Programming

| Aspect | Divide & Conquer | Dynamic Programming |
| --- | --- | --- |
| Subproblems | Independent, do not overlap | Overlap heavily |
| Caching | Not needed | Essential (memo or table) |
| Typical split | Halves (by size) | By prefix, index, capacity |
| Direction | Top-down recursion | Top-down memo or bottom-up table |
| Examples | Merge sort, quick sort, binary search, closest pair | Fibonacci, knapsack, LCS, edit distance |
| Complexity tool | Master theorem / recursion tree | States × work per state |

**Rule of thumb:** draw the recursion tree. If the same node label appears more than once, add a memo and it becomes DP (see Dynamic Programming I: Foundations). "Different ways to add parentheses" (practice 6) sits on the boundary: D&C by operator, plus memoisation because substrings repeat.

## 10. Parallel Divide & Conquer

Independent subproblems can run on different cores. `Parallel.Invoke` runs actions concurrently and waits for all.

```csharp
public static void ParallelMergeSort(int[] a)
{
    var tmp = new int[a.Length];
    Sort(a, tmp, 0, a.Length, depth: 0);

    static void Sort(int[] a, int[] tmp, int lo, int hi, int depth)
    {
        const int Threshold = 4096;                 // below this, threads cost more than they save
        if (hi - lo < Threshold || depth > Environment.ProcessorCount)
        {
            Array.Sort(a, lo, hi - lo);             // sequential base case
            return;
        }
        int mid = lo + (hi - lo) / 2;
        Parallel.Invoke(
            () => Sort(a, tmp, lo, mid, depth + 1),
            () => Sort(a, tmp, mid, hi, depth + 1));   // halves touch disjoint ranges: no locks needed
        Merge(a, tmp, lo, mid, hi);
    }
}

static void Merge(int[] a, int[] tmp, int lo, int mid, int hi)
{
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi) tmp[k++] = a[i] <= a[j] ? a[i++] : a[j++];
    while (i < mid) tmp[k++] = a[i++];
    while (j < hi) tmp[k++] = a[j++];
    Array.Copy(tmp, lo, a, lo, hi - lo);
}
```

**Points:** use a size threshold and a depth limit; the halves must not share mutable state; the merge itself stays sequential, so speed-up is below the core count. For simple data parallelism, PLINQ (`AsParallel()`) or `Parallel.For` is often simpler (see the "Tasks & the Task Parallel Library (TPL)" page in the C# section).

## 11. Practice Problems

### 1. Pow(x, n) (Medium)

**Problem:** Compute `x` raised to an integer power `n` (which may be negative) without `Math.Pow`. `2.0, 10` → 1024.0; `2.0, -2` → 0.25.

**Approach:** Exponentiation by squaring. Convert `n` to `long` first: negating `int.MinValue` overflows.

```csharp
public static double MyPow(double x, int n)
{
    long e = n;
    if (e < 0) { x = 1 / x; e = -e; }
    double result = 1;
    while (e > 0)
    {
        if ((e & 1) == 1) result *= x;
        x *= x;
        e >>= 1;
    }
    return result;
}
```

Time O(log n), space O(1).

### 2. Kth Largest Element (Medium)

**Problem:** Return the k-th largest value in an unsorted array (duplicates count separately). `[3, 2, 1, 5, 6, 4]`, k = 2 → 5; `[3, 2, 3, 1, 2, 4, 5, 5, 6]`, k = 4 → 4.

**Approach:** The k-th largest is the `(n - k)`-th smallest (0-based). Quickselect with a random pivot and three-way partition (handles many duplicates).

```csharp
public static int FindKthLargest(int[] nums, int k)
{
    int target = nums.Length - k, lo = 0, hi = nums.Length - 1;
    while (true)
    {
        int pivot = nums[Random.Shared.Next(lo, hi + 1)];
        int lt = lo, i = lo, gt = hi;                    // Dutch national flag
        while (i <= gt)
        {
            if (nums[i] < pivot) { (nums[lt], nums[i]) = (nums[i], nums[lt]); lt++; i++; }
            else if (nums[i] > pivot) { (nums[i], nums[gt]) = (nums[gt], nums[i]); gt--; }
            else i++;
        }
        // now [lo, lt) < pivot, [lt, gt] == pivot, (gt, hi] > pivot
        if (target < lt) hi = lt - 1;
        else if (target > gt) lo = gt + 1;
        else return pivot;
    }
}
```

Time O(n) average, O(n²) worst; space O(1).

### 3. Majority Element (Easy)

**Problem:** An element appears more than `n/2` times; return it. `[2, 2, 1, 1, 1, 2, 2]` → 2.

**Approach A, D&C:** the majority of the whole must be the majority of at least one half. Recurse; if both halves agree return it, otherwise count both candidates in the range. `T(n) = 2T(n/2) + O(n)` = O(n log n).

**Approach B, Boyer-Moore voting:** pair off different elements; the majority survives. O(n), O(1).

```csharp
public static int MajorityDc(int[] a) => Major(a, 0, a.Length - 1);

static int Major(int[] a, int lo, int hi)
{
    if (lo == hi) return a[lo];
    int mid = lo + (hi - lo) / 2;
    int left = Major(a, lo, mid), right = Major(a, mid + 1, hi);
    if (left == right) return left;
    int lc = 0, rc = 0;
    for (int i = lo; i <= hi; i++) { if (a[i] == left) lc++; else if (a[i] == right) rc++; }
    return lc > rc ? left : right;
}

public static int MajorityBoyerMoore(int[] a)
{
    int candidate = 0, count = 0;
    foreach (int x in a)
    {
        if (count == 0) candidate = x;
        count += x == candidate ? 1 : -1;
    }
    return candidate;              // guaranteed majority; otherwise verify with a second pass
}
```

Dry run Boyer-Moore `[2,2,1,1,1,2,2]`: counts 1,2,1,0 → candidate 1 at index 4 with count 1 → index 5 (2) count 0 → index 6 candidate 2, count 1 → answer 2.

### 4. Count Inversions (Hard)

**Problem:** Count pairs `i < j` with `a[i] > a[j]`. `[8, 4, 2, 1]` → 6 (every pair); `[1, 20, 6, 4, 5]` → 5.

**Approach:** Merge sort; when taking from the right half, add the number of elements remaining in the left half. Code in section 6 (`CountInversions`).

Dry run `[1, 20, 6, 4, 5]`: inversions are (20,6), (20,4), (20,5), (6,4), (6,5) = 5. Time O(n log n), space O(n).

### 5. Construct Binary Tree from Preorder and Inorder (Medium)

**Problem:** Given preorder and inorder traversals of a tree with unique values, rebuild it. `pre = [3, 9, 20, 15, 7]`, `in = [9, 3, 15, 20, 7]` → root 3, left 9, right 20 with children 15 and 7.

**Approach:** The first preorder value is the root. Its position in inorder splits the left subtree (before it) and the right subtree (after it). Recurse; a dictionary of inorder indices makes each split O(1).

```csharp
public sealed class TreeNode(int val)
{
    public int Val = val; public TreeNode? Left, Right;
}

public static TreeNode? BuildTree(int[] preorder, int[] inorder)
{
    var index = new Dictionary<int, int>(inorder.Length);
    for (int i = 0; i < inorder.Length; i++) index[inorder[i]] = i;
    int pre = 0;
    return Build(0, inorder.Length - 1);

    TreeNode? Build(int inLo, int inHi)
    {
        if (inLo > inHi) return null;
        var root = new TreeNode(preorder[pre++]);
        int mid = index[root.Val];
        root.Left = Build(inLo, mid - 1);        // left first: matches preorder order
        root.Right = Build(mid + 1, inHi);
        return root;
    }
}
```

```text
pre idx 0 -> 3, inorder split [9] | [15 20 7]
pre idx 1 -> 9, range [0,0] -> leaf
pre idx 2 -> 20, inorder split [15] | [7]
pre idx 3 -> 15 leaf, pre idx 4 -> 7 leaf
```

Time O(n), space O(n). See Tree Traversals.

### 6. Different Ways to Add Parentheses (Medium)

**Problem:** Given an expression of numbers and `+ - *`, return the results of every possible full parenthesisation. `"2-1-1"` → `[0, 2]` (`(2-1)-1`, `2-(1-1)`); `"2*3-4*5"` → `[-34, -14, -10, -10, 10]`.

**Approach:** For each operator, split into left and right expressions, recursively get all results for each side, and combine every pair. Memoise by substring because the same sub-expression recurs.

```csharp
public static IList<int> DiffWaysToCompute(string expr)
{
    var memo = new Dictionary<string, List<int>>();
    return Solve(expr);

    List<int> Solve(string e)
    {
        if (memo.TryGetValue(e, out var cached)) return cached;
        var results = new List<int>();
        for (int i = 0; i < e.Length; i++)
        {
            char op = e[i];
            if (op is not ('+' or '-' or '*')) continue;
            foreach (int l in Solve(e[..i]))
                foreach (int r in Solve(e[(i + 1)..]))
                    results.Add(op switch { '+' => l + r, '-' => l - r, _ => l * r });
        }
        if (results.Count == 0) results.Add(int.Parse(e));   // a plain number
        return memo[e] = results;
    }
}
```

The number of results is a Catalan number in the operator count, so output size dominates. Order of results may differ from the example; compare as multisets.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- D&C = divide into independent subproblems, conquer recursively, combine.
- Master theorem: `T(n) = aT(n/b) + O(n^d)`; compare `d` with `log_b a`.
- Binary search O(log n), merge sort O(n log n), Karatsuba O(n^1.585) are the three standard examples.
- Merge sort does work in combine; quick sort does work in divide.
- Quickselect recurses into one side only: O(n) average; random pivot avoids sorted-input worst cases.
- Fast power halves the exponent: O(log n); use `long` for the exponent to handle `int.MinValue`.
- Inversions are counted during merge: `count += mid - i` when the right element wins.
- Max subarray by D&C is O(n log n); Kadane is O(n) and preferred for a single query.
- If subproblems overlap, add memoisation and it becomes DP.
- Parallel D&C needs a size threshold and disjoint data per branch.

**Cheat sheet**

```csharp
// Master theorem: T(n) = a T(n/b) + n^d
// d > log_b a -> n^d ; d == log_b a -> n^d log n ; d < log_b a -> n^(log_b a)

// Fast power
long Pow(long b, long e, long m) { long r = 1; b %= m; while (e > 0) { if ((e & 1) == 1) r = r * b % m; b = b * b % m; e >>= 1; } return r; }

// Quickselect loop
while (lo < hi) { int p = Partition(a, lo, hi); if (p == k) break; if (p < k) lo = p + 1; else hi = p - 1; }

// Inversions inside merge
if (a[i] <= a[j]) tmp[k++] = a[i++]; else { count += mid - i; tmp[k++] = a[j++]; }

// Max crossing sum
for (i = mid; i >= lo; i--) { s += a[i]; lb = Max(lb, s); }
for (i = mid + 1; i <= hi; i++) { s2 += a[i]; rb = Max(rb, s2); }

// Parallel halves
Parallel.Invoke(() => Sort(lo, mid), () => Sort(mid, hi));
```

**Checklist**

- [ ] Name the three steps and say where merge sort and quick sort do their work
- [ ] Apply the Master theorem to binary search, merge sort and Karatsuba
- [ ] Draw a recursion tree and sum work per level
- [ ] Write quickselect with a random pivot and explain average O(n)
- [ ] Write iterative fast power and handle negative exponents
- [ ] Count inversions during merge sort and dry run a small array
- [ ] Compare D&C max subarray with Kadane
- [ ] Outline the closest pair strip step
- [ ] Explain the difference between D&C and DP with an example
- [ ] Write a parallel merge sort with a threshold

**Interview questions (short answers)**

1. **What is divide and conquer?** Split a problem into independent subproblems, solve them recursively, and combine their answers.
2. **State the Master theorem.** For `T(n) = aT(n/b) + O(n^d)`: O(n^d) if d > log_b a, O(n^d log n) if equal, O(n^(log_b a)) if smaller.
3. **Recurrence and complexity of merge sort?** `2T(n/2) + O(n)` = O(n log n).
4. **Why is quick sort's worst case O(n²)?** A pivot that is always the min or max gives `T(n-1) + O(n)`.
5. **What is quickselect's complexity?** O(n) average, O(n²) worst; O(n) worst with median-of-medians.
6. **How does fast exponentiation work?** `x^n = (x^(n/2))²`, times x when n is odd, giving O(log n) multiplications.
7. **How do you count inversions in O(n log n)?** During merge, each time a right-half element is taken first, add the count of remaining left-half elements.
8. **Why does Karatsuba beat O(n²)?** It replaces 4 half-size multiplications with 3, giving O(n^log2 3) ≈ O(n^1.585).
9. **D&C vs DP?** D&C subproblems are independent; DP subproblems overlap and are cached.
10. **D&C max subarray vs Kadane?** D&C is O(n log n) using a crossing-sum combine; Kadane is O(n) with O(1) space.
11. **How does closest pair reach O(n log n)?** Recursion on x-sorted halves, then a strip of width 2d where each point checks at most 7 neighbours by y.
12. **Is binary search D&C?** Yes, a degenerate one: divide in half and conquer only one side, with no combine.
13. **What limits parallel D&C speed-up?** Task overhead on small inputs, the sequential combine step, memory bandwidth and core count.
14. **Why convert `n` to `long` in pow(x, n)?** `-int.MinValue` overflows an `int`.
