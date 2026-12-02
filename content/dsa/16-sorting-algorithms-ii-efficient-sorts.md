# Sorting Algorithms II: Efficient Sorts

The O(n log n) comparison sorts (merge, quick, heap), the linear-time non-comparison sorts (counting, radix), how .NET actually sorts, and how to sort custom objects by several keys.

## 1. Merge Sort

**Intuition (divide and conquer):** split the array in half, sort each half recursively, then **merge** the two sorted halves with two pointers. A single element is already sorted.

```mermaid
graph TD
    A["5, 2, 4, 6, 1, 3"] --> B["5, 2, 4"]
    A --> C["6, 1, 3"]
    B --> D["5, 2"]
    B --> E["4"]
    C --> F["6, 1"]
    C --> G["3"]
    D --> H["5"]
    D --> I["2"]
    F --> J["6"]
    F --> K["1"]
    H --> L["2, 5"]
    I --> L
    J --> M["1, 6"]
    K --> M
    L --> N["2, 4, 5"]
    E --> N
    M --> O["1, 3, 6"]
    G --> O
    N --> P["1, 2, 3, 4, 5, 6"]
    O --> P
```

Top half of the diagram is the **split** phase, bottom half is the **merge** phase. There are log2(n) levels and each level does O(n) merge work.

```csharp
namespace Dsa.Sorting;

public static class MergeSorter
{
    public static void Sort(int[] a)
    {
        if (a.Length < 2) return;
        var buffer = new int[a.Length];          // allocate once, reuse at every level
        SortRange(a, buffer, 0, a.Length - 1);
    }

    private static void SortRange(int[] a, int[] buf, int lo, int hi)
    {
        if (lo >= hi) return;
        int mid = lo + (hi - lo) / 2;
        SortRange(a, buf, lo, mid);
        SortRange(a, buf, mid + 1, hi);
        if (a[mid] <= a[mid + 1]) return;        // optimisation: halves already in order
        Merge(a, buf, lo, mid, hi);
    }

    private static void Merge(int[] a, int[] buf, int lo, int mid, int hi)
    {
        Array.Copy(a, lo, buf, lo, hi - lo + 1);
        int i = lo, j = mid + 1, k = lo;
        while (i <= mid && j <= hi)
            a[k++] = buf[i] <= buf[j] ? buf[i++] : buf[j++];   // <= takes left first: stable
        while (i <= mid) a[k++] = buf[i++];
        // leftover right items are already in place
    }
}
```

**Merge dry run:** left `[2, 4, 5]`, right `[1, 3, 6]`

```text
i -> left | j -> right | pick | output so far
----------+------------+------+-------------------
    2     |     1      |  1   | [1]
    2     |     3      |  2   | [1, 2]
    4     |     3      |  3   | [1, 2, 3]
    4     |     6      |  4   | [1, 2, 3, 4]
    5     |     6      |  5   | [1, 2, 3, 4, 5]
    -     |     6      |  6   | [1, 2, 3, 4, 5, 6]
```

**Complexity:** recurrence `T(n) = 2T(n/2) + O(n)` = O(n log n) in best, average and worst case. Space O(n) for the buffer plus O(log n) recursion stack.

**Properties:** stable (because of `<=`), not in-place, not adaptive (unless you add the `a[mid] <= a[mid+1]` check), predictable. Ideal for **linked lists** (merge needs no extra array, just relinking) and **external sorting** (merge sorted chunks of a file too large for memory).

**Variations:** bottom-up merge sort (iterative, merge runs of width 1, 2, 4, ...), natural merge sort / Timsort (finds existing sorted runs), k-way merge with a heap.

## 2. Quick Sort

**Intuition:** pick a **pivot**, partition the array so smaller elements go left and larger go right, then recursively sort both sides. All the work happens in partitioning; there is no merge step.

### Lomuto partition (simple, pivot = last element)

