# Hash Tables

A hash table maps keys to values with average O(1) insert, lookup and delete by turning each key into an array index. This page covers hash functions, buckets and collisions, builds a chaining hash map from scratch, explains the `GetHashCode`/`Equals` contract, and walks through the `Dictionary`/`HashSet` APIs and patterns that solve a large share of interview problems.

## 1. The Hashing Idea

Arrays give O(1) access by **integer index**. Hashing extends that to any key: compute an integer from the key (the **hash code**), reduce it to an index into an array of **buckets**, and store the entry there.

```text
key "CLM-1001" --GetHashCode()--> 1742398871 --% 8--> bucket 7
key "CLM-1002" --GetHashCode()--> 902114330  --% 8--> bucket 2
```

(Numbers are illustrative: .NET randomizes string hash codes per process, so never persist them.)

```mermaid
graph LR
    K1[CLM-1001] -->|hash % 8| B7[bucket 7]
    K2[CLM-1002] -->|hash % 8| B2[bucket 2]
    K3[CLM-1005] -->|hash % 8| B2
    B2 --> E1[1002: 120000]
    E1 --> E2[1005: 250000]
    B7 --> E3[1001: 45000]
```

**A good hash function** is deterministic (same key, same hash), fast, and spreads keys evenly across buckets. Two different keys landing in the same bucket is a **collision**; collisions are unavoidable (pigeonhole principle), so the table must handle them.

**Complexity**

| Operation | Average | Worst case |
| --- | --- | --- |
| Insert | O(1) amortized | O(n) |
| Lookup | O(1) | O(n) |
| Delete | O(1) | O(n) |
| Iterate all | O(n + buckets) | O(n + buckets) |
| Space | O(n) | O(n) |

The worst case happens when many keys collide into one bucket (bad hash function, or an attacker choosing keys). Order of keys is not guaranteed.

## 2. Collision Handling

### Separate chaining

Each bucket holds a small list (chain) of entries. Lookup hashes to the bucket and scans the chain comparing keys with `Equals`. `Dictionary<TKey,TValue>` uses chaining, with chains stored as indices into one entries array rather than separate node objects.

### Open addressing (linear probing)

All entries live directly in the array. On collision, try the next slot (`i + 1`, `i + 2`, ...) until an empty one is found. Lookup follows the same probe sequence and stops at an empty slot.

```text
capacity 8, insert keys whose hash % 8 is: A->3, B->3, C->4

slot:  0  1  2  3  4  5  6  7
       .  .  .  A  .  .  .  .     A goes to 3
       .  .  .  A  B  .  .  .     B wants 3 (taken) -> probe 4
       .  .  .  A  B  C  .  .     C wants 4 (taken) -> probe 5
lookup C: 4 (B, no) -> 5 (C, yes)
```

| | Separate chaining | Open addressing (linear probing) |
| --- | --- | --- |
| Storage | Array of chains | Single flat array |
| Load factor | Can exceed 1 | Must stay below 1 (often 0.5–0.75) |
| Cache locality | Worse (follow links) | Better (neighbouring slots) |
| Delete | Unlink from chain | Needs **tombstones**, otherwise later probes break |
| Clustering | No | Primary clustering (runs of filled slots grow) |
| Used by | .NET `Dictionary`, Java `HashMap` | Python dict, Rust/Abseil Swiss tables, many C++ maps |

## 3. Building SimpleHashMap<TKey, TValue> (Chaining + Resize)

