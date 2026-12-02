# DSA Interview Questions & Practice

A final revision page: 60 short concept questions across the whole section, 30 coding problems (Easy, Medium, Hard) with C# solutions spread across every major pattern, a 4-week mock interview plan and a closing checklist.

## 1. Concept Questions

**Complexity**

1. **What does Big-O describe?** An upper bound on how running time or memory grows with input size, ignoring constants and lower-order terms.
2. **Big-O vs Big-Theta vs Big-Omega?** Upper bound, tight bound and lower bound respectively; interviews usually say "Big-O" meaning the tight worst case.
3. **What is amortised complexity?** The average cost per operation over a worst-case sequence; `List<T>.Add` is O(1) amortised although a single resize is O(n).
4. **Order these: O(n log n), O(2^n), O(n²), O(log n), O(n!).** O(log n) < O(n log n) < O(n²) < O(2^n) < O(n!).
5. **What is the space complexity of a recursive function?** At least the maximum recursion depth (stack frames) plus any allocated memory.
6. **Why is comparison sorting at least O(n log n)?** There are n! possible orderings and each comparison halves the possibilities at best, so you need log2(n!) ≈ n log n comparisons.

**Arrays, strings and hashing**

7. **Why is array indexing O(1)?** The address is base + index × element size, computed directly.
8. **Why is inserting in the middle of an array O(n)?** Every element after the position must shift by one.
9. **Why are .NET strings immutable and what does that cost?** Safety and interning; each modification creates a new string, so repeated concatenation in a loop is O(n²). Use `StringBuilder`.
10. **How does `Dictionary<TKey,TValue>` work internally?** A `buckets` int array points into an `entries` array; entries with the same bucket are chained through a `next` index; it resizes to a larger prime size when full.
11. **What must be true of `Equals` and `GetHashCode`?** Equal objects must return equal hash codes, and the hash must not change while the key is in a hash table.
12. **Separate chaining vs open addressing?** Chaining stores collisions in per-bucket lists; open addressing probes other slots in the same array (linear, quadratic, double hashing).
13. **`HashSet<T>` vs `SortedSet<T>`?** Hash set: O(1) average, unordered. Sorted set: red-black tree, O(log n), ordered with range queries and `Min`/`Max`.
14. **What is a prefix sum used for?** O(1) range-sum queries after O(n) preprocessing: `sum(i..j) = prefix[j+1] - prefix[i]`.

**Linked lists, stacks and queues**

15. **Array vs linked list?** Arrays: O(1) index, cache friendly, O(n) middle insert. Linked lists: O(1) insert/remove at a known node, O(n) index, poor locality.
16. **How do you detect a cycle in a linked list?** Floyd's fast and slow pointers; if they meet there is a cycle.
17. **What is `LinkedList<T>` in .NET?** A doubly linked circular list exposing `LinkedListNode<T>`, with O(1) `AddBefore`/`AddAfter`/`Remove(node)`.
18. **Stack vs queue?** Stack is LIFO (`Push`/`Pop`), queue is FIFO (`Enqueue`/`Dequeue`).
19. **How is `Queue<T>` implemented?** A circular buffer array with head and tail indices that wrap around.
20. **What is a monotonic stack?** A stack kept in increasing or decreasing order, used for next greater/smaller element problems in O(n).
21. **What is a deque used for?** Adding and removing at both ends; sliding window maximum and 0-1 BFS.

**Sorting and searching**

22. **Which sorts are stable?** Merge sort, insertion sort, bubble sort, counting/radix sort. Quick sort and heap sort are not.
23. **What does `Array.Sort` use?** Introsort: quick sort, switching to heap sort when recursion is too deep and insertion sort for small partitions. It is unstable.
24. **Is LINQ `OrderBy` stable?** Yes.
25. **When is quick sort O(n²)?** When pivots are repeatedly the smallest or largest element; random pivots make it unlikely.
26. **When to use counting sort?** When keys are integers in a small range k: O(n + k).
27. **Preconditions for binary search?** Sorted data or a monotonic predicate over the search space.
28. **How do you avoid overflow computing `mid`?** `lo + (hi - lo) / 2`.
29. **What does `Array.BinarySearch` return when not found?** The bitwise complement of the insertion index (`~index`), a negative number.

**Recursion and backtracking**

30. **What are the parts of a recursive function?** A base case and a recursive case that moves toward it.
31. **What happens on too-deep recursion in .NET?** `StackOverflowException`, which cannot be caught and kills the process.
32. **What is backtracking?** Building a candidate incrementally and undoing the last choice when it cannot lead to a valid solution.
33. **What is pruning?** Skipping branches early when a constraint already fails, which is what makes backtracking practical.