`i` marks the end of the "<= pivot" region. Scan `j`; when `a[j] <= pivot`, grow the region and swap `a[j]` into it. Finally put the pivot just after the region.

```csharp
public static class QuickSorter
{
    public static void Sort(int[] a) => Sort(a, 0, a.Length - 1);

    private static void Sort(int[] a, int lo, int hi)
    {
        while (lo < hi)
        {
            int p = LomutoPartition(a, lo, hi);
            // Recurse into the smaller side, loop on the larger: stack depth O(log n)
            if (p - lo < hi - p) { Sort(a, lo, p - 1); lo = p + 1; }
            else { Sort(a, p + 1, hi); hi = p - 1; }
        }
    }

    public static int LomutoPartition(int[] a, int lo, int hi)
    {
        int r = Random.Shared.Next(lo, hi + 1);          // random pivot defeats sorted input
        (a[r], a[hi]) = (a[hi], a[r]);
        int pivot = a[hi];
        int i = lo - 1;
        for (int j = lo; j < hi; j++)
        {
            if (a[j] <= pivot)
            {
                i++;
                (a[i], a[j]) = (a[j], a[i]);
            }
        }
        (a[i + 1], a[hi]) = (a[hi], a[i + 1]);
        return i + 1;                                    // pivot's final index
    }
}
```

**Lomuto dry run** on `[5, 2, 4, 6, 1, 3]` with pivot `3` (last element, no random swap)

```text
j | a[j] | a[j] <= 3? | i  | array
--+------+------------+----+-------------------
0 |  5   | no         | -1 | [5, 2, 4, 6, 1, 3]
1 |  2   | yes, swap  |  0 | [2, 5, 4, 6, 1, 3]
2 |  4   | no         |  0 | [2, 5, 4, 6, 1, 3]
3 |  6   | no         |  0 | [2, 5, 4, 6, 1, 3]
4 |  1   | yes, swap  |  1 | [2, 1, 4, 6, 5, 3]
end: swap a[2] with pivot -> [2, 1, 3, 6, 5, 4], pivot index 2
Recurse on [2, 1] and [6, 5, 4].
```

### Hoare partition (fewer swaps, pivot = middle)

Two pointers move towards each other, stopping at elements on the wrong side, and swap them. Returns a split point `p` such that `a[lo..p] <= a[p+1..hi]` (the pivot is not necessarily at `p`).

```csharp
public static int HoarePartition(int[] a, int lo, int hi)
{
    int pivot = a[lo + (hi - lo) / 2];
    int i = lo - 1, j = hi + 1;
    while (true)
    {
        do i++; while (a[i] < pivot);
        do j--; while (a[j] > pivot);
        if (i >= j) return j;
        (a[i], a[j]) = (a[j], a[i]);
    }
}

static void QuickSortHoare(int[] a, int lo, int hi)
{
    if (lo >= hi) return;
    int p = HoarePartition(a, lo, hi);
    QuickSortHoare(a, lo, p);          // note: p, not p - 1
    QuickSortHoare(a, p + 1, hi);
}
```

| | Lomuto | Hoare |
| --- | --- | --- |
| Simplicity | Easier to write and reason about | Trickier indices |
| Swaps | About 3x more on average | Fewer |
| Pivot position after | Final index returned | Not guaranteed; returns a split |
| All-equal input | Degrades to O(n^2) | Stays O(n log n) (both pointers stop on equals) |

### Pivot choice and the worst case

- **Worst case O(n^2):** the pivot is always the smallest or largest element, e.g. last-element pivot on already sorted input. Each partition removes one element; recursion depth n (stack overflow risk).
- **Fixes:** random pivot (expected O(n log n) for every input), median-of-three (first, middle, last), three-way partitioning for many duplicates (Dutch national flag: `< pivot`, `== pivot`, `> pivot`), introsort (switch to heap sort if recursion gets too deep).

