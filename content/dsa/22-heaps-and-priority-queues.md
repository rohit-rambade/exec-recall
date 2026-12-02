# Heaps & Priority Queues

A binary heap is a complete binary tree stored in an array that always gives you the smallest (or largest) item in O(1) and removes it in O(log n). This page covers the heap property, sift-up and sift-down, O(n) heap construction, a from-scratch `MinHeap<T>`, heap sort, .NET's `PriorityQueue<TElement,TPriority>`, and the four big heap patterns: top-K, K-way merge, two heaps, and scheduling.

## 1. The Heap Property and Array Representation

- **Shape:** a *complete* binary tree: every level full except the last, which fills from the left. This is why it fits in an array with no gaps.
- **Order (min-heap):** every parent <= its children. So the root is the minimum. (Max-heap: parent >= children.)
- Siblings have **no** order between them; a heap is not sorted and not a BST.

```mermaid
graph TD
    A[1] --> B[3]
    A --> C[2]
    B --> D[5]
    B --> E[9]
    C --> F[7]
```

```text
index:   0  1  2  3  4  5
value: [ 1, 3, 2, 5, 9, 7 ]

parent(i) = (i - 1) / 2
left(i)   = 2i + 1
right(i)  = 2i + 2
last internal node = n/2 - 1    (indexes n/2 .. n-1 are leaves)
```

| Operation | Time | Notes |
| --- | --- | --- |
| Peek min | O(1) | `heap[0]` |
| Insert (push) | O(log n) | Append, sift up |
| Extract min (pop) | O(log n) | Move last to root, sift down |
| Build from n items | O(n) | Sift down from last internal node |
| Search arbitrary value | O(n) | No ordering to exploit |
| Delete / decrease arbitrary | O(n) find + O(log n) fix | O(log n) only with an index map |
| Space | O(n) | One array, no pointers |

## 2. Sift-Up and Sift-Down

**Sift-up** (after appending at the end): while the item is smaller than its parent, swap upwards.

```text
Insert 2 into [1, 3, 7, 5, 9]
append        -> [1, 3, 7, 5, 9, 2]   i = 5, parent 2 holds 7
2 < 7, swap   -> [1, 3, 2, 5, 9, 7]   i = 2, parent 0 holds 1
2 >= 1, stop  -> [1, 3, 2, 5, 9, 7]
```

**Sift-down** (after moving the last item to the root): while the item is bigger than its smaller child, swap with that child.

```text
Pop from [1, 3, 2, 5, 9, 7]   -> returns 1
move last (7) to root       -> [7, 3, 2, 5, 9]
i=0: children 3, 2; smaller 2 at index 2; 7 > 2 swap -> [2, 3, 7, 5, 9]
i=2: children at 5, 6 do not exist, stop
result [2, 3, 7, 5, 9]
```

Both walk one root-to-leaf path: O(log n).

## 3. Build Heap in O(n)

Inserting n items one by one costs O(n log n). **Heapify** instead: treat the array as a tree and sift down every internal node from the last one (`n/2 - 1`) back to the root.

```text
Build min-heap from [9, 5, 7, 1, 3]   (n = 5, start at i = 1)

i=1 (5): children 1, 3 -> swap with 1      [9, 1, 7, 5, 3]
         i=3 is a leaf, stop
i=0 (9): children 1, 7 -> swap with 1      [1, 9, 7, 5, 3]
         i=1 (9): children 5, 3 -> swap 3   [1, 3, 7, 5, 9]
         i=4 is a leaf, stop
heap: [1, 3, 7, 5, 9]
```

**Why O(n):** half the nodes are leaves (0 work), a quarter move at most 1 level, an eighth at most 2, and so on. The sum n/4 * 1 + n/8 * 2 + n/16 * 3 + ... converges to about n. Most nodes are near the bottom where sift-down is cheap.

## 4. A From-Scratch MinHeap&lt;T&gt;

Generic with an `IComparer<T>` so the same class gives a max-heap by passing a reversed comparer.