**Trees and heaps**

34. **Full vs complete vs perfect binary tree?** Full: every node has 0 or 2 children. Complete: all levels full except possibly the last, filled left to right. Perfect: all levels completely full.
35. **Name the four traversals.** Pre-order, in-order, post-order (DFS) and level-order (BFS).
36. **What does in-order traversal of a BST give?** The keys in sorted order.
37. **BST operation complexity?** O(h): O(log n) when balanced, O(n) when skewed.
38. **AVL vs red-black tree?** AVL is more strictly balanced (faster lookups); red-black rebalances less often (faster inserts/deletes). `SortedSet<T>` and `SortedDictionary` use red-black trees.
39. **What is a heap?** A complete binary tree where each parent is ≤ its children (min-heap), stored in an array.
40. **What is `PriorityQueue<TElement,TPriority>`?** A .NET 6+ array-backed 4-ary min-heap; not stable, no update-priority (`Remove` added in .NET 9).
41. **What is a trie good for?** Prefix queries (autocomplete, word search) in O(length of the key).
42. **Segment tree vs Fenwick tree?** Both give O(log n) range queries with point updates; Fenwick is smaller and simpler (sums), segment trees support any associative operation and range updates with lazy propagation.

**Graphs**

43. **Adjacency list vs matrix?** List: O(V + E) space, good for sparse graphs. Matrix: O(V²) space, O(1) edge check, good for dense graphs.
44. **BFS vs DFS?** BFS explores by layers with a queue and finds shortest unweighted paths; DFS goes deep with a stack/recursion and suits cycle detection, topological order and components.
45. **When does Dijkstra fail?** With negative edge weights; use Bellman-Ford instead.
46. **Complexity of Dijkstra with a binary heap?** O((V + E) log V).
47. **What is topological sort?** A linear order of a DAG's nodes such that every edge goes from earlier to later; it exists only if there is no cycle.
48. **What do path compression and union by rank achieve?** Near-constant amortised time per union-find operation, O(α(n)).
49. **Kruskal vs Prim?** Kruskal sorts edges and uses union-find (good for sparse graphs); Prim grows one tree with a priority queue (good for dense graphs).

**Dynamic programming and greedy**

50. **What two properties signal DP?** Overlapping subproblems and optimal substructure.
51. **Memoisation vs tabulation?** Top-down recursion with a cache vs bottom-up table filling.
52. **How do you estimate DP complexity?** Number of states × work per state.
53. **When does greedy work?** When a locally optimal choice is provably part of some optimal solution (exchange argument), e.g. activity selection by earliest end time.
54. **Classic case where greedy fails?** Coin change with coins `[1, 3, 4]` and amount 6.
55. **Divide and conquer vs DP?** D&C subproblems are independent; DP subproblems overlap and are cached.

**.NET collection internals**

56. **`List<T>` default capacity and growth?** Starts empty (capacity 0), first `Add` allocates 4, then doubles.
57. **Why pre-size collections?** `new List<T>(n)` or `new Dictionary<K,V>(n)` avoids repeated resizing and copying.
58. **What does `CollectionsMarshal.AsSpan(list)` do?** Returns a `Span<T>` over the list's backing array for fast, allocation-free access; do not add or remove while holding it.
59. **`ConcurrentDictionary` vs `Dictionary` with a lock?** Concurrent dictionary uses fine-grained locking and lock-free reads for multi-threaded access; a single lock is simpler but serialises everything.
60. **What are `FrozenDictionary` and `FrozenSet`?** .NET 8+ read-only collections optimised at creation time for very fast lookups; ideal for static lookup tables.
61. **`ImmutableList<T>` vs `ReadOnlyCollection<T>`?** Immutable list is a persistent tree (modifications return new versions, O(log n)); read-only collection is just a wrapper view over a mutable list.

## 2. Coding Problems

Shared node types used below:

```csharp
public sealed class ListNode(int val, ListNode? next = null)
{
    public int Val = val;
    public ListNode? Next = next;
}

public sealed class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)
{
    public int Val = val;
    public TreeNode? Left = left, Right = right;
}
```

### Easy (10)

#### 1. Valid Anagram

**Statement:** Decide whether two lowercase strings contain exactly the same letters with the same counts. `"listen"`, `"silent"` → true; `"rat"`, `"car"` → false.

**Pattern:** Counting / hashing with a fixed 26-slot array.