**Complexity:** best and average O(n log n), worst O(n^2). Space O(log n) stack when you recurse into the smaller side first. Not stable. In-place. Usually the fastest comparison sort in practice: tight inner loop, cache-friendly sequential access, no buffer.

## 3. Heap Sort

**Intuition:** build a max-heap in the array (O(n)), then repeatedly swap the root (maximum) to the end and sift the new root down over the shrinking heap. Full heap details are in Heaps & Priority Queues.

```csharp
public static class HeapSorter
{
    public static void Sort(int[] a)
    {
        int n = a.Length;
        for (int i = n / 2 - 1; i >= 0; i--) SiftDown(a, i, n);   // heapify: O(n)
        for (int end = n - 1; end > 0; end--)
        {
            (a[0], a[end]) = (a[end], a[0]);                       // max to its final place
            SiftDown(a, 0, end);                                   // restore heap on a[0..end-1]
        }
    }

    private static void SiftDown(int[] a, int i, int size)
    {
        while (true)
        {
            int largest = i, l = 2 * i + 1, r = l + 1;
            if (l < size && a[l] > a[largest]) largest = l;
            if (r < size && a[r] > a[largest]) largest = r;
            if (largest == i) return;
            (a[i], a[largest]) = (a[largest], a[i]);
            i = largest;
        }
    }
}
```

**Complexity:** O(n log n) in all cases, O(1) extra space. Not stable. Slower than quicksort in practice (jumps around memory, poor cache locality), but its guaranteed worst case makes it the fallback inside introsort.

## 4. Counting Sort and Radix Sort (Non-Comparison)

Comparison sorts cannot beat Omega(n log n). If keys are **small integers** (or can be mapped to them), you can sort without comparing.

### Counting sort

Count how many times each key appears, turn counts into starting positions (prefix sums, see Prefix Sums & Difference Arrays), then place each element. Walking the input **backwards** in the placement pass keeps it stable.

```csharp
// Sorts values in [0, maxValue]. Stable.
public static int[] CountingSort(int[] a, int maxValue)
{
    var count = new int[maxValue + 1];
    foreach (int x in a) count[x]++;
    for (int v = 1; v <= maxValue; v++) count[v] += count[v - 1];   // count[v] = # of items <= v

    var output = new int[a.Length];
    for (int i = a.Length - 1; i >= 0; i--)                          // backwards = stable
        output[--count[a[i]]] = a[i];
    return output;
}
```

```text
a = [4, 2, 2, 8, 3, 3, 1],  maxValue = 8
counts      (0..8): [0, 1, 2, 2, 1, 0, 0, 0, 1]
prefix sums (0..8): [0, 1, 3, 5, 6, 6, 6, 6, 7]
place from the right: 1 -> idx 0, 3 -> idx 4, 3 -> idx 3, 8 -> idx 6, 2 -> idx 2, 2 -> idx 1, 4 -> idx 5
output: [1, 2, 2, 3, 3, 4, 8]
```

**Complexity:** O(n + k) time and space, where k is the key range. Wins when k is O(n) (ages, grades, ratings 1-5, claim status codes). Useless when k is huge (arbitrary ints) because the count array explodes. Negative keys: offset by the minimum.

### Radix sort (LSD)

Sort by the least significant digit first, then the next digit, and so on, using a **stable** counting sort per digit. Stability preserves the order established by lower digits.

```csharp
public static void RadixSort(int[] a)        // non-negative ints, base 10
{
    if (a.Length == 0) return;
    int max = a.Max();
    var output = new int[a.Length];
    for (long exp = 1; max / exp > 0; exp *= 10)
    {
        var count = new int[10];
        foreach (int x in a) count[(int)(x / exp % 10)]++;
        for (int d = 1; d < 10; d++) count[d] += count[d - 1];
        for (int i = a.Length - 1; i >= 0; i--)
            output[--count[(int)(a[i] / exp % 10)]] = a[i];
        output.CopyTo(a, 0);
    }
}
```