```csharp
using System.Collections;

namespace Dsa.Hashing;

public sealed class SimpleHashMap<TKey, TValue> : IEnumerable<KeyValuePair<TKey, TValue>>
    where TKey : notnull
{
    private sealed class Entry(TKey key, TValue value, Entry? next)
    {
        public readonly TKey Key = key;
        public TValue Value = value;
        public Entry? Next = next;
    }

    private const double MaxLoadFactor = 0.75;
    private Entry?[] _buckets = new Entry?[8];
    private readonly IEqualityComparer<TKey> _comparer;

    public SimpleHashMap(IEqualityComparer<TKey>? comparer = null) =>
        _comparer = comparer ?? EqualityComparer<TKey>.Default;

    public int Count { get; private set; }

    private int BucketOf(TKey key, int length) =>
        (_comparer.GetHashCode(key) & 0x7FFF_FFFF) % length;   // clear sign bit

    public void Set(TKey key, TValue value)                     // add or overwrite
    {
        int b = BucketOf(key, _buckets.Length);
        for (var e = _buckets[b]; e is not null; e = e.Next)
            if (_comparer.Equals(e.Key, key)) { e.Value = value; return; }

        _buckets[b] = new Entry(key, value, _buckets[b]);       // prepend to chain
        if (++Count > _buckets.Length * MaxLoadFactor) Resize();
    }

    public bool TryGetValue(TKey key, out TValue value)
    {
        for (var e = _buckets[BucketOf(key, _buckets.Length)]; e is not null; e = e.Next)
            if (_comparer.Equals(e.Key, key)) { value = e.Value; return true; }
        value = default!;
        return false;
    }

    public bool Remove(TKey key)
    {
        int b = BucketOf(key, _buckets.Length);
        Entry? prev = null;
        for (var e = _buckets[b]; e is not null; prev = e, e = e.Next)
        {
            if (!_comparer.Equals(e.Key, key)) continue;
            if (prev is null) _buckets[b] = e.Next; else prev.Next = e.Next;
            Count--;
            return true;
        }
        return false;
    }

    public TValue this[TKey key]
    {
        get => TryGetValue(key, out var v) ? v : throw new KeyNotFoundException($"{key}");
        set => Set(key, value);
    }

    private void Resize()                                       // O(n), rare: amortized O(1)
    {
        var newBuckets = new Entry?[_buckets.Length * 2];
        foreach (var head in _buckets)
            for (var e = head; e is not null;)
            {
                var next = e.Next;
                int b = BucketOf(e.Key, newBuckets.Length);     // index changes with length
                e.Next = newBuckets[b];
                newBuckets[b] = e;
                e = next;
            }
        _buckets = newBuckets;
    }

    public IEnumerator<KeyValuePair<TKey, TValue>> GetEnumerator()
    {
        foreach (var head in _buckets)
            for (var e = head; e is not null; e = e.Next)
                yield return new(e.Key, e.Value);
    }

    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
}
```

```csharp
var amounts = new SimpleHashMap<int, decimal>();
int[] ids = [1001, 1002, 1003, 1004, 1005, 1006, 1007];
decimal[] values = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
for (int i = 0; i < ids.Length; i++) amounts[ids[i]] = values[i];   // resize at 7th insert (7 > 6)

Console.WriteLine(amounts[1005]);              // 250000
Console.WriteLine(amounts.Remove(1003));       // True
Console.WriteLine(amounts.Count);              // 6
```

**Why `& 0x7FFFFFFF`?** `GetHashCode` can be negative, and `%` of a negative number is negative in C#. Clearing the sign bit keeps the index valid. (`Math.Abs(int.MinValue)` would throw, so avoid it.)

## 4. Load Factor and Resizing

**Load factor = Count / bucket count.** As it grows, chains get longer and lookups slow down. Rehash into a larger array (roughly double) when it passes a threshold.

| Load factor | Effect |
| --- | --- |
| Low (< 0.5) | Fast lookups, wasted memory |
| ~0.75 | Common default trade-off (Java `HashMap`) |
| ~1.0 | .NET `Dictionary` resizes when entries are full (count == capacity) |
| High (> 1) | Long chains, approaching O(n) per lookup |

Resizing touches every entry (O(n)), but doubling makes it rare, so insert is **amortized O(1)**. `Dictionary` uses a **prime** bucket count to spread poor hash codes better; pass a capacity (`new Dictionary<int, decimal>(10_000)`) or call `EnsureCapacity` when you know the size to avoid repeated rehashing.

## 5. The GetHashCode / Equals Contract

Hash tables call `GetHashCode` to find the bucket and `Equals` to confirm the match. The rules:

1. If `a.Equals(b)` then `a.GetHashCode() == b.GetHashCode()` (**must**).
2. Equal hash codes do **not** imply equal objects (collisions are fine).
3. The hash code must not change while the object is a key in a table.
4. Override both together, using the same fields.

By default, classes use **reference** equality, so two separate `new ClaimKey(...)` objects with the same data are different keys.

### Custom keys: records or HashCode.Combine

