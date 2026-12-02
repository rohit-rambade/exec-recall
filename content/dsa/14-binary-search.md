# Binary Search

Halve the search space on every step to find a target, a boundary or the best answer in O(log n). Covers the classic template, loop invariants, lower/upper bound, the .NET built-ins, rotated arrays, peaks, binary search on the answer and 2D matrices.

## 1. When Binary Search Applies

Binary search needs a **monotonic** structure: a yes/no question whose answers look like `false false false true true true` (or the reverse) across the search space. A sorted array is the most common case, but not the only one.

| Search space | Monotonic predicate |
| --- | --- |
| Sorted array | `a[i] >= target` |
| Rotated sorted array | which half is sorted + target in that half |
| Answer range (capacity, speed, time) | `CanFinish(x)` becomes true at some `x` and stays true |
| Square root of n | `m * m > n` |
| Peak finding | `a[m] < a[m + 1]` (we are on an upward slope) |

**Requirements checklist**

- Random access in O(1) (arrays, `List<T>`, `Span<T>`). Binary search on a linked list is O(n) per step and pointless.
- Sorted data, or a predicate that flips exactly once.
- Know whether you want *any* match, the *first* match or the *last* match.

**Cost:** each step halves the range, so at most `floor(log2 n) + 1` comparisons. For n = 1,000,000 that is 20 steps; for n = 1 billion, 30.

## 2. The Iterative Template

```csharp
namespace Dsa.Searching;

public static class Bs
{
    // Returns index of target, or -1. Array must be sorted ascending.
    public static int Search(ReadOnlySpan<int> a, int target)
    {
        int lo = 0, hi = a.Length - 1;          // search the closed range [lo, hi]
        while (lo <= hi)                        // range non-empty
        {
            int mid = lo + (hi - lo) / 2;       // overflow-safe midpoint
            if (a[mid] == target) return mid;
            if (a[mid] < target) lo = mid + 1;  // target is right of mid
            else hi = mid - 1;                  // target is left of mid
        }
        return -1;
    }
}
```

