# Capstone: Building a Mini Collections Library

Build `MiniCollections`, a small .NET class library containing a growable array, a chained hash map, a binary min-heap, an O(1) LRU cache and a trie, then test it with xUnit and compare it against the built-in collections with BenchmarkDotNet. Each structure ties back to its own page in this section; this page focuses on putting them together as production-shaped code.

## 1. Project Setup

```text
MiniCollections/
  src/MiniCollections/              class library (net10.0)
    DynamicArray.cs
    HashMap.cs
    MinHeap.cs
    LruCache.cs
    Trie.cs
  tests/MiniCollections.Tests/      xUnit
  bench/MiniCollections.Bench/      BenchmarkDotNet console app
```

```text
dotnet new sln -n MiniCollections
dotnet new classlib -n MiniCollections -o src/MiniCollections -f net10.0
dotnet new xunit    -n MiniCollections.Tests -o tests/MiniCollections.Tests -f net10.0
dotnet new console  -n MiniCollections.Bench -o bench/MiniCollections.Bench -f net10.0
dotnet sln add src/MiniCollections tests/MiniCollections.Tests bench/MiniCollections.Bench
dotnet add tests/MiniCollections.Tests reference src/MiniCollections
dotnet add bench/MiniCollections.Bench reference src/MiniCollections
dotnet add bench/MiniCollections.Bench package BenchmarkDotNet
```

Enable nullable reference types and treat warnings as errors in the library `.csproj` (`<Nullable>enable</Nullable>`, `<TreatWarningsAsErrors>true</TreatWarningsAsErrors>`) so API contracts are checked by the compiler.

**Design goals**

| Goal | How |
| --- | --- |
| Feel like BCL collections | Implement `IEnumerable<T>`, `IReadOnlyList<T>` / `IReadOnlyDictionary<,>`, `Count`, `TryGet...` patterns |
| Fail fast | Guard clauses (`ArgumentOutOfRangeException.ThrowIfNegative`), version checks on enumeration |
| Be honest about complexity | Document Big-O on each public member |
| Avoid needless allocations | Struct enumerators, arrays instead of node-per-item where possible |

## 2. `DynamicArray<T>`

A growable array like `List<T>` (see Arrays in Depth and .NET Collections Under the Hood). It stores items in a backing array and doubles capacity when full, giving **amortised O(1)** `Add`.

```mermaid
graph LR
    A[cap 4 full] -->|Add| B[allocate cap 8]
    B --> C[copy 4 items]
    C --> D[write item 5]
```

```csharp
namespace MiniCollections;

using System.Collections;
using System.Runtime.CompilerServices;

/// <summary>Growable array. Add: amortised O(1). Index: O(1). RemoveAt: O(n).</summary>
public sealed class DynamicArray<T> : IReadOnlyList<T>
{
    private const int DefaultCapacity = 4;
    private T[] _items;
    private int _count;
    private int _version;                      // bumped on every mutation

    public DynamicArray() => _items = [];

    public DynamicArray(int capacity)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(capacity);
        _items = capacity == 0 ? [] : new T[capacity];
    }

    public int Count => _count;
    public int Capacity => _items.Length;

    public T this[int index]
    {
        get
        {
            if ((uint)index >= (uint)_count)   // one compare covers negative too
                throw new ArgumentOutOfRangeException(nameof(index));
            return _items[index];
        }
        set
        {
            if ((uint)index >= (uint)_count)
                throw new ArgumentOutOfRangeException(nameof(index));
            _items[index] = value;
            _version++;
        }
    }

    public void Add(T item)
    {
        if (_count == _items.Length) Grow(_count + 1);
        _items[_count++] = item;
        _version++;
    }

    public void Insert(int index, T item)
    {
        if ((uint)index > (uint)_count) throw new ArgumentOutOfRangeException(nameof(index));
        if (_count == _items.Length) Grow(_count + 1);
        Array.Copy(_items, index, _items, index + 1, _count - index);   // shift right
        _items[index] = item;
        _count++;
        _version++;
    }

    public void RemoveAt(int index)
    {
        if ((uint)index >= (uint)_count) throw new ArgumentOutOfRangeException(nameof(index));
        _count--;
        if (index < _count)
            Array.Copy(_items, index + 1, _items, index, _count - index);   // shift left
        if (RuntimeHelpers.IsReferenceOrContainsReferences<T>())
            _items[_count] = default!;         // drop the reference so the GC can collect it
        _version++;
    }

    public int IndexOf(T item) => Array.IndexOf(_items, item, 0, _count);

    public void Clear()
    {
        if (RuntimeHelpers.IsReferenceOrContainsReferences<T>())
            Array.Clear(_items, 0, _count);
        _count = 0;
        _version++;
    }

    public ReadOnlySpan<T> AsSpan() => _items.AsSpan(0, _count);

    private void Grow(int min)
    {
        int newCapacity = _items.Length == 0 ? DefaultCapacity : _items.Length * 2;
        if ((uint)newCapacity > (uint)Array.MaxLength) newCapacity = Array.MaxLength;
        if (newCapacity < min) newCapacity = min;
        var bigger = new T[newCapacity];
        Array.Copy(_items, bigger, _count);
        _items = bigger;
    }

    // Struct enumerator: foreach over DynamicArray<T> allocates nothing
    public Enumerator GetEnumerator() => new(this);
    IEnumerator<T> IEnumerable<T>.GetEnumerator() => GetEnumerator();
    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

    public struct Enumerator : IEnumerator<T>
    {
        private readonly DynamicArray<T> _owner;
        private readonly int _version;
        private int _index;
        private T _current;

        internal Enumerator(DynamicArray<T> owner)
        {
            _owner = owner;
            _version = owner._version;
            _index = 0;
            _current = default!;
        }

        public readonly T Current => _current;
        readonly object? IEnumerator.Current => _current;

        public bool MoveNext()
        {
            if (_version != _owner._version)
                throw new InvalidOperationException("Collection was modified during enumeration.");
            if (_index < _owner._count)
            {
                _current = _owner._items[_index++];
                return true;
            }
            _current = default!;
            return false;
        }

        public void Reset()
        {
            if (_version != _owner._version)
                throw new InvalidOperationException("Collection was modified during enumeration.");
            _index = 0;
            _current = default!;
        }

        public readonly void Dispose() { }
    }
}
```