```csharp
// Option 1: record (value equality and GetHashCode generated for you)
public readonly record struct ClaimKey(string HospitalCode, int ClaimId);

var map = new Dictionary<ClaimKey, decimal> { [new("H01", 1001)] = 45000 };
Console.WriteLine(map[new ClaimKey("H01", 1001)]);   // 45000: found by value

// Option 2: class with IEquatable<T> and HashCode.Combine
public sealed class PolicyKey(string policyNo, int year) : IEquatable<PolicyKey>
{
    public string PolicyNo { get; } = policyNo;
    public int Year { get; } = year;

    public bool Equals(PolicyKey? other) =>
        other is not null && PolicyNo == other.PolicyNo && Year == other.Year;
    public override bool Equals(object? obj) => Equals(obj as PolicyKey);
    public override int GetHashCode() => HashCode.Combine(PolicyNo, Year);
}
```

Use a value tuple for quick composite keys: `Dictionary<(int Row, int Col), int>`. For case-insensitive string keys pass a comparer: `new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)`.

### The mutable-key bug

If a key's hash-relevant fields change after insertion, the entry sits in the bucket for the **old** hash and becomes unreachable.

```csharp
public sealed class MutableKey
{
    public int Id { get; set; }
    public override bool Equals(object? o) => o is MutableKey m && m.Id == Id;
    public override int GetHashCode() => Id;
}

var key = new MutableKey { Id = 1001 };
var set = new HashSet<MutableKey> { key };
key.Id = 1002;                                 // hash changes
Console.WriteLine(set.Contains(key));          // False: looks in the wrong bucket
Console.WriteLine(set.Count);                  // 1: the entry is "lost" inside
```

**Fix:** make keys immutable (records with `init`/positional properties, `readonly record struct`, strings, ints).

## 6. Dictionary<TKey, TValue> APIs

```csharp
var claims = new Dictionary<int, decimal>
{
    [1001] = 45000, [1002] = 120000, [1003] = 30000
};

claims[1004] = 85000;                          // add or overwrite
claims.Add(1005, 250000);                      // throws ArgumentException if key exists
bool added = claims.TryAdd(1005, 1);           // false, no exception (.NET Core 2.0+)

if (claims.TryGetValue(1002, out decimal amt)) // one lookup instead of ContainsKey + indexer
    Console.WriteLine(amt);

decimal x = claims.GetValueOrDefault(9999);    // 0, no exception
claims.Remove(1003, out decimal removed);      // remove and get the value
// claims[9999]                                // KeyNotFoundException
```

### Counting with CollectionsMarshal.GetValueRefOrAddDefault (.NET 6+)

The classic count pattern does two hash lookups:

```csharp
counts[word] = counts.GetValueOrDefault(word) + 1;   // lookup + insert
```

`CollectionsMarshal.GetValueRefOrAddDefault` returns a `ref` to the value slot (adding `default` if missing), so you update in place with one lookup:

```csharp
using System.Runtime.InteropServices;

var counts = new Dictionary<string, int>();
string[] hospitals = ["Apollo", "Fortis", "Apollo"];
foreach (string hospital in hospitals)
{
    ref int c = ref CollectionsMarshal.GetValueRefOrAddDefault(counts, hospital, out bool exists);
    c++;
}
// Apollo: 2, Fortis: 1
```

Do not add or remove other keys while holding the `ref` (a resize would invalidate it). `CollectionsMarshal.GetValueRefOrNullRef` is the lookup-only version.

| API | Missing key behaviour | Lookups |
| --- | --- | --- |
| `dict[key]` get | Throws `KeyNotFoundException` | 1 |
| `dict[key] = v` | Adds | 1 |
| `Add` | Adds; throws if present | 1 |
| `TryAdd` | Adds; false if present | 1 |
| `TryGetValue` | Returns false | 1 |
| `ContainsKey` then `dict[key]` | | 2 (avoid) |
| `GetValueRefOrAddDefault` | Adds `default` and returns ref | 1 |

Related types: `SortedDictionary` (red-black tree, O(log n), ordered keys), `FrozenDictionary` (.NET 8+, read-only, optimised lookups), `ConcurrentDictionary` (thread-safe, `AddOrUpdate`, `GetOrAdd`). See .NET Collections Under the Hood.

## 7. HashSet<T> Operations

A `HashSet<T>` is a hash table of keys only: O(1) average `Add`, `Remove`, `Contains`, and no duplicates.

```csharp
var flagged = new HashSet<int> { 1002, 1005 };
bool isNew = flagged.Add(1005);                 // false: already present (use as "seen" check)

var reviewed = new HashSet<int>([1001, 1002, 1003]);
var a = new HashSet<int>(flagged);

a.UnionWith(reviewed);           // {1002, 1005, 1001, 1003}
a.IntersectWith([1002, 1003]);   // {1002, 1003}
a.ExceptWith([1003]);            // {1002}
bool sub = a.IsSubsetOf(reviewed);   // true
bool any = flagged.Overlaps(reviewed); // true (1002)
```