```text
input:          [170, 45, 75, 90, 802, 24, 2, 66]
by ones digit:  [170, 90, 802, 2, 24, 45, 75, 66]
by tens digit:  [802, 2, 24, 45, 66, 170, 75, 90]
by hundreds:    [2, 24, 45, 66, 75, 90, 170, 802]
```

**Complexity:** O(d * (n + b)) where d = number of digits and b = base. For 32-bit ints with base 256, d = 4 passes: effectively linear. Real implementations use base 256 and bit shifts (`(x >> (8 * pass)) & 0xFF`). Also works for fixed-length strings (sort by last character first).

**Bucket sort:** distribute uniformly-distributed values (e.g. floats in [0, 1)) into n buckets, sort each bucket (insertion sort), concatenate. Expected O(n). The "maximum gap between sorted neighbours in O(n)" problem uses the same pigeonhole bucket idea.

| Non-comparison sort | Needs | Time | Space | Stable |
| --- | --- | --- | --- | --- |
| Counting | Small integer key range k | O(n + k) | O(n + k) | Yes |
| Radix (LSD) | Fixed-width integer or string keys | O(d(n + b)) | O(n + b) | Yes |
| Bucket | Uniformly distributed values | O(n) expected, O(n^2) worst | O(n) | If bucket sort is stable |

## 5. How .NET Sorts

| API | Algorithm | Stable | Notes |
| --- | --- | --- | --- |
| `Array.Sort`, `List<T>.Sort` | Introsort | No | In place; `List<T>.Sort` sorts its internal array |
| `Span<T>.Sort()` / `MemoryExtensions.Sort` | Introsort | No | .NET 5+; works on stack memory and slices |
| `Enumerable.OrderBy` / `ThenBy` | Quicksort on keys with index tie-break | **Yes** | Lazy; allocates keys and an index map; returns a new sequence |
| `Enumerable.Order()` / `OrderDescending()` | Same as OrderBy | Yes | .NET 7+, for naturally comparable elements |
| `SortedSet<T>`, `SortedDictionary<K,V>` | Red-black tree | n/a | Keeps order on every insert, O(log n) each |
| `SortedList<K,V>` | Sorted arrays + binary search | n/a | O(n) inserts, compact memory |

**Introsort (introspective sort), used by `Array.Sort` since .NET Framework 4.5:**

1. Quicksort with median-of-three pivot.
2. If the recursion depth exceeds about `2 * log2(n)`, switch that partition to **heap sort** (guarantees O(n log n) worst case).
3. Partitions of **16 or fewer** elements use **insertion sort** (fast on tiny ranges).

```text
Array.Sort(a)
  size <= 16 ?            -> insertion sort
  depth limit exceeded ?  -> heap sort
  otherwise               -> median-of-3 quicksort partition, recurse
```

Result: O(n log n) worst case, in place, cache-friendly, but **unstable**. Primitive arrays (int, double) use a specialised generic path with no comparer calls.

```csharp
int[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
Array.Sort(amounts);                                     // introsort, in place
amounts.AsSpan(0, 3).Sort();                             // sort only a slice (.NET 5+)
Array.Sort(amounts, (x, y) => y.CompareTo(x));           // descending

int[] ids = [1001, 1002, 1003, 1004, 1005, 1006, 1007];
int[] amts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
Array.Sort(amts, ids);        // sorts keys and moves ids along: ids = [1007, 1003, 1001, 1006, 1004, 1002, 1005]

var asc = amounts.Order().ToArray();                     // .NET 7+, stable, new array
```

## 6. Big Comparison Table