```csharp
public static bool IsAnagram(string s, string t)
{
    if (s.Length != t.Length) return false;
    Span<int> counts = stackalloc int[26];
    for (int i = 0; i < s.Length; i++)
    {
        counts[s[i] - 'a']++;
        counts[t[i] - 'a']--;
    }
    foreach (int c in counts) if (c != 0) return false;
    return true;
}
```

**Complexity:** O(n) time, O(1) space. For Unicode, use a `Dictionary<char,int>` or `Rune`s.

#### 2. Best Time to Buy and Sell Stock

**Statement:** Given daily prices, choose one day to buy and a later day to sell to maximise profit (0 if no profit). `[7, 1, 5, 3, 6, 4]` → 5.

**Pattern:** Single pass tracking the minimum so far (a degenerate sliding window / Kadane variant).

```csharp
public static int MaxProfit(int[] prices)
{
    int minPrice = int.MaxValue, best = 0;
    foreach (int p in prices)
    {
        minPrice = Math.Min(minPrice, p);
        best = Math.Max(best, p - minPrice);
    }
    return best;
}
```

**Complexity:** O(n) time, O(1) space.

#### 3. Valid Parentheses

**Statement:** A string of `()[]{}` is valid if every opener is closed by the same type in the correct order. `"([]{})"` → true; `"(]"` → false; `"(("` → false.

**Pattern:** Stack.

```csharp
public static bool IsValid(string s)
{
    var stack = new Stack<char>();
    foreach (char c in s)
    {
        switch (c)
        {
            case '(': stack.Push(')'); break;     // push the expected closer
            case '[': stack.Push(']'); break;
            case '{': stack.Push('}'); break;
            default:
                if (stack.Count == 0 || stack.Pop() != c) return false;
                break;
        }
    }
    return stack.Count == 0;
}
```

**Complexity:** O(n) time, O(n) space.

#### 4. Reverse a Linked List

**Statement:** Reverse a singly linked list and return the new head. `1→2→3` → `3→2→1`.

**Pattern:** Pointer manipulation (prev/current/next).

```csharp
public static ListNode? Reverse(ListNode? head)
{
    ListNode? prev = null;
    while (head is not null)
    {
        var next = head.Next;
        head.Next = prev;
        prev = head;
        head = next;
    }
    return prev;
}
```

**Complexity:** O(n) time, O(1) space.

#### 5. Merge Two Sorted Lists

**Statement:** Splice two sorted linked lists into one sorted list. `1→2→4` + `1→3→4` → `1→1→2→3→4→4`.

**Pattern:** Two pointers with a dummy head.

```csharp
public static ListNode? MergeTwo(ListNode? a, ListNode? b)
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
```

**Complexity:** O(n + m) time, O(1) space.

#### 6. Linked List Cycle

**Statement:** Return whether following `Next` pointers ever revisits a node.

**Pattern:** Fast and slow pointers (Floyd).

```csharp
public static bool HasCycle(ListNode? head)
{
    ListNode? slow = head, fast = head;
    while (fast?.Next is not null)
    {
        slow = slow!.Next;
        fast = fast.Next.Next;
        if (ReferenceEquals(slow, fast)) return true;
    }
    return false;
}
```

**Complexity:** O(n) time, O(1) space.

#### 7. Maximum Depth of a Binary Tree

**Statement:** Return the number of nodes on the longest root-to-leaf path. Empty tree → 0.

**Pattern:** DFS post-order.

```csharp
public static int MaxDepth(TreeNode? root) =>
    root is null ? 0 : 1 + Math.Max(MaxDepth(root.Left), MaxDepth(root.Right));
```

**Complexity:** O(n) time, O(h) stack. For very deep trees use BFS counting levels.

#### 8. Invert a Binary Tree

**Statement:** Mirror a tree so every left child becomes a right child and vice versa.

**Pattern:** DFS, swap children.

```csharp
public static TreeNode? Invert(TreeNode? root)
{
    if (root is null) return null;
    (root.Left, root.Right) = (Invert(root.Right), Invert(root.Left));
    return root;
}
```

**Complexity:** O(n) time, O(h) space.

#### 9. Missing Number

**Statement:** An array holds `n` distinct numbers from `0..n` with one missing; find it. `[3, 0, 1]` → 2.

**Pattern:** Bit manipulation: XOR all indices and values; pairs cancel and the missing number remains.

```csharp
public static int MissingNumber(int[] nums)
{
    int x = nums.Length;
    for (int i = 0; i < nums.Length; i++) x ^= i ^ nums[i];
    return x;
}
```

Dry run `[3,0,1]`: `3 ^ (0^3) ^ (1^0) ^ (2^1)` = `2`. **Complexity:** O(n) time, O(1) space, no overflow (unlike the sum formula).

#### 10. First Bad Version

