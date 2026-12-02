# Problem-Solving Patterns Cheat Sheet

A one-page map from "what the problem says" to "which technique to reach for", the complexity you can afford for a given input size, and copy-ready C# templates for every major pattern in this section. Use it as the last page you skim before an interview.

## 1. Clue in the Problem → Pattern → Page

| # | Clue in the problem | Pattern | Page |
| --- | --- | --- | --- |
| 1 | Sorted array, find a pair/triplet with a target sum | Two pointers from both ends | Two Pointers |
| 2 | Remove duplicates / partition in place | Two pointers (slow/fast write index) | Two Pointers |
| 3 | Linked list cycle, middle node, k-th from end | Fast and slow pointers | Linked Lists |
| 4 | Longest/shortest contiguous subarray or substring with a condition | Sliding window (variable size) | Sliding Window |
| 5 | Fixed-size window average/max | Sliding window (fixed size) | Sliding Window |
| 6 | Sum of a range, many queries, no updates | Prefix sums | Prefix Sums & Difference Arrays |
| 7 | Count subarrays with sum = k (negatives allowed) | Prefix sum + hash map of counts | Prefix Sums & Difference Arrays |
| 8 | Many range increments, read once at the end | Difference array | Prefix Sums & Difference Arrays |
| 9 | Range queries **with updates** | Fenwick tree / segment tree | Advanced Trees: Segment Trees & Fenwick Trees |
| 10 | "Have I seen this before?", counting, grouping | Hash set / dictionary | Hash Tables |
| 11 | Sorted input, or monotonic yes/no answer | Binary search (on index or on answer) | Binary Search |
| 12 | "Minimise the maximum" / "smallest capacity that works" | Binary search on the answer | Binary Search |
| 13 | Top k, k-th largest, k closest | Heap of size k, or quickselect | Heaps & Priority Queues, Divide & Conquer |
| 14 | Merge k sorted lists/streams | Min-heap of heads | Heaps & Priority Queues |
| 15 | Running median | Two heaps (max-heap low, min-heap high) | Heaps & Priority Queues |
| 16 | Next greater/smaller element, span, histogram | Monotonic stack | Stacks |
| 17 | Sliding window maximum | Monotonic deque | Queues & Deques |
| 18 | Matching brackets, undo, evaluate expression | Stack | Stacks |
| 19 | All combinations / permutations / subsets | Backtracking | Backtracking |
| 20 | Place items under constraints (N-Queens, Sudoku) | Backtracking with pruning | Backtracking |
| 21 | Count ways, min/max cost with choices at each step | Dynamic programming | Dynamic Programming I: Foundations |
| 22 | Two strings compared (common, edit, match) | 2D DP on prefixes | Dynamic Programming II: Classic Problems |
| 23 | Choose items under a weight/budget | Knapsack DP | Dynamic Programming II: Classic Problems |
| 24 | Locally best choice is provably safe (intervals, deadlines) | Greedy, often after sorting | Greedy Algorithms |
| 25 | Overlapping intervals, meeting rooms | Sort by start (merge) or by end (select); heap of end times | Greedy Algorithms |
| 26 | Dependencies, build order, prerequisites | Topological sort (Kahn's BFS) | Topological Sort & Cycle Detection |
| 27 | Detect a cycle in a directed graph | DFS with three colours or Kahn's count | Topological Sort & Cycle Detection |
| 28 | Shortest path, unweighted graph or grid | BFS | BFS & DFS |
| 29 | Shortest path, non-negative weights | Dijkstra with `PriorityQueue` | Shortest Paths |
| 30 | Shortest path with negative weights | Bellman-Ford | Shortest Paths |
| 31 | Edge weights only 0 or 1 | 0-1 BFS with a deque | Shortest Paths |
| 32 | Connected components, islands, flood fill | DFS/BFS, or union-find | BFS & DFS |
| 33 | Dynamic connectivity, "are these connected", redundant edge | Union-find | Union-Find & Minimum Spanning Trees |
| 34 | Connect all nodes at minimum cost | Kruskal / Prim MST | Union-Find & Minimum Spanning Trees |
| 35 | Prefix search, autocomplete, word dictionary | Trie | Tries |
| 36 | Max XOR of a pair | Bitwise trie | Tries, Bit Manipulation |
| 37 | Single number, subsets as masks, power of two | Bit manipulation | Bit Manipulation |
| 38 | Tree path, depth, subtree aggregate | DFS (post-order returns values) | Tree Traversals |
| 39 | Level by level, right side view | BFS with level size | Tree Traversals |
| 40 | Sorted order from a BST, k-th smallest | In-order traversal | Binary Search Trees |
| 41 | Ordered set with floor/ceiling | `SortedSet<T>` / balanced BST | Balanced Trees |
| 42 | LRU / LFU cache | Dictionary + doubly linked list | Capstone: Building a Mini Collections Library |
| 43 | k-th element / power / inversions with halving | Divide and conquer | Divide & Conquer |
| 44 | Cyclic sort: array holds values 1..n | Place each value at index value-1 | No dedicated page (an in-place array trick like those in Arrays in Depth) |
| 45 | Palindromes | Expand around centre, or two pointers | Strings & StringBuilder for DSA |

**When nothing matches:** brute force first, state its complexity, then ask "what work is repeated?" (cache it: hash map or DP) and "what order would make this easy?" (sort it).

## 2. Complexity Targets from Input Size

A typical judge or interview budget is roughly 10⁸ simple operations per second. Read the constraints and work backwards.

| Max n | Affordable complexity | Typical techniques |
| --- | --- | --- |
| n ≤ 10–12 | O(n!) | Permutations, brute-force backtracking |
| n ≤ 20–25 | O(2^n), O(2^n · n) | Subsets, bitmask DP, meet in the middle (n ≤ 40) |
| n ≤ 100–500 | O(n³) | Floyd-Warshall, interval DP |
| n ≤ 10³–10⁴ | O(n²) | 2D DP, nested loops, LCS/edit distance |
| n ≤ 10⁵–10⁶ | O(n log n) or O(n) | Sorting, heaps, binary search, two pointers, sliding window, hashing |
| n ≤ 10⁸ | O(n) with tiny constants, or O(log n) | Single pass, math |
| n ≥ 10⁹ (value, not array) | O(log n) or O(√n) | Binary search on answer, fast power, prime checks |

**Other hints from constraints**

- Values up to 10⁹ and sums of many: use `long`.
- "Return modulo 10⁹+7": counting DP or combinatorics.
- Values in a small range (0..100): counting sort or array buckets instead of a dictionary.
- Grid up to 1000 × 1000: 10⁶ cells, BFS/DFS O(R·C) is fine; recursion depth may not be (use an explicit stack).

## 3. C# Templates

### 3.1 Two pointers (sorted, pair sum)

```csharp
static (int, int)? PairWithSum(int[] sorted, int target)
{
    int l = 0, r = sorted.Length - 1;
    while (l < r)
    {
        int sum = sorted[l] + sorted[r];
        if (sum == target) return (l, r);
        if (sum < target) l++; else r--;
    }
    return null;
}
```

### 3.2 Sliding window (variable size)

```csharp
// Longest substring with at most k distinct characters
static int LongestWithKDistinct(string s, int k)
{
    var count = new Dictionary<char, int>();
    int left = 0, best = 0;
    for (int right = 0; right < s.Length; right++)
    {
        count[s[right]] = count.GetValueOrDefault(s[right]) + 1;      // expand
        while (count.Count > k)                                       // shrink while invalid
        {
            if (--count[s[left]] == 0) count.Remove(s[left]);
            left++;
        }
        best = Math.Max(best, right - left + 1);                      // window is valid here
    }
    return best;
}
```

### 3.3 Prefix sum + hash map (count subarrays summing to k)

```csharp
static int SubarraySum(int[] nums, int k)
{
    var seen = new Dictionary<int, int> { [0] = 1 };
    int sum = 0, count = 0;
    foreach (int x in nums)
    {
        sum += x;
        count += seen.GetValueOrDefault(sum - k);
        seen[sum] = seen.GetValueOrDefault(sum) + 1;
    }
    return count;
}
```

### 3.4 Binary search: lower bound and search on answer

```csharp
// First index i with a[i] >= target (a.Length if none)
static int LowerBound(int[] a, int target)
{
    int lo = 0, hi = a.Length;                  // half-open [lo, hi)
    while (lo < hi)
    {
        int mid = lo + (hi - lo) / 2;           // no overflow
        if (a[mid] < target) lo = mid + 1; else hi = mid;
    }
    return lo;
}

// Smallest x in [lo, hi] with Feasible(x) == true (Feasible is monotonic false..true)
static long SearchAnswer(long lo, long hi, Func<long, bool> feasible)
{
    while (lo < hi)
    {
        long mid = lo + (hi - lo) / 2;
        if (feasible(mid)) hi = mid; else lo = mid + 1;
    }
    return lo;
}
```

### 3.5 BFS on a grid (shortest steps)

```csharp
static int ShortestPath(char[][] grid, (int r, int c) start, (int r, int c) goal)
{
    int rows = grid.Length, cols = grid[0].Length;
    var dist = new int[rows, cols];
    for (int r = 0; r < rows; r++) for (int c = 0; c < cols; c++) dist[r, c] = -1;
    (int dr, int dc)[] dirs = [(1, 0), (-1, 0), (0, 1), (0, -1)];
    var q = new Queue<(int r, int c)>();
    q.Enqueue(start);
    dist[start.r, start.c] = 0;
    while (q.Count > 0)
    {
        var (r, c) = q.Dequeue();
        if ((r, c) == goal) return dist[r, c];
        foreach (var (dr, dc) in dirs)
        {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
            if (grid[nr][nc] == '#' || dist[nr, nc] != -1) continue;
            dist[nr, nc] = dist[r, c] + 1;          // mark when ENQUEUED, not when dequeued
            q.Enqueue((nr, nc));
        }
    }
    return -1;
}
```

### 3.6 DFS on a graph (iterative, components)

```csharp
static int CountComponents(int n, List<int>[] adj)
{
    var seen = new bool[n];
    int components = 0;
    var stack = new Stack<int>();
    for (int s = 0; s < n; s++)
    {
        if (seen[s]) continue;
        components++;
        seen[s] = true;
        stack.Push(s);
        while (stack.Count > 0)
        {
            int u = stack.Pop();
            foreach (int v in adj[u])
                if (!seen[v]) { seen[v] = true; stack.Push(v); }
        }
    }
    return components;
}
```

### 3.7 Topological sort (Kahn's algorithm)

```csharp
static List<int>? TopoSort(int n, (int from, int to)[] edges)
{
    var adj = new List<int>[n];
    var indegree = new int[n];
    for (int i = 0; i < n; i++) adj[i] = [];
    foreach (var (u, v) in edges) { adj[u].Add(v); indegree[v]++; }

    var q = new Queue<int>();
    for (int i = 0; i < n; i++) if (indegree[i] == 0) q.Enqueue(i);
    var order = new List<int>(n);
    while (q.Count > 0)
    {
        int u = q.Dequeue();
        order.Add(u);
        foreach (int v in adj[u]) if (--indegree[v] == 0) q.Enqueue(v);
    }
    return order.Count == n ? order : null;          // null = cycle
}
```

### 3.8 Dijkstra

```csharp
static long[] Dijkstra(int n, List<(int to, int w)>[] adj, int src)
{
    var dist = new long[n];
    Array.Fill(dist, long.MaxValue);
    dist[src] = 0;
    var pq = new PriorityQueue<int, long>();
    pq.Enqueue(src, 0);
    while (pq.TryDequeue(out int u, out long d))
    {
        if (d > dist[u]) continue;                   // stale entry (lazy deletion)
        foreach (var (v, w) in adj[u])
        {
            long nd = d + w;
            if (nd < dist[v]) { dist[v] = nd; pq.Enqueue(v, nd); }
        }
    }
    return dist;
}
```

### 3.9 Union-find (path compression + union by size)

```csharp
public sealed class DisjointSet
{
    private readonly int[] _parent, _size;
    public int Sets { get; private set; }
    public DisjointSet(int n)
    {
        _parent = new int[n]; _size = new int[n]; Sets = n;
        for (int i = 0; i < n; i++) { _parent[i] = i; _size[i] = 1; }
    }
    public int Find(int x)
    {
        while (_parent[x] != x) { _parent[x] = _parent[_parent[x]]; x = _parent[x]; }  // path halving
        return x;
    }
    public bool Union(int a, int b)
    {
        int ra = Find(a), rb = Find(b);
        if (ra == rb) return false;                  // already connected (cycle edge)
        if (_size[ra] < _size[rb]) (ra, rb) = (rb, ra);
        _parent[rb] = ra; _size[ra] += _size[rb]; Sets--;
        return true;
    }
}
```

### 3.10 Backtracking (subsets / combinations)

```csharp
static List<List<int>> Subsets(int[] nums)
{
    var result = new List<List<int>>();
    var path = new List<int>();
    Backtrack(0);
    return result;

    void Backtrack(int start)
    {
        result.Add([.. path]);                       // record a copy of the current choice
        for (int i = start; i < nums.Length; i++)
        {
            path.Add(nums[i]);                       // choose
            Backtrack(i + 1);                        // explore
            path.RemoveAt(path.Count - 1);           // un-choose
        }
    }
}
```

### 3.11 DP: 1D and 2D

```csharp
// 1D: dp[i] from dp[i-1], dp[i-2]
static int OneD(int[] nums)
{
    int prev2 = 0, prev1 = 0;
    foreach (int x in nums) (prev2, prev1) = (prev1, Math.Max(prev1, prev2 + x));
    return prev1;
}

// 2D: dp on two string prefixes
static int TwoD(string a, string b)
{
    var dp = new int[a.Length + 1, b.Length + 1];
    for (int i = 1; i <= a.Length; i++)
        for (int j = 1; j <= b.Length; j++)
            dp[i, j] = a[i - 1] == b[j - 1] ? dp[i - 1, j - 1] + 1 : Math.Max(dp[i - 1, j], dp[i, j - 1]);
    return dp[a.Length, b.Length];
}

// Memoised recursion with tuple keys
static long CountPaths(int r, int c, Dictionary<(int, int), long> memo)
{
    if (r == 0 || c == 0) return 1;
    if (memo.TryGetValue((r, c), out long v)) return v;
    return memo[(r, c)] = CountPaths(r - 1, c, memo) + CountPaths(r, c - 1, memo);
}
```

### 3.12 Monotonic stack (next greater element)

```csharp
static int[] NextGreater(int[] a)
{
    var result = new int[a.Length];
    Array.Fill(result, -1);
    var stack = new Stack<int>();                    // indices with decreasing values
    for (int i = 0; i < a.Length; i++)
    {
        while (stack.Count > 0 && a[stack.Peek()] < a[i])
            result[stack.Pop()] = a[i];
        stack.Push(i);
    }
    return result;
}
```

### 3.13 Heap top-K (k largest claims)

```csharp
public readonly record struct Claim(int Id, decimal Amount);

static List<Claim> TopK(IEnumerable<Claim> claims, int k)
{
    var heap = new PriorityQueue<Claim, decimal>();  // min-heap by amount
    foreach (var c in claims)
    {
        heap.Enqueue(c, c.Amount);
        if (heap.Count > k) heap.Dequeue();          // drop the smallest
    }
    var result = new List<Claim>(heap.Count);
    while (heap.Count > 0) result.Add(heap.Dequeue());
    result.Reverse();                                // largest first
    return result;
}
// Claims 1001..1007 with k = 3 -> 1005 (250000), 1002 (120000), 1004 (85000)
```

### 3.14 Trie

```csharp
public sealed class Trie
{
    private sealed class Node { public readonly Dictionary<char, Node> Next = []; public bool End; }
    private readonly Node _root = new();

    public void Insert(string word)
    {
        var n = _root;
        foreach (char ch in word)
        {
            if (!n.Next.TryGetValue(ch, out var child)) n.Next[ch] = child = new Node();
            n = child;
        }
        n.End = true;
    }

    public bool StartsWith(string prefix) => Walk(prefix) is not null;
    public bool Contains(string word) => Walk(word)?.End == true;

    private Node? Walk(string s)
    {
        var n = _root;
        foreach (char ch in s)
        {
            if (!n.Next.TryGetValue(ch, out var next)) return null;
            n = next;
        }
        return n;
    }
}
```

## 4. Interview-Day Checklist

**Before coding (5–8 minutes)**

1. Restate the problem in your own words and confirm the input/output types.
2. Ask about constraints: size of n, value ranges, negatives, duplicates, sorted or not, empty input.
3. Work one example by hand, then an edge case.
4. State the brute force and its complexity out loud.
5. Map clues to a pattern (section 1) and target complexity (section 2).
6. Agree on the approach with the interviewer before typing.

**While coding (15–20 minutes)**

7. Use clear names (`left`, `right`, `windowStart`), small helpers, and early returns for edge cases.
8. Narrate key decisions: "I mark visited when enqueuing to avoid duplicates".
9. Prefer the simplest correct structure: `Dictionary`, `HashSet`, `Queue`, `PriorityQueue`.

**After coding (5 minutes)**

10. Dry run your code (not your idea) on the example, tracking variables.
11. Run edge cases mentally.
12. State final time and space complexity, then mention possible optimisations or trade-offs.

## 5. Common Edge Cases

| Category | Cases to test |
| --- | --- |
| Size | Empty input, one element, two elements, maximum size |
| Values | All equal, all negative, zeros, `int.MaxValue`/`int.MinValue`, overflow in sums or `mid` |
| Order | Already sorted, reverse sorted, many duplicates |
| Strings | Empty string, single char, all same char, case sensitivity, Unicode/surrogates, spaces |
| Linked lists | Null head, one node, cycle, removing the head or tail |
| Trees | Null root, single node, skewed tree (depth = n), duplicates in a BST |
| Graphs | Disconnected components, self-loops, parallel edges, cycles, unreachable target |
| Grids | 1 × 1, single row or column, start equals goal, blocked start |
| k parameters | k = 0, k = 1, k = n, k > n |
| Results | No valid answer (-1/empty), multiple valid answers (which one is expected?) |

## 6. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Read the constraints first: n tells you the complexity budget before you choose a pattern.
- Contiguous + condition → sliding window (non-negative values) or prefix sums with a hash map (negatives).
- Sorted or monotonic → binary search; "minimise the maximum" → binary search on the answer.
- Top/k-th → heap of size k or quickselect; merge k streams → min-heap.
- Next greater/smaller → monotonic stack.
- All combinations → backtracking; count/min/max with choices → DP; provably safe local choice → greedy.
- Unweighted shortest path → BFS; weighted non-negative → Dijkstra; dependencies → topological sort; connectivity → union-find.
- Prefix queries → trie; range queries with updates → Fenwick or segment tree.
- Always state brute force, then optimise by caching repeated work or sorting.
- Finish with a dry run on your actual code and a list of edge cases.

**Cheat sheet**

```csharp
int mid = lo + (hi - lo) / 2;                                   // safe midpoint
count[c] = count.GetValueOrDefault(c) + 1;                      // frequency map
var pq = new PriorityQueue<T, int>();                           // min-heap; max-heap: Comparer<int>.Create((a, b) => b.CompareTo(a))
(int, int)[] dirs = [(1, 0), (-1, 0), (0, 1), (0, -1)];         // grid directions
var memo = new Dictionary<(int, int), long>();                  // tuple-key memo
result.Add([.. path]);                                          // copy in backtracking
while (st.Count > 0 && a[st.Peek()] < a[i]) res[st.Pop()] = a[i]; // monotonic stack
if (d > dist[u]) continue;                                      // Dijkstra stale skip
_parent[x] = _parent[_parent[x]];                               // path halving
Array.Sort(arr, (a, b) => a[0].CompareTo(b[0]));                // sort intervals by start
```

**Checklist**

- [ ] Map 10 random problem statements to a pattern in under 30 seconds each
- [ ] Recite the n → complexity table
- [ ] Write lower bound and binary search on answer from memory
- [ ] Write grid BFS, Kahn's topo sort and Dijkstra from memory
- [ ] Write union-find with path compression and union by size
- [ ] Write the backtracking subsets template and explain the copy
- [ ] Write the monotonic stack and heap top-K templates
- [ ] Follow the interview-day checklist on a mock problem
- [ ] List edge cases for arrays, strings, trees and graphs without notes

**Interview questions (short answers)**

1. **How do you pick an algorithm quickly?** Read constraints for the complexity budget, then match clues (sorted, contiguous, top-k, dependencies) to a pattern.
2. **Sliding window vs prefix sums?** Sliding window needs a monotonic condition (usually non-negative values); prefix sums with a hash map also handle negatives.
3. **When is binary search on the answer applicable?** When feasibility is monotonic in the answer: if x works, every larger x works.
4. **Heap vs quickselect for top-k?** Heap is O(n log k), streams well and does not mutate; quickselect is O(n) average but mutates and needs all data.
5. **BFS vs DFS for shortest path?** BFS gives the shortest path in unweighted graphs; DFS does not.
6. **Why mark visited when enqueuing in BFS?** It prevents the same node being enqueued many times.
7. **Union-find vs DFS for connectivity?** Union-find handles edges arriving over time (dynamic); DFS is fine for a static graph.
8. **How do you recognise DP vs backtracking?** DP for counting or optimising (answer is a number); backtracking for listing all solutions.
9. **What n suggests exponential is acceptable?** About n ≤ 20 for 2^n and n ≤ 10 for n!.
10. **What is a monotonic stack used for?** Next/previous greater or smaller element queries in O(n) total.
11. **What should you do when stuck?** Brute force, find repeated work to cache, try sorting, try a different data structure, or solve a smaller version.
12. **Which edge cases are almost always worth checking?** Empty input, one element, duplicates, negatives, overflow and no-answer cases.