| Algorithm | Best | Average | Worst | Extra space | Stable | In-place | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Bubble | O(n) | O(n^2) | O(n^2) | O(1) | Yes | Yes | Teaching only |
| Selection | O(n^2) | O(n^2) | O(n^2) | O(1) | No | Yes | Fewest swaps |
| Insertion | O(n) | O(n^2) | O(n^2) | O(1) | Yes | Yes | Small / nearly sorted |
| Merge | O(n log n) | O(n log n) | O(n log n) | O(n) | Yes | No | Linked lists, external sort |
| Quick | O(n log n) | O(n log n) | O(n^2) | O(log n) | No | Yes | Fastest in practice |
| Heap | O(n log n) | O(n log n) | O(n log n) | O(1) | No | Yes | Guaranteed bound, poor cache |
| Introsort (.NET) | O(n log n) | O(n log n) | O(n log n) | O(log n) | No | Yes | `Array.Sort` |
| Timsort | O(n) | O(n log n) | O(n log n) | O(n) | Yes | No | Python, Java objects |
| Counting | O(n + k) | O(n + k) | O(n + k) | O(n + k) | Yes | No | Small key range |
| Radix | O(d(n + b)) | O(d(n + b)) | O(d(n + b)) | O(n + b) | Yes | No | Fixed-width keys |

**Choosing**

- General purpose in C#: `Array.Sort` / `List<T>.Sort`.
- Need stability or multiple keys: LINQ `OrderBy().ThenBy()`, or a tie-breaker in the comparer.
- Linked list: merge sort.
- Data larger than memory: external merge sort.
- Small integer keys: counting sort; fixed-width keys at huge scale: radix sort.
- Only need the top k or the kth element: heap or quickselect, not a full sort.

## 7. Sorting Custom Objects and Multi-Key Sorts

```csharp
public sealed record Claim(int Id, string Hospital, DateOnly Filed, decimal Amount);

List<Claim> claims =
[
    new(1001, "City Care", new(2026, 3, 2), 45000),  new(1002, "Apollo",  new(2026, 1, 9), 120000),
    new(1003, "City Care", new(2026, 1, 15), 30000), new(1004, "Apollo",  new(2026, 2, 1), 85000),
    new(1005, "Sunrise",   new(2026, 2, 20), 250000), new(1006, "Sunrise", new(2026, 3, 5), 60000),
    new(1007, "City Care", new(2026, 1, 15), 15000),
];

// 1. LINQ: readable, stable, new list
var byHospitalThenAmountDesc = claims
    .OrderBy(c => c.Hospital, StringComparer.OrdinalIgnoreCase)
    .ThenByDescending(c => c.Amount)
    .ThenBy(c => c.Id)
    .ToList();

// 2. In-place with a composed comparison (unstable, so end with a unique tie-breaker)
claims.Sort((a, b) =>
{
    int c = a.Filed.CompareTo(b.Filed);
    if (c != 0) return c;
    c = b.Amount.CompareTo(a.Amount);          // descending
    return c != 0 ? c : a.Id.CompareTo(b.Id);
});
// 1007 and 1003 share 2026-01-15: 1003 (30000) comes before 1007 (15000)

// 3. Tuple comparison shortcut: value tuples compare element by element
claims.Sort((a, b) => (a.Hospital, -a.Amount, a.Id).CompareTo((b.Hospital, -b.Amount, b.Id)));

// 4. Reusable comparer chain
static IComparer<T> Then<T>(IComparer<T> first, IComparer<T> second) =>
    Comparer<T>.Create((x, y) => first.Compare(x, y) is var c and not 0 ? c : second.Compare(x, y));
```

**Notes**

- Sort by a key computed once: `OrderBy` evaluates the key selector once per element; a comparison lambda recomputes it on every compare (O(n log n) times). For expensive keys, precompute (`Array.Sort(keys, items)`) or use LINQ.
- Strings: pass a `StringComparer` explicitly. Culture-aware default comparison is slower and differs between machines.
- Records give value equality, not ordering; you still need a comparer or `IComparable<T>`.
- Nulls: `Comparer<T>.Default` puts `null` first.

## 8. Practice Problems

### 1. Sort an Array with Merge Sort (Medium)

Sort an integer array in O(n log n) without using the built-in sort.