**Statement:** Versions `1..n` are good up to some point and bad after it. Given `isBad(v)`, find the first bad version with as few calls as possible.

**Pattern:** Binary search on a monotonic predicate (lower bound).

```csharp
public static int FirstBadVersion(int n, Func<int, bool> isBad)
{
    int lo = 1, hi = n;
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;              // avoids int overflow for n near int.MaxValue
        if (isBad(mid)) hi = mid; else lo = mid + 1;
    }
    return lo;
}
```

**Complexity:** O(log n) calls, O(1) space.

### Medium (14)

#### 11. Group Anagrams

**Statement:** Group words that are anagrams of each other. `["eat","tea","tan","ate","nat","bat"]` → `[[eat,tea,ate],[tan,nat],[bat]]`.

**Pattern:** Hash map keyed by a canonical form (sorted letters).

```csharp
public static IList<IList<string>> GroupAnagrams(string[] words)
{
    var groups = new Dictionary<string, IList<string>>();
    foreach (var w in words)
    {
        var chars = w.ToCharArray();
        Array.Sort(chars);
        var key = new string(chars);
        if (!groups.TryGetValue(key, out var list)) groups[key] = list = new List<string>();
        list.Add(w);
    }
    return [.. groups.Values];
}
```

**Complexity:** O(n · k log k) time for n words of length k; O(n · k) space. A 26-count key gives O(n · k).

#### 12. Product of Array Except Self

**Statement:** Return an array where each position holds the product of all other elements, without division. `[1, 2, 3, 4]` → `[24, 12, 8, 6]`.

**Pattern:** Prefix and suffix products.

```csharp
public static int[] ProductExceptSelf(int[] nums)
{
    int n = nums.Length;
    var result = new int[n];
    result[0] = 1;
    for (int i = 1; i < n; i++) result[i] = result[i - 1] * nums[i - 1];   // prefix
    int suffix = 1;
    for (int i = n - 1; i >= 0; i--)
    {
        result[i] *= suffix;
        suffix *= nums[i];
    }
    return result;
}
```

**Complexity:** O(n) time, O(1) extra space (output excluded).

#### 13. Longest Substring Without Repeating Characters

**Statement:** Length of the longest substring with all distinct characters. `"abcabcbb"` → 3; `"pwwkew"` → 3; `""` → 0.

**Pattern:** Sliding window with last-seen index.

```csharp
public static int LengthOfLongestSubstring(string s)
{
    var last = new Dictionary<char, int>();
    int left = 0, best = 0;
    for (int right = 0; right < s.Length; right++)
    {
        if (last.TryGetValue(s[right], out int prev) && prev >= left)
            left = prev + 1;                         // jump past the duplicate
        last[s[right]] = right;
        best = Math.Max(best, right - left + 1);
    }
    return best;
}
```

**Complexity:** O(n) time, O(min(n, alphabet)) space.

#### 14. Three Sum

**Statement:** Find all unique triplets summing to zero. `[-1, 0, 1, 2, -1, -4]` → `[[-1,-1,2],[-1,0,1]]`.

**Pattern:** Sort + two pointers, skipping duplicates.

```csharp
public static IList<IList<int>> ThreeSum(int[] nums)
{
    Array.Sort(nums);
    var result = new List<IList<int>>();
    for (int i = 0; i < nums.Length - 2 && nums[i] <= 0; i++)
    {
        if (i > 0 && nums[i] == nums[i - 1]) continue;
        int l = i + 1, r = nums.Length - 1;
        while (l < r)
        {
            int sum = nums[i] + nums[l] + nums[r];
            if (sum < 0) l++;
            else if (sum > 0) r--;
            else
            {
                result.Add([nums[i], nums[l], nums[r]]);
                while (l < r && nums[l] == nums[l + 1]) l++;
                while (l < r && nums[r] == nums[r - 1]) r--;
                l++; r--;
            }
        }
    }
    return result;
}
```

**Complexity:** O(n²) time, O(1) extra (ignoring sort and output).

#### 15. Top K Frequent Elements

**Statement:** Return the k most frequent values. `[1,1,1,2,2,3]`, k = 2 → `[1, 2]`.