**Why `lo + (hi - lo) / 2`?** `(lo + hi) / 2` overflows when `lo + hi > int.MaxValue` (arrays with more than about 1 billion elements, or when searching an answer range up to `int.MaxValue`). `lo + (hi - lo) / 2` never exceeds `hi`. Alternatives: `(lo + hi) >>> 1` (C# 11+, unsigned shift) or use `long`.

**Dry run:** `a = [2, 5, 8, 12, 16, 23, 38, 56, 72, 91]`, target `23`

```text
step | lo | hi | mid | a[mid] | action
-----+----+----+-----+--------+-------------------------
  1  |  0 |  9 |  4  |   16   | 16 < 23  -> lo = 5
  2  |  5 |  9 |  7  |   56   | 56 > 23  -> hi = 6
  3  |  5 |  6 |  5  |   23   | found    -> return 5
```

Target `20` (missing): steps continue `lo = 5, hi = 6, mid = 5 (23 > 20) -> hi = 4`; now `lo > hi`, return -1. Note that `lo = 5` is where 20 would be inserted.

**Recursive version** (same logic, O(log n) stack):

```csharp
static int SearchRec(int[] a, int target, int lo, int hi)
{
    if (lo > hi) return -1;
    int mid = lo + (hi - lo) / 2;
    return a[mid] == target ? mid
         : a[mid] < target ? SearchRec(a, target, mid + 1, hi)
         : SearchRec(a, target, lo, mid - 1);
}
```

## 3. Off-by-One Pitfalls and Loop Invariants

Most bugs come from mixing two styles. Pick one and keep its invariant.

| Style | Init | Loop | Move right | Move left | Ends with |
| --- | --- | --- | --- | --- | --- |
| Closed `[lo, hi]` | `hi = n - 1` | `lo <= hi` | `lo = mid + 1` | `hi = mid - 1` | `lo = hi + 1` |
| Half-open `[lo, hi)` | `hi = n` | `lo < hi` | `lo = mid + 1` | `hi = mid` | `lo == hi` (the boundary) |

**Invariants to say out loud**

- Closed style: "if the target exists, it is inside `[lo, hi]`".
- Half-open boundary style: "everything left of `lo` fails the predicate; everything at or right of `hi` passes it". When `lo == hi`, that is the first passing index.

**Common bugs**

| Bug | Symptom | Fix |
| --- | --- | --- |
| `hi = mid` with `lo <= hi` | Infinite loop when `lo == hi == mid` | Use `lo < hi` with `hi = mid` |
| `lo = mid` (no +1) with lower mid | Infinite loop on 2 elements | Use `lo = mid + 1`, or upper mid `lo + (hi - lo + 1) / 2` |
| `hi = a.Length - 1` for insert position | Cannot return `n` (insert at end) | Use `hi = a.Length` |
| `(lo + hi) / 2` | Overflow on huge ranges | `lo + (hi - lo) / 2` |
| Forgetting the array must be sorted | Random wrong answers | Sort first or use a different method |

**Termination test:** mentally run the loop with 1 and 2 elements. If the range does not shrink on every branch, the loop can spin forever.

## 4. Lower Bound and Upper Bound

- **Lower bound:** first index `i` with `a[i] >= target` (where target is, or would be inserted).
- **Upper bound:** first index `i` with `a[i] > target`.
- Count of `target` = `UpperBound - LowerBound`. Both return `n` if no element qualifies.

```csharp
public static int LowerBound(ReadOnlySpan<int> a, int target)
{
    int lo = 0, hi = a.Length;                  // half-open [lo, hi)
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] < target) lo = mid + 1;      // mid fails "a[mid] >= target"
        else hi = mid;                          // mid passes; answer is mid or left of it
    }
    return lo;
}

public static int UpperBound(ReadOnlySpan<int> a, int target)
{
    int lo = 0, hi = a.Length;
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] <= target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}
```

**Dry run:** `a = [1, 2, 2, 2, 5, 7]`, target `2`

```text
LowerBound:                         UpperBound:
lo hi mid a[mid]  action            lo hi mid a[mid]  action
0  6  3   2       hi = 3            0  6  3   2       lo = 4
0  3  1   2       hi = 1            4  6  5   7       hi = 5
0  1  0   1       lo = 1            4  5  4   5       hi = 4
1  1  -> return 1                   4  4  -> return 4
count of 2 = 4 - 1 = 3
```

**Generic "first true" template** (the one to memorise; everything else is a special case):

```csharp
// Smallest x in [lo, hi] with pred(x) == true; returns hi + 1 if none.
public static long FirstTrue(long lo, long hi, Func<long, bool> pred)
{
    hi++;                                       // half-open
    while (lo < hi)
    {
        long mid = lo + (hi - lo) / 2;
        if (pred(mid)) hi = mid; else lo = mid + 1;
    }
    return lo;
}
```

**Last true** for a `true true false false` predicate: `FirstTrue(!pred) - 1`.

## 5. Built-in .NET Binary Search

| API | Notes |
| --- | --- |
| `Array.BinarySearch(array, value)` | Also overloads with `(index, length)` and `IComparer<T>` |
| `List<T>.BinarySearch(item)` | Same contract, works on the list's internal array |
| `MemoryExtensions.BinarySearch(span, value)` | `Span<T>` / `ReadOnlySpan<T>` (.NET Core 2.1+) |
| `SortedList<TKey,TValue>.IndexOfKey` | Binary search on the sorted keys |
| `SortedSet<T>.GetViewBetween` | Red-black tree, not array binary search |

**Return value:** the index if found. If not found, a **negative** number that is the bitwise complement (`~`) of the index of the first element larger than the value (or `~Length` if all are smaller). Apply `~` again to get the insertion point.

```csharp
int[] amounts = [15000, 30000, 45000, 60000, 85000, 120000, 250000];

int i = Array.BinarySearch(amounts, 60000);     // 3
int j = Array.BinarySearch(amounts, 50000);     // -4   (~3: would go at index 3)
int insertAt = j >= 0 ? j : ~j;                 // 3

// Keep a list sorted while inserting
var sorted = new List<int> { 10, 20, 40 };
int pos = sorted.BinarySearch(30);
sorted.Insert(pos >= 0 ? pos : ~pos, 30);       // [10, 20, 30, 40]
```

**Caveats**

- With duplicates, the returned index is *any* matching index, not necessarily the first. Use your own lower bound when you need the first.
- The array must be sorted with the same comparer you search with, otherwise results are undefined (no exception).
- Custom types: pass an `IComparer<T>` or implement `IComparable<T>`, e.g. `Comparer<Claim>.Create((a, b) => a.Amount.CompareTo(b.Amount))`.

## 6. Search in a Rotated Sorted Array

A sorted array rotated at an unknown pivot, e.g. `[4, 5, 6, 7, 0, 1, 2]`. At any `mid`, **at least one half is sorted**. Check whether the target lies inside the sorted half; if yes, go there, otherwise go to the other half.

```csharp
public static int SearchRotated(int[] a, int target)
{
    int lo = 0, hi = a.Length - 1;
    while (lo <= hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] == target) return mid;

        if (a[lo] <= a[mid])                            // left half [lo..mid] sorted
        {
            if (a[lo] <= target && target < a[mid]) hi = mid - 1;
            else lo = mid + 1;
        }
        else                                            // right half [mid..hi] sorted
        {
            if (a[mid] < target && target <= a[hi]) lo = mid + 1;
            else hi = mid - 1;
        }
    }
    return -1;
}
```

**Dry run:** `a = [4, 5, 6, 7, 0, 1, 2]`, target `0`

```text
lo hi mid a[mid] sorted half      target in it?     action
0  6  3   7      left [4..7]      0 in [4,7)? no    lo = 4
4  6  5   1      left [0..1]      0 in [0,1)? yes   hi = 4
4  4  4   0      found                              return 4
```

**Duplicates** (`[1, 0, 1, 1, 1]`): when `a[lo] == a[mid] == a[hi]` you cannot tell which half is sorted; shrink with `lo++; hi--`. Worst case becomes O(n).

## 7. Find a Peak Element

A peak is strictly greater than its neighbours (`a[-1] = a[n] = -infinity`). If `a[mid] < a[mid + 1]`, a peak must exist to the right (the slope goes up and must come down or hit the end). Otherwise a peak is at `mid` or to its left.

```csharp
public static int FindPeak(int[] a)
{
    int lo = 0, hi = a.Length - 1;
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] < a[mid + 1]) lo = mid + 1;      // climb right
        else hi = mid;                              // mid could be the peak
    }
    return lo;
}

FindPeak([1, 2, 3, 1]);            // 2
FindPeak([1, 2, 1, 3, 5, 6, 4]);   // 5 (index 1 is also valid)
```

This shows binary search does not need a sorted array, only a rule that tells you which half still contains an answer.

## 8. Binary Search on the Answer

When the question is "find the minimum x such that something is possible" and possibility is monotonic in x, binary search over x and test each candidate with a greedy `Feasible(x)` check.

```text
x:          1     2     3   ...   14    15    16   ...  55
feasible:   F     F     F         F     T     T         T
                                        ^ first true = answer
```

**Template**

```csharp
int lo = MinPossible, hi = MaxPossible;
while (lo < hi)
{
    int mid = lo + (hi - lo) / 2;
    if (Feasible(mid)) hi = mid;    // mid works, try smaller
    else lo = mid + 1;              // mid fails, need bigger
}
return lo;
```

**Cost:** O(log(range) * cost of Feasible).

### Minimum capacity to ship within D days

Packages must ship in order; each day the ship carries a contiguous run whose total weight is at most the capacity. Find the smallest capacity that finishes in `days`.

- `lo = max(weights)` (must carry the heaviest package), `hi = sum(weights)` (everything in one day).

```csharp
public static int ShipWithinDays(int[] weights, int days)
{
    int lo = weights.Max(), hi = weights.Sum();
    while (lo < hi)
    {
        int cap = lo + (hi - lo) / 2;
        if (DaysNeeded(weights, cap) <= days) hi = cap;
        else lo = cap + 1;
    }
    return lo;

    static int DaysNeeded(int[] w, int cap)
    {
        int d = 1, load = 0;
        foreach (int x in w)
        {
            if (load + x > cap) { d++; load = 0; }
            load += x;
        }
        return d;
    }
}

ShipWithinDays([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);   // 15
```

```text
lo=10 hi=55 cap=32 -> days 2  <= 5  hi=32
lo=10 hi=32 cap=21 -> days 3  <= 5  hi=21
lo=10 hi=21 cap=15 -> days 5  <= 5  hi=15
lo=10 hi=15 cap=12 -> days 6  >  5  lo=13
lo=13 hi=15 cap=14 -> days 6  >  5  lo=15
lo=15 hi=15 -> 15   (days at 15: [1..5][6,7][8][9][10])
```

### Koko-style eating speed

Piles of bananas, `h` hours; at speed `k` a pile `p` takes `ceil(p / k)` hours. Find the smallest `k` that finishes in time. Search `k` in `[1, max(piles)]`.

```csharp
public static int MinEatingSpeed(int[] piles, int h)
{
    int lo = 1, hi = piles.Max();
    while (lo < hi)
    {
        int k = lo + (hi - lo) / 2;
        long hours = 0;
        foreach (int p in piles) hours += (p + k - 1) / k;   // ceil without floating point
        if (hours <= h) hi = k; else lo = k + 1;
    }
    return lo;
}

MinEatingSpeed([3, 6, 7, 11], 8);   // 4   (1 + 2 + 2 + 3 = 8 hours)
```

Note: `p + k - 1` can overflow if piles are near `int.MaxValue`; use `(p - 1) / k + 1` for `p >= 1`.

### Integer square root

Largest `m` with `m * m <= x` (a "last true" search).

```csharp
public static int MySqrt(int x)
{
    long lo = 0, hi = x;
    while (lo < hi)
    {
        long mid = lo + (hi - lo + 1) / 2;   // upper mid, because we move lo = mid
        if (mid * mid <= x) lo = mid;
        else hi = mid - 1;
    }
    return (int)lo;
}

MySqrt(8);    // 2
MySqrt(16);   // 4
```

`long` avoids overflow in `mid * mid`; the **upper mid** avoids an infinite loop when `hi = lo + 1`.

**Other "search on answer" problems:** split array largest sum, minimum days to make bouquets, smallest divisor under threshold, aggressive cows / magnetic balls (maximise the minimum distance), minimum time for k workers.

## 9. Searching a 2D Matrix

**Fully sorted matrix** (each row sorted, first of each row > last of previous): treat it as one flat sorted array of `rows * cols` cells; index `k` maps to `(k / cols, k % cols)`.

```csharp
public static bool SearchMatrix(int[][] m, int target)
{
    int rows = m.Length, cols = m[0].Length;
    int lo = 0, hi = rows * cols - 1;
    while (lo <= hi)
    {
        int mid = lo + (hi - lo) / 2;
        int v = m[mid / cols][mid % cols];
        if (v == target) return true;
        if (v < target) lo = mid + 1; else hi = mid - 1;
    }
    return false;
}
```

O(log(R * C)) time, O(1) space.

**Rows and columns sorted separately** (each row ascending, each column ascending, no global order): binary search does not split cleanly. Use the **staircase** walk from the top-right corner: if the value is too big move left, if too small move down. O(R + C).

```csharp
public static bool SearchMatrixII(int[][] m, int target)
{
    int r = 0, c = m[0].Length - 1;
    while (r < m.Length && c >= 0)
    {
        if (m[r][c] == target) return true;
        if (m[r][c] > target) c--; else r++;
    }
    return false;
}
```

## 10. Practice Problems

### 1. Binary Search (Easy)

Given a sorted array of distinct integers and a target, return the target's index or -1.

**Approach:** closed-interval template from section 2.

```csharp
public static int Search(int[] nums, int target)
{
    int lo = 0, hi = nums.Length - 1;
    while (lo <= hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (nums[mid] == target) return mid;
        if (nums[mid] < target) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
}

Search([-1, 0, 3, 5, 9, 12], 9);   // 4
Search([-1, 0, 3, 5, 9, 12], 2);   // -1
```

**Complexity:** O(log n) time, O(1) space.

### 2. First and Last Position of a Target (Medium)

Given a sorted array with duplicates, return `[first, last]` indexes of the target, or `[-1, -1]`.

**Approach:** first = lower bound; last = upper bound - 1. Check the lower bound actually holds the target.

```csharp
public static int[] SearchRange(int[] nums, int target)
{
    int first = LowerBound(nums, target);
    if (first == nums.Length || nums[first] != target) return [-1, -1];
    int last = LowerBound(nums, target + 1) - 1;    // upper bound via target + 1 (watch int.MaxValue)
    return [first, last];

    static int LowerBound(int[] a, long t)
    {
        int lo = 0, hi = a.Length;
        while (lo < hi)
        {
            int mid = lo + (hi - lo) / 2;
            if (a[mid] < t) lo = mid + 1; else hi = mid;
        }
        return lo;
    }
}

SearchRange([5, 7, 7, 8, 8, 10], 8);   // [3, 4]
SearchRange([5, 7, 7, 8, 8, 10], 6);   // [-1, -1]
```

Taking `t` as `long` makes `target + 1` safe when target is `int.MaxValue`.

**Complexity:** O(log n) time, O(1) space.

### 3. Search in Rotated Sorted Array (Medium)

Distinct values, sorted then rotated at an unknown pivot. Return the index of the target or -1 in O(log n).

**Approach:** decide which half is sorted, check whether the target lies in it (section 6).

```csharp
SearchRotated([4, 5, 6, 7, 0, 1, 2], 0);   // 4
SearchRotated([4, 5, 6, 7, 0, 1, 2], 3);   // -1
SearchRotated([1], 0);                     // -1
```

**Complexity:** O(log n) time, O(1) space.

### 4. Find Minimum in Rotated Sorted Array (Medium)

Return the smallest element of a rotated sorted array of distinct values.

**Approach:** compare `a[mid]` with `a[hi]`. If `a[mid] > a[hi]`, the drop (and the minimum) is right of mid; otherwise the minimum is at mid or left of it.

```csharp
public static int FindMin(int[] a)
{
    int lo = 0, hi = a.Length - 1;
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] > a[hi]) lo = mid + 1;
        else hi = mid;
    }
    return a[lo];
}
```

```text
a = [3, 4, 5, 1, 2]
lo=0 hi=4 mid=2 a[2]=5 > a[4]=2 -> lo = 3
lo=3 hi=4 mid=3 a[3]=1 <= 2     -> hi = 3
return a[3] = 1
```

Why compare with `a[hi]` and not `a[lo]`? For an unrotated array `[1, 2, 3]`, `a[mid] > a[lo]` would wrongly push right; `a[hi]` handles both cases.

**Complexity:** O(log n) time, O(1) space.

### 5. Capacity to Ship Packages Within D Days (Medium)

See section 8. Smallest ship capacity that delivers all packages in order within `days`.

```csharp
ShipWithinDays([3, 2, 2, 4, 1, 4], 3);   // 6   ([3,2] [2,4] [1,4])
ShipWithinDays([1, 2, 3, 1, 1], 4);      // 3   ([1,2] [3] [1,1])
```

**Complexity:** O(n log(sum - max)) time, O(1) space.

### 6. Median of Two Sorted Arrays (Hard)

Given two sorted arrays of sizes m and n, return the median of their combined contents in O(log(min(m, n))).

**Outline**

1. Binary search on the smaller array `a`. Choose `i` elements from `a` and `j = half - i` from `b` for the left half, where `half = (m + n + 1) / 2`.
2. The partition is correct when `aLeft <= bRight` and `bLeft <= aRight` (every left element <= every right element).
3. If `aLeft > bRight`, too many taken from `a`: move left. Otherwise move right.
4. Use `int.MinValue` / `int.MaxValue` as sentinels for empty sides.
5. Odd total: median = `max(aLeft, bLeft)`. Even: average of `max(lefts)` and `min(rights)`.

```csharp
public static double FindMedianSortedArrays(int[] a, int[] b)
{
    if (a.Length > b.Length) return FindMedianSortedArrays(b, a);   // search the smaller one
    int m = a.Length, n = b.Length, half = (m + n + 1) / 2;
    int lo = 0, hi = m;
    while (lo <= hi)
    {
        int i = lo + (hi - lo) / 2;          // taken from a
        int j = half - i;                    // taken from b
        int aLeft  = i == 0 ? int.MinValue : a[i - 1];
        int aRight = i == m ? int.MaxValue : a[i];
        int bLeft  = j == 0 ? int.MinValue : b[j - 1];
        int bRight = j == n ? int.MaxValue : b[j];

        if (aLeft <= bRight && bLeft <= aRight)
        {
            if ((m + n) % 2 == 1) return Math.Max(aLeft, bLeft);
            return (Math.Max(aLeft, bLeft) + (double)Math.Min(aRight, bRight)) / 2;
        }
        if (aLeft > bRight) hi = i - 1;
        else lo = i + 1;
    }
    throw new ArgumentException("Input arrays must be sorted.");
}

FindMedianSortedArrays([1, 3], [2]);      // 2.0
FindMedianSortedArrays([1, 2], [3, 4]);   // 2.5
```

```text
[1,3] and [2]: a = [2] (smaller), b = [1,3], half = 2
i=0 j=2: aLeft=-inf aRight=2 bLeft=3 bRight=+inf   bLeft 3 > aRight 2 -> lo = 1
i=1 j=1: aLeft=2 aRight=+inf bLeft=1 bRight=3      valid, odd -> max(2, 1) = 2
```

**Complexity:** O(log(min(m, n))) time, O(1) space. The simple alternative (merge until the middle) is O(m + n).

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Binary search needs O(1) random access and a monotonic predicate, not necessarily a sorted array.
- Compute `mid = lo + (hi - lo) / 2` to avoid overflow.
- Closed `[lo, hi]` uses `lo <= hi` and `hi = mid - 1`; half-open `[lo, hi)` uses `lo < hi` and `hi = mid`. Do not mix them.
- When you assign `lo = mid`, use the upper mid `lo + (hi - lo + 1) / 2` or the loop never ends.
- Lower bound = first `>= target`, upper bound = first `> target`; count = upper - lower.
- `Array.BinarySearch` returns `~insertionPoint` (negative) when not found and any index among duplicates.
- Rotated arrays: one half is always sorted; duplicates degrade to O(n).
- "Minimise the maximum" / "smallest x that works" problems are binary search on the answer with a greedy check.
- Use `long` for `mid * mid` and for summing hours/days inside feasibility checks.
- Test every binary search on 0, 1 and 2 elements and on targets smaller/larger than all elements.

**Cheat sheet**

```csharp
// Exact match, closed interval
int lo = 0, hi = a.Length - 1;
while (lo <= hi) { int mid = lo + (hi - lo) / 2;
    if (a[mid] == t) return mid; if (a[mid] < t) lo = mid + 1; else hi = mid - 1; }
return -1;

// First index where pred is true (lower bound when pred = a[i] >= t)
int L = 0, H = a.Length;
while (L < H) { int mid = L + (H - L) / 2; if (a[mid] >= t) H = mid; else L = mid + 1; }

// Last index where pred is true (upper mid)
while (lo < hi) { int mid = lo + (hi - lo + 1) / 2; if (Ok(mid)) lo = mid; else hi = mid - 1; }

// Binary search on answer
int lo2 = minAns, hi2 = maxAns;
while (lo2 < hi2) { int mid = lo2 + (hi2 - lo2) / 2; if (Feasible(mid)) hi2 = mid; else lo2 = mid + 1; }

// Built-ins
int idx = Array.BinarySearch(arr, x);   int ins = idx >= 0 ? idx : ~idx;
int idx2 = list.BinarySearch(x);        int idx3 = span.BinarySearch(x);

// 2D flat index
int v = m[mid / cols][mid % cols];
```

**Checklist**

- [ ] Write exact-match binary search without looking, in both closed and half-open styles
- [ ] Explain the overflow in `(lo + hi) / 2` and the fix
- [ ] Write lower bound and upper bound and use them to count occurrences
- [ ] Interpret a negative `Array.BinarySearch` result with `~`
- [ ] Solve search in rotated array and find minimum in rotated array
- [ ] Recognise a binary-search-on-answer problem and set the correct `lo` / `hi`
- [ ] Know when to use upper mid to avoid infinite loops
- [ ] Explain the partition idea in median of two sorted arrays

**Interview questions (short answers)**

1. **What is the time complexity of binary search?** O(log n) time; O(1) space iterative, O(log n) recursive.
2. **What does binary search require?** Random access and a monotonic condition (usually sorted data).
3. **Why `lo + (hi - lo) / 2`?** `lo + hi` can overflow `int`; the subtraction form stays within range.
4. **Can you binary search a linked list?** Technically, but finding the middle is O(n), so the total is O(n); no benefit.
5. **Difference between lower bound and upper bound?** First index with value `>= target` vs first index with value `> target`.
6. **What does `Array.BinarySearch` return when the item is missing?** A negative number, the bitwise complement of the insertion index; `~result` gives the index.
7. **Does `Array.BinarySearch` return the first duplicate?** No, it returns any matching index.
8. **How do you avoid infinite loops?** Make every branch shrink the range; with `lo = mid`, use the upper mid.
9. **How do you search a rotated sorted array?** At each mid, one half is sorted; check whether the target lies in that half and discard the other.
10. **What is binary search on the answer?** Searching the range of possible answers with a monotonic feasibility check, e.g. minimum ship capacity.
11. **How do you find a peak in O(log n)?** If `a[mid] < a[mid + 1]` go right, else go left (including mid); a peak exists on the rising side.
12. **How do you compute an integer square root?** Binary search the largest `m` with `m * m <= x`, using `long` for the product.
13. **How do you search a matrix sorted row-wise and column-wise?** Staircase walk from top-right, O(R + C).
14. **Median of two sorted arrays complexity?** O(log(min(m, n))) via partition binary search on the smaller array.
15. **Interpolation search vs binary search?** Interpolation guesses the position by value; O(log log n) on uniform data but O(n) worst case.