**Approach:** top-down merge sort with one shared buffer (section 1). Merge sort is safe against adversarial inputs that break a naive quicksort.

```csharp
public static int[] SortArray(int[] nums)
{
    MergeSorter.Sort(nums);
    return nums;
}

SortArray([5, 2, 3, 1]);          // [1, 2, 3, 5]
SortArray([5, 1, 1, 2, 0, 0]);    // [0, 0, 1, 1, 2, 5]
```

**Complexity:** O(n log n) time, O(n) space.

### 2. Kth Largest Element via Quickselect (Medium)

Return the kth largest element of an unsorted array (k = 1 is the maximum).

**Approach:** the kth largest sits at index `n - k` in ascending order. Partition; if the pivot lands at the target index, done; otherwise continue in only **one** side. Random pivot gives expected O(n).

```csharp
public static int FindKthLargest(int[] nums, int k)
{
    int target = nums.Length - k, lo = 0, hi = nums.Length - 1;
    while (true)
    {
        int p = QuickSorter.LomutoPartition(nums, lo, hi);   // random pivot inside
        if (p == target) return nums[p];
        if (p < target) lo = p + 1; else hi = p - 1;
    }
}

FindKthLargest([3, 2, 1, 5, 6, 4], 2);            // 5
FindKthLargest([3, 2, 3, 1, 2, 4, 5, 5, 6], 4);   // 4
```

**Complexity:** O(n) expected (n + n/2 + n/4 + ...), O(n^2) worst; O(1) space. Alternative: min-heap of size k, O(n log k); see Heaps & Priority Queues. Many duplicates: use three-way partitioning.

### 3. Merge Intervals (Medium)

Given intervals `[start, end]`, merge all overlapping ones.

**Approach:** sort by start. Walk once; if the current interval starts at or before the last merged end, extend the end; otherwise start a new merged interval.

```csharp
public static int[][] Merge(int[][] intervals)
{
    if (intervals.Length == 0) return [];
    Array.Sort(intervals, (a, b) => a[0].CompareTo(b[0]));
    var result = new List<int[]> { intervals[0] };
    foreach (var cur in intervals.AsSpan(1))
    {
        var last = result[^1];
        if (cur[0] <= last[1]) last[1] = Math.Max(last[1], cur[1]);   // overlap: extend
        else result.Add(cur);
    }
    return [.. result];
}

Merge([[1, 3], [2, 6], [8, 10], [15, 18]]);   // [[1, 6], [8, 10], [15, 18]]
Merge([[1, 4], [4, 5]]);                      // [[1, 5]]   touching counts as overlap
```

**Complexity:** O(n log n) for the sort, O(n) for the scan; O(n) output (O(log n) sort stack).

### 4. Count Inversions with Merge Sort (Hard)

Count pairs `i < j` with `a[i] > a[j]` in O(n log n).

**Approach:** during the merge, when an element from the right half is placed before remaining left elements, it forms an inversion with every one of them: add `mid - i + 1`.

```csharp
public static long CountInversions(int[] input)
{
    var a = (int[])input.Clone();
    var buf = new int[a.Length];
    return SortCount(0, a.Length - 1);

    long SortCount(int lo, int hi)
    {
        if (lo >= hi) return 0;
        int mid = lo + (hi - lo) / 2;
        long count = SortCount(lo, mid) + SortCount(mid + 1, hi);
        Array.Copy(a, lo, buf, lo, hi - lo + 1);
        int i = lo, j = mid + 1, k = lo;
        while (i <= mid && j <= hi)
        {
            if (buf[i] <= buf[j]) a[k++] = buf[i++];
            else { count += mid - i + 1; a[k++] = buf[j++]; }   // buf[i..mid] are all > buf[j]
        }
        while (i <= mid) a[k++] = buf[i++];
        while (j <= hi) a[k++] = buf[j++];
        return count;
    }
}
```

