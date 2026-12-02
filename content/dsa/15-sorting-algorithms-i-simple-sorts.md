# Sorting Algorithms I: Simple Sorts

The three O(n^2) comparison sorts (bubble, selection, insertion): how each works, dry runs on the same input, when they are actually useful, and how to sort your own types in C# with `IComparable<T>`, `IComparer<T>` and `Comparison<T>`.

## 1. Why Learn Simple Sorts

You will almost never hand-write a sort in production; `Array.Sort` and LINQ are faster and tested. Interviewers still ask because simple sorts:

- Teach the vocabulary (stable, in-place, adaptive, comparisons vs swaps) used for every other sort.
- Are building blocks: **insertion sort** runs inside .NET's introsort for small partitions, and inside Timsort (Python, Java objects).
- Win on tiny or nearly-sorted inputs, where O(n^2) with a tiny constant beats O(n log n) with overhead.
- Show up as sub-steps: "partition into 0/1/2", "insert into a sorted list", "one swap fixes the array".

Efficient sorts (merge, quick, heap, counting, radix) are covered in Sorting Algorithms II: Efficient Sorts.

## 2. Definitions: Stable, In-Place, Adaptive

| Term | Meaning | Example |
| --- | --- | --- |
| **Stable** | Equal keys keep their original relative order | Sort claims by amount; two 60000 claims stay in ID order |
| **In-place** | O(1) extra memory (excluding recursion stack, by most definitions) | Bubble, selection, insertion, heap sort |
| **Adaptive** | Faster when input is already (nearly) sorted | Insertion sort is O(n) on sorted input |
| **Comparison sort** | Only uses `a < b` comparisons | All three here; lower bound Omega(n log n) |
| **Online** | Can sort items as they arrive | Insertion sort |

**Why stability matters:** multi-key sorting by successive passes. Sort claims by date, then stable-sort by hospital: within each hospital, claims stay in date order. An unstable second pass would scramble the dates.

```text
Input (amount, id):   (60000, 1006)  (45000, 1001)  (60000, 1008)
Stable by amount:     (45000, 1001)  (60000, 1006)  (60000, 1008)   1006 still before 1008
Unstable may give:    (45000, 1001)  (60000, 1008)  (60000, 1006)
```

## 3. Bubble Sort

**Intuition:** repeatedly walk the array swapping adjacent out-of-order pairs. After pass `k`, the `k` largest elements have "bubbled" to the end and are final. If a pass makes no swaps, the array is sorted: stop early.

```csharp
namespace Dsa.Sorting;

public static class SimpleSorts
{
    public static void BubbleSort(Span<int> a)
    {
        for (int pass = 0; pass < a.Length - 1; pass++)
        {
            bool swapped = false;
            for (int j = 0; j < a.Length - 1 - pass; j++)   // last 'pass' items are already final
            {
                if (a[j] > a[j + 1])                         // strict > keeps it stable
                {
                    (a[j], a[j + 1]) = (a[j + 1], a[j]);     // tuple swap
                    swapped = true;
                }
            }
            if (!swapped) break;                             // early exit: already sorted
        }
    }
}
```

**Dry run** on `[5, 2, 4, 6, 1, 3]`

```text
pass | comparisons and swaps                                  | array after pass
-----+--------------------------------------------------------+------------------
  1  | 5>2 swap, 5>4 swap, 5<6, 6>1 swap, 6>3 swap            | [2, 4, 5, 1, 3, 6]
  2  | 2<4, 4<5, 5>1 swap, 5>3 swap                           | [2, 4, 1, 3, 5, 6]
  3  | 2<4, 4>1 swap, 4>3 swap                                | [2, 1, 3, 4, 5, 6]
  4  | 2>1 swap, 2<3                                          | [1, 2, 3, 4, 5, 6]
  5  | 1<2  (no swaps)                                        | early exit
```

**Complexity**

| Case | Time | When |
| --- | --- | --- |
| Best | O(n) | Already sorted: one pass, no swaps (needs the early exit) |
| Average | O(n^2) | About n^2/4 swaps |
| Worst | O(n^2) | Reverse sorted: n(n-1)/2 comparisons and swaps |
| Space | O(1) | In-place |