```csharp
namespace Dsa.Heaps;

public class MinHeap<T>
{
    private T[] _items;
    private readonly IComparer<T> _cmp;

    public int Count { get; private set; }

    public MinHeap(IComparer<T>? comparer = null, int capacity = 16)
    {
        _cmp = comparer ?? Comparer<T>.Default;
        _items = new T[Math.Max(1, capacity)];
    }

    public MinHeap(IEnumerable<T> source, IComparer<T>? comparer = null)
    {
        _cmp = comparer ?? Comparer<T>.Default;
        _items = [.. source];
        Count = _items.Length;
        if (_items.Length == 0) _items = new T[16];
        for (int i = Count / 2 - 1; i >= 0; i--) SiftDown(i);   // O(n) heapify
    }

    public T Peek() => Count > 0 ? _items[0] : throw new InvalidOperationException("Heap is empty.");

    public void Push(T item)
    {
        if (Count == _items.Length) Array.Resize(ref _items, _items.Length * 2);
        _items[Count] = item;
        SiftUp(Count++);
    }

    public T Pop()
    {
        T top = Peek();
        _items[0] = _items[--Count];
        _items[Count] = default!;              // release reference for GC
        if (Count > 0) SiftDown(0);
        return top;
    }

    public bool TryPop(out T item)
    {
        if (Count == 0) { item = default!; return false; }
        item = Pop();
        return true;
    }

    private bool Less(int a, int b) => _cmp.Compare(_items[a], _items[b]) < 0;

    private void SiftUp(int i)
    {
        while (i > 0)
        {
            int parent = (i - 1) / 2;
            if (!Less(i, parent)) break;
            (_items[i], _items[parent]) = (_items[parent], _items[i]);
            i = parent;
        }
    }

    private void SiftDown(int i)
    {
        while (true)
        {
            int left = 2 * i + 1, right = left + 1, smallest = i;
            if (left < Count && Less(left, smallest)) smallest = left;
            if (right < Count && Less(right, smallest)) smallest = right;
            if (smallest == i) return;
            (_items[i], _items[smallest]) = (_items[smallest], _items[i]);
            i = smallest;
        }
    }
}
```

```csharp
var min = new MinHeap<int>([9, 5, 7, 1, 3]);
min.Pop();   // 1
var max = new MinHeap<int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));   // max-heap
```

**Edge cases:** pop on empty (throw or use `TryPop`), duplicates (fine, heaps allow them), comparer consistency (a broken comparer silently breaks the heap).

## 5. Heap Sort

Build a **max-heap** in place, then repeatedly swap the root (max) with the last unsorted element and sift down within the shrinking prefix.

```csharp
public static void HeapSort(Span<int> a)
{
    int n = a.Length;
    for (int i = n / 2 - 1; i >= 0; i--) SiftDownMax(a, i, n);   // build max-heap
    for (int end = n - 1; end > 0; end--)
    {
        (a[0], a[end]) = (a[end], a[0]);                          // max to its final slot
        SiftDownMax(a, 0, end);                                   // heap is a[0..end)
    }
}

private static void SiftDownMax(Span<int> a, int i, int n)
{
    while (true)
    {
        int l = 2 * i + 1, r = l + 1, big = i;
        if (l < n && a[l] > a[big]) big = l;
        if (r < n && a[r] > a[big]) big = r;
        if (big == i) return;
        (a[i], a[big]) = (a[big], a[i]);
        i = big;
    }
}
```

```text
[4, 10, 3, 5, 1]
build max-heap      -> [10, 5, 3, 4, 1]
swap 10, sift (n=4) -> [5, 4, 3, 1 | 10]
swap 5,  sift (n=3) -> [4, 1, 3 | 5, 10]
swap 4,  sift (n=2) -> [3, 1 | 4, 5, 10]
swap 3,  sift (n=1) -> [1 | 3, 4, 5, 10]
```

O(n log n) in all cases, O(1) extra space, **not stable**, and slower than quicksort in practice due to poor cache locality. .NET's `Array.Sort` (introsort) falls back to heap sort when quicksort recursion gets too deep, which is how it guarantees O(n log n) worst case.

## 6. PriorityQueue&lt;TElement,TPriority&gt; in .NET

Added in .NET 6. It is an array-backed **min-heap** (actually 4-ary, for cache efficiency) where each element has a separate priority.

```csharp
var pq = new PriorityQueue<string, int>();
pq.Enqueue("routine check", 3);
pq.Enqueue("emergency", 1);
pq.Enqueue("follow-up", 2);

string next = pq.Peek();                        // "emergency" (lowest priority value first)
string first = pq.Dequeue();                    // "emergency"
bool ok = pq.TryDequeue(out var item, out int priority);   // "follow-up", 2
int count = pq.Count;                           // 1

// Bulk and combined operations
pq.EnqueueRange([("a", 5), ("b", 4)]);
string popped = pq.EnqueueDequeue("x", 0);      // push then pop: returns "x" immediately (0 is smallest)
string swapped = pq.DequeueEnqueue("y", 9);     // pop then push (.NET 7+)
```