| Operation | Cost |
| --- | --- |
| `Add`, `Remove`, `Contains` | O(1) average |
| `UnionWith(other)` | O(m) |
| `IntersectWith`, `ExceptWith` | O(n) or O(m) |
| `SetEquals`, `IsSubsetOf` | O(n + m) |

`Add` returning false is the idiomatic "have I seen this before?" check.

## 8. Hashing Patterns

| Pattern | Data structure | Typical problems |
| --- | --- | --- |
| Frequency counting | `Dictionary<T,int>` or `int[26]`/`int[128]` | Anagrams, top-K, majority element |
| Complement lookup | `Dictionary<value, index>` | Two sum, pairs with difference k |
| Grouping by canonical key | `Dictionary<key, List<T>>` | Group anagrams, group claims by hospital |
| Seen set | `HashSet<T>` | Duplicates, cycle detection, first repeat |
| Prefix sum + hash | `Dictionary<prefixSum, count>` | Subarray sum equals k (see Prefix Sums & Difference Arrays) |

**Frequency counting**

```csharp
int[] freq = new int[26];
foreach (char c in "claims") freq[c - 'a']++;    // fixed alphabet: array beats Dictionary
```

**Complement lookup (two sum)**

```csharp
public static (int, int)? TwoSum(int[] nums, int target)
{
    var indexOf = new Dictionary<int, int>();
    for (int i = 0; i < nums.Length; i++)
    {
        if (indexOf.TryGetValue(target - nums[i], out int j)) return (j, i);
        indexOf[nums[i]] = i;                    // store after checking: no self-pairing
    }
    return null;
}
```

```text
claims (thousands) [45, 120, 30, 85, 250, 60, 15], target 105
i  val  need  map before            found?
0  45   60    {}                    no -> add 45:0
1  120  -15   {45}                  no -> add 120:1
2  30   75    {45,120}              no -> add 30:2
3  85   20    {45,120,30}           no -> add 85:3
4  250  -145  {...}                 no -> add 250:4
5  60   45    {45,120,30,85,250}    yes: 45 at 0 -> (0, 5)
```

**Grouping**

```csharp
(string Hospital, int ClaimId)[] claimsList = [("Apollo", 1001), ("Fortis", 1002), ("Apollo", 1003)];
var byHospital = new Dictionary<string, List<int>>();
foreach (var (hospital, claimId) in claimsList)
{
    ref var list = ref CollectionsMarshal.GetValueRefOrAddDefault(byHospital, hospital, out _);
    (list ??= []).Add(claimId);
}
// LINQ alternative: claimsList.GroupBy(c => c.Hospital)
```

**Seen set**

```csharp
static bool HasDuplicate(int[] nums)
{
    var seen = new HashSet<int>();
    foreach (int n in nums) if (!seen.Add(n)) return true;
    return false;
}
```

## 9. Practice Problems

### 1. Two Sum (Easy)

Given an array and a target, return the indices of two different elements that add up to the target (exactly one answer exists). Similar to the LeetCode-style "two sum".

**Approach:** one pass with a value-to-index dictionary; check for the complement before inserting the current value.

```csharp
public static int[] TwoSum(int[] nums, int target)
{
    var seen = new Dictionary<int, int>();
    for (int i = 0; i < nums.Length; i++)
    {
        if (seen.TryGetValue(target - nums[i], out int j)) return [j, i];
        seen[nums[i]] = i;
    }
    return [];
}
// [2,7,11,15], 9 => [0,1];  [3,3], 6 => [0,1]
```

Time O(n), space O(n).

### 2. Group Anagrams (Medium)

Group words that are rearrangements of each other.

**Approach:** canonical key = the word's letters sorted (or a 26-count signature). Map key to list.

```csharp
public static List<List<string>> GroupAnagrams(string[] words)
{
    var groups = new Dictionary<string, List<string>>();
    foreach (string w in words)
    {
        char[] chars = w.ToCharArray();
        Array.Sort(chars);
        string key = new(chars);
        ref var list = ref CollectionsMarshal.GetValueRefOrAddDefault(groups, key, out _);
        (list ??= []).Add(w);
    }
    return [.. groups.Values];
}
// ["eat","tea","tan","ate","nat","bat"] => [[eat,tea,ate],[tan,nat],[bat]]
```