Stable: yes (only swaps on strict `>`). Practically the slowest of the three because of the number of swaps; useful mainly to teach.

**Variation:** cocktail shaker sort goes left-to-right then right-to-left, which moves small elements stuck at the end ("turtles") faster.

## 4. Selection Sort

**Intuition:** for each position `i`, find the minimum of the unsorted part `a[i..]` and swap it into position `i`. The prefix `a[0..i]` is sorted and final.

```csharp
public static void SelectionSort(Span<int> a)
{
    for (int i = 0; i < a.Length - 1; i++)
    {
        int min = i;
        for (int j = i + 1; j < a.Length; j++)
            if (a[j] < a[min]) min = j;
        if (min != i) (a[i], a[min]) = (a[min], a[i]);   // at most one swap per pass
    }
}
```

**Dry run** on `[5, 2, 4, 6, 1, 3]`

```text
i | unsorted part      | min (index) | swap        | array after
--+--------------------+-------------+-------------+-------------------
0 | [5, 2, 4, 6, 1, 3] | 1 (4)       | a0 <-> a4   | [1, 2, 4, 6, 5, 3]
1 | [2, 4, 6, 5, 3]    | 2 (1)       | none        | [1, 2, 4, 6, 5, 3]
2 | [4, 6, 5, 3]       | 3 (5)       | a2 <-> a5   | [1, 2, 3, 6, 5, 4]
3 | [6, 5, 4]          | 4 (5)       | a3 <-> a5   | [1, 2, 3, 4, 5, 6]
4 | [5, 6]             | 5 (4)       | none        | [1, 2, 3, 4, 5, 6]
```

**Complexity:** always n(n-1)/2 comparisons, so O(n^2) best, average and worst. At most n - 1 swaps, O(1) space.

**Not stable:** the long-distance swap can jump an element over its equal twin. `[4a, 4b, 1]`: i = 0 swaps `4a` with `1` giving `[1, 4b, 4a]`.

**When useful:** when writes are very expensive (flash memory, EEPROM) because it does the fewest swaps. Its idea (repeatedly pick the min) is the seed of heap sort, which picks the min with a heap in O(log n).

## 5. Insertion Sort

**Intuition:** like sorting cards in your hand. Keep `a[0..i-1]` sorted; take `key = a[i]`, shift larger elements one step right, drop `key` into the gap.

```csharp
public static void InsertionSort(Span<int> a)
{
    for (int i = 1; i < a.Length; i++)
    {
        int key = a[i];
        int j = i - 1;
        while (j >= 0 && a[j] > key)    // strict > keeps it stable
        {
            a[j + 1] = a[j];            // shift right (no swap needed)
            j--;
        }
        a[j + 1] = key;
    }
}
```

**Dry run** on `[5, 2, 4, 6, 1, 3]`

```text
i | key | shifted          | array after
--+-----+------------------+-------------------
1 |  2  | 5                | [2, 5, 4, 6, 1, 3]
2 |  4  | 5                | [2, 4, 5, 6, 1, 3]
3 |  6  | none             | [2, 4, 5, 6, 1, 3]
4 |  1  | 6, 5, 4, 2       | [1, 2, 4, 5, 6, 3]
5 |  3  | 6, 5, 4          | [1, 2, 3, 4, 5, 6]
```

**Complexity**

| Case | Time | Why |
| --- | --- | --- |
| Best | O(n) | Sorted: inner loop never runs |
| Average | O(n^2) | About n^2/4 shifts |
| Worst | O(n^2) | Reverse sorted |
| Nearly sorted | O(n + d) | `d` = number of inversions; each shift fixes one inversion |
| Each element at most k away | O(n * k) | Inner loop runs at most k times |
| Space | O(1) | In-place |

Stable: yes. Adaptive: yes. Online: yes.

**Why .NET uses it inside introsort:** for partitions of 16 or fewer elements, `Array.Sort` switches to insertion sort. On tiny arrays it has no recursion, no pivot selection, sequential memory access and very few instructions per step, so it beats quicksort in practice.

**Binary insertion sort:** use binary search (see Binary Search) to find the insert position. Comparisons drop to O(n log n) but shifting is still O(n^2) moves.