**Why amortised O(1)?** Starting from capacity 4 and doubling, adding n items copies at most `4 + 8 + ... + n < 2n` elements in total, so the average cost per `Add` is constant.

| Operation | Time | Notes |
| --- | --- | --- |
| Indexer get/set | O(1) | Bounds check with one unsigned compare |
| `Add` | O(1) amortised, O(n) on grow | Doubling strategy |
| `Insert` / `RemoveAt` | O(n) | `Array.Copy` shifts the tail |
| `IndexOf` | O(n) | Uses `EqualityComparer<T>.Default` |
| Enumeration | O(n) | Throws if modified (version check) |

**Difference from `List<T>`:** `List<T>` also implements `IList<T>`, has `Sort`, `BinarySearch`, `AddRange` and `CollectionsMarshal.AsSpan` access, but its core is exactly this.

## 3. `HashMap<TKey, TValue>` with Separate Chaining

A dictionary built on an array of **buckets**, each a singly linked chain of entries (see Hash Tables). `Dictionary<TKey,TValue>` also uses chaining but stores entries in one array with `int` "next" indices instead of node objects, which is more cache friendly.

```mermaid
graph LR
    B0[bucket 0] --> N1[1001: 45000]
    N1 --> N2[1005: 250000]
    B1[bucket 1] --> N3[1002: 120000]
    B2[bucket 2]
    B3[bucket 3] --> N4[1007: 15000]
```

```csharp
namespace MiniCollections;

using System.Collections;
using System.Diagnostics.CodeAnalysis;

/// <summary>Hash map with separate chaining. Average O(1) get/put/remove.</summary>
public sealed class HashMap<TKey, TValue> : IReadOnlyDictionary<TKey, TValue> where TKey : notnull
{
    private sealed class Node(TKey key, TValue value, int hash, Node? next)
    {
        public readonly TKey Key = key;
        public TValue Value = value;
        public readonly int Hash = hash;       // cached so resize never re-hashes keys
        public Node? Next = next;
    }

    private const double MaxLoadFactor = 0.75;
    private Node?[] _buckets;
    private int _count;
    private int _version;
    private readonly IEqualityComparer<TKey> _comparer;

    public HashMap(int capacity = 16, IEqualityComparer<TKey>? comparer = null)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(capacity);
        _buckets = new Node?[(int)System.Numerics.BitOperations.RoundUpToPowerOf2((uint)capacity)];
        _comparer = comparer ?? EqualityComparer<TKey>.Default;
    }

    public int Count => _count;

    public TValue this[TKey key]
    {
        get => TryGetValue(key, out var value) ? value : throw new KeyNotFoundException($"Key '{key}' not found.");
        set => Insert(key, value, overwrite: true);
    }

    public void Add(TKey key, TValue value) => Insert(key, value, overwrite: false);

    public bool TryGetValue(TKey key, [MaybeNullWhen(false)] out TValue value)
    {
        var node = Find(key);
        if (node is null) { value = default; return false; }
        value = node.Value;
        return true;
    }

    public bool ContainsKey(TKey key) => Find(key) is not null;

    public bool Remove(TKey key)
    {
        int hash = Hash(key);
        ref Node? link = ref _buckets[IndexFor(hash, _buckets.Length)];
        while (link is not null)
        {
            if (link.Hash == hash && _comparer.Equals(link.Key, key))
            {
                link = link.Next;              // unlink by rewriting the reference that points here
                _count--;
                _version++;
                return true;
            }
            link = ref link.Next;
        }
        return false;
    }

    private Node? Find(TKey key)
    {
        ArgumentNullException.ThrowIfNull(key);
        int hash = Hash(key);
        for (var n = _buckets[IndexFor(hash, _buckets.Length)]; n is not null; n = n.Next)
            if (n.Hash == hash && _comparer.Equals(n.Key, key))   // cheap int compare first
                return n;
        return null;
    }

    private void Insert(TKey key, TValue value, bool overwrite)
    {
        var existing = Find(key);
        if (existing is not null)
        {
            if (!overwrite) throw new ArgumentException($"An item with key '{key}' already exists.", nameof(key));
            existing.Value = value;
            _version++;
            return;
        }
        if (_count + 1 > _buckets.Length * MaxLoadFactor) Resize();
        int hash = Hash(key);
        int i = IndexFor(hash, _buckets.Length);
        _buckets[i] = new Node(key, value, hash, _buckets[i]);   // push at chain head
        _count++;
        _version++;
    }

    private void Resize()
    {
        var newBuckets = new Node?[_buckets.Length * 2];
        foreach (var head in _buckets)
        {
            var n = head;
            while (n is not null)
            {
                var next = n.Next;
                int i = IndexFor(n.Hash, newBuckets.Length);
                n.Next = newBuckets[i];
                newBuckets[i] = n;
                n = next;
            }
        }
        _buckets = newBuckets;
    }

    private int Hash(TKey key)
    {
        int h = _comparer.GetHashCode(key);
        h ^= h >>> 16;                        // mix high bits into low bits (power-of-two masking)
        return h & 0x7FFFFFFF;
    }

    private static int IndexFor(int hash, int length) => hash & (length - 1);

    public IEnumerable<TKey> Keys => this.Select(kv => kv.Key);
    public IEnumerable<TValue> Values => this.Select(kv => kv.Value);

    public IEnumerator<KeyValuePair<TKey, TValue>> GetEnumerator()
    {
        int version = _version;
        foreach (var head in _buckets)
            for (var n = head; n is not null; n = n.Next)
            {
                if (version != _version)
                    throw new InvalidOperationException("Collection was modified during enumeration.");
                yield return new(n.Key, n.Value);
            }
    }

    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
}
```