```text
[2, 4, 1, 3, 5]
split [2, 4, 1] | [3, 5]
  [2, 4] | [1]: merge 1 before 2 and 4 -> +2      -> [1, 2, 4]
  [3] | [5]: no inversions                          -> [3, 5]
merge [1, 2, 4] with [3, 5]: 3 placed before 4 -> +1
total = 3
```

**Complexity:** O(n log n) time, O(n) space. Use `long`: the count can reach n(n-1)/2.

### 5. Sort a Linked List (Medium)

Sort a singly linked list in O(n log n) time.

**Approach:** merge sort. Find the middle with slow/fast pointers, cut the list in two, sort each half, merge with a dummy head. Merging lists needs no buffer.

```csharp
public sealed class ListNode(int val, ListNode? next = null)
{
    public int Val = val;
    public ListNode? Next = next;
}

public static ListNode? SortList(ListNode? head)
{
    if (head?.Next is null) return head;

    ListNode slow = head, fast = head.Next;          // fast starts one ahead: left half gets the middle
    while (fast?.Next is not null) { slow = slow.Next!; fast = fast.Next.Next; }
    var right = slow.Next;
    slow.Next = null;                                // cut

    return MergeLists(SortList(head), SortList(right));
}

static ListNode? MergeLists(ListNode? a, ListNode? b)
{
    var dummy = new ListNode(0);
    var tail = dummy;
    while (a is not null && b is not null)
    {
        if (a.Val <= b.Val) { tail.Next = a; a = a.Next; }
        else { tail.Next = b; b = b.Next; }
        tail = tail.Next;
    }
    tail.Next = a ?? b;
    return dummy.Next;
}
// 4 -> 2 -> 1 -> 3   becomes   1 -> 2 -> 3 -> 4
// -1 -> 5 -> 3 -> 4 -> 0   becomes   -1 -> 0 -> 3 -> 4 -> 5
```

**Complexity:** O(n log n) time, O(log n) recursion stack (bottom-up merge sort gets O(1)).

### 6. Largest Number (Medium)

Arrange non-negative integers to form the largest possible number, returned as a string.

**Approach:** custom comparer. Put `a` before `b` if the concatenation `a + b` is larger than `b + a`. This ordering is transitive, so sorting with it is valid. Edge case: if the largest is "0", the answer is "0" (not "000").

```csharp
public static string LargestNumber(int[] nums)
{
    string[] s = [.. nums.Select(n => n.ToString())];
    Array.Sort(s, (a, b) => string.CompareOrdinal(b + a, a + b));   // descending by concatenation
    return s[0] == "0" ? "0" : string.Concat(s);
}

LargestNumber([10, 2]);              // "210"
LargestNumber([3, 30, 34, 5, 9]);    // "9534330"
LargestNumber([0, 0]);               // "0"
```

```text
compare "3" vs "30": "330" > "303"  -> 3 before 30
compare "34" vs "3": "343" > "334"  -> 34 before 3
order: 9, 5, 34, 3, 30  -> "9534330"
```

**Complexity:** O(n log n * L) where L is the digit length per comparison; O(n * L) space. Ordinal comparison is correct here because the strings are digits only.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Merge sort: O(n log n) always, stable, O(n) extra; best for linked lists and external sorting.
- Quick sort: O(n log n) average, O(n^2) worst, in place, unstable, fastest in practice. Random or median-of-three pivots avoid the sorted-input worst case.
- Recurse into the smaller partition and loop on the larger to cap the stack at O(log n).
- Lomuto is simpler; Hoare does fewer swaps and handles all-equal input better.
- Heap sort: O(n log n) worst case with O(1) space, but poor cache behaviour; unstable.
- Counting and radix sort are O(n + k) / O(d(n + b)); they beat the Omega(n log n) bound by not comparing.
- `Array.Sort` and `List<T>.Sort` = introsort (quick + heap + insertion for <= 16), unstable.
- LINQ `OrderBy` / `ThenBy` / `Order` are stable and return new sequences.
- For multi-key in-place sorts, compose comparisons and end with a unique tie-breaker.
- Quickselect finds the kth element in expected O(n) without sorting everything.

