# .NET Collections Under the Hood

How the built-in .NET collections are implemented internally and what that means for their performance: `List<T>`, `Dictionary<TKey,TValue>`, `HashSet<T>`, the sorted collections, `LinkedList<T>`, `Queue<T>`, `Stack<T>`, `PriorityQueue<TElement,TPriority>`, immutable, frozen and concurrent collections, plus a Big-O comparison and a decision table for choosing the right one.

## 1. `List<T>`: a Dynamic Array

**Internals:** a `T[] _items` backing array, an `int _size` (the `Count`) and a `_version` counter (used to detect modification during `foreach`).

```text
List<int> with Count = 5, Capacity = 8
_items: [45000 | 120000 | 30000 | 85000 | 250000 |   0   |   0   |   0   ]
         0       1        2       3       4        unused slots
_size = 5
```

**Growth:** `new List<T>()` starts with capacity 0 (shared empty array). The first `Add` allocates 4; whenever the array is full, capacity **doubles** (4, 8, 16, 32 ...) and existing items are copied. That makes `Add` amortised O(1) (see Big-O & Complexity Analysis).

```csharp
var list = new List<int>();
Console.WriteLine(list.Capacity);    // 0
list.Add(1);
Console.WriteLine(list.Capacity);    // 4
for (int i = 0; i < 4; i++) list.Add(i);
Console.WriteLine(list.Capacity);    // 8

var sized = new List<int>(10_000);   // pre-size: no resizes
sized.EnsureCapacity(20_000);        // .NET 6+: grow once ahead of a bulk add
sized.TrimExcess();                  // shrink capacity to Count (if < 90% full)
```

**Key costs**