**Max-heap:** pass a reversed comparer for the priority type.

```csharp
var maxPq = new PriorityQueue<string, int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));
```

**Composite priorities:** use a tuple; tuples compare element by element.

```csharp
var byAmountThenId = new PriorityQueue<int, (int Amount, int Id)>();
```

**Important differences and gotchas**

| Point | Detail |
| --- | --- |
| Element vs priority | Elements are not compared; only priorities are. The same element can be enqueued twice. |
| Order of equal priorities | Not stable, not FIFO. Add a sequence number to the priority tuple if you need FIFO ties. |
| Enumeration | `UnorderedItems` returns items in heap-array order, not sorted. |
| No decrease-key | You cannot change an element's priority in place. |
| `Remove` | .NET 9+ adds `Remove(element, out removedElement, out priority, comparer)`, but it is O(n). |
| Thread safety | None; lock externally. |

**Lazy deletion** (the standard workaround for no decrease-key, used in Dijkstra): enqueue the element again with its new priority and, when dequeuing, skip entries that are stale.

```csharp
var best = new Dictionary<int, int>();          // node -> best known distance
var pq = new PriorityQueue<int, int>();
// improve: best[v] = d; pq.Enqueue(v, d);
while (pq.TryDequeue(out int node, out int dist))
{
    if (dist > best[node]) continue;            // stale entry: a better one was processed
    // process node
}
```

## 7. Pattern: Top-K

To keep the **K largest**, use a **min-heap of size K**: the root is the smallest of the current top K, so any new item larger than it replaces it. O(n log k) time, O(k) space, and works on streams. (For K smallest, use a max-heap of size K.)

**Top 3 claims by amount:**

```csharp
public record Claim(int Id, int Amount);

Claim[] claims =
[
    new(1001, 45000), new(1002, 120000), new(1003, 30000), new(1004, 85000),
    new(1005, 250000), new(1006, 60000), new(1007, 15000),
];

static List<Claim> TopK(IEnumerable<Claim> source, int k)
{
    var heap = new PriorityQueue<Claim, int>();             // min-heap on amount
    foreach (var c in source)
    {
        if (heap.Count < k) heap.Enqueue(c, c.Amount);
        else if (c.Amount > heap.Peek().Amount) heap.EnqueueDequeue(c, c.Amount);
    }
    var result = new List<Claim>(heap.Count);
    while (heap.TryDequeue(out var c, out _)) result.Add(c);
    result.Reverse();                                        // largest first
    return result;
}
// TopK(claims, 3) -> 1005 250000, 1002 120000, 1004 85000
```

```text
claim  amount  | action                  | heap (min first)
-------+-------+-------------------------+-------------------------
1001    45000  | add                     | 45000
1002   120000  | add                     | 45000, 120000
1003    30000  | add                     | 30000, 45000, 120000
1004    85000  | 85000 > 30000, replace  | 45000, 85000, 120000
1005   250000  | > 45000, replace        | 85000, 120000, 250000
1006    60000  | 60000 < 85000, skip     | 85000, 120000, 250000
1007    15000  | skip                    | 85000, 120000, 250000
```

LINQ alternative for one-off arrays: `claims.OrderByDescending(c => c.Amount).Take(3)` is O(n log n) (it is optimised internally, but the heap is the answer interviewers want). Quickselect gives O(n) average if order inside the top K does not matter.

## 8. Pattern: K-Way Merge

Merge K sorted sequences: put the head of each into a min-heap keyed by value; pop the smallest, output it, and push the next item from the same sequence. Total O(N log K) for N items.

```csharp
static List<int> MergeK(int[][] lists)
{
    var pq = new PriorityQueue<(int List, int Index), int>();
    for (int i = 0; i < lists.Length; i++)
        if (lists[i].Length > 0) pq.Enqueue((i, 0), lists[i][0]);

    List<int> merged = [];
    while (pq.TryDequeue(out var pos, out int value))
    {
        merged.Add(value);
        int next = pos.Index + 1;
        if (next < lists[pos.List].Length) pq.Enqueue((pos.List, next), lists[pos.List][next]);
    }
    return merged;
}
// [[1,4,7],[2,5],[3,6,9]] -> [1,2,3,4,5,6,7,9]
```