**Cheat sheet**

```csharp
// Merge step
while (i <= mid && j <= hi) a[k++] = buf[i] <= buf[j] ? buf[i++] : buf[j++];

// Lomuto partition
int pivot = a[hi], i = lo - 1;
for (int j = lo; j < hi; j++) if (a[j] <= pivot) { i++; (a[i], a[j]) = (a[j], a[i]); }
(a[i + 1], a[hi]) = (a[hi], a[i + 1]);   // pivot index = i + 1

// Heap sort
for (int i = n / 2 - 1; i >= 0; i--) SiftDown(a, i, n);
for (int end = n - 1; end > 0; end--) { (a[0], a[end]) = (a[end], a[0]); SiftDown(a, 0, end); }

// Counting sort (stable)
foreach (var x in a) cnt[x]++;  for (int v = 1; v <= k; v++) cnt[v] += cnt[v - 1];
for (int i = n - 1; i >= 0; i--) outp[--cnt[a[i]]] = a[i];

// .NET
Array.Sort(arr);  list.Sort((x, y) => x.Amount.CompareTo(y.Amount));  span.Sort();
Array.Sort(keys, items);                                   // parallel arrays
var s = items.OrderBy(x => x.A).ThenByDescending(x => x.B);   // stable multi-key
```

**Checklist**

- [ ] Write merge sort with a single shared buffer and explain why it is stable
- [ ] Write quicksort with Lomuto partition and a random pivot
- [ ] Explain Hoare partition and why it recurses on `(lo, p)` and `(p + 1, hi)`
- [ ] Describe quicksort's worst case and three ways to avoid it
- [ ] Write heap sort using sift-down
- [ ] Write a stable counting sort and an LSD radix sort
- [ ] Explain introsort and which .NET APIs are stable
- [ ] Solve kth largest with quickselect and count inversions with merge sort
- [ ] Sort records by several keys in place and with LINQ

**Interview questions (short answers)**

1. **Merge sort complexity?** O(n log n) time in every case, O(n) extra space; stable.
2. **Quicksort worst case and when it happens?** O(n^2), when pivots are always the min or max (e.g. last-element pivot on sorted data).
3. **Why is quicksort usually faster than merge sort?** In place, sequential memory access, tight inner loop, no copying to a buffer.
4. **Why is merge sort preferred for linked lists?** Merging lists only relinks nodes (no buffer) and it needs no random access, which quicksort partitioning relies on.
5. **Is quicksort stable?** No; partition swaps move equal elements past each other.
6. **What algorithm does `Array.Sort` use?** Introsort: quicksort, switching to heap sort when recursion is too deep and to insertion sort for 16 or fewer elements.
7. **Is LINQ `OrderBy` stable?** Yes; `Array.Sort` and `List<T>.Sort` are not.
8. **When does counting sort beat comparison sorts?** When the key range k is small relative to n; it runs in O(n + k).
9. **Why must radix sort's per-digit sort be stable?** To keep the order already established by lower digits.
10. **What is the Omega(n log n) lower bound?** Any comparison sort needs at least log2(n!) comparisons in the worst case, which is Theta(n log n).
11. **Heap sort vs quicksort?** Heap sort guarantees O(n log n) with O(1) space but is slower in practice due to cache misses.
12. **What is quickselect?** Partition-based selection of the kth element; expected O(n) because it recurses into one side only.
13. **How do you sort by multiple keys?** `OrderBy(...).ThenBy(...)`, or a comparison that checks key 1, then key 2, then a unique tie-breaker.
14. **What is external sorting?** Sorting data larger than memory: sort chunks that fit, write them out, then k-way merge them.
15. **How do you sort two parallel arrays together?** `Array.Sort(keys, items)` reorders `items` to match the sorted `keys`.