## 6. Comparison Table

| Algorithm | Best | Average | Worst | Space | Stable | Adaptive | Swaps/writes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Bubble (early exit) | O(n) | O(n^2) | O(n^2) | O(1) | Yes | Yes | O(n^2) swaps |
| Selection | O(n^2) | O(n^2) | O(n^2) | O(1) | No | No | O(n) swaps |
| Insertion | O(n) | O(n^2) | O(n^2) | O(1) | Yes | Yes | O(n^2) shifts |

**Which one when?**

- Nearly sorted or small (n <= ~16 to 32): insertion sort.
- Writes are very expensive: selection sort.
- Teaching or detecting "already sorted" in one pass: bubble sort with early exit.
- Anything else: the built-in sort.

## 7. Sorting Claims by Amount: Custom Comparisons in C#

There are three ways to tell .NET how to order your type.

| Mechanism | Where it lives | Use when |
| --- | --- | --- |
| `IComparable<T>` | On the type itself (`CompareTo`) | The type has one obvious natural order |
| `IComparer<T>` | Separate class (`Compare(x, y)`) | Several orders, reusable, or you cannot change the type |
| `Comparison<T>` | Delegate `(x, y) => int` | One-off lambda for `Array.Sort` / `List.Sort` |

Return contract for all three: negative if `x < y`, zero if equal, positive if `x > y`. Use `CompareTo` rather than `x - y` (subtraction overflows for large or negative ints).

```csharp
public sealed record Claim(int Id, string Hospital, decimal Amount) : IComparable<Claim>
{
    // Natural order: by amount, then by Id as a tie-breaker
    public int CompareTo(Claim? other)
    {
        if (other is null) return 1;
        int byAmount = Amount.CompareTo(other.Amount);
        return byAmount != 0 ? byAmount : Id.CompareTo(other.Id);
    }
}

public sealed class ClaimByHospitalThenAmountDesc : IComparer<Claim>
{
    public int Compare(Claim? x, Claim? y)
    {
        if (ReferenceEquals(x, y)) return 0;
        if (x is null) return -1;
        if (y is null) return 1;
        int h = string.Compare(x.Hospital, y.Hospital, StringComparison.Ordinal);
        return h != 0 ? h : y.Amount.CompareTo(x.Amount);   // y vs x = descending
    }
}

List<Claim> claims =
[
    new(1001, "City Care", 45000), new(1002, "Apollo", 120000), new(1003, "City Care", 30000),
    new(1004, "Apollo", 85000),    new(1005, "Sunrise", 250000), new(1006, "Sunrise", 60000),
    new(1007, "City Care", 15000),
];

claims.Sort();                                                   // IComparable<Claim>
// 1007 (15000), 1003 (30000), 1001 (45000), 1006 (60000), 1004 (85000), 1002 (120000), 1005 (250000)

claims.Sort(new ClaimByHospitalThenAmountDesc());                // IComparer<Claim>
// Apollo 1002, 1004 | City Care 1001, 1003, 1007 | Sunrise 1005, 1006

claims.Sort((a, b) => b.Amount.CompareTo(a.Amount));             // Comparison<Claim>, largest first

var cmp = Comparer<Claim>.Create((a, b) => a.Amount.CompareTo(b.Amount));   // lambda -> IComparer<T>
Claim[] arr = [.. claims];
Array.Sort(arr, cmp);

// LINQ: stable, returns a new sequence, multi-key is easy
var report = claims.OrderBy(c => c.Hospital).ThenByDescending(c => c.Amount).ToList();
```

**A generic insertion sort that works with any comparer**

```csharp
public static void InsertionSort<T>(IList<T> list, IComparer<T>? comparer = null)
{
    comparer ??= Comparer<T>.Default;            // uses IComparable<T> if no comparer given
    for (int i = 1; i < list.Count; i++)
    {
        T key = list[i];
        int j = i - 1;
        while (j >= 0 && comparer.Compare(list[j], key) > 0)
        {
            list[j + 1] = list[j];
            j--;
        }
        list[j + 1] = key;
    }
}

InsertionSort(claims, Comparer<Claim>.Create((a, b) => a.Amount.CompareTo(b.Amount)));
```