Used in external sorting (merging sorted runs from disk), merging log files by timestamp, and "smallest range covering K lists".

## 9. Pattern: Two Heaps (Running Median)

Keep the smaller half in a **max-heap** (`low`) and the larger half in a **min-heap** (`high`), with `low` allowed one extra element. The median is `low`'s top, or the average of both tops.

```text
add 5  -> low [5]        high []       median 5
add 15 -> low [5]        high [15]     median 10
add 1  -> low [5, 1]     high [15]     median 5
add 3  -> low [3, 1]     high [5, 15]  median 4
```

Full code is in Practice Problem 4. Also used for "sliding window median" (with lazy deletion) and "IPO / maximise capital" style problems.

## 10. Pattern: Scheduling

Heaps order work by deadline, start time, or remaining count:

- **Meeting rooms:** sort meetings by start, keep a min-heap of end times; if the earliest end <= the new start, reuse that room. Rooms needed = max heap size.
- **CPU / task cooldown:** max-heap by remaining count plus a queue of tasks waiting to cool down (Practice Problem 5).
- **Event simulation / timers:** min-heap keyed by next fire time.
- **Claims processing:** priority by severity then submission time, using `(int Severity, long Sequence)` priorities to keep FIFO ties.

```csharp
static int MinMeetingRooms(int[][] meetings)
{
    Array.Sort(meetings, (a, b) => a[0].CompareTo(b[0]));
    var ends = new PriorityQueue<int, int>();
    foreach (var m in meetings)
    {
        if (ends.Count > 0 && ends.Peek() <= m[0]) ends.Dequeue();   // room frees up
        ends.Enqueue(m[1], m[1]);
    }
    return ends.Count;
}
// [[0,30],[5,10],[15,20]] -> 2
```

## 11. Practice Problems

### 1. Kth largest element in an array (Medium)

**Problem:** return the element that would be at position k if the array were sorted descending (duplicates count separately).

**Approach:** min-heap of size k; its root is the answer.

```csharp
public int FindKthLargest(int[] nums, int k)
{
    var heap = new PriorityQueue<int, int>(k + 1);
    foreach (int x in nums)
    {
        heap.Enqueue(x, x);
        if (heap.Count > k) heap.Dequeue();      // drop the smallest
    }
    return heap.Peek();
}
// [3,2,1,5,6,4], k=2 -> 5;  [3,2,3,1,2,4,5,5,6], k=4 -> 4
```

**Complexity:** O(n log k) time, O(k) space. Quickselect is O(n) average, O(n^2) worst.

### 2. Top K frequent words (Medium)

**Problem:** return the k most frequent words, ordered by frequency descending, ties broken alphabetically.

**Approach:** count with a dictionary; keep a min-heap of size k where the "worst" word is at the top: lower count is worse, and for equal counts the alphabetically **later** word is worse. Pop all and reverse.

```csharp
public IList<string> TopKFrequent(string[] words, int k)
{
    var counts = new Dictionary<string, int>();
    foreach (var w in words) counts[w] = counts.GetValueOrDefault(w) + 1;

    var worstFirst = Comparer<(int Count, string Word)>.Create((a, b) =>
        a.Count != b.Count ? a.Count.CompareTo(b.Count)        // fewer = worse
                           : string.CompareOrdinal(b.Word, a.Word));   // later word = worse
    var heap = new PriorityQueue<string, (int, string)>(worstFirst);
    foreach (var (word, c) in counts)
    {
        heap.Enqueue(word, (c, word));
        if (heap.Count > k) heap.Dequeue();
    }
    var result = new List<string>(k);
    while (heap.Count > 0) result.Add(heap.Dequeue());
    result.Reverse();
    return result;
}
// ["i","love","leetcode","i","love","coding"], k=2 -> ["i","love"]
```

**Complexity:** O(n log k) time, O(n) space for counts.

### 3. Merge k sorted linked lists (Hard)

**Problem:** merge k sorted singly linked lists into one sorted list.

**Approach:** K-way merge with list nodes as elements and their values as priorities.

