# Advanced Trees: Segment Trees & Fenwick Trees

Segment trees and Fenwick trees (binary indexed trees) answer range queries such as "sum of elements i..j" while the array keeps changing, both in O(log n). This page covers why prefix sums are not enough, the segment tree (build, query, point update, lazy propagation for range updates, min/max variants), the Fenwick tree, a comparison table, and when interviews expect these.

## 1. The Problem: Range Queries with Updates

You have an array and a mix of two operations:

- `Update(i, value)`: change one element.
- `Query(l, r)`: sum (or min, max, gcd...) of `a[l..r]`.

| Approach | Update | Query | Problem |
| --- | --- | --- | --- |
| Plain array, loop on query | O(1) | O(n) | Slow queries |
| Prefix sums (Prefix Sums & Difference Arrays page) | O(n) (rebuild every prefix after i) | O(1) | Slow updates |
| Segment tree | O(log n) | O(log n) | Balanced |
| Fenwick tree | O(log n) | O(log n) | Balanced, smaller and simpler, but needs an invertible operation for range queries |

With q = 10^5 operations on n = 10^5 elements, the first two are up to 10^10 steps in the worst case; the trees are about 3.4 * 10^6.

**Claims flavour:** daily claim totals indexed by day; adjusters correct individual days (updates) while dashboards ask for totals over date ranges (queries).

Sample array used on this page:

```text
index: 0  1  2  3  4
a    : 2  1  5  3  4
```

## 2. Segment Tree: Structure

Each node covers a range `[lo..hi]` and stores the aggregate (here, the sum) of that range. The root covers the whole array; a node's children cover its left and right halves; leaves cover single elements.

```mermaid
graph TD
    R["[0..4] = 15"] --> L["[0..2] = 8"]
    R --> RR["[3..4] = 7"]
    L --> LL["[0..1] = 3"]
    L --> LR["[2] = 5"]
    LL --> A["[0] = 2"]
    LL --> B["[1] = 1"]
    RR --> C["[3] = 3"]
    RR --> D["[4] = 4"]
```

**Array storage:** like a heap, node `i` has children `2i` and `2i + 1` (1-indexed root) or `2i + 1` and `2i + 2` (0-indexed). Because n is not always a power of two the tree is not complete, so allocate **4n**: this is always enough (the true bound is 2 * next power of two of n, which is < 4n).

## 3. Segment Tree: Build, Query, Point Update

```csharp
namespace Dsa.RangeQueries;

public class SegmentTree
{
    private readonly long[] _tree;
    private readonly int _n;

    public SegmentTree(ReadOnlySpan<int> data)
    {
        ArgumentOutOfRangeException.ThrowIfZero(data.Length);
        _n = data.Length;
        _tree = new long[4 * _n];
        Build(data, 1, 0, _n - 1);
    }

    private void Build(ReadOnlySpan<int> a, int node, int lo, int hi)
    {
        if (lo == hi) { _tree[node] = a[lo]; return; }
        int mid = lo + (hi - lo) / 2;
        Build(a, 2 * node, lo, mid);
        Build(a, 2 * node + 1, mid + 1, hi);
        _tree[node] = _tree[2 * node] + _tree[2 * node + 1];
    }

    public long Query(int l, int r) => Query(1, 0, _n - 1, l, r);

    private long Query(int node, int lo, int hi, int l, int r)
    {
        if (r < lo || hi < l) return 0;                  // no overlap: identity for sum
        if (l <= lo && hi <= r) return _tree[node];      // total overlap: use stored value
        int mid = lo + (hi - lo) / 2;                    // partial overlap: split
        return Query(2 * node, lo, mid, l, r) + Query(2 * node + 1, mid + 1, hi, l, r);
    }

    public void Update(int index, int value) => Update(1, 0, _n - 1, index, value);

    private void Update(int node, int lo, int hi, int index, int value)
    {
        if (lo == hi) { _tree[node] = value; return; }
        int mid = lo + (hi - lo) / 2;
        if (index <= mid) Update(2 * node, lo, mid, index, value);
        else Update(2 * node + 1, mid + 1, hi, index, value);
        _tree[node] = _tree[2 * node] + _tree[2 * node + 1];   // recompute on the way up
    }
}
```