**Pitfalls**

- `List<T>.Sort` and `Array.Sort` are **unstable**. Add a tie-breaker (like `Id`) or use LINQ `OrderBy` when order of equals matters.
- A comparer must be consistent (transitive, `Compare(x, x) == 0`); otherwise `Array.Sort` may throw an `ArgumentException` about inconsistent comparer results, or silently produce a wrong order.
- Sorting a type that implements neither `IComparable<T>` nor `IComparable` without a comparer fails at run time with `InvalidOperationException` ("Failed to compare two elements").

## 8. Practice Problems

### 1. Sort Colors: 0s, 1s and 2s (Medium)

An array contains only 0, 1 and 2. Sort it in place in one pass without a library sort (the "Dutch national flag" problem).

**Approach:** three pointers. `low` = next slot for 0, `high` = next slot for 2, `mid` scans. A 0 swaps to `low`, a 2 swaps to `high` (do not advance `mid`, the swapped-in value is unchecked), a 1 is skipped.

```csharp
public static void SortColors(int[] a)
{
    int low = 0, mid = 0, high = a.Length - 1;
    while (mid <= high)
    {
        switch (a[mid])
        {
            case 0: (a[low], a[mid]) = (a[mid], a[low]); low++; mid++; break;
            case 1: mid++; break;
            default: (a[mid], a[high]) = (a[high], a[mid]); high--; break;
        }
    }
}
```

```text
[2, 0, 2, 1, 1, 0]   low=0 mid=0 high=5
a[0]=2 swap with a[5] -> [0, 0, 2, 1, 1, 2]  high=4
a[0]=0 swap with low  -> low=1 mid=1
a[1]=0 swap with low  -> low=2 mid=2
a[2]=2 swap with a[4] -> [0, 0, 1, 1, 2, 2]  high=3
a[2]=1 -> mid=3;  a[3]=1 -> mid=4 > high, stop
Result: [0, 0, 1, 1, 2, 2]
```

**Complexity:** O(n) time, O(1) space. Alternative: counting sort (count 0s, 1s, 2s, rewrite), two passes.

### 2. Insertion Sort a Linked List (Medium)

Sort a singly linked list using insertion sort.

**Approach:** build a new sorted list behind a dummy head. For each node, walk the sorted list to find the first node whose next value is larger, and splice the node in. Optimisation: only restart the search from the dummy when the new value is smaller than the last insert point.

```csharp
public sealed class ListNode(int val, ListNode? next = null)
{
    public int Val = val;
    public ListNode? Next = next;
}

public static ListNode? InsertionSortList(ListNode? head)
{
    var dummy = new ListNode(int.MinValue);
    var cur = head;
    while (cur is not null)
    {
        var next = cur.Next;
        var prev = dummy;
        while (prev.Next is not null && prev.Next.Val <= cur.Val)   // <= keeps it stable
            prev = prev.Next;
        cur.Next = prev.Next;
        prev.Next = cur;
        cur = next;
    }
    return dummy.Next;
}
// 4 -> 2 -> 1 -> 3   becomes   1 -> 2 -> 3 -> 4
```

**Complexity:** O(n^2) time worst case, O(1) extra space. No shifting is needed (relinking is O(1)), but finding the position is linear. For O(n log n) use merge sort on the list (Sorting Algorithms II: Efficient Sorts).

### 3. Can One Swap Sort the Array? (Easy)

Return true if the array is sorted already or can be sorted by swapping exactly one pair of elements.

**Approach (O(n)):** find the first index `i` where `a[i] > a[i+1]` (from the left) and the last index `j` where `a[j-1] > a[j]` (from the right). Swap `a[i]` and `a[j]` and check if the result is sorted.

```csharp
public static bool CanSortWithOneSwap(int[] input)
{
    var a = (int[])input.Clone();
    int i = 0;
    while (i < a.Length - 1 && a[i] <= a[i + 1]) i++;
    if (i == a.Length - 1) return true;                  // already sorted

    int j = a.Length - 1;
    while (j > 0 && a[j - 1] <= a[j]) j--;

    (a[i], a[j]) = (a[j], a[i]);
    for (int k = 0; k < a.Length - 1; k++)
        if (a[k] > a[k + 1]) return false;
    return true;
}

CanSortWithOneSwap([1, 5, 3, 4, 2]);   // true   (swap 5 and 2)
CanSortWithOneSwap([3, 1, 2]);         // false
CanSortWithOneSwap([1, 2, 3]);         // true
```