Time O(n · k log k) for n words of length k (O(n · k) with a count signature), space O(n · k).

### 3. Longest Consecutive Sequence (Medium)

Return the length of the longest run of consecutive integers present in an unsorted array, in O(n).

**Approach:** put all values in a set. Only start counting from numbers that begin a run (`n - 1` not in the set), then walk upward. Each number is visited at most twice.

```csharp
public static int LongestConsecutive(int[] nums)
{
    var set = new HashSet<int>(nums);
    int best = 0;
    foreach (int n in set)
    {
        if (set.Contains(n - 1)) continue;          // not a run start
        int len = 1;
        while (set.Contains(n + len)) len++;
        best = Math.Max(best, len);
    }
    return best;
}
// [100,4,200,1,3,2] => 4 (1,2,3,4);  [0,3,7,2,5,8,4,6,0,1] => 9
```

Time O(n), space O(n). Iterate the set, not the array, so duplicates do not repeat work.

### 4. Subarray Sum Equals K (Medium)

Count contiguous subarrays whose sum is exactly k. Values may be negative, so a sliding window does not work.

**Approach:** with prefix sum `p`, a subarray ending here sums to k when some earlier prefix equals `p - k`. Store counts of prefix sums seen so far, starting with `{0: 1}` (the empty prefix).

```csharp
public static int SubarraySum(int[] nums, int k)
{
    var prefixCount = new Dictionary<int, int> { [0] = 1 };
    int sum = 0, count = 0;
    foreach (int n in nums)
    {
        sum += n;
        count += prefixCount.GetValueOrDefault(sum - k);
        prefixCount[sum] = prefixCount.GetValueOrDefault(sum) + 1;
    }
    return count;
}
```

```text
nums [1, 2, 3], k = 3
n  sum  need(sum-k)  map before        count
1  1    -2           {0:1}             0
2  3    0            {0:1,1:1}         1   ([1,2])
3  6    3            {0:1,1:1,3:1}     2   ([3])
answer 2
```

Time O(n), space O(n). Check before inserting the current prefix so a zero-length subarray is never counted.

### 5. Top K Frequent Elements (Medium)

Return the k most frequent values.

**Approach:** count with a dictionary, then **bucket sort** by frequency: `buckets[f]` lists values that occur f times (f is at most n). Walk buckets from high to low until k values are collected. O(n), beating the O(n log k) heap approach.

```csharp
public static int[] TopKFrequent(int[] nums, int k)
{
    var freq = new Dictionary<int, int>();
    foreach (int n in nums) freq[n] = freq.GetValueOrDefault(n) + 1;

    var buckets = new List<int>?[nums.Length + 1];
    foreach (var (value, f) in freq) (buckets[f] ??= []).Add(value);

    var result = new List<int>(k);
    for (int f = buckets.Length - 1; f > 0 && result.Count < k; f--)
        if (buckets[f] is { } list)
            foreach (int v in list) { result.Add(v); if (result.Count == k) break; }
    return [.. result];
}
// [1,1,1,2,2,3], k=2 => [1,2];  [4], k=1 => [4]
```

Time O(n), space O(n). For top-K claims by amount (not frequency) use a min-heap of size k (see Heaps & Priority Queues).

### 6. Isomorphic Strings (Easy)

Two strings are isomorphic if characters of the first can be consistently replaced to get the second, with no two characters mapping to the same character.

**Approach:** two maps (s to t and t to s) to enforce a one-to-one mapping. Arrays of 128 work for ASCII.

```csharp
public static bool IsIsomorphic(string s, string t)
{
    if (s.Length != t.Length) return false;
    var st = new char[128];
    var ts = new char[128];
    for (int i = 0; i < s.Length; i++)
    {
        char a = s[i], b = t[i];
        if (st[a] == 0 && ts[b] == 0) { st[a] = b; ts[b] = a; }
        else if (st[a] != b || ts[b] != a) return false;
    }
    return true;
}
// "egg","add" => true;  "foo","bar" => false;  "badc","baba" => false
```