**Key decisions**

- **Power-of-two buckets** turn `hash % length` into `hash & (length - 1)`. The `h ^= h >>> 16` mix protects against hashes that differ only in high bits. (`>>>` is the unsigned right shift, C# 11+.)
- **Cached hash** in each node: resizing and failed comparisons avoid calling `GetHashCode`/`Equals` again.
- **`IEqualityComparer<TKey>`** lets callers use `StringComparer.OrdinalIgnoreCase` for hospital names.
- **`ref` locals in `Remove`** avoid a special case for deleting the chain head.

| Operation | Average | Worst (all keys collide) |
| --- | --- | --- |
| Get / ContainsKey | O(1) | O(n) |
| Add / set | O(1) amortised | O(n) |
| Remove | O(1) | O(n) |
| Resize | O(n), rare | O(n) |
| Space | O(n + buckets) | |

## 4. `MinHeap<T>`

A binary heap stored in an array (see Heaps & Priority Queues). Parent of `i` is `(i - 1) / 2`; children are `2i + 1` and `2i + 2`. An `IComparer<T>` defines "smaller", so passing a reversed comparer gives a max-heap.

```mermaid
graph TD
    A[15000] --> B[30000]
    A --> C[45000]
    B --> D[120000]
    B --> E[85000]
    C --> F[250000]
    C --> G[60000]
```

```text
array: [15000, 30000, 45000, 120000, 85000, 250000, 60000]
index:   0      1      2      3       4      5       6
```

```csharp
namespace MiniCollections;

using System.Diagnostics.CodeAnalysis;

/// <summary>Binary min-heap. Push/Pop O(log n), Peek O(1), build from collection O(n).</summary>
public sealed class MinHeap<T>
{
    private T[] _items;
    private int _count;
    private readonly IComparer<T> _comparer;

    public MinHeap(IComparer<T>? comparer = null)
    {
        _items = new T[8];
        _comparer = comparer ?? Comparer<T>.Default;
    }

    public MinHeap(IEnumerable<T> source, IComparer<T>? comparer = null) : this(comparer)
    {
        _items = [.. source];
        _count = _items.Length;
        if (_items.Length == 0) _items = new T[8];
        for (int i = _count / 2 - 1; i >= 0; i--) SiftDown(i);   // Floyd's heapify: O(n)
    }

    public int Count => _count;

    public void Push(T item)
    {
        if (_count == _items.Length) Array.Resize(ref _items, _items.Length * 2);
        _items[_count] = item;
        SiftUp(_count++);
    }

    public T Peek() => _count > 0 ? _items[0] : throw new InvalidOperationException("Heap is empty.");

    public T Pop()
    {
        if (!TryPop(out var item)) throw new InvalidOperationException("Heap is empty.");
        return item;
    }

    public bool TryPop([MaybeNullWhen(false)] out T item)
    {
        if (_count == 0) { item = default; return false; }
        item = _items[0];
        _items[0] = _items[--_count];          // move last to root
        _items[_count] = default!;
        if (_count > 0) SiftDown(0);
        return true;
    }

    private void SiftUp(int i)
    {
        T item = _items[i];
        while (i > 0)
        {
            int parent = (i - 1) >> 1;
            if (_comparer.Compare(item, _items[parent]) >= 0) break;
            _items[i] = _items[parent];        // move parent down (hole technique, fewer writes)
            i = parent;
        }
        _items[i] = item;
    }

    private void SiftDown(int i)
    {
        T item = _items[i];
        int half = _count >> 1;                // nodes below half are leaves
        while (i < half)
        {
            int child = 2 * i + 1;
            int right = child + 1;
            if (right < _count && _comparer.Compare(_items[right], _items[child]) < 0) child = right;
            if (_comparer.Compare(item, _items[child]) <= 0) break;
            _items[i] = _items[child];
            i = child;
        }
        _items[i] = item;
    }
}
```

| Operation | Time | `PriorityQueue<TElement,TPriority>` equivalent |
| --- | --- | --- |
| `Push` | O(log n) | `Enqueue` |
| `Pop` | O(log n) | `Dequeue` |
| `Peek` | O(1) | `Peek` |
| Build from n items | O(n) | constructor with items / `EnqueueRange` |

**Difference from `PriorityQueue`:** the BCL type is a **4-ary** heap (shallower, fewer cache misses), separates element from priority, supports `DequeueEnqueue`, and (in .NET 9+) `Remove`. It is not stable either: equal priorities come out in no guaranteed order.

## 5. `LruCache<TKey, TValue>`

**Least Recently Used** cache with fixed capacity: `Get` and `Put` both O(1), evicting the entry untouched for longest when full. Combines a dictionary (key → node) with a doubly linked list ordered by recency (see Linked Lists). Sentinel head and tail nodes remove null checks.

```mermaid
graph LR
    H[head] --> A[1005 MRU]
    A --> H
    A --> B[1002]
    B --> A
    B --> C[1004 LRU]
    C --> B
    C --> T[tail]
    T --> C
```

```csharp
namespace MiniCollections;

using System.Diagnostics.CodeAnalysis;

/// <summary>LRU cache. TryGet and Put are O(1). Not thread-safe.</summary>
public sealed class LruCache<TKey, TValue> where TKey : notnull
{
    private sealed class Node
    {
        public TKey Key = default!;
        public TValue Value = default!;
        public Node Prev = null!, Next = null!;
    }

    private readonly Dictionary<TKey, Node> _map;
    private readonly Node _head = new(), _tail = new();   // sentinels
    public int Capacity { get; }
    public int Count => _map.Count;

    public event Action<TKey, TValue>? Evicted;

    public LruCache(int capacity, IEqualityComparer<TKey>? comparer = null)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(capacity);
        Capacity = capacity;
        _map = new Dictionary<TKey, Node>(capacity, comparer);
        _head.Next = _tail;
        _tail.Prev = _head;
    }

    public bool TryGet(TKey key, [MaybeNullWhen(false)] out TValue value)
    {
        if (!_map.TryGetValue(key, out var node)) { value = default; return false; }
        MoveToFront(node);                     // a read counts as "use"
        value = node.Value;
        return true;
    }

    public void Put(TKey key, TValue value)
    {
        if (_map.TryGetValue(key, out var node))
        {
            node.Value = value;
            MoveToFront(node);
            return;
        }
        if (_map.Count == Capacity)
        {
            var lru = _tail.Prev;              // least recently used
            Unlink(lru);
            _map.Remove(lru.Key);
            Evicted?.Invoke(lru.Key, lru.Value);
        }
        node = new Node { Key = key, Value = value };
        _map[key] = node;
        AddAfterHead(node);
    }

    public bool Remove(TKey key)
    {
        if (!_map.Remove(key, out var node)) return false;
        Unlink(node);
        return true;
    }

    /// <summary>Keys from most to least recently used.</summary>
    public IEnumerable<TKey> KeysByRecency()
    {
        for (var n = _head.Next; n != _tail; n = n.Next) yield return n.Key;
    }

    private void MoveToFront(Node node) { Unlink(node); AddAfterHead(node); }

    private static void Unlink(Node node)
    {
        node.Prev.Next = node.Next;
        node.Next.Prev = node.Prev;
    }

    private void AddAfterHead(Node node)
    {
        node.Prev = _head;
        node.Next = _head.Next;
        _head.Next.Prev = node;
        _head.Next = node;
    }
}
```

**Dry run, capacity 2**

```text
Put(1001)          list: 1001
Put(1002)          list: 1002, 1001
TryGet(1001)       list: 1001, 1002          (1001 moved to front)
Put(1003)          full -> evict tail 1002; list: 1003, 1001
TryGet(1002)       miss
Put(1001, new)     update value, list: 1001, 1003
```

| Operation | Time | Why |
| --- | --- | --- |
| `TryGet` | O(1) | Dictionary lookup + 4 pointer writes |
| `Put` | O(1) | Same, plus possible O(1) eviction |
| Space | O(capacity) | One node + one dictionary entry per key |

**BCL comparison:** there is no built-in LRU collection. `LinkedList<T>` + `Dictionary<TKey, LinkedListNode<T>>` works too; `Microsoft.Extensions.Caching.Memory.MemoryCache` offers size limits and expiration but evicts by priority and compaction, not strict LRU. For concurrency, wrap calls in a `lock` (the linked list makes lock-free designs hard).

## 6. `Trie`

A prefix tree for autocomplete over hospital names (see Tries). Each node stores children, an end-of-word flag and how many words pass through it (for fast prefix counts).

```mermaid
graph TD
    R[root] --> A[a]
    A --> P[p]
    P --> O[o: apollo]
    P --> E[e: apex]
    A --> S[s: aster]
    R --> F[f: fortis]
```

```csharp
namespace MiniCollections;

using System.Text;

/// <summary>Trie over strings. Insert/Search O(L); autocomplete O(L + output).</summary>
public sealed class Trie
{
    private sealed class Node
    {
        public readonly SortedDictionary<char, Node> Children = [];   // sorted -> alphabetical results
        public bool IsWord;
        public int PassCount;                  // words that go through this node
    }

    private readonly Node _root = new();
    public int Count { get; private set; }

    public bool Insert(string word)
    {
        ArgumentException.ThrowIfNullOrEmpty(word);
        if (Contains(word)) return false;      // keep PassCount accurate
        var node = _root;
        foreach (char ch in word)
        {
            if (!node.Children.TryGetValue(ch, out var child))
                node.Children[ch] = child = new Node();
            node = child;
            node.PassCount++;
        }
        node.IsWord = true;
        Count++;
        return true;
    }

    public bool Contains(string word) => FindNode(word)?.IsWord == true;
    public bool StartsWith(string prefix) => FindNode(prefix) is not null;
    public int CountWithPrefix(string prefix) =>
        prefix.Length == 0 ? Count : FindNode(prefix)?.PassCount ?? 0;

    public IReadOnlyList<string> Autocomplete(string prefix, int limit = 10)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(limit);
        var results = new List<string>();
        var start = FindNode(prefix);
        if (start is null) return results;
        var sb = new StringBuilder(prefix);
        Collect(start, sb, results, limit);
        return results;
    }

    private static void Collect(Node node, StringBuilder sb, List<string> results, int limit)
    {
        if (results.Count >= limit) return;
        if (node.IsWord) results.Add(sb.ToString());
        foreach (var (ch, child) in node.Children)
        {
            if (results.Count >= limit) return;
            sb.Append(ch);
            Collect(child, sb, results, limit);
            sb.Length--;                       // backtrack
        }
    }

    private Node? FindNode(string s)
    {
        var node = _root;
        foreach (char ch in s)
        {
            if (!node.Children.TryGetValue(ch, out var next)) return null;
            node = next;
        }
        return node;
    }
}
```

```text
Insert: apollo, apex, aster, fortis, apollo clinic
Autocomplete("ap")  -> ["apex", "apollo", "apollo clinic"]
CountWithPrefix("a") -> 4
Contains("apo")     -> false   (prefix only)
```

| Operation | Time | Space |
| --- | --- | --- |
| Insert / Contains / StartsWith | O(L) dictionary lookups (O(L log σ) with `SortedDictionary`) | O(total characters) worst |
| Autocomplete | O(L + nodes visited) | O(L) for the builder |

There is no built-in trie in .NET; a sorted array of strings with binary search (`Array.BinarySearch` + scan) is a reasonable alternative for static word lists. Use a normalised key (`ToLowerInvariant()`) for case-insensitive search.

## 7. xUnit Tests

One test class per structure. Test normal paths, edge cases and the contracts (exceptions, enumeration invalidation).

```csharp
namespace MiniCollections.Tests;

using MiniCollections;
using Xunit;

public class DynamicArrayTests
{
    [Fact]
    public void Add_GrowsBeyondInitialCapacity_PreservesOrder()
    {
        var arr = new DynamicArray<int>();
        for (int i = 0; i < 100; i++) arr.Add(i);

        Assert.Equal(100, arr.Count);
        Assert.True(arr.Capacity >= 100);
        Assert.Equal(Enumerable.Range(0, 100), arr);
    }

    [Fact]
    public void RemoveAt_ShiftsLeft()
    {
        var arr = new DynamicArray<string>();
        foreach (var s in new[] { "a", "b", "c" }) arr.Add(s);
        arr.RemoveAt(1);
        Assert.Equal(["a", "c"], arr);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(3)]
    public void Indexer_OutOfRange_Throws(int index)
    {
        var arr = new DynamicArray<int>();
        arr.Add(1); arr.Add(2); arr.Add(3);
        Assert.Throws<ArgumentOutOfRangeException>(() => arr[index]);
    }

    [Fact]
    public void Enumerate_WhileModifying_Throws()
    {
        var arr = new DynamicArray<int>();
        arr.Add(1); arr.Add(2);
        Assert.Throws<InvalidOperationException>(() =>
        {
            foreach (var x in arr) arr.Add(x);
        });
    }
}

public class HashMapTests
{
    [Fact]
    public void AddGetRemove_Claims()
    {
        var map = new HashMap<int, decimal>(capacity: 2);     // forces several resizes
        int[] ids = [1001, 1002, 1003, 1004, 1005, 1006, 1007];
        decimal[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
        for (int i = 0; i < ids.Length; i++) map.Add(ids[i], amounts[i]);

        Assert.Equal(7, map.Count);
        Assert.Equal(250000m, map[1005]);
        Assert.True(map.Remove(1005));
        Assert.False(map.ContainsKey(1005));
        Assert.Equal(6, map.Count);
    }

    [Fact]
    public void Add_DuplicateKey_Throws_ButIndexerOverwrites()
    {
        var map = new HashMap<string, int>();
        map.Add("x", 1);
        Assert.Throws<ArgumentException>(() => map.Add("x", 2));
        map["x"] = 3;
        Assert.Equal(3, map["x"]);
    }

    [Fact]
    public void CustomComparer_IgnoresCase()
    {
        var map = new HashMap<string, int>(comparer: StringComparer.OrdinalIgnoreCase);
        map["Apollo"] = 1;
        Assert.True(map.TryGetValue("APOLLO", out var v));
        Assert.Equal(1, v);
    }

    [Fact]
    public void ManyKeys_MatchDictionary()
    {
        var mine = new HashMap<int, int>();
        var bcl = new Dictionary<int, int>();
        var rng = new Random(42);                              // fixed seed: reproducible
        for (int i = 0; i < 10_000; i++)
        {
            int k = rng.Next(5_000), v = rng.Next();
            mine[k] = v; bcl[k] = v;
            if (rng.Next(4) == 0) { mine.Remove(k); bcl.Remove(k); }
        }
        Assert.Equal(bcl.Count, mine.Count);
        foreach (var (k, v) in bcl) Assert.Equal(v, mine[k]);
    }
}

public class MinHeapTests
{
    [Fact]
    public void PopsInAscendingOrder()
    {
        var heap = new MinHeap<int>([45000, 120000, 30000, 85000, 250000, 60000, 15000]);
        var popped = new List<int>();
        while (heap.TryPop(out var x)) popped.Add(x);
        Assert.Equal([15000, 30000, 45000, 60000, 85000, 120000, 250000], popped);
    }

    [Fact]
    public void ReversedComparer_ActsAsMaxHeap()
    {
        var heap = new MinHeap<int>(Comparer<int>.Create((a, b) => b.CompareTo(a)));
        foreach (int x in new[] { 3, 9, 1 }) heap.Push(x);
        Assert.Equal(9, heap.Pop());
    }

    [Fact]
    public void Pop_Empty_Throws() =>
        Assert.Throws<InvalidOperationException>(() => new MinHeap<int>().Pop());
}

public class LruCacheTests
{
    [Fact]
    public void EvictsLeastRecentlyUsed()
    {
        var cache = new LruCache<int, string>(2);
        cache.Put(1001, "a");
        cache.Put(1002, "b");
        cache.TryGet(1001, out _);             // 1001 becomes most recent
        cache.Put(1003, "c");                  // evicts 1002

        Assert.False(cache.TryGet(1002, out _));
        Assert.Equal([1003, 1001], cache.KeysByRecency());
    }

    [Fact]
    public void Evicted_EventFires()
    {
        var cache = new LruCache<int, int>(1);
        int? evicted = null;
        cache.Evicted += (k, _) => evicted = k;
        cache.Put(1, 1);
        cache.Put(2, 2);
        Assert.Equal(1, evicted);
    }
}

public class TrieTests
{
    private static Trie Hospitals()
    {
        var t = new Trie();
        foreach (var name in new[] { "apollo", "apex", "aster", "fortis", "apollo clinic" }) t.Insert(name);
        return t;
    }

    [Fact]
    public void Autocomplete_ReturnsAlphabetical() =>
        Assert.Equal(["apex", "apollo", "apollo clinic"], Hospitals().Autocomplete("ap"));

    [Fact]
    public void PrefixIsNotAWord()
    {
        var t = Hospitals();
        Assert.True(t.StartsWith("apo"));
        Assert.False(t.Contains("apo"));
        Assert.Equal(4, t.CountWithPrefix("a"));
    }

    [Fact]
    public void DuplicateInsert_ReturnsFalse() => Assert.False(Hospitals().Insert("apex"));
}
```

`dotnet test` runs everything. The randomised "matches Dictionary" test is a cheap **differential test**: compare your structure against a trusted one on thousands of random operations.

## 8. BenchmarkDotNet Comparisons

```csharp
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Running;
using MiniCollections;

BenchmarkRunner.Run<CollectionBenchmarks>();   // run with: dotnet run -c Release

[MemoryDiagnoser]
public class CollectionBenchmarks
{
    [Params(1_000, 100_000)]
    public int N;

    private int[] _keys = [];

    [GlobalSetup]
    public void Setup()
    {
        var rng = new Random(1);
        _keys = Enumerable.Range(0, N).Select(_ => rng.Next()).ToArray();
    }

    [Benchmark(Baseline = true)]
    public int ListAdd()
    {
        var list = new List<int>();
        foreach (int k in _keys) list.Add(k);
        return list.Count;
    }

    [Benchmark]
    public int DynamicArrayAdd()
    {
        var arr = new DynamicArray<int>();
        foreach (int k in _keys) arr.Add(k);
        return arr.Count;
    }

    [Benchmark]
    public int DictionaryAddLookup()
    {
        var d = new Dictionary<int, int>();
        foreach (int k in _keys) d[k] = k;
        int hits = 0;
        foreach (int k in _keys) if (d.ContainsKey(k)) hits++;
        return hits;
    }

    [Benchmark]
    public int HashMapAddLookup()
    {
        var m = new HashMap<int, int>();
        foreach (int k in _keys) m[k] = k;
        int hits = 0;
        foreach (int k in _keys) if (m.ContainsKey(k)) hits++;
        return hits;
    }

    [Benchmark]
    public long PriorityQueuePushPop()
    {
        var pq = new PriorityQueue<int, int>();
        foreach (int k in _keys) pq.Enqueue(k, k);
        long sum = 0;
        while (pq.TryDequeue(out int x, out _)) sum += x;
        return sum;
    }

    [Benchmark]
    public long MinHeapPushPop()
    {
        var h = new MinHeap<int>();
        foreach (int k in _keys) h.Push(k);
        long sum = 0;
        while (h.TryPop(out int x)) sum += x;
        return sum;
    }
}
```

**Illustrative results (N = 100,000)** — these numbers are made up to show the expected shape, not measured; run the benchmark on your own machine.

| Benchmark | Mean (illustrative) | Allocated (illustrative) | Why |
| --- | --- | --- | --- |
| `List<T>.Add` | 0.30 ms | 1.0 MB | Baseline |
| `DynamicArray<T>.Add` | 0.32 ms | 1.0 MB | Same algorithm; List has extra JIT-friendly tuning |
| `Dictionary` add + lookup | 2.5 ms | 5.5 MB | Entries in one array, no per-node objects |
| `HashMap` add + lookup | 4.5 ms | 8.5 MB | One object per entry: more allocations, worse locality |
| `PriorityQueue` push + pop | 9 ms | 2 MB | 4-ary heap, fewer levels |
| `MinHeap` push + pop | 11 ms | 1 MB | Binary heap, comparer calls through interface |

**Reading benchmark output:** always run in Release, compare `Mean` with its `Error`/`StdDev`, and look at `Allocated` and `Gen0` columns; allocation-heavy designs (node per entry) lose to array-backed designs at scale because of GC work and cache misses.

## 9. Lessons Learned

| Lesson | Where it showed up | Takeaway |
| --- | --- | --- |
| Doubling gives amortised O(1) | `DynamicArray.Grow` | Growth factor matters; `+1` growth would be O(n²) total |
| Clear references on removal | `RemoveAt`, `TryPop` | Otherwise removed objects stay reachable (a memory leak) |
| Version counters make bugs loud | Enumerators | Fail fast instead of returning corrupted results |
| Struct enumerators avoid allocations | `DynamicArray.Enumerator` | `foreach` on the concrete type allocates nothing |
| Hash quality decides performance | `HashMap.Hash` mixing | Power-of-two masking needs bit mixing; bad hashes degrade to O(n) |
| Cache what is expensive | Stored hash per node | Resize without calling `GetHashCode` again |
| Node-per-item costs memory and locality | `HashMap`, `LruCache` | BCL `Dictionary` uses parallel arrays with int links |
| Sentinels simplify linked lists | `LruCache` head/tail | No null checks on insert/remove |
| Comparer injection gives flexibility | `MinHeap`, `HashMap` | Max-heap and case-insensitive keys for free |
| Differential tests catch subtle bugs | `ManyKeys_MatchDictionary` | Compare against a trusted implementation |
| Measure, do not guess | BenchmarkDotNet | Big-O ties can still differ 2x in constants |

## 10. Practice Problems

### 1. Add `TrimExcess` and `EnsureCapacity` to `DynamicArray<T>` (Easy)

**Problem:** Let callers pre-size the array (avoiding repeated growth) and release unused capacity after bulk removals.

**Approach:** `EnsureCapacity` calls `Grow` only when needed; `TrimExcess` shrinks if more than 10% is unused (the same heuristic `List<T>` uses).

```csharp
public int EnsureCapacity(int capacity)
{
    ArgumentOutOfRangeException.ThrowIfNegative(capacity);
    if (_items.Length < capacity) Grow(capacity);
    return _items.Length;
}

public void TrimExcess()
{
    if (_count < (int)(_items.Length * 0.9))
    {
        var exact = new T[_count];
        Array.Copy(_items, exact, _count);
        _items = exact;
    }
}
```

Time O(n) for each resize, O(1) if nothing to do.

### 2. Top-K Claims with `MinHeap<T>` (Easy)

**Problem:** Return the k largest claims by amount using your heap.

**Approach:** Keep a min-heap of size k; push each claim and pop when the size exceeds k.

```csharp
public readonly record struct Claim(int Id, decimal Amount);

public static List<Claim> TopK(IEnumerable<Claim> claims, int k)
{
    var heap = new MinHeap<Claim>(Comparer<Claim>.Create((a, b) => a.Amount.CompareTo(b.Amount)));
    foreach (var c in claims)
    {
        heap.Push(c);
        if (heap.Count > k) heap.Pop();
    }
    var result = new List<Claim>();
    while (heap.TryPop(out var c)) result.Add(c);
    result.Reverse();
    return result;            // k = 2 on claims 1001..1007 -> 1005 (250000), 1002 (120000)
}
```

Time O(n log k), space O(k).

### 3. Add Time-to-Live Expiry to `LruCache` (Medium)

**Problem:** Entries should also expire after a fixed duration, even if recently used.

**Approach:** Store an expiry timestamp per node using an injected `TimeProvider` (.NET 8+) so tests can fake time. On `TryGet`, if expired, remove and report a miss.

```csharp
// Node gains: public long ExpiresAt;
// Constructor gains: TimeSpan ttl, TimeProvider? time = null  -> _time = time ?? TimeProvider.System

public bool TryGet(TKey key, [MaybeNullWhen(false)] out TValue value)
{
    if (_map.TryGetValue(key, out var node) && node.ExpiresAt > _time.GetTimestamp())
    {
        MoveToFront(node);
        value = node.Value;
        return true;
    }
    if (node is not null) { Unlink(node); _map.Remove(key); }   // lazily drop expired entry
    value = default;
    return false;
}
// Put sets node.ExpiresAt = _time.GetTimestamp() + (long)(_ttl.TotalSeconds * _time.TimestampFrequency);
```

Still O(1) per operation; expired entries are removed lazily on access or by eviction. Test with `FakeTimeProvider` from `Microsoft.Extensions.TimeProvider.Testing`.

### 4. Delete a Word from the Trie (Medium)

**Problem:** Remove a word and prune nodes no other word uses.

**Approach:** Check the word exists, then walk down decrementing `PassCount`; when a child's count hits 0, remove that whole branch and stop.

```csharp
public bool Remove(string word)
{
    if (!Contains(word)) return false;
    var node = _root;
    foreach (char ch in word)
    {
        var child = node.Children[ch];
        if (--child.PassCount == 0)
        {
            node.Children.Remove(ch);          // prune the unused branch in one step
            Count--;
            return true;
        }
        node = child;
    }
    node.IsWord = false;                       // word was a prefix of another word
    Count--;
    return true;
}
```

Removing `"apollo"` while `"apollo clinic"` exists only clears `IsWord`; removing `"fortis"` prunes its whole branch. Time O(L).

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A growable array doubles capacity for amortised O(1) appends; clear removed slots for reference types.
- Version counters plus checks in `MoveNext` make "modified during enumeration" fail fast.
- A chained hash map needs a good hash, a load factor (0.75) and resizing; cache hashes to make resizing cheap.
- `IEqualityComparer<T>` and `IComparer<T>` injection makes structures reusable (case-insensitive keys, max-heap).
- A binary heap in an array uses index arithmetic; Floyd's heapify builds it in O(n).
- LRU = dictionary for O(1) lookup + doubly linked list for O(1) recency updates; sentinels remove edge cases.
- Tries give O(L) prefix operations; a pass count makes prefix counting O(L).
- Differential tests against BCL collections catch subtle bugs quickly.
- BCL collections usually win on constants (array-backed entries, 4-ary heap); build your own to learn, use the BCL in production.
- Benchmark in Release with BenchmarkDotNet, and read allocations as well as time.

**Cheat sheet**

```csharp
// Bounds check with one compare
if ((uint)index >= (uint)_count) throw new ArgumentOutOfRangeException(nameof(index));

// Clear reference on removal
if (RuntimeHelpers.IsReferenceOrContainsReferences<T>()) _items[_count] = default!;

// Hash to bucket (power-of-two length)
int h = comparer.GetHashCode(key); h ^= h >>> 16; int bucket = (h & 0x7FFFFFFF) & (length - 1);

// Heap indices
int parent = (i - 1) >> 1, left = 2 * i + 1, right = left + 1;

// LRU move-to-front
node.Prev.Next = node.Next; node.Next.Prev = node.Prev;            // unlink
node.Prev = head; node.Next = head.Next; head.Next.Prev = node; head.Next = node;

// Fail-fast enumerator
if (_version != _owner._version) throw new InvalidOperationException("Collection was modified.");
```

**Checklist**

- [ ] Implement `DynamicArray<T>` with doubling, `RemoveAt` and a version-checked enumerator
- [ ] Explain amortised O(1) for `Add`
- [ ] Implement a chained `HashMap` with resize and a custom comparer
- [ ] Explain why bucket count is a power of two and why bits are mixed
- [ ] Implement `MinHeap<T>` with sift up/down and O(n) heapify
- [ ] Implement an O(1) LRU cache with sentinels
- [ ] Implement a trie with autocomplete and prefix counts
- [ ] Write xUnit tests including a differential test
- [ ] Write a BenchmarkDotNet comparison and interpret the output

**Interview questions (short answers)**

1. **How does `List<T>` grow?** It doubles its backing array when full and copies the items, giving amortised O(1) `Add`.
2. **Why clear the slot after `RemoveAt`?** So the removed object is no longer referenced and can be garbage collected.
3. **Why does modifying a collection during `foreach` throw?** The enumerator captured a version number; mutations bump it and `MoveNext` detects the mismatch.
4. **How does a hash map handle collisions?** Separate chaining (lists per bucket) or open addressing (probe other slots).
5. **What is a load factor?** Entries divided by buckets; when it exceeds a threshold (0.75 here), the table resizes to keep chains short.
6. **Why mix hash bits with power-of-two tables?** Masking keeps only low bits; mixing brings high-bit differences into them.
7. **What happens if `GetHashCode` is bad?** Many keys land in one bucket and operations degrade to O(n).
8. **How is a heap stored in an array?** Root at 0, children at 2i+1 and 2i+2, parent at (i-1)/2.
9. **Why is building a heap O(n)?** Most nodes are near the leaves and sift down only a few levels; the sum is linear.
10. **How do you get O(1) LRU?** A dictionary maps key to a node in a doubly linked list ordered by recency; move to front on access, evict from the tail.
11. **Why use sentinel nodes?** Insert and remove never deal with null neighbours, removing edge-case branches.
12. **What does a trie node store?** Children by character, an end-of-word flag, optionally a count of words passing through.
13. **Why might your `HashMap` be slower than `Dictionary`?** One heap object per entry means more allocation and pointer chasing; `Dictionary` stores entries contiguously.
14. **What is a differential test?** Running random operations against your implementation and a trusted one and asserting identical results.
15. **Why use BenchmarkDotNet instead of a `Stopwatch` loop?** It handles warm-up, JIT tiering, statistics, outliers and allocation measurement.