```csharp
public class ListNode(int val, ListNode? next = null)
{
    public int Val = val;
    public ListNode? Next = next;
}

public ListNode? MergeKLists(ListNode?[] lists)
{
    var pq = new PriorityQueue<ListNode, int>();
    foreach (var head in lists)
        if (head is not null) pq.Enqueue(head, head.Val);

    var dummy = new ListNode(0);
    var tail = dummy;
    while (pq.TryDequeue(out var node, out _))
    {
        tail.Next = node;
        tail = node;
        if (node.Next is not null) pq.Enqueue(node.Next, node.Next.Val);
    }
    tail.Next = null;
    return dummy.Next;
}
// [1->4->5, 1->3->4, 2->6] -> 1->1->2->3->4->4->5->6
```

**Complexity:** O(N log k) time, O(k) heap space. (Divide and conquer pairwise merging has the same bound.)

### 4. Find median from data stream (Hard)

**Problem:** support `AddNum(x)` and `FindMedian()` over a growing stream of integers.

**Approach:** two heaps. Always push into `low` (max-heap), move `low`'s top to `high` (min-heap), then if `high` is bigger, move its top back. This keeps every element of `low` <= every element of `high` and `low.Count` equal to or one more than `high.Count`.

```csharp
public class MedianFinder
{
    private readonly PriorityQueue<int, int> _low =
        new(Comparer<int>.Create((a, b) => b.CompareTo(a)));   // max-heap
    private readonly PriorityQueue<int, int> _high = new();    // min-heap

    public void AddNum(int num)
    {
        _low.Enqueue(num, num);
        int top = _low.Dequeue();
        _high.Enqueue(top, top);
        if (_high.Count > _low.Count)
        {
            int back = _high.Dequeue();
            _low.Enqueue(back, back);
        }
    }

    public double FindMedian() =>
        _low.Count > _high.Count ? _low.Peek() : (_low.Peek() + (double)_high.Peek()) / 2.0;
}
// add 5, 15, 1, 3 -> medians 5, 10, 5, 4
```

**Complexity:** O(log n) per add, O(1) per median, O(n) space.

### 5. Task scheduler with cooldown (Medium)

**Problem:** tasks are letters; each takes one time unit; the same letter must be at least n units apart (idle slots allowed). Return the minimum total time.

**Approach:** max-heap of remaining counts. Each time unit, run the most frequent available task and put it in a cooldown queue with the time it becomes available again.

```csharp
public int LeastInterval(char[] tasks, int n)
{
    var counts = new int[26];
    foreach (char t in tasks) counts[t - 'A']++;

    var ready = new PriorityQueue<int, int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));
    foreach (int c in counts) if (c > 0) ready.Enqueue(c, c);

    var cooling = new Queue<(int Remaining, int AvailableAt)>();
    int time = 0;
    while (ready.Count > 0 || cooling.Count > 0)
    {
        time++;
        if (ready.TryDequeue(out int rem, out _) && rem > 1)
            cooling.Enqueue((rem - 1, time + n));
        if (cooling.Count > 0 && cooling.Peek().AvailableAt == time)
        {
            var (r, _) = cooling.Dequeue();
            ready.Enqueue(r, r);
        }
    }
    return time;
}
// A A A B B B, n = 2 -> A B idle A B idle A B -> 8
// A A A B B B, n = 0 -> 6
```

**Complexity:** O(T log 26) = O(T) time where T is the answer; O(1) extra space. Formula alternative: `max(tasks.Length, (maxCount - 1) * (n + 1) + numberOfTasksWithMaxCount)`.

### 6. K closest points to origin (Medium)

**Problem:** given points `(x, y)`, return any k points with the smallest Euclidean distance to `(0, 0)`.

**Approach:** max-heap of size k on squared distance (no `Math.Sqrt` needed; use `long` to avoid overflow).

```csharp
public int[][] KClosest(int[][] points, int k)
{
    var heap = new PriorityQueue<int[], long>(Comparer<long>.Create((a, b) => b.CompareTo(a)));
    foreach (var p in points)
    {
        long d = (long)p[0] * p[0] + (long)p[1] * p[1];
        heap.Enqueue(p, d);
        if (heap.Count > k) heap.Dequeue();      // drop the farthest
    }
    var result = new int[heap.Count][];
    for (int i = 0; heap.Count > 0; i++) result[i] = heap.Dequeue();
    return result;
}
// [[1,3],[-2,2]], k=1 -> [[-2,2]]  (distances 10 vs 8)
// [[3,3],[5,-1],[-2,4]], k=2 -> [[-2,4],[3,3]] in some order
```