**Pattern:** Counting + bucket sort by frequency (beats a heap's O(n log k)).

```csharp
public static int[] TopKFrequent(int[] nums, int k)
{
    var freq = new Dictionary<int, int>();
    foreach (int x in nums) freq[x] = freq.GetValueOrDefault(x) + 1;

    var buckets = new List<int>?[nums.Length + 1];          // index = frequency
    foreach (var (value, count) in freq) (buckets[count] ??= []).Add(value);

    var result = new List<int>(k);
    for (int f = buckets.Length - 1; f > 0 && result.Count < k; f--)
        if (buckets[f] is { } list)
            foreach (int v in list) { if (result.Count == k) break; result.Add(v); }
    return [.. result];
}
```

**Complexity:** O(n) time, O(n) space.

#### 16. Number of Islands

**Statement:** In a grid of `'1'` (land) and `'0'` (water), count groups of land connected horizontally or vertically.

**Pattern:** Grid BFS flood fill (mutating visited land to `'0'`).

```csharp
public static int NumIslands(char[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length, islands = 0;
    (int, int)[] dirs = [(1, 0), (-1, 0), (0, 1), (0, -1)];
    var q = new Queue<(int r, int c)>();
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
        {
            if (grid[r][c] != '1') continue;
            islands++;
            grid[r][c] = '0';
            q.Enqueue((r, c));
            while (q.Count > 0)
            {
                var (cr, cc) = q.Dequeue();
                foreach (var (dr, dc) in dirs)
                {
                    int nr = cr + dr, nc = cc + dc;
                    if (nr < 0 || nc < 0 || nr >= rows || nc >= cols || grid[nr][nc] != '1') continue;
                    grid[nr][nc] = '0';
                    q.Enqueue((nr, nc));
                }
            }
        }
    return islands;
}
```

**Complexity:** O(R·C) time, O(min(R, C)) queue in typical cases (O(R·C) worst). Copy the grid first if mutation is not allowed.

#### 17. Course Schedule

**Statement:** `n` courses and prerequisite pairs `[course, prereq]`. Can all courses be finished? `2, [[1,0]]` → true; `2, [[1,0],[0,1]]` → false.

**Pattern:** Topological sort (Kahn's algorithm); a cycle means impossible.

```csharp
public static bool CanFinish(int n, int[][] prerequisites)
{
    var adj = new List<int>[n];
    var indegree = new int[n];
    for (int i = 0; i < n; i++) adj[i] = [];
    foreach (var p in prerequisites) { adj[p[1]].Add(p[0]); indegree[p[0]]++; }

    var q = new Queue<int>();
    for (int i = 0; i < n; i++) if (indegree[i] == 0) q.Enqueue(i);
    int done = 0;
    while (q.Count > 0)
    {
        int u = q.Dequeue();
        done++;
        foreach (int v in adj[u]) if (--indegree[v] == 0) q.Enqueue(v);
    }
    return done == n;
}
```

**Complexity:** O(V + E) time and space.

#### 18. Rotting Oranges

**Statement:** In a grid, `2` = rotten, `1` = fresh, `0` = empty. Each minute rot spreads to adjacent fresh oranges. Minutes until none are fresh, or -1. `[[2,1,1],[1,1,0],[0,1,1]]` → 4.

**Pattern:** Multi-source BFS by levels.

```csharp
public static int OrangesRotting(int[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length, fresh = 0, minutes = 0;
    var q = new Queue<(int r, int c)>();
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            if (grid[r][c] == 2) q.Enqueue((r, c));
            else if (grid[r][c] == 1) fresh++;

    (int, int)[] dirs = [(1, 0), (-1, 0), (0, 1), (0, -1)];
    while (q.Count > 0 && fresh > 0)
    {
        minutes++;
        for (int size = q.Count; size > 0; size--)          // one BFS level = one minute
        {
            var (r, c) = q.Dequeue();
            foreach (var (dr, dc) in dirs)
            {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nc < 0 || nr >= rows || nc >= cols || grid[nr][nc] != 1) continue;
                grid[nr][nc] = 2;
                fresh--;
                q.Enqueue((nr, nc));
            }
        }
    }
    return fresh == 0 ? minutes : -1;
}
```

**Complexity:** O(R·C) time and space.

#### 19. Search in Rotated Sorted Array

**Statement:** A sorted array of distinct values was rotated at an unknown pivot. Find a target's index or -1 in O(log n). `[4,5,6,7,0,1,2]`, 0 → 4.

**Pattern:** Modified binary search: one half is always sorted.

```csharp
public static int SearchRotated(int[] a, int target)
{
    int lo = 0, hi = a.Length - 1;
    while (lo <= hi)
    {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] == target) return mid;
        if (a[lo] <= a[mid])                                  // left half sorted
        {
            if (a[lo] <= target && target < a[mid]) hi = mid - 1; else lo = mid + 1;
        }
        else                                                  // right half sorted
        {
            if (a[mid] < target && target <= a[hi]) lo = mid + 1; else hi = mid - 1;
        }
    }
    return -1;
}
```

**Complexity:** O(log n) time, O(1) space.

#### 20. Validate a Binary Search Tree

**Statement:** Check that every node's value is strictly greater than all values in its left subtree and strictly less than all in its right subtree.

**Pattern:** DFS with value bounds (checking only immediate children is the classic bug).

```csharp
public static bool IsValidBst(TreeNode? root) => Check(root, long.MinValue, long.MaxValue);

static bool Check(TreeNode? node, long low, long high) =>
    node is null ||
    (node.Val > low && node.Val < high &&
     Check(node.Left, low, node.Val) &&
     Check(node.Right, node.Val, high));
```

**Complexity:** O(n) time, O(h) space. `long` bounds handle nodes equal to `int.MinValue`/`int.MaxValue`.

#### 21. Lowest Common Ancestor of a Binary Tree

**Statement:** Given two nodes in a (not necessarily search) binary tree, return their deepest common ancestor; a node can be its own ancestor.

**Pattern:** DFS post-order: report which targets each subtree contains.

```csharp
public static TreeNode? Lca(TreeNode? root, TreeNode p, TreeNode q)
{
    if (root is null || root == p || root == q) return root;
    var left = Lca(root.Left, p, q);
    var right = Lca(root.Right, p, q);
    if (left is not null && right is not null) return root;   // p and q split here
    return left ?? right;
}
```

**Complexity:** O(n) time, O(h) space. In a BST, walk down from the root using values: O(h).

#### 22. Merge Intervals

**Statement:** Merge all overlapping intervals. `[[1,3],[2,6],[8,10],[15,18]]` → `[[1,6],[8,10],[15,18]]`.

**Pattern:** Sort by start, then greedy merge.

```csharp
public static int[][] Merge(int[][] intervals)
{
    Array.Sort(intervals, (a, b) => a[0].CompareTo(b[0]));
    var merged = new List<int[]>();
    foreach (var cur in intervals)
    {
        if (merged.Count > 0 && cur[0] <= merged[^1][1])
            merged[^1][1] = Math.Max(merged[^1][1], cur[1]);   // overlap: extend
        else
            merged.Add([cur[0], cur[1]]);
    }
    return [.. merged];
}
```

**Complexity:** O(n log n) time, O(n) output.

#### 23. Daily Temperatures

**Statement:** For each day, how many days until a warmer temperature (0 if never). `[73,74,75,71,69,72,76,73]` → `[1,1,4,2,1,1,0,0]`.

**Pattern:** Monotonic decreasing stack of indices.

```csharp
public static int[] DailyTemperatures(int[] temps)
{
    var answer = new int[temps.Length];
    var stack = new Stack<int>();
    for (int i = 0; i < temps.Length; i++)
    {
        while (stack.Count > 0 && temps[stack.Peek()] < temps[i])
        {
            int j = stack.Pop();
            answer[j] = i - j;
        }
        stack.Push(i);
    }
    return answer;
}
```

**Complexity:** O(n) time (each index pushed and popped once), O(n) space.

#### 24. Permutations

**Statement:** Return all orderings of an array of distinct integers. `[1,2,3]` → 6 permutations.

**Pattern:** Backtracking with a used-flags array.

```csharp
public static IList<IList<int>> Permute(int[] nums)
{
    var result = new List<IList<int>>();
    var path = new List<int>(nums.Length);
    var used = new bool[nums.Length];
    Backtrack();
    return result;

    void Backtrack()
    {
        if (path.Count == nums.Length) { result.Add([.. path]); return; }
        for (int i = 0; i < nums.Length; i++)
        {
            if (used[i]) continue;
            used[i] = true; path.Add(nums[i]);           // choose
            Backtrack();                                  // explore
            used[i] = false; path.RemoveAt(path.Count - 1); // un-choose
        }
    }
}
```

**Complexity:** O(n · n!) time, O(n) recursion space plus output.

### Hard (6)

#### 25. Trapping Rain Water

**Statement:** Bars of given heights; how much water is trapped after rain? `[0,1,0,2,1,0,1,3,2,1,2,1]` → 6.

**Pattern:** Two pointers with running left and right maxima. Water above a bar = `min(maxLeft, maxRight) - height`; process the side with the smaller max because that side's bound is known.

```csharp
public static int Trap(int[] h)
{
    int l = 0, r = h.Length - 1, leftMax = 0, rightMax = 0, water = 0;
    while (l < r)
    {
        if (h[l] < h[r])
        {
            leftMax = Math.Max(leftMax, h[l]);
            water += leftMax - h[l];
            l++;
        }
        else
        {
            rightMax = Math.Max(rightMax, h[r]);
            water += rightMax - h[r];
            r--;
        }
    }
    return water;
}
```

**Complexity:** O(n) time, O(1) space.

#### 26. Merge k Sorted Lists

**Statement:** Merge k sorted linked lists into one sorted list.

**Pattern:** Min-heap of current heads.

```csharp
public static ListNode? MergeKLists(ListNode?[] lists)
{
    var pq = new PriorityQueue<ListNode, int>();
    foreach (var node in lists) if (node is not null) pq.Enqueue(node, node.Val);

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
```

**Complexity:** O(N log k) time for N total nodes, O(k) heap space. Alternative: divide and conquer pairwise merging, same complexity.

#### 27. Sliding Window Maximum

**Statement:** For each window of size k, return its maximum. `[1,3,-1,-3,5,3,6,7]`, k = 3 → `[3,3,5,5,6,7]`.

**Pattern:** Monotonic deque of indices with decreasing values.

```csharp
public static int[] MaxSlidingWindow(int[] nums, int k)
{
    var result = new int[nums.Length - k + 1];
    var dq = new LinkedList<int>();                          // indices; front = max
    for (int i = 0; i < nums.Length; i++)
    {
        if (dq.Count > 0 && dq.First!.Value <= i - k) dq.RemoveFirst();       // out of window
        while (dq.Count > 0 && nums[dq.Last!.Value] <= nums[i]) dq.RemoveLast(); // useless smaller
        dq.AddLast(i);
        if (i >= k - 1) result[i - k + 1] = nums[dq.First!.Value];
    }
    return result;
}
```

**Complexity:** O(n) time, O(k) space. (`LinkedList<T>` acts as a deque; a circular array of size k is faster.)

#### 28. Minimum Window Substring

**Statement:** Find the shortest substring of `s` containing every character of `t` (with multiplicity). `"ADOBECODEBANC"`, `"ABC"` → `"BANC"`; none → `""`.

**Pattern:** Variable sliding window with a "missing" counter.

```csharp
public static string MinWindow(string s, string t)
{
    if (t.Length == 0 || s.Length < t.Length) return "";
    var need = new Dictionary<char, int>();
    foreach (char c in t) need[c] = need.GetValueOrDefault(c) + 1;

    int missing = t.Length, left = 0, bestStart = 0, bestLen = int.MaxValue;
    for (int right = 0; right < s.Length; right++)
    {
        if (need.TryGetValue(s[right], out int n))
        {
            if (n > 0) missing--;
            need[s[right]] = n - 1;                          // negative = surplus
        }
        while (missing == 0)                                 // window valid: shrink
        {
            if (right - left + 1 < bestLen) { bestLen = right - left + 1; bestStart = left; }
            if (need.TryGetValue(s[left], out int m))
            {
                need[s[left]] = m + 1;
                if (m + 1 > 0) missing++;
            }
            left++;
        }
    }
    return bestLen == int.MaxValue ? "" : s.Substring(bestStart, bestLen);
}
```

**Complexity:** O(|s| + |t|) time, O(alphabet) space.

#### 29. Largest Rectangle in Histogram

**Statement:** Bars of width 1; find the area of the largest rectangle. `[2,1,5,6,2,3]` → 10 (bars 5 and 6, height 5).

**Pattern:** Monotonic increasing stack; when a bar is popped, the current index is its right boundary and the new stack top its left boundary.

```csharp
public static int LargestRectangle(int[] heights)
{
    var stack = new Stack<int>();
    int best = 0;
    for (int i = 0; i <= heights.Length; i++)
    {
        int h = i == heights.Length ? 0 : heights[i];       // sentinel 0 flushes the stack
        while (stack.Count > 0 && heights[stack.Peek()] > h)
        {
            int height = heights[stack.Pop()];
            int left = stack.Count == 0 ? -1 : stack.Peek();
            best = Math.Max(best, height * (i - left - 1));
        }
        stack.Push(i);
    }
    return best;
}
```

**Complexity:** O(n) time, O(n) space.

#### 30. Word Ladder

**Statement:** Transform `begin` into `end` changing one letter at a time, every intermediate word in a dictionary. Return the number of words in the shortest sequence, or 0. `hit → cog` with `[hot,dot,dog,lot,log,cog]` → 5 (`hit, hot, dot, dog, cog`).

**Pattern:** BFS on an implicit graph (neighbours generated by changing each letter).

```csharp
public static int LadderLength(string begin, string end, IList<string> wordList)
{
    var words = new HashSet<string>(wordList);
    if (!words.Contains(end)) return 0;
    var q = new Queue<string>();
    q.Enqueue(begin);
    words.Remove(begin);
    for (int steps = 1; q.Count > 0; steps++)
    {
        for (int size = q.Count; size > 0; size--)
        {
            var chars = q.Dequeue().ToCharArray();
            if (new string(chars) == end) return steps;
            for (int i = 0; i < chars.Length; i++)
            {
                char original = chars[i];
                for (char c = 'a'; c <= 'z'; c++)
                {
                    if (c == original) continue;
                    chars[i] = c;
                    var next = new string(chars);
                    if (words.Remove(next)) q.Enqueue(next);   // Remove doubles as "visited"
                }
                chars[i] = original;
            }
        }
    }
    return 0;
}
```

**Complexity:** O(N · L · 26) word generations, each O(L) to build and hash: O(N · L² · 26) time, O(N · L) space. Bidirectional BFS cuts the explored frontier dramatically.

## 3. Mock Interview Plan

### 3.1 Four-week study schedule by pattern

| Week | Days 1–2 | Days 3–4 | Days 5–6 | Day 7 |
| --- | --- | --- | --- | --- |
| 1: Foundations | Big-O, arrays, strings, hashing (problems 1, 9, 11, 12) | Two pointers, sliding window (2, 13, 14) | Prefix sums, binary search (10, 19) | Timed mock: 2 easy + 1 medium in 60 min |
| 2: Linear structures and trees | Linked lists (4, 5, 6, 26) | Stacks, queues, monotonic stack (3, 23, 29) | Trees, traversals, BST (7, 8, 20, 21) | Mock: 1 easy + 2 medium |
| 3: Graphs and search | BFS/DFS, grids (16, 18) | Topological sort, union-find (17) | Shortest paths, implicit graphs (30), heaps (15, 26) | Mock: 2 medium |
| 4: Advanced | Backtracking (24), greedy (22) | DP I and II (practice from those pages) | Hard mix (25, 27, 28) | Two full mocks with a partner; review weak patterns |

**Daily routine:** 20 minutes reviewing one pattern's template from Problem-Solving Patterns Cheat Sheet, 60–90 minutes solving 2–3 problems under a timer, 15 minutes writing a one-line "key insight" for each problem in a log. Re-solve any problem you could not finish after 3 days without looking.

### 3.2 How to talk through a solution

1. **Clarify** (2–3 min): restate, ask about input size, duplicates, negatives, empty input, expected output format.
2. **Example** (2 min): walk one normal example and one edge case on the whiteboard.
3. **Brute force** (1–2 min): describe it and its complexity; this shows you can always produce something.
4. **Optimise** (3–5 min): name the bottleneck ("the inner loop rescans; a hash map makes it O(1)"), pick a pattern, and get the interviewer's agreement.
5. **Code** (15–20 min): narrate intent, not syntax ("left marks the start of the valid window").
6. **Test** (3–5 min): dry run your actual code with variables in a table; then edge cases.
7. **Analyse** (1 min): time and space, and what you would change for larger data or streaming input.

**Useful phrases:** "Let me make sure I understand...", "The naive approach is O(n²) because...", "The key observation is...", "I'll handle the empty case up front", "Let me trace this with the example".

### 3.3 Time management for a 45-minute round

| Minutes | Activity |
| --- | --- |
| 0–5 | Clarify and examples |
| 5–10 | Brute force, optimised idea, agreement |
| 10–30 | Code |
| 30–38 | Dry run and fix bugs |
| 38–45 | Complexity, follow-ups, your questions |

**If stuck for more than 3–4 minutes:** say what you are considering, try a smaller example, try sorting, try a hash map, or ask for a hint. A hint taken early beats silence. If time runs short, finish a working simpler solution and explain the optimisation verbally.

## 4. Checklist

- [ ] Answer the 60 concept questions aloud without notes
- [ ] State Big-O of every operation on array, list, hash map, heap, BST, trie and graph traversals
- [ ] Solve all 10 easy problems in under 10 minutes each
- [ ] Solve the 14 medium problems in under 25 minutes each
- [ ] Solve at least 4 of the 6 hard problems in under 40 minutes each
- [ ] Map any new problem to a pattern using the clue table in Problem-Solving Patterns Cheat Sheet
- [ ] Write BFS, DFS, binary search, union-find, Dijkstra, backtracking and DP templates from memory
- [ ] Explain how `List<T>`, `Dictionary<TKey,TValue>` and `PriorityQueue<TElement,TPriority>` work internally
- [ ] Complete the 4-week schedule with a log of key insights
- [ ] Do at least four timed mock interviews, speaking throughout
- [ ] Always finish with a dry run on your code, edge cases and a complexity statement