- `list[i]`, `Count`, `Add` (amortised), `RemoveAt(Count - 1)`: O(1).
- `Insert(i, x)`, `RemoveAt(i)`: O(n - i) because of `Array.Copy` shifting.
- `Contains`, `IndexOf`, `Remove(x)`: O(n) linear scan using `EqualityComparer<T>.Default`.
- `Sort`: O(n log n) introsort (unstable). `BinarySearch`: O(log n) on a sorted list.
- `AddRange(ICollection<T>)`: one resize + one copy.
- Modifying the list during `foreach` throws `InvalidOperationException` (the version check).
- `CollectionsMarshal.AsSpan(list)` exposes the backing array as a `Span<T>` (no bounds/version overhead; don't add or remove while using it).

**Remove-many trick:** removing items one by one in a loop is O(n²); use `RemoveAll(predicate)` (one O(n) compaction pass).

## 2. `Dictionary<TKey,TValue>`: Hash Table with Chaining in Arrays

**Internals:** two arrays instead of node objects.

- `int[] _buckets`: for each bucket, the (1-based) index of the first entry in its chain; 0 means empty.
- `Entry[] _entries`: each `Entry` is a struct `{ uint hashCode; int next; TKey key; TValue value; }`. `next` is the index of the next entry in the same chain (-1 ends it).
- `_freeList` / `_freeCount`: removed slots are linked into a free list and reused by the next add.

```text
Add 1001, 1008, 1003 with 7 buckets (bucket = hash % 7)
1001 % 7 = 0, 1008 % 7 = 0, 1003 % 7 = 2

_buckets:  [ 2 | 0 | 3 | 0 | 0 | 0 | 0 ]      (1-based entry index; 0 = empty)
             b0       b2

_entries:
index  key   value   next
0      1001  45000   -1
1      1008  15000   0     <- newest entry becomes the head of chain b0, points to entry 0
2      1003  30000   -1

Lookup 1001: hash -> bucket 0 -> entry 1 (1008, no) -> next 0 (1001, yes)
```

```mermaid
graph LR
    B0[bucket 0] --> E1[entry 1: 1008]
    E1 --> E0[entry 0: 1001]
    B2[bucket 2] --> E2[entry 2: 1003]
```

**Lookup steps:** compute `comparer.GetHashCode(key)`, map to a bucket (`hash % buckets.Length`, using a fast-modulo multiply on 64-bit), walk the chain comparing stored hash codes first and then calling `Equals`.

**Resizing:** when `count == entries.Length`, the size grows to the **next prime ≥ 2 × count** (`HashHelpers.ExpandPrime`), and every entry is re-bucketed: O(n) once, amortised O(1) per add. Prime sizes spread keys better when hash codes have patterns. Pre-size with `new Dictionary<K,V>(capacity)` or `EnsureCapacity`.

**Other details**

- Load factor is effectively 1 (as many buckets as entry slots); chains stay short with a good hash.
- Enumeration order is **insertion order only if you never remove**; it is not guaranteed. Use `OrderedDictionary<TKey,TValue>` (generic, .NET 9+) or a sorted dictionary if you need order.
- String keys: the default comparer starts with a fast non-randomised hash and switches to randomised hashing if a chain gets too long, which protects against hash-flooding attacks.
- Keys must not change their hash while in the dictionary. Mutable keys are a classic bug.
- Custom keys need consistent `Equals` and `GetHashCode` (records and tuples generate them for you).

```csharp
var claims = new Dictionary<int, int>(capacity: 7)
{
    [1001] = 45000, [1002] = 120000, [1003] = 30000
};

// One lookup instead of two (ContainsKey + indexer)
if (claims.TryGetValue(1002, out int amount)) Console.WriteLine(amount);

// Add if missing without double hashing
claims.TryAdd(1004, 85000);

// Update in place with a ref (no second lookup), .NET 6+
ref int slot = ref CollectionsMarshal.GetValueRefOrAddDefault(claims, 1005, out bool existed);
slot += 250000;

// Case-insensitive string keys
var byHospital = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
```

| Operation | Average | Worst |
| --- | --- | --- |
| `Add`, `TryAdd`, `[key] = v` | O(1) amortised | O(n) (resize or all collide) |
| `TryGetValue`, `ContainsKey`, `[key]` | O(1) | O(n) |
| `Remove` | O(1) | O(n) |
| `ContainsValue` | O(n) | O(n) |
| Enumerate | O(n) | O(n) |

The Hash Tables page builds a hash table from scratch and compares chaining with open addressing.

## 3. `HashSet<T>`

Same design as `Dictionary` (buckets + entries arrays, chaining via `next`, prime resizing) but entries hold only the value.

```csharp
var ids = new HashSet<int> { 1001, 1002, 1003 };
bool added = ids.Add(1002);           // false: already present (use this instead of Contains + Add)
ids.Remove(1001);

var a = new HashSet<int> { 1, 2, 3 };
var b = new HashSet<int> { 2, 3, 4 };
a.IntersectWith(b);                   // a = {2, 3}       O(n)
a.UnionWith(b);                       // a = {2, 3, 4}
a.ExceptWith([4]);                    // a = {2, 3}
bool sub = a.IsSubsetOf(b);           // true
```

Set operations are O(n) or O(n + m). Lookups are O(1) average. No ordering and no index access.

## 4. Sorted Collections: `SortedDictionary` vs `SortedList` vs `SortedSet`

| | `SortedDictionary<K,V>` | `SortedList<K,V>` | `SortedSet<T>` |
| --- | --- | --- | --- |
| Internals | Red-black tree (wraps a `SortedSet` of key/value pairs) | Two parallel sorted arrays: `keys[]`, `values[]` | Red-black tree |
| Lookup | O(log n) | O(log n) binary search | O(log n) |
| Insert / remove | O(log n) | O(n) (shift arrays); O(1) amortised if appended in sorted order | O(log n) |
| Index access (`Keys[i]`) | No (O(n) via LINQ) | O(1) | No |
| Memory | Node per item (object overhead) | Compact arrays | Node per item |
| Min / max | O(log n) via `First()` on enumerator | O(1): `Keys[0]`, `Keys[^1]` | `Min`, `Max` O(log n) |
| Range queries | Not built in | Binary search over `Keys` | `GetViewBetween(lo, hi)` |
| Best for | Many inserts/removes in random order | Mostly-static or pre-sorted data, low memory | Ordered unique items, range views |

```csharp
var sd = new SortedDictionary<int, int> { [85000] = 1004, [15000] = 1007, [45000] = 1001 };
foreach (var (amount, id) in sd) Console.WriteLine($"{amount}: {id}");   // ascending by amount

var sl = new SortedList<int, string>();
sl.Add(3, "c"); sl.Add(1, "a"); sl.Add(2, "b");
string first = sl.Values[0];          // "a": index access
int idx = sl.IndexOfKey(2);           // 1

var amounts = new SortedSet<int> { 45000, 120000, 30000, 85000, 250000, 60000, 15000 };
var mid = amounts.GetViewBetween(40000, 100000);   // {45000, 60000, 85000}
int smallest = amounts.Min, largest = amounts.Max;
```

A **red-black tree** is a self-balancing BST that keeps height ≤ 2 log₂(n + 1), so every operation is O(log n). See Balanced Trees.

**Note:** `SortedSet<T>` and `SortedDictionary` use the comparer for equality: two items comparing as 0 are duplicates. Add a tie-breaker (e.g. `(amount, id)`) when sorting by non-unique values.

## 5. `LinkedList<T>`: Doubly Linked and Circular

Each `LinkedListNode<T>` has `Value`, `Next`, `Previous` and a reference to its owning list. Internally the list keeps only `head`; the nodes form a **circular** ring (`head.prev` is the tail), but the public `Next`/`Previous` properties return `null` at the ends.

```mermaid
graph LR
    H[head 1001] --> N2[1002]
    N2 --> N3[1003]
    N3 -. "tail.next = head" .-> H
```

```csharp
var ll = new LinkedList<int>([1001, 1002, 1003]);
LinkedListNode<int> node = ll.Find(1002)!;      // O(n)
ll.AddAfter(node, 1004);                        // O(1) given the node
ll.AddFirst(1000);                              // O(1)
ll.Remove(node);                                // O(1) given the node
ll.RemoveLast();                                // O(1)
int last = ll.Last!.Value;                      // O(1), tail via head.prev
```

| Operation | Cost |
| --- | --- |
| `AddFirst`, `AddLast`, `RemoveFirst`, `RemoveLast` | O(1) |
| `AddBefore/AddAfter(node)`, `Remove(node)` | O(1) |
| `Find(value)`, `Contains`, `Remove(value)` | O(n) |
| Index access | Not supported (O(n) via LINQ) |

**When useful:** O(1) removal when you already hold the node, e.g. an LRU cache (`Dictionary<key, LinkedListNode<...>>` + `LinkedList`). Otherwise `List<T>` usually wins thanks to cache locality and less memory (each node is a separate heap object, ~48 bytes overhead). See Linked Lists.

## 6. `Queue<T>` and `Stack<T>`

**`Stack<T>`:** a `T[]` plus `_size`. `Push` writes at `_size` and grows by doubling; `Pop` reads `_size - 1`. LIFO.

**`Queue<T>`:** a **circular buffer**: `T[] _array`, `_head`, `_tail`, `_size`. Enqueue writes at `_tail`, dequeue reads at `_head`; both indices wrap around to 0. When full, it allocates a doubled array and copies the items in order (head first). FIFO.

```text
Queue capacity 4 after: Enqueue 1,2,3,4; Dequeue, Dequeue; Enqueue 5,6

index:   0   1   2   3
array: [ 5 | 6 | 3 | 4 ]
              ^tail=2 (next write)
          head=2 -> Dequeue order: 3, 4, 5, 6
```

```csharp
var stack = new Stack<int>();
stack.Push(1); stack.Push(2);
int top = stack.Peek();                     // 2
if (stack.TryPop(out int popped)) { }       // safe pop

var queue = new Queue<int>();
queue.Enqueue(1001); queue.Enqueue(1002);
int front = queue.Dequeue();                // 1001
bool ok = queue.TryPeek(out int next);      // 1002
```

All core operations are O(1) (push/enqueue amortised). `Contains` is O(n). For a double-ended queue there is no built-in `Deque<T>`; use `LinkedList<T>` or write a circular buffer (see Queues & Deques).

## 7. `PriorityQueue<TElement,TPriority>` (.NET 6+)

**Internals:** an array-backed **quaternary (4-ary) min-heap** of `(TElement, TPriority)` tuples. Each node has up to 4 children: children of index i are at `4i + 1 ... 4i + 4`, parent at `(i - 1) / 4`. A 4-ary heap is shallower than a binary heap (log₄ n levels), which means fewer swaps on enqueue and better cache use.

```csharp
var pq = new PriorityQueue<int, int>();            // element = claim id, priority = amount
pq.Enqueue(1001, 45000);
pq.Enqueue(1005, 250000);
pq.Enqueue(1007, 15000);

int smallestId = pq.Dequeue();                     // 1007 (lowest priority value first)
pq.TryPeek(out int id, out int amt);               // 1001, 45000

// Max-heap: reverse the comparer
var maxPq = new PriorityQueue<int, int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));

// Build from a sequence in O(n) (heapify)
var built = new PriorityQueue<int, int>([(1001, 45000), (1002, 120000), (1003, 30000)]);

// Push then pop in one step: cheaper than Enqueue + Dequeue
int popped = pq.EnqueueDequeue(1008, 5000);        // returns 1008 immediately (it is the min)
```

| Operation | Cost |
| --- | --- |
| `Enqueue` | O(log n) |
| `Dequeue`, `EnqueueDequeue`, `DequeueEnqueue` | O(log n) |
| `Peek`, `TryPeek`, `Count` | O(1) |
| Constructor from items / `EnqueueRange` on empty queue | O(n) heapify |
| `Remove(element, ...)` (.NET 9+) | O(n) |
| `UnorderedItems` enumeration | O(n), heap order not sorted |

**Limitations to know**

- **No decrease-key / update-priority.** For Dijkstra, enqueue a duplicate with the new priority and skip stale entries when dequeued ("lazy deletion"). See Shortest Paths.
- **Not stable:** equal priorities come out in no particular order. Use a tuple priority `(amount, sequence)` for FIFO among ties.
- **Enumeration is unordered.** To get sorted output you must dequeue repeatedly.
- Min-heap by default; supply a reversed comparer for max-heap behaviour.

Heaps & Priority Queues builds one from scratch.

## 8. Immutable, Frozen and Concurrent Collections

### Immutable collections (`System.Collections.Immutable`)

Every "modification" returns a new collection that **shares structure** with the old one. Safe to share between threads with no locking; good for snapshots and functional-style code.

| Type | Internals | Lookup | Add |
| --- | --- | --- | --- |
| `ImmutableArray<T>` | Wraps a plain array | O(1) index | O(n) (copies) |
| `ImmutableList<T>` | AVL tree | O(log n) index | O(log n) |
| `ImmutableDictionary<K,V>` | AVL tree of hash buckets | O(log n) | O(log n) |
| `ImmutableHashSet<T>` | AVL tree of hash buckets | O(log n) | O(log n) |
| `ImmutableSortedDictionary` / `SortedSet` | AVL tree | O(log n) | O(log n) |

Use builders (`ImmutableList.CreateBuilder<T>()`) for bulk construction. Prefer `ImmutableArray<T>` for read-mostly data, as it is as fast as an array to read.

### Frozen collections (.NET 8+)

`FrozenDictionary<TKey,TValue>` and `FrozenSet<T>` (in `System.Collections.Frozen`) are **built once, read many times**. Creation is slower because it analyses the keys and picks an optimised layout (for example, for strings it may hash only a distinguishing substring or bucket by length). Reads are faster than `Dictionary`.

```csharp
using System.Collections.Frozen;

FrozenDictionary<int, string> hospitals = new Dictionary<int, string>
{
    [1] = "City General", [2] = "St. Mary", [3] = "Riverside"
}.ToFrozenDictionary();

FrozenSet<string> blockedCodes = new[] { "X01", "X02", "Z99" }.ToFrozenSet(StringComparer.Ordinal);
bool blocked = blockedCodes.Contains("X02");
```

Use for configuration, lookup tables and reference data loaded at startup. No add/remove at all.

### Concurrent collections (`System.Collections.Concurrent`), briefly

| Type | Internals | Use |
| --- | --- | --- |
| `ConcurrentDictionary<K,V>` | Hash table with striped locks; lock-free reads | Shared caches; `GetOrAdd`, `AddOrUpdate` |
| `ConcurrentQueue<T>` | Lock-free linked segments of arrays | Producer/consumer FIFO |
| `ConcurrentStack<T>` | Lock-free linked list | LIFO across threads |
| `ConcurrentBag<T>` | Thread-local lists with work stealing | Order doesn't matter, same thread adds and takes |
| `BlockingCollection<T>` | Wraps the above with blocking/bounding | Classic producer/consumer |
| `Channel<T>` (System.Threading.Channels) | Async queue | Modern async producer/consumer |

Note `GetOrAdd(key, factory)` may run the factory more than once under contention; wrap the value in `Lazy<T>` if that matters. Single-threaded DSA code should never use concurrent collections: they are slower.

## 9. Big-O Comparison Table

Average case; n = number of items.

| Collection | Access by index | Search / lookup | Insert | Delete | Min/Max | Ordered? | Memory |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `T[]` | O(1) | O(n), O(log n) sorted | n/a (fixed) | n/a | O(n) | By index | Lowest |
| `List<T>` | O(1) | O(n) | O(1)* end, O(n) middle | O(1) end, O(n) middle | O(n) | By index | Low |
| `LinkedList<T>` | O(n) | O(n) | O(1) at node/ends | O(1) at node/ends | O(n) | Insertion | High (nodes) |
| `Stack<T>` | n/a | O(n) | O(1)* push | O(1) pop | n/a | LIFO | Low |
| `Queue<T>` | n/a | O(n) | O(1)* enqueue | O(1) dequeue | n/a | FIFO | Low |
| `Dictionary<K,V>` | n/a | O(1) | O(1)* | O(1) | O(n) | No | Medium |
| `HashSet<T>` | n/a | O(1) | O(1)* | O(1) | O(n) | No | Medium |
| `SortedDictionary<K,V>` | n/a | O(log n) | O(log n) | O(log n) | O(log n) | Sorted keys | High (nodes) |
| `SortedList<K,V>` | O(1) | O(log n) | O(n) | O(n) | O(1) | Sorted keys | Low |
| `SortedSet<T>` | n/a | O(log n) | O(log n) | O(log n) | O(log n) | Sorted | High (nodes) |
| `PriorityQueue<E,P>` | n/a | O(n) | O(log n) | O(log n) min | O(1) min | Heap | Low |
| `FrozenDictionary<K,V>` | n/a | O(1), fastest | n/a | n/a | O(n) | No | Medium |
| `ImmutableList<T>` | O(log n) | O(n) | O(log n) | O(log n) | O(n) | By index | High |

\* amortised; worst case O(n) when the backing array resizes. Hash-based worst case is O(n) with heavy collisions.

## 10. Choosing the Right Collection

| You need... | Use |
| --- | --- |
| Fixed-size data, max speed | `T[]` / `Span<T>` |
| Growable ordered list, index access | `List<T>` |
| Fast "have I seen this?" | `HashSet<T>` |
| Fast key → value lookup | `Dictionary<TKey,TValue>` |
| Keys kept sorted, frequent inserts/removes | `SortedDictionary<TKey,TValue>` |
| Keys sorted, mostly read, index access, low memory | `SortedList<TKey,TValue>` |
| Sorted unique items, range queries, floor/ceiling | `SortedSet<T>` (`GetViewBetween`) |
| Insertion-ordered dictionary | `OrderedDictionary<TKey,TValue>` (.NET 9+) |
| LIFO (undo, DFS, matching brackets) | `Stack<T>` |
| FIFO (BFS, job processing) | `Queue<T>` |
| Always take smallest/largest next (scheduling, Dijkstra, top-K) | `PriorityQueue<TElement,TPriority>` |
| O(1) removal given a node, LRU cache | `LinkedList<T>` + `Dictionary` |
| Lookup table built once at startup | `FrozenDictionary` / `FrozenSet` (.NET 8+) |
| Thread-safe snapshots, no locks | `ImmutableArray<T>`, `ImmutableDictionary` |
| Shared mutable map across threads | `ConcurrentDictionary<TKey,TValue>` |
| Count occurrences | `Dictionary<T,int>` (or `int[26]` for letters) |
| Large set of small non-negative ints / flags | `bool[]` or `BitArray` |

```mermaid
graph TD
    A[Need key lookup?] -->|Yes| B[Need sorted keys?]
    A -->|No| C[Need order of processing?]
    B -->|Yes| D[SortedDictionary or SortedList]
    B -->|No| E[Dictionary or HashSet]
    C -->|LIFO| F[Stack]
    C -->|FIFO| G[Queue]
    C -->|By priority| H[PriorityQueue]
    C -->|By index| I[List or array]
```

## 11. Capacity Tips

- **Pre-size** when you know the count: `new List<T>(n)`, `new Dictionary<K,V>(n)`, `new HashSet<T>(n)`, `new StringBuilder(n)`. Avoids repeated resize-and-copy and reduces garbage.
- `EnsureCapacity(n)` (List, Dictionary, HashSet, Queue, Stack, PriorityQueue in .NET 6+) grows once before a bulk add.
- `TrimExcess()` returns unused capacity after a big removal, if the collection will live long.
- Collection expressions (`[1, 2, 3]`, `[.. a, .. b]`) size the target exactly when the count is known.
- Avoid LINQ `ToList()` in hot loops; reuse a list with `Clear()` (keeps capacity).
- Large arrays (≥ 85,000 bytes) live on the Large Object Heap; repeated resizing of big lists creates LOH garbage. Consider `ArrayPool<T>.Shared.Rent` for temporary buffers.
- For struct keys, implement `IEquatable<T>` (or use a `record struct`) to avoid boxing in `EqualityComparer<T>.Default`.

```csharp
var pool = ArrayPool<int>.Shared;
int[] buffer = pool.Rent(1_000_000);    // may be larger than requested
try { /* use buffer.AsSpan(0, 1_000_000) */ }
finally { pool.Return(buffer); }
```

## 12. Practice Problems

### 1. Pick the collection (Easy)

Choose a collection for each scenario. Answers follow.

| # | Scenario |
| --- | --- |
| a | Check whether each of 1M incoming claim IDs has already been processed |
| b | Process claims strictly in arrival order |
| c | Always process the highest-amount pending claim next while new claims keep arriving |
| d | Show claims grouped by amount bands, need "all claims between 40000 and 100000" quickly as claims are added and removed |
| e | Look up hospital names by code; table loaded once at startup, read millions of times |
| f | Undo stack for a claim-editing form |
| g | Cache of the 1,000 most recently viewed claims, evicting the least recently used |
| h | Count how many claims each hospital submitted |

**Answers**

- a: `HashSet<int>`: O(1) `Contains`/`Add`.
- b: `Queue<Claim>`: FIFO, O(1) enqueue/dequeue.
- c: `PriorityQueue<Claim, decimal>` with a descending comparer (or negate the amount): O(log n) per operation.
- d: `SortedSet<(int Amount, int Id)>` with `GetViewBetween`: O(log n) inserts/removes, range views; the `Id` tie-breaker keeps equal amounts distinct.
- e: `FrozenDictionary<string, string>` (.NET 8+), or `Dictionary` on older versions.
- f: `Stack<EditAction>`: LIFO.
- g: `Dictionary<int, LinkedListNode<Claim>>` + `LinkedList<Claim>`: O(1) get, move-to-front and evict-last.
- h: `Dictionary<string, int>` with `CollectionsMarshal.GetValueRefOrAddDefault` or `TryGetValue` + set.

### 2. Group anagrams (Medium)

Given a list of words, group together words that are rearrangements of each other.

**Approach:** words are anagrams exactly when their sorted letters are equal, so use the sorted string as a dictionary key. For lowercase words, a count-based key (26 counts) avoids sorting.

```text
["eat", "tea", "tan", "ate", "nat", "bat"]
word  key
eat   aet
tea   aet
tan   ant
ate   aet
nat   ant
bat   abt
Groups: [eat, tea, ate], [tan, nat], [bat]
```

```csharp
static List<List<string>> GroupAnagrams(string[] words)
{
    var groups = new Dictionary<string, List<string>>(words.Length);
    foreach (string w in words)
    {
        char[] chars = w.ToCharArray();
        Array.Sort(chars);
        string key = new(chars);

        ref List<string>? bucket = ref CollectionsMarshal.GetValueRefOrAddDefault(groups, key, out _);
        bucket ??= [];
        bucket.Add(w);
    }
    return [.. groups.Values];
}
```

**Complexity:** O(n · k log k) time for n words of length up to k (sorting each), O(n · k) space. With a 26-count key: O(n · k) time.

### 3. Contains duplicate (Easy)

Return `true` if any value appears at least twice.

**Approach:** `HashSet<T>.Add` returns `false` when the value already exists, so one pass is enough.

```text
[1001, 1002, 1003, 1001]
Add 1001 -> true
Add 1002 -> true
Add 1003 -> true
Add 1001 -> false -> duplicate found
```

```csharp
static bool ContainsDuplicate(int[] nums)
{
    var seen = new HashSet<int>(nums.Length);
    foreach (int x in nums)
        if (!seen.Add(x)) return true;
    return false;
}
```

**Complexity:** O(n) time, O(n) space. Alternatives: sort and compare neighbours (O(n log n), O(1) extra space); `nums.Length != nums.Distinct().Count()` (always O(n) with no early exit). Variant: "duplicate within k indices" uses a sliding window `HashSet` (see Sliding Window).

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `List<T>` is a dynamic array: starts at capacity 4 on first add, doubles when full; middle insert/remove is O(n).
- `Dictionary`/`HashSet` use a `buckets` array plus an `entries` array; collisions are chained through the `next` index; they resize to the next prime ≥ 2 × count.
- Hash lookups are O(1) average and O(n) worst; keys must have stable, consistent `Equals`/`GetHashCode`.
- `SortedDictionary` and `SortedSet` are red-black trees (O(log n)); `SortedList` is two sorted arrays (O(n) insert, O(1) index, low memory).
- `LinkedList<T>` is doubly linked and circular internally; O(1) only when you already hold the node.
- `Queue<T>` is a circular buffer; `Stack<T>` is an array; both are O(1) per operation.
- `PriorityQueue<TElement,TPriority>` is a 4-ary min-heap: no decrease-key, not stable, unordered enumeration.
- Frozen collections (.NET 8+) trade slow creation for the fastest reads; immutable collections share structure for safe snapshots.
- Pre-size collections and use `TryGetValue`, `TryAdd` and `HashSet.Add`'s return value to avoid double lookups.

**Cheat sheet**

```csharp
var list = new List<int>(n);                    list.EnsureCapacity(m); list.RemoveAll(x => x < 0);
var dict = new Dictionary<int, int>(n);         dict.TryGetValue(k, out var v); dict.TryAdd(k, v);
ref var c = ref CollectionsMarshal.GetValueRefOrAddDefault(dict, k, out _); c++;   // counter
var set = new HashSet<int>(n);                  if (!set.Add(x)) { /* duplicate */ }
var sset = new SortedSet<int>(items);           var view = sset.GetViewBetween(lo, hi); int mn = sset.Min;
var sd = new SortedDictionary<int, string>();   var sl = new SortedList<int, string>();
var stack = new Stack<int>();                   stack.Push(x); stack.TryPop(out var top);
var queue = new Queue<int>();                   queue.Enqueue(x); queue.TryDequeue(out var front);
var minPq = new PriorityQueue<string, int>();   minPq.Enqueue("a", 5); minPq.TryDequeue(out var e, out var p);
var maxPq = new PriorityQueue<string, int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));
var lru = new LinkedList<int>();                var node = lru.AddFirst(x); lru.Remove(node); lru.AddFirst(node);
var frozen = dict.ToFrozenDictionary();         // .NET 8+
var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
```

**Checklist**

- [ ] Explain how `List<T>` grows and why `Add` is amortised O(1)
- [ ] Draw `Dictionary`'s buckets and entries arrays for three colliding keys
- [ ] Explain why dictionaries resize to primes and what load factor they use
- [ ] Compare `SortedDictionary`, `SortedList` and `SortedSet`
- [ ] Explain the circular buffer in `Queue<T>`
- [ ] Use `PriorityQueue` as a max-heap and handle missing decrease-key
- [ ] Know when to use frozen vs immutable vs concurrent collections
- [ ] Pick the right collection for 8 common scenarios
- [ ] Avoid double lookups with `TryGetValue`, `TryAdd`, `GetValueRefOrAddDefault`

**Interview questions (short answers)**

1. **How does `List<T>` grow?** It doubles its backing array's capacity (starting at 4) and copies items when full.
2. **What is the complexity of `List<T>.Insert(0, x)`?** O(n), because every element shifts right.
3. **How is `Dictionary<TKey,TValue>` implemented?** A `buckets` int array pointing into an `entries` array of structs; collisions form chains through each entry's `next` index.
4. **Why prime-sized buckets?** Primes spread hash codes with regular patterns more evenly across buckets.
5. **What happens if a key's hash code changes after insertion?** The entry sits in the wrong bucket and can no longer be found.
6. **Is `Dictionary` enumeration ordered?** Not guaranteed; it often looks like insertion order until removals happen. Use `OrderedDictionary<TKey,TValue>` (.NET 9+) or a sorted collection.
7. **`SortedList` vs `SortedDictionary`?** `SortedList` uses arrays (less memory, index access, O(n) insert); `SortedDictionary` is a red-black tree (O(log n) insert, more memory).
8. **What data structure backs `SortedSet<T>`?** A red-black tree.
9. **How is `Queue<T>` implemented?** A circular array buffer with head and tail indices that wrap around, doubling when full.
10. **What kind of heap is `PriorityQueue`?** An array-based 4-ary min-heap.
11. **How do you do Dijkstra without decrease-key?** Enqueue the node again with the new distance and skip entries whose distance is stale when dequeued.
12. **Is `PriorityQueue` stable?** No; add a sequence number to the priority for FIFO among ties.
13. **When should you use `FrozenDictionary`?** For lookup data built once and read many times; creation is slower, reads are faster.
14. **Immutable vs frozen collections?** Immutable supports cheap "modified copies" via structural sharing; frozen cannot be modified at all but reads faster.
15. **When is `LinkedList<T>` better than `List<T>`?** When you hold node references and need O(1) insert/remove in the middle, as in an LRU cache.