`ArgumentOutOfRangeException.ThrowIfZero` is .NET 8+.

**Dry run: Query(1, 3)** (expected 1 + 5 + 3 = 9)

```text
node range | overlap with [1..3] | result
-----------+---------------------+-------------------
[0..4]     | partial             | split
[0..2]     | partial             | split
[0..1]     | partial             | split
[0]        | none                | 0
[1]        | total               | 1
[2]        | total               | 5
[3..4]     | partial             | split
[3]        | total               | 3
[4]        | none                | 0
answer     |                     | 1 + 5 + 3 = 9
```

**Dry run: Update(2, 6)** sets leaf [2] to 6, then recomputes [0..2] = 3 + 6 = 9 and [0..4] = 9 + 7 = 16. Only the nodes on one root-to-leaf path change.

**Why a query is O(log n):** at each level, at most two nodes are partially overlapped (the ones containing the query's left and right ends); all others are either fully inside or outside and stop immediately. So at most about 4 nodes per level are visited across log n levels.

| Operation | Time | Space |
| --- | --- | --- |
| Build | O(n) | O(n) (4n array) |
| Point update | O(log n) | O(log n) recursion |
| Range query | O(log n) | O(log n) recursion |
| Range update (lazy) | O(log n) | extra O(n) lazy array |

## 4. Variants: Range Min and Range Max

Only two things change: the **combine** function and the **identity** value returned for no overlap.

| Aggregate | Combine | Identity |
| --- | --- | --- |
| Sum | `a + b` | `0` |
| Min | `Math.Min(a, b)` | `int.MaxValue` |
| Max | `Math.Max(a, b)` | `int.MinValue` |
| GCD | `Gcd(a, b)` | `0` |
| XOR | `a ^ b` | `0` |
| Count of something | `a + b` | `0` |

A generic version takes the combine function and identity:

```csharp
public class SegmentTree<T>
{
    private readonly T[] _tree;
    private readonly int _n;
    private readonly Func<T, T, T> _combine;
    private readonly T _identity;

    public SegmentTree(T[] data, Func<T, T, T> combine, T identity)
    {
        (_n, _combine, _identity) = (data.Length, combine, identity);
        _tree = new T[2 * _n];
        data.CopyTo(_tree, _n);                                  // leaves at n..2n-1
        for (int i = _n - 1; i > 0; i--) _tree[i] = _combine(_tree[2 * i], _tree[2 * i + 1]);
    }

    public void Update(int i, T value)
    {
        i += _n;
        _tree[i] = value;
        for (i /= 2; i >= 1; i /= 2) _tree[i] = _combine(_tree[2 * i], _tree[2 * i + 1]);
    }

    public T Query(int l, int r)                                 // inclusive l..r
    {
        T resLeft = _identity, resRight = _identity;
        for (l += _n, r += _n + 1; l < r; l /= 2, r /= 2)
        {
            if ((l & 1) == 1) resLeft = _combine(resLeft, _tree[l++]);
            if ((r & 1) == 1) resRight = _combine(_tree[--r], resRight);
        }
        return _combine(resLeft, resRight);
    }
}

var minTree = new SegmentTree<int>([2, 1, 5, 3, 4], Math.Min, int.MaxValue);
minTree.Query(2, 4);   // 3
```

This is the **iterative bottom-up** segment tree: only 2n space, no recursion, and it works for any n. It handles point update + range query only; use the recursive version when you need lazy propagation. The left/right accumulators keep the order of combination correct for non-commutative operations.

## 5. Lazy Propagation: Range Updates

**Problem:** "add 10 to every element in [l..r]" would touch O(n) leaves. **Lazy propagation** stops at fully covered nodes, updates their stored aggregate directly, and records a pending ("lazy") add for their children. The pending value is pushed down only when a later operation needs to go below that node.

For range add + range sum, a fully covered node of length `len` gets `sum += delta * len` and `lazy += delta`.

```csharp
public class LazySegmentTree
{
    private readonly long[] _sum, _lazy;
    private readonly int _n;

    public LazySegmentTree(int n)
    {
        _n = n;
        _sum = new long[4 * n];
        _lazy = new long[4 * n];
    }

    private void Apply(int node, int lo, int hi, long delta)
    {
        _sum[node] += delta * (hi - lo + 1);
        _lazy[node] += delta;
    }

    private void PushDown(int node, int lo, int hi)
    {
        if (_lazy[node] == 0) return;
        int mid = lo + (hi - lo) / 2;
        Apply(2 * node, lo, mid, _lazy[node]);
        Apply(2 * node + 1, mid + 1, hi, _lazy[node]);
        _lazy[node] = 0;
    }

    public void AddRange(int l, int r, long delta) => AddRange(1, 0, _n - 1, l, r, delta);

    private void AddRange(int node, int lo, int hi, int l, int r, long delta)
    {
        if (r < lo || hi < l) return;
        if (l <= lo && hi <= r) { Apply(node, lo, hi, delta); return; }   // stop here
        PushDown(node, lo, hi);
        int mid = lo + (hi - lo) / 2;
        AddRange(2 * node, lo, mid, l, r, delta);
        AddRange(2 * node + 1, mid + 1, hi, l, r, delta);
        _sum[node] = _sum[2 * node] + _sum[2 * node + 1];
    }

    public long Query(int l, int r) => Query(1, 0, _n - 1, l, r);

    private long Query(int node, int lo, int hi, int l, int r)
    {
        if (r < lo || hi < l) return 0;
        if (l <= lo && hi <= r) return _sum[node];
        PushDown(node, lo, hi);
        int mid = lo + (hi - lo) / 2;
        return Query(2 * node, lo, mid, l, r) + Query(2 * node + 1, mid + 1, hi, l, r);
    }
}
```

```text
n = 5, all zeros
AddRange(1, 3, +10):
  [0..4] partial -> push (nothing), recurse
  [0..2] partial -> [0..1] partial -> [0] none, [1] total: sum=10
                    [2] total: sum=10                   -> [0..2] sum=20
  [3..4] partial -> [3] total: sum=10, [4] none           -> [3..4] sum=10
  root sum = 30
Query(2, 4) = [2] 10 + [3..4] 10 (total overlap, no push needed) = 20
```

For **range assign** (set all to x) the lazy tag is "assign x" and it overrides older adds; for **range add + range min**, a covered node gets `min += delta`. Getting the tag composition right is the main source of bugs.

## 6. Fenwick Tree (Binary Indexed Tree)

A Fenwick tree stores partial sums in a single 1-indexed array where `tree[i]` covers the `lowbit(i)` elements ending at i. `lowbit(i) = i & -i`, the value of the lowest set bit (two's complement makes `-i` flip all bits above it).

```text
i (binary)  lowbit  tree[i] covers   value for a = [2, 1, 5, 3, 4] (1-indexed)
1 (0001)    1       a[1]             2
2 (0010)    2       a[1..2]          3
3 (0011)    1       a[3]             5
4 (0100)    4       a[1..4]          11
5 (0101)    1       a[5]             4
```

- **Prefix query(i):** add `tree[i]`, then `i -= lowbit(i)` (strip the lowest bit) until 0.
- **Update(i, delta):** add delta to `tree[i]`, then `i += lowbit(i)` (move to the next range that covers i) until past n.

```csharp
public class FenwickTree
{
    private readonly long[] _tree;              // 1-indexed, _tree[0] unused

    public FenwickTree(int n) => _tree = new long[n + 1];

    public FenwickTree(ReadOnlySpan<int> data) : this(data.Length)
    {
        for (int i = 1; i <= data.Length; i++)  // O(n) build
        {
            _tree[i] += data[i - 1];
            int parent = i + (i & -i);
            if (parent < _tree.Length) _tree[parent] += _tree[i];
        }
    }

    public void Add(int index, long delta)      // index is 0-based for callers
    {
        for (int i = index + 1; i < _tree.Length; i += i & -i)
            _tree[i] += delta;
    }

    public long PrefixSum(int count)            // sum of the first `count` elements
    {
        long sum = 0;
        for (int i = count; i > 0; i -= i & -i)
            sum += _tree[i];
        return sum;
    }

    public long RangeSum(int l, int r) => PrefixSum(r + 1) - PrefixSum(l);   // 0-based inclusive
}
```

```text
RangeSum(1, 3) on [2, 1, 5, 3, 4]  = PrefixSum(4) - PrefixSum(1)
PrefixSum(4): i=4 -> +11, i -= 4 -> 0        = 11
PrefixSum(1): i=1 -> +2,  i -= 1 -> 0        = 2
result 9

Add(2, +1)   (0-based index 2 = 1-based 3):
i=3 -> tree[3] = 6; i += 1 -> 4
i=4 -> tree[4] = 12; i += 4 -> 8 > 5, stop
```

**Why 1-indexed:** `lowbit(0)` is 0, so index 0 would loop forever. Callers can stay 0-based; convert at the boundary as above.

**Limits:** a Fenwick tree needs an **invertible** operation to answer arbitrary ranges (`sum(l..r) = prefix(r) - prefix(l-1)`). Min and max are not invertible, so a plain BIT only gives prefix min/max (and only if values only decrease/increase). Use a segment tree for range min/max.

**Range update, point query** with a BIT: store a difference array in the BIT: `Add(l, +d); Add(r + 1, -d)`, and the point value is `PrefixSum(i + 1)`. Range update + range sum needs two BITs.

`System.Numerics.BitOperations` helps with related bit tricks (for example `BitOperations.Log2` to find the highest power of two for a binary-lifting search over a BIT), but `i & -i` is all you need for the basic operations.

## 7. Comparison: Prefix Sums vs Fenwick vs Segment Tree

| Feature | Prefix sums | Fenwick tree | Segment tree |
| --- | --- | --- | --- |
| Build | O(n) | O(n) (or O(n log n) by n adds) | O(n) |
| Point update | O(n) | O(log n) | O(log n) |
| Range sum query | O(1) | O(log n) | O(log n) |
| Range min/max | No | No (only special prefix cases) | Yes |
| Range update | Difference array, offline only | Yes for sums (one or two BITs) | Yes, lazy propagation |
| Memory | n + 1 | n + 1 | 2n (iterative) to 4n (recursive) |
| Code size | 3 lines | about 10 lines | 30 to 60 lines |
| Constant factor | Smallest | Very small | Larger |
| Use when | Static array | Sums/counts with updates | Any associative operation, range updates, complex merges |

## 8. When Interviews Expect These

- **Product-company general rounds:** rarely required. A clean O(n log n) using sorting, a heap, or a balanced tree (`SortedSet`) is usually accepted. Mention a segment tree or BIT as the "if updates are frequent" follow-up.
- **Problems where they are the intended answer:** "range sum query - mutable", "count of smaller numbers after self", "count inversions", "count range sum", "falling squares", "my calendar III", "rectangle area II". If you see *many updates interleaved with many range queries*, think BIT or segment tree.
- **Competitive programming and quant/HFT interviews:** expected, often with lazy propagation or coordinate compression.
- **Coordinate compression:** when values are large (up to 10^9) but there are only n of them, sort the distinct values and map each to its rank (0..n-1). Then a BIT of size n works. This appears in nearly every "count smaller/greater" problem.
- **Alternatives to mention:** sqrt decomposition (O(sqrt n) per operation, very easy to code) and merge sort counting (for inversions, see Divide & Conquer).

## 9. Practice Problems

### 1. Range sum query with updates (Medium)

**Problem:** design a structure over an integer array supporting `Update(index, value)` (set) and `SumRange(left, right)` (inclusive).

**Approach:** Fenwick tree; keep a copy of the array to turn "set" into "add delta".

```csharp
public class NumArray
{
    private readonly int[] _values;
    private readonly int[] _bit;

    public NumArray(int[] nums)
    {
        _values = new int[nums.Length];
        _bit = new int[nums.Length + 1];
        for (int i = 0; i < nums.Length; i++) Update(i, nums[i]);
    }

    public void Update(int index, int val)
    {
        int delta = val - _values[index];
        _values[index] = val;
        for (int i = index + 1; i < _bit.Length; i += i & -i) _bit[i] += delta;
    }

    public int SumRange(int left, int right) => Prefix(right + 1) - Prefix(left);

    private int Prefix(int count)
    {
        int s = 0;
        for (int i = count; i > 0; i -= i & -i) s += _bit[i];
        return s;
    }
}
// [1, 3, 5]: SumRange(0, 2) = 9; Update(1, 2); SumRange(0, 2) = 8
```

**Complexity:** O(n log n) build (O(n) possible), O(log n) per operation, O(n) space.

### 2. Count of smaller numbers after self (Hard)

**Problem:** for each element, count how many elements to its right are strictly smaller.

**Approach:** coordinate-compress values to ranks; scan from right to left. For each value, the answer is the number of ranks already seen that are smaller (`PrefixSum(rank)`); then record this rank.

```csharp
public IList<int> CountSmaller(int[] nums)
{
    int[] sorted = [.. nums.Distinct().Order()];
    var rank = new Dictionary<int, int>(sorted.Length);
    for (int i = 0; i < sorted.Length; i++) rank[sorted[i]] = i + 1;   // 1-based ranks

    var bit = new int[sorted.Length + 1];
    var result = new int[nums.Length];
    for (int i = nums.Length - 1; i >= 0; i--)
    {
        int r = rank[nums[i]];
        int count = 0;
        for (int j = r - 1; j > 0; j -= j & -j) count += bit[j];       // ranks < r
        result[i] = count;
        for (int j = r; j < bit.Length; j += j & -j) bit[j]++;          // add this rank
    }
    return result;
}
```

```text
nums [5, 2, 6, 1] -> ranks 5:3, 2:2, 6:4, 1:1
i=3 value 1 rank 1: smaller seen = 0  -> add rank 1
i=2 value 6 rank 4: ranks <4 seen {1} = 1 -> add rank 4
i=1 value 2 rank 2: ranks <2 seen {1} = 1 -> add rank 2
i=0 value 5 rank 3: ranks <3 seen {1,2} = 2
result [2, 1, 1, 0]
```

**Complexity:** O(n log n) time, O(n) space. Merge sort with index tracking is the alternative.

### 3. Range minimum query with updates (Medium)

**Problem:** support `Update(i, value)` and `Min(l, r)` over an array. Example: lowest claim amount in a range of claim IDs while amounts are being corrected.

**Approach:** segment tree with `Math.Min` and identity `int.MaxValue` (Section 4, generic iterative version).

```csharp
int[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];   // claims 1001..1007
var rmq = new SegmentTree<int>(amounts, Math.Min, int.MaxValue);

int Idx(int claimId) => claimId - 1001;
rmq.Query(Idx(1001), Idx(1004));     // 30000
rmq.Query(Idx(1004), Idx(1006));     // 60000
rmq.Update(Idx(1003), 90000);        // correction
rmq.Query(Idx(1001), Idx(1004));     // 45000
```

**Complexity:** O(n) build, O(log n) query and update, O(n) space. For a static array, a sparse table gives O(1) queries after O(n log n) preprocessing.

### 4. Count inversions with a BIT (Medium)

**Problem:** count pairs (i, j) with i < j and a[i] > a[j]. This measures how far an array is from sorted (for example, how out of order claim amounts are by submission time).

**Approach:** scan left to right over compressed ranks; for each element, inversions it forms with earlier elements = number of earlier elements greater than it = `seenSoFar - PrefixSum(rank)`.

```csharp
public static long CountInversions(int[] a)
{
    int[] sorted = [.. a.Distinct().Order()];
    var bit = new int[sorted.Length + 1];
    long inversions = 0;
    for (int i = 0; i < a.Length; i++)
    {
        int r = Array.BinarySearch(sorted, a[i]) + 1;              // 1-based rank
        int notGreater = 0;
        for (int j = r; j > 0; j -= j & -j) notGreater += bit[j];  // earlier values <= a[i]
        inversions += i - notGreater;                              // earlier values > a[i]
        for (int j = r; j < bit.Length; j += j & -j) bit[j]++;
    }
    return inversions;
}
// [8, 4, 2, 1] -> 6;  [3, 1, 2] -> 2;  [1, 2, 3] -> 0
// claim amounts in ID order [45000, 120000, 30000, 85000, 250000, 60000, 15000] -> 12
```

**Complexity:** O(n log n) time, O(n) space. Use `long` for the count: up to n(n-1)/2.

### 5. Calendar booking: maximum overlapping events (Hard, outline)

**Problem:** events `[start, end)` are booked one at a time with times up to 10^9. After each booking, return the maximum number of events that overlap at any moment (similar in spirit to the "my calendar III" problem).

**Approach:** a booking adds +1 to every time point in `[start, end - 1]`; the answer is the maximum over all points. That is range add + global max, a lazy segment tree. Because the coordinate range is huge, create nodes **dynamically** only when visited (a sparse segment tree). Alternative: a `SortedDictionary<int,int>` sweep with +1/-1 at boundaries is O(n) per booking and often fast enough.

```csharp
public class MaxOverlapCalendar
{
    private sealed class Node { public int Max, Lazy; public Node? Left, Right; }
    private readonly Node _root = new();
    private const int MaxTime = 1_000_000_000;

    public int Book(int start, int end)
    {
        Add(_root, 0, MaxTime, start, end - 1);
        return _root.Max;
    }

    private static void Add(Node node, int lo, int hi, int l, int r)
    {
        if (r < lo || hi < l) return;
        if (l <= lo && hi <= r) { node.Max++; node.Lazy++; return; }
        int mid = lo + (hi - lo) / 2;
        node.Left ??= new Node();
        node.Right ??= new Node();
        Add(node.Left, lo, mid, l, r);
        Add(node.Right, mid + 1, hi, l, r);
        // children do not include this node's own lazy adds, so add them back
        node.Max = Math.Max(node.Left.Max, node.Right.Max) + node.Lazy;
    }
}
// Book(10,20)=1, Book(50,60)=1, Book(10,40)=2, Book(5,15)=3, Book(5,10)=3, Book(25,55)=3
```

This version never pushes lazy values down; instead each node's `Max` includes its own pending adds (a "non-propagating" lazy tag, valid because add commutes with max). Each booking creates O(log C) nodes where C = 10^9.

**Complexity:** O(log C) per booking, O(n log C) nodes in total.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Prefix sums give O(1) queries but O(n) updates; segment and Fenwick trees give O(log n) for both.
- A segment tree node stores the aggregate of its range; a query splits into at most O(log n) fully covered nodes.
- Recursive segment tree: allocate 4n; iterative bottom-up: 2n.
- No overlap returns the identity (0 for sum, `int.MaxValue` for min); total overlap returns the stored value.
- Lazy propagation stores pending range updates at covering nodes and pushes them down only when needed.
- Fenwick tree: 1-indexed, `lowbit = i & -i`; query strips low bits, update adds them.
- Fenwick trees need invertible operations for range queries; use a segment tree for min/max.
- Coordinate compression maps large values to ranks so a BIT of size n can count them.
- Use `long` for sums and inversion counts.

**Cheat sheet**

```csharp
// Fenwick (1-indexed internally)
long[] bit = new long[n + 1];
void Add(int i, long d) { for (i++; i <= n; i += i & -i) bit[i] += d; }       // i is 0-based
long Prefix(int count) { long s = 0; for (int i = count; i > 0; i -= i & -i) s += bit[i]; return s; }
long Range(int l, int r) => Prefix(r + 1) - Prefix(l);

// Recursive segment tree (sum)
long[] t = new long[4 * n];
void Build(int[] a, int v, int lo, int hi)
{ if (lo == hi) { t[v] = a[lo]; return; } int m = (lo + hi) / 2;
  Build(a, 2 * v, lo, m); Build(a, 2 * v + 1, m + 1, hi); t[v] = t[2 * v] + t[2 * v + 1]; }
long Query(int v, int lo, int hi, int l, int r)
{ if (r < lo || hi < l) return 0; if (l <= lo && hi <= r) return t[v]; int m = (lo + hi) / 2;
  return Query(2 * v, lo, m, l, r) + Query(2 * v + 1, m + 1, hi, l, r); }
void Update(int v, int lo, int hi, int i, int x)
{ if (lo == hi) { t[v] = x; return; } int m = (lo + hi) / 2;
  if (i <= m) Update(2 * v, lo, m, i, x); else Update(2 * v + 1, m + 1, hi, i, x);
  t[v] = t[2 * v] + t[2 * v + 1]; }

// Coordinate compression
int[] sorted = [.. values.Distinct().Order()];
int Rank(int x) => Array.BinarySearch(sorted, x) + 1;   // 1-based for a BIT
```

**Checklist**

- [ ] Explain why prefix sums fail when updates are frequent
- [ ] Draw a segment tree for a 5-element array with its ranges
- [ ] Write recursive build, query and point update from memory
- [ ] Explain the three overlap cases and the identity value
- [ ] Explain why a query touches O(log n) nodes
- [ ] Implement lazy propagation for range add + range sum
- [ ] Write a Fenwick tree and explain `i & -i`
- [ ] Use coordinate compression with a BIT to count smaller elements
- [ ] Choose between prefix sums, BIT and segment tree from the comparison table

**Interview questions (short answers)**

1. **What problem do segment trees solve?** Range queries (sum, min, max...) on an array that is also being updated, both in O(log n).
2. **Why are prefix sums not enough?** An update at index i changes every prefix after i, costing O(n).
3. **Why allocate 4n for a segment tree?** The recursive tree for arbitrary n can need up to about 4n slots; 4n is a safe bound.
4. **What does a segment tree node store?** The aggregate (sum, min, max) of the range it covers.
5. **What are the three overlap cases in a query?** No overlap (return identity), total overlap (return node value), partial overlap (recurse into both children).
6. **What is lazy propagation?** Deferring range updates by tagging fully covered nodes and pushing tags to children only when needed.
7. **What is a Fenwick tree?** A 1-indexed array where each slot stores the sum of a range of length `lowbit(i)`, giving O(log n) prefix sums and point updates.
8. **What does `i & -i` compute?** The lowest set bit of i, which is the length of the range `tree[i]` covers.
9. **Why is a Fenwick tree 1-indexed?** `lowbit(0)` is 0, which would make the update and query loops never progress.
10. **Can a Fenwick tree do range minimum queries?** Not for arbitrary ranges, because min is not invertible; use a segment tree.
11. **Fenwick vs segment tree?** Fenwick is smaller and simpler for sums/counts; a segment tree supports any associative operation and lazy range updates.
12. **What is coordinate compression?** Replacing values with their rank among the sorted distinct values so they fit in a small index range.
13. **How do you count inversions in O(n log n)?** BIT over compressed ranks (count earlier greater elements) or merge sort counting.
14. **When would you use a dynamic segment tree?** When the index range is huge (like 10^9) but only a few positions are touched; create nodes on demand.