**Complexity:** O(n) time, O(n) for the copy (O(1) if mutating is allowed). Simple alternative: compare with a sorted copy and count mismatches (0 or 2), O(n log n).

### 4. Sort an Almost-Sorted (k-Sorted) Array (Medium)

Each element is at most `k` positions away from its sorted position. Sort it efficiently.

**Approach 1:** insertion sort; each element shifts at most `k` times, so O(n * k). Great for small `k`.

**Approach 2:** a min-heap of size `k + 1` (see Heaps & Priority Queues). The smallest of the first `k + 1` elements must belong at index 0; pop it, push the next element, repeat. O(n log k).

```csharp
public static void SortKSorted(int[] a, int k)
{
    var heap = new PriorityQueue<int, int>();          // .NET 6+
    int write = 0;
    for (int read = 0; read < a.Length; read++)
    {
        heap.Enqueue(a[read], a[read]);
        if (heap.Count > k) a[write++] = heap.Dequeue();
    }
    while (heap.Count > 0) a[write++] = heap.Dequeue();
}

int[] data = [6, 5, 3, 2, 8, 10, 9];
SortKSorted(data, 3);   // [2, 3, 5, 6, 8, 9, 10]
```

Writing behind the read pointer is safe because `write <= read - k` whenever we write during the loop.

**Complexity:** O(n log k) time, O(k) space.

### 5. Count Inversions, Brute Force (Medium)

An inversion is a pair `(i, j)` with `i < j` and `a[i] > a[j]`. It measures how unsorted the array is (and equals the number of swaps bubble sort makes).

**Approach:** check every pair.

```csharp
public static long CountInversionsBrute(int[] a)
{
    long count = 0;
    for (int i = 0; i < a.Length; i++)
        for (int j = i + 1; j < a.Length; j++)
            if (a[i] > a[j]) count++;
    return count;
}

CountInversionsBrute([2, 4, 1, 3, 5]);   // 3   (2,1) (4,1) (4,3)
CountInversionsBrute([5, 2, 4, 6, 1, 3]); // 9   (= bubble sort swaps in section 3: 4 + 2 + 2 + 1)
```

**Complexity:** O(n^2) time, O(1) space. The O(n log n) solution counts cross pairs during merge sort's merge step; see Sorting Algorithms II: Efficient Sorts.

### 6. Relative Sort Array (Easy)

Sort `arr1` so that elements appearing in `arr2` come first in `arr2`'s order (all copies of each), followed by the remaining elements in ascending order. All `arr2` values are distinct and appear in `arr1`.

**Approach A (counting, values small):** count occurrences, emit in `arr2` order, then emit the leftovers ascending.

**Approach B (comparer):** map each `arr2` value to its rank; elements not in the map get rank `int.MaxValue` and are ordered by value.

```csharp
public static int[] RelativeSortArray(int[] arr1, int[] arr2)
{
    var rank = new Dictionary<int, int>();
    for (int i = 0; i < arr2.Length; i++) rank[arr2[i]] = i;

    var result = (int[])arr1.Clone();
    Array.Sort(result, (x, y) =>
    {
        int rx = rank.GetValueOrDefault(x, int.MaxValue);
        int ry = rank.GetValueOrDefault(y, int.MaxValue);
        return rx != ry ? rx.CompareTo(ry) : x.CompareTo(y);
    });
    return result;
}

RelativeSortArray([2, 3, 1, 3, 2, 4, 6, 7, 9, 2, 19], [2, 1, 4, 3, 9, 6]);
// [2, 2, 2, 1, 4, 3, 3, 9, 6, 7, 19]
```