Time O(n), space O(1) (fixed alphabet). The reverse map is what catches `"badc"/"baba"` (both `b` and `d` would map to `b`).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Hash table = array of buckets + hash function; average O(1) insert, lookup and delete.
- Collisions are inevitable; chaining (.NET `Dictionary`) or open addressing handles them.
- Load factor drives performance; doubling on resize keeps insert amortized O(1).
- Equal objects must have equal hash codes; override `Equals` and `GetHashCode` together.
- Use immutable keys (records, strings, ints); mutating a key loses the entry.
- Use `TryGetValue` (one lookup) instead of `ContainsKey` + indexer (two).
- `CollectionsMarshal.GetValueRefOrAddDefault` (.NET 6+) gives single-lookup counting and grouping.
- `HashSet<T>.Add` returning false is the cleanest "seen before" check.
- For small fixed alphabets, `int[26]`/`int[128]` beats a dictionary.
- Hash tables do not preserve order; use `SortedDictionary` when you need sorted keys.

**Cheat sheet**

```csharp
// Count
var freq = new Dictionary<int, int>();
foreach (var x in a) freq[x] = freq.GetValueOrDefault(x) + 1;
// Count (single lookup, .NET 6+)
ref int c = ref CollectionsMarshal.GetValueRefOrAddDefault(freq, x, out _); c++;

// Complement lookup
if (seen.TryGetValue(target - a[i], out int j)) return [j, i]; seen[a[i]] = i;

// Group
ref var list = ref CollectionsMarshal.GetValueRefOrAddDefault(groups, key, out _); (list ??= []).Add(item);

// Seen set
if (!set.Add(x)) { /* duplicate */ }

// Prefix sum + hash
var pc = new Dictionary<int, int> { [0] = 1 }; int s = 0, cnt = 0;
foreach (var n in a) { s += n; cnt += pc.GetValueOrDefault(s - k); pc[s] = pc.GetValueOrDefault(s) + 1; }

// Custom key
public readonly record struct Key(string Hospital, int ClaimId);
public override int GetHashCode() => HashCode.Combine(A, B);

// Bucket index
int bucket = (key.GetHashCode() & 0x7FFF_FFFF) % buckets.Length;
```

**Checklist**

- [ ] Explain hashing, buckets and collisions with a diagram
- [ ] Compare separate chaining and linear probing, including deletion with tombstones
- [ ] Implement `SimpleHashMap<TKey,TValue>` with chaining and resize
- [ ] Explain load factor and why resizing is amortized O(1)
- [ ] State the `Equals`/`GetHashCode` contract and write a custom key with `HashCode.Combine`
- [ ] Demonstrate the mutable-key bug and its fix
- [ ] Use `TryGetValue`, `TryAdd` and `GetValueRefOrAddDefault`
- [ ] Solve two sum, group anagrams and subarray sum equals k

**Interview questions (short answers)**

1. **How does a hash table achieve O(1) lookup?** It converts the key to an array index with a hash function, then compares only the few keys in that bucket.
2. **What is a collision?** Two different keys mapping to the same bucket.
3. **Chaining vs open addressing?** Chaining keeps a list per bucket; open addressing probes for another slot in the same array.
4. **What is the load factor?** Entries divided by buckets; when it gets too high the table resizes.
5. **Worst-case lookup complexity?** O(n), when all keys collide.
6. **What does `Dictionary<TKey,TValue>` use internally?** Separate chaining with an entries array, bucket indices and a prime-sized bucket count.
7. **What is the `GetHashCode`/`Equals` contract?** Equal objects must return equal hash codes; equal hash codes need not mean equal objects.
8. **What happens if you override `Equals` but not `GetHashCode`?** Equal objects land in different buckets, so lookups fail.
9. **Why must keys be immutable?** Changing hashed fields moves the key's correct bucket, stranding the entry.
10. **Easiest way to make a correct composite key?** A `record`/`readonly record struct` or a value tuple; or `HashCode.Combine` in a class.
11. **`TryGetValue` vs `ContainsKey` + indexer?** `TryGetValue` does one lookup instead of two.
12. **What does `CollectionsMarshal.GetValueRefOrAddDefault` do?** Returns a ref to the value slot, adding a default entry if missing, so you can update with one lookup (.NET 6+).
13. **Dictionary vs SortedDictionary?** Hash table with O(1) average and no order vs red-black tree with O(log n) and sorted keys.
14. **How do you count subarrays with sum k when numbers can be negative?** Prefix sums plus a dictionary of prefix counts, seeded with `{0: 1}`.
15. **Why is iteration order of a Dictionary not guaranteed?** It depends on insertion, removals and internal slot reuse; never rely on it.