**Complexity:** O(n log k) time, O(k) space.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A binary heap is a complete tree in an array: parent `(i-1)/2`, children `2i+1`, `2i+2`.
- Min-heap: parent <= children; root is the minimum. Siblings are unordered.
- Push = append + sift up; pop = move last to root + sift down; both O(log n).
- Build heap by sifting down from `n/2 - 1` to 0 in O(n).
- Heap sort: O(n log n) always, in place, not stable.
- `PriorityQueue<TElement,TPriority>` (.NET 6+) is a min-heap on priority; reverse the comparer for max.
- Equal priorities come out in no guaranteed order; add a sequence number for FIFO.
- No decrease-key: re-enqueue and skip stale entries (lazy deletion).
- K largest uses a min-heap of size K; K smallest uses a max-heap of size K.
- Two heaps give O(log n) insert and O(1) median.

**Cheat sheet**

```csharp
// Min-heap and max-heap
var minPq = new PriorityQueue<int, int>();
var maxPq = new PriorityQueue<int, int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));

// Top-K largest
var h = new PriorityQueue<int, int>();
foreach (int x in data) { h.Enqueue(x, x); if (h.Count > k) h.Dequeue(); }

// K-way merge
var pq = new PriorityQueue<(int L, int I), int>();
for (int i = 0; i < lists.Length; i++) if (lists[i].Length > 0) pq.Enqueue((i, 0), lists[i][0]);
while (pq.TryDequeue(out var p, out int v))
{ /* output v */ if (p.I + 1 < lists[p.L].Length) pq.Enqueue((p.L, p.I + 1), lists[p.L][p.I + 1]); }

// Lazy deletion
while (pq.TryDequeue(out var node, out int d)) { if (d > dist[node]) continue; /* ... */ }

// FIFO ties
long seq = 0; var fifo = new PriorityQueue<string, (int Pri, long Seq)>();
fifo.Enqueue("job", (1, seq++));

// Array heap index math
int Parent(int i) => (i - 1) / 2; int Left(int i) => 2 * i + 1; int Right(int i) => 2 * i + 2;
```

**Checklist**

- [ ] Draw a heap and its array; compute parent/child indexes
- [ ] Dry run sift-up and sift-down
- [ ] Explain why build-heap is O(n), not O(n log n)
- [ ] Write `MinHeap<T>` with an `IComparer<T>` from memory
- [ ] Write in-place heap sort
- [ ] Use `PriorityQueue` as a max-heap and with tuple priorities
- [ ] Explain lazy deletion as the substitute for decrease-key
- [ ] Solve top-K with a size-K heap and state O(n log k)
- [ ] Implement running median with two heaps
- [ ] Merge K sorted lists in O(N log K)

**Interview questions (short answers)**

1. **What is a heap?** A complete binary tree where each parent is <= (min-heap) or >= (max-heap) its children, usually stored in an array.
2. **Why can a heap be stored in an array?** It is complete, so there are no gaps; index arithmetic finds parents and children.
3. **Time for insert and extract-min?** O(log n); peek is O(1).
4. **Why is build-heap O(n)?** Most nodes are near the bottom and sift down only a few levels; the total work sums to O(n).
5. **Is a heap sorted?** No; only the parent-child relationship is ordered. Searching is O(n).
6. **Heap vs BST?** Heap: O(1) min, O(n) search, array-based. BST: O(log n) min and search (if balanced), ordered traversal.
7. **What does .NET's `PriorityQueue` use?** A 4-ary min-heap in an array, ordered by a separate priority value.
8. **How do you make a max-heap with `PriorityQueue`?** Pass a comparer that reverses the priority comparison.
9. **Is `PriorityQueue` stable?** No; add a sequence number to the priority for FIFO among equals.
10. **How do you do decrease-key?** Not supported; enqueue a new entry and skip stale ones on dequeue (lazy deletion).
11. **How do you find the top K items of a stream?** Min-heap of size K; replace the root when a larger item arrives. O(n log K).
12. **How do you maintain a running median?** Max-heap for the lower half, min-heap for the upper half, balanced in size.
13. **Is heap sort stable?** No. It is O(n log n) worst case and in place.
14. **What does `EnqueueDequeue` do?** Pushes then pops in one sift, returning the new element immediately if it is the smallest; ideal for size-K heaps.