**Complexity:** comparer version O(n log n + m) time, O(m) space. Counting version O(n + m + range).

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- All three simple sorts are O(n^2) average and O(1) extra space.
- Bubble and insertion are stable; selection is not (long-distance swaps).
- Bubble sort needs the `swapped` flag to get O(n) on sorted input.
- Selection sort does at most n - 1 swaps: best when writes are expensive, otherwise rarely used.
- Insertion sort is adaptive (O(n + inversions)), online, and used by .NET introsort for partitions of 16 or fewer elements.
- Number of bubble-sort swaps (or insertion-sort shifts) = number of inversions.
- Comparison sorts cannot beat Omega(n log n) comparisons in the worst case.
- In C#: `IComparable<T>` for the natural order, `IComparer<T>` for alternative orders, `Comparison<T>` lambdas for one-offs, `Comparer<T>.Create` to wrap a lambda.
- `Array.Sort` / `List<T>.Sort` are unstable; `OrderBy` / `ThenBy` are stable.
- Never compare with `x - y`; use `CompareTo`.

**Cheat sheet**

```csharp
// Bubble with early exit
for (int p = 0; p < n - 1; p++) { bool s = false;
    for (int j = 0; j < n - 1 - p; j++) if (a[j] > a[j + 1]) { (a[j], a[j + 1]) = (a[j + 1], a[j]); s = true; }
    if (!s) break; }

// Selection
for (int i = 0; i < n - 1; i++) { int m = i;
    for (int j = i + 1; j < n; j++) if (a[j] < a[m]) m = j;
    (a[i], a[m]) = (a[m], a[i]); }

// Insertion
for (int i = 1; i < n; i++) { int key = a[i], j = i - 1;
    while (j >= 0 && a[j] > key) { a[j + 1] = a[j]; j--; }
    a[j + 1] = key; }

// Custom ordering
list.Sort((x, y) => x.Amount.CompareTo(y.Amount));               // Comparison<T>
Array.Sort(arr, Comparer<Claim>.Create((x, y) => y.Amount.CompareTo(x.Amount)));
var sorted = list.OrderBy(c => c.Hospital).ThenByDescending(c => c.Amount);   // stable
```

**Checklist**

- [ ] Define stable, in-place, adaptive and online with an example each
- [ ] Write bubble sort with early exit and state its best case
- [ ] Write selection sort and show why it is unstable
- [ ] Write insertion sort and explain why it is fast on nearly-sorted data
- [ ] Dry run all three on `[5, 2, 4, 6, 1, 3]`
- [ ] Sort a list of records with `IComparable<T>`, `IComparer<T>` and a lambda
- [ ] Explain why .NET uses insertion sort inside introsort
- [ ] Solve the Dutch national flag problem in one pass

**Interview questions (short answers)**

1. **What is a stable sort?** One that keeps equal elements in their original relative order.
2. **Which simple sorts are stable?** Bubble and insertion; selection is not.
3. **Best case of bubble sort?** O(n) with the early-exit flag on sorted input; O(n^2) without it.
4. **Why is selection sort always O(n^2)?** It scans the whole unsorted part to find the minimum regardless of input order.
5. **When is selection sort a good choice?** When writes are expensive; it makes at most n - 1 swaps.
6. **Why is insertion sort good for nearly-sorted data?** Its work is O(n + number of inversions); few inversions means near-linear time.
7. **Where does .NET use insertion sort?** Inside `Array.Sort`'s introsort for partitions of 16 or fewer elements.
8. **What is an inversion?** A pair `i < j` with `a[i] > a[j]`; bubble sort swaps exactly that many times.
9. **What is the lower bound for comparison sorting?** Omega(n log n) comparisons in the worst case (decision-tree argument: log2(n!) leaves).
10. **`IComparable<T>` vs `IComparer<T>`?** The first defines a type's natural order inside the type; the second is an external, swappable ordering.
11. **Why not return `x - y` in a comparer?** It overflows for large or opposite-sign values and gives wrong signs.
12. **Is `List<T>.Sort` stable?** No. Use `OrderBy` or add a tie-breaker key.
13. **What is an online algorithm?** One that processes input as it arrives; insertion sort can keep a growing list sorted.
14. **How do you sort descending with a comparer?** Swap the operands: `(x, y) => y.CompareTo(x)`, or `OrderByDescending`.
