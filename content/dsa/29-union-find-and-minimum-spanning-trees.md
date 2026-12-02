# Union-Find & Minimum Spanning Trees

The disjoint set union (union-find) structure, with path compression and union by rank/size that make it almost O(1) per operation, a from-scratch `UnionFind` class and its uses, then minimum spanning trees with Kruskal (sort edges + union-find) and Prim (priority queue), both dry-run on the city road network.

## 1. Disjoint Set Union: the Idea

Union-find maintains a collection of **disjoint sets** (groups with no overlap) and supports two operations:

| Operation | Meaning |
| --- | --- |
| `Find(x)` | Return the **representative** (root) of x's set. Two elements are in the same set exactly when their roots are equal. |
| `Union(a, b)` | Merge the sets containing a and b. |

Each set is stored as a tree through a `parent` array: `parent[x]` is x's parent, and a root points to itself. The trees are not binary and their shape does not matter, only the root.

```text
Sets {0,1,2,3} and {4,5}

parent: [0, 0, 0, 2, 4, 4]
index:   0  1  2  3  4  5
```

```mermaid
graph TD
    A[0 root] --> B[1]
    A --> C[2]
    C --> D[3]
    E[4 root] --> F[5]
```

(Arrows point from parent to child for readability; in the array, children point to parents.)

### 1.1 Naive version

```csharp
int[] parent = [0, 1, 2, 3, 4, 5];
int Find(int x) { while (parent[x] != x) x = parent[x]; return x; }
void Union(int a, int b) { parent[Find(a)] = Find(b); }
```

Correct, but unions like `Union(0,1), Union(1,2), Union(2,3), ...` can build a chain, making `Find` O(n).

## 2. The Two Optimisations

**Union by rank or size:** attach the **smaller** tree under the root of the larger one, so tree height grows only when two equal trees merge. Height stays O(log n).

- *Rank* = an upper bound on tree height. *Size* = number of elements. Either works; size is also handy for "largest group" questions.

**Path compression:** during `Find`, point every node on the path directly at the root. Later finds on those nodes are one step.

```text
Before Find(3):  3 -> 2 -> 0 (root)        After:  3 -> 0, 2 -> 0
```

**Complexity with both:** amortised **O(α(n))** per operation, where α is the inverse Ackermann function. α(n) ≤ 4 for any n you will ever store (it is 4 up to a number with more digits than atoms in the universe), so treat it as constant. With only one of the two optimisations you get O(log n) amortised.

| Variant | Find (amortised) | Union |
| --- | --- | --- |
| Naive | O(n) | O(n) |
| Union by rank/size only | O(log n) | O(log n) |
| Path compression only | O(log n) | O(log n) |
| Both | **O(α(n)) ≈ O(1)** | **O(α(n))** |

## 3. From-Scratch UnionFind Class

```csharp
namespace Dsa.Graphs;

public sealed class UnionFind
{
    private readonly int[] _parent;
    private readonly int[] _size;

    public int Count { get; private set; }          // number of disjoint sets

    public UnionFind(int n)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(n);
        _parent = new int[n];
        _size = new int[n];
        for (int i = 0; i < n; i++) { _parent[i] = i; _size[i] = 1; }
        Count = n;
    }

    public int Find(int x)
    {
        int root = x;
        while (_parent[root] != root) root = _parent[root];
        while (_parent[x] != root)                   // path compression (iterative, no recursion)
        {
            int next = _parent[x];
            _parent[x] = root;
            x = next;
        }
        return root;
    }

    /// Returns false if a and b were already in the same set.
    public bool Union(int a, int b)
    {
        int ra = Find(a), rb = Find(b);
        if (ra == rb) return false;
        if (_size[ra] < _size[rb]) (ra, rb) = (rb, ra);   // ra = bigger tree
        _parent[rb] = ra;
        _size[ra] += _size[rb];
        Count--;
        return true;
    }

    public bool Connected(int a, int b) => Find(a) == Find(b);

    public int SizeOf(int x) => _size[Find(x)];
}
```

The recursive one-liner `int Find(int x) => _parent[x] == x ? x : _parent[x] = Find(_parent[x]);` is common in interviews; the iterative version cannot overflow the stack before compression kicks in.

**Dry run** with 6 elements: `Union(0,1)`, `Union(2,3)`, `Union(1,3)`, `Union(4,5)`, `Find(3)`.

```text
Op           | Roots found | Action (ties: second root goes under first) | parent               | size of root | Count
-------------+-------------+---------------------------------------------+----------------------+--------------+------
start        |             |                                             | [0,1,2,3,4,5]        | all 1        | 6
Union(0,1)   | 0, 1        | 1 under 0                                   | [0,0,2,3,4,5]        | s0=2         | 5
Union(2,3)   | 2, 3        | 3 under 2                                   | [0,0,2,2,4,5]        | s2=2         | 4
Union(1,3)   | 0, 2        | sizes 2 = 2, so 2 under 0                   | [0,0,0,2,4,5]        | s0=4         | 3
Union(4,5)   | 4, 5        | 5 under 4                                   | [0,0,0,2,4,4]        | s4=2         | 2
Find(3)      | 3->2->0     | compress: parent[3] = 0                     | [0,0,0,0,4,4]        |              | 2
```

**Operations table**

| Operation | Time (amortised) | Space |
| --- | --- | --- |
| Construct | O(n) | O(n) |
| `Find` | O(α(n)) | O(1) |
| `Union` | O(α(n)) | O(1) |
| `Connected` | O(α(n)) | O(1) |
| Delete / split a set | Not supported | |

**.NET equivalent:** none. There is no built-in disjoint set type; you always write this class.

**Non-integer elements:** map them to ids with a `Dictionary<T, int>`, or keep `Dictionary<T, T> parent` and add elements lazily.

## 4. Where Union-Find Fits

| Use | How |
| --- | --- |
| Connected components | Union every edge; `Count` is the number of components |
| Cycle detection (undirected) | An edge whose endpoints already share a root closes a cycle |
| Dynamic connectivity (edges only added) | Answer "are a and b connected?" after each addition in ~O(1) |
| Kruskal's MST | Skip edges that would form a cycle |
| Grouping by equivalence | Accounts sharing an email, synonyms, equal variables |
| Grid regions added over time | Number of islands II |
| Offline queries | Sort edges/queries by weight, add edges up to each query's limit |

**Union-find vs BFS/DFS for components:** both O(V + E) for a static graph. Union-find wins when edges arrive over time (no re-traversal) or when the input is an edge list and you never need the adjacency list. BFS/DFS wins when you need paths, distances, or need to remove edges (union-find cannot split sets).

## 5. Minimum Spanning Trees

A **spanning tree** of a connected undirected graph uses all V vertices and exactly V - 1 of its edges, with no cycles. A **minimum spanning tree (MST)** is a spanning tree with the smallest total edge weight. Example: the cheapest set of roads (or fibre cables between hospitals) that keeps every city connected.

**Key facts**

- **Cut property:** for any split of the vertices into two groups, the lightest edge crossing the split belongs to some MST. Both Kruskal and Prim are greedy algorithms justified by this (Greedy Algorithms).
- **Cycle property:** the heaviest edge on any cycle is not needed in the MST (if strictly heaviest, it is in no MST).
- The MST is unique if all edge weights are distinct; with ties there can be several MSTs, all with the same total.
- A disconnected graph has a minimum spanning **forest** instead.
- MST is not the same as shortest paths: the MST minimises total weight of the network, not the distance between any particular pair.

The city graph again:

```mermaid
graph LR
    P[0 Pune] ---|2| M[1 Mumbai]
    P ---|7| N[3 Nagpur]
    P ---|8| B[4 Bengaluru]
    M ---|8| N
    M ---|14| D[2 Delhi]
    N ---|8| D
    N ---|11| B
```

## 6. Kruskal's Algorithm

**Idea:** sort all edges by weight; go through them from lightest to heaviest, adding an edge if it connects two different components (union-find says the roots differ). Stop at V - 1 edges.

```csharp
public static (long Total, List<(int u, int v, int w)> Edges) Kruskal(int n, IEnumerable<(int u, int v, int w)> edges)
{
    var uf = new UnionFind(n);
    var chosen = new List<(int u, int v, int w)>(n - 1);
    long total = 0;
    foreach (var e in edges.OrderBy(e => e.w))       // OrderBy is stable; ties keep input order
    {
        if (!uf.Union(e.u, e.v)) continue;           // would form a cycle
        chosen.Add(e);
        total += e.w;
        if (chosen.Count == n - 1) break;
    }
    if (chosen.Count != n - 1) throw new InvalidOperationException("Graph is not connected");
    return (total, chosen);
}
```

**Dry run** (ids: 0 Pune, 1 Mumbai, 2 Delhi, 3 Nagpur, 4 Bengaluru)

```text
Sorted edges: P-M 2, P-N 7, P-B 8, M-N 8, N-D 8, N-B 11, M-D 14

Edge       | Find(u), Find(v) | Decision            | Sets after                       | Total
-----------+------------------+---------------------+----------------------------------+------
P-M (2)    | P, M differ      | take                | {P,M} {D} {N} {B}                | 2
P-N (7)    | P, N differ      | take                | {P,M,N} {D} {B}                  | 9
P-B (8)    | P, B differ      | take                | {P,M,N,B} {D}                    | 17
M-N (8)    | same root        | skip (cycle P-M-N)  | unchanged                        | 17
N-D (8)    | differ           | take                | {P,M,N,B,D}                      | 25
4 = V-1 edges chosen -> stop (N-B 11 and M-D 14 never examined)

MST: Pune-Mumbai 2, Pune-Nagpur 7, Pune-Bengaluru 8, Nagpur-Delhi 8   Total = 25
```

```mermaid
graph LR
    P[Pune] ---|2| M[Mumbai]
    P ---|7| N[Nagpur]
    P ---|8| B[Bengaluru]
    N ---|8| D[Delhi]
```

**Complexity:** O(E log E) for sorting (= O(E log V)), plus O(E · α(V)) for union-find. Space O(V + E).

## 7. Prim's Algorithm

**Idea:** grow one tree from any start vertex. Repeatedly add the **cheapest edge** that connects a tree vertex to a non-tree vertex. A min-heap of candidate edges keyed by weight gives that cheapest edge; lazy deletion skips entries for vertices already in the tree (same trick as Dijkstra in Shortest Paths, but the priority is the **edge weight**, not the distance from the start).

```csharp
public static long Prim(List<(int to, int weight)>[] graph, int start = 0)
{
    int n = graph.Length;
    var inTree = new bool[n];
    var pq = new PriorityQueue<int, int>();          // vertex, cost of edge that would add it
    pq.Enqueue(start, 0);
    long total = 0;
    int added = 0;

    while (added < n && pq.TryDequeue(out int u, out int w))
    {
        if (inTree[u]) continue;                     // stale: already joined via a cheaper edge
        inTree[u] = true;
        total += w;
        added++;
        foreach (var (v, wt) in graph[u])
            if (!inTree[v]) pq.Enqueue(v, wt);
    }
    if (added != n) throw new InvalidOperationException("Graph is not connected");
    return total;
}
```

**Dry run from Pune**

```text
Pop      | Action                    | Tree               | Total | Pushed (vertex, edge weight)
---------+---------------------------+--------------------+-------+-----------------------------
(P,0)    | add Pune                  | {P}                | 0     | (M,2) (N,7) (B,8)
(M,2)    | add Mumbai via P-M        | {P,M}              | 2     | (N,8) (D,14)
(N,7)    | add Nagpur via P-N        | {P,M,N}            | 9     | (D,8) (B,11)
heap now: (B,8) (N,8) (D,8) (B,11) (D,14)   -- three entries tie at 8
(B,8)    | add Bengaluru via P-B     | {P,M,N,B}          | 17    | nothing new
(N,8)    | stale (N in tree), skip   |                    |       |
(D,8)    | add Delhi via N-D         | {P,M,N,B,D}        | 25    |
added = 5 = n -> stop.  Total = 25 (same as Kruskal)
```

The heap may pop the tied weight-8 entries in a different order; the total is still 25.

**Complexity:** O(E log E) = O(E log V) with a binary heap and lazy deletion; O(V²) with an array scan, which is the better choice for dense graphs such as "connect all points" where every pair is an edge.

## 8. Kruskal vs Prim

| Aspect | Kruskal | Prim |
| --- | --- | --- |
| Strategy | Global: lightest edge anywhere that joins two components | Local: lightest edge leaving the current tree |
| Data structures | Sorted edge list + union-find | Adjacency list + min-heap (or array) |
| Time | O(E log E) | O(E log V) heap; O(V²) array |
| Best for | Sparse graphs, input already an edge list | Dense graphs (O(V²) version), adjacency list input |
| Disconnected graph | Naturally builds a minimum spanning forest | Covers only the start's component |
| Partial results | A forest that merges over time | One growing tree |
| Early stop | After V - 1 edges | After V vertices |

## 9. Practice Problems

### 1. Number of connected components (Medium)

Given `n` nodes and an undirected edge list, return the number of connected components.

```csharp
public static int CountComponents(int n, int[][] edges)
{
    var uf = new UnionFind(n);
    foreach (var e in edges) uf.Union(e[0], e[1]);
    return uf.Count;
}
// n = 5, [[0,1],[1,2],[3,4]]        -> 2
// n = 5, [[0,1],[1,2],[2,3],[3,4]]  -> 1
```

**Complexity:** O(n + E · α(n)) time, O(n) space.

### 2. Redundant connection (Medium)

A tree with `n` nodes (labelled `1..n`) had one extra edge added. Return the edge that can be removed to leave a tree; if several qualify, return the one that appears last in the input.

**Approach:** process edges in order; the first edge whose endpoints are already connected closes the only cycle, and it is the last cycle edge in input order.

```csharp
public static int[] FindRedundantConnection(int[][] edges)
{
    var uf = new UnionFind(edges.Length + 1);      // 1-based labels
    foreach (var e in edges)
        if (!uf.Union(e[0], e[1])) return e;
    return [];
}
// [[1,2],[1,3],[2,3]]               -> [2,3]
// [[1,2],[2,3],[3,4],[1,4],[1,5]]   -> [1,4]
```

**Complexity:** O(n · α(n)) time, O(n) space.

### 3. Accounts merge (Medium)

Each account is `[name, email1, email2, ...]`. Two accounts belong to the same person if they share any email. Merge them and return each person as `[name, sorted emails...]`.

**Approach:** give every account an index; union account `i` with the first account that owned each email. Then group emails by the root account and sort.

```csharp
public static IList<IList<string>> AccountsMerge(IList<IList<string>> accounts)
{
    var uf = new UnionFind(accounts.Count);
    var owner = new Dictionary<string, int>();             // email -> first account index
    for (int i = 0; i < accounts.Count; i++)
        for (int j = 1; j < accounts[i].Count; j++)
        {
            string email = accounts[i][j];
            if (owner.TryGetValue(email, out int other)) uf.Union(i, other);
            else owner[email] = i;
        }

    var groups = new Dictionary<int, List<string>>();     // root account -> emails
    foreach (var (email, idx) in owner)
    {
        int root = uf.Find(idx);
        if (!groups.TryGetValue(root, out var list)) groups[root] = list = [];
        list.Add(email);
    }

    var result = new List<IList<string>>();
    foreach (var (root, emails) in groups)
    {
        emails.Sort(StringComparer.Ordinal);
        result.Add([accounts[root][0], .. emails]);
    }
    return result;
}
// [["John","a@x","b@x"],["John","c@x","a@x"],["Mary","m@x"],["John","j@x"]]
// -> ["John","a@x","b@x","c@x"], ["Mary","m@x"], ["John","j@x"]
```

**Complexity:** O(S log S) time for sorting where S is the total number of emails, plus O(S · α(n)) for unions. O(S) space.

### 4. Min cost to connect all points (Medium)

Given points on a 2D plane, the cost to connect two points is their Manhattan distance. Return the minimum cost to connect all points.

**Approach:** the complete graph has n²/2 edges, so use Prim's **O(n²) array version**: keep `minCost[v]` = cheapest edge from the tree to `v`, pick the minimum each round, and update the others. No heap and no edge list needed.

```csharp
public static int MinCostConnectPoints(int[][] points)
{
    int n = points.Length, total = 0;
    var inTree = new bool[n];
    var minCost = new int[n];
    Array.Fill(minCost, int.MaxValue);
    minCost[0] = 0;

    for (int round = 0; round < n; round++)
    {
        int u = -1;
        for (int v = 0; v < n; v++)
            if (!inTree[v] && (u == -1 || minCost[v] < minCost[u])) u = v;
        inTree[u] = true;
        total += minCost[u];
        for (int v = 0; v < n; v++)
        {
            if (inTree[v]) continue;
            int d = Math.Abs(points[u][0] - points[v][0]) + Math.Abs(points[u][1] - points[v][1]);
            if (d < minCost[v]) minCost[v] = d;
        }
    }
    return total;
}
// [[0,0],[2,2],[3,10],[5,2],[7,0]] -> 20
// [[3,12],[-2,5],[-4,1]] -> 18
```

**Complexity:** O(n²) time, O(n) space. Kruskal would need O(n² log n) to sort all pairs.

### 5. Number of islands II (Hard, outline)

An `m × n` grid starts as all water. `positions` lists cells that become land one at a time. After each addition, report the number of islands.

**Approach (outline):**

1. Union-find over `m · n` cell ids (`r * n + c`), plus a `land` flag per cell and a running `islands` counter.
2. When a cell becomes land (skip if it already is): `islands++`.
3. For each of its 4 land neighbours: if `Union` succeeds (they were separate islands), `islands--`.
4. Append `islands` to the answer.

```csharp
public static List<int> NumIslands2(int m, int n, int[][] positions)
{
    var uf = new UnionFind(m * n);
    var land = new bool[m * n];
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
    var answer = new List<int>(positions.Length);
    int islands = 0;
    foreach (var p in positions)
    {
        int r = p[0], c = p[1], id = r * n + c;
        if (!land[id])
        {
            land[id] = true;
            islands++;
            foreach (var (dr, dc) in dirs)
            {
                int nr = r + dr, nc = c + dc, nid = nr * n + nc;
                if (nr < 0 || nr >= m || nc < 0 || nc >= n || !land[nid]) continue;
                if (uf.Union(id, nid)) islands--;
            }
        }
        answer.Add(islands);
    }
    return answer;
}
// m = 3, n = 3, positions [[0,0],[0,1],[1,2],[2,1]] -> [1, 1, 2, 3]
```

**Complexity:** O(m·n + k · α(m·n)) for k additions. Re-running BFS after each addition would be O(k · m · n). (`uf.Count` is not used here because water cells are also sets.)

### 6. Satisfiability of equality equations (Medium)

Given equations like `"a==b"` and `"b!=c"` over single lowercase letters, return whether all can hold at once.

**Approach:** two passes. First union every `==` pair. Then for every `!=` pair, if both variables share a root, it is impossible.

```csharp
public static bool EquationsPossible(string[] equations)
{
    var uf = new UnionFind(26);
    foreach (var eq in equations)
        if (eq[1] == '=') uf.Union(eq[0] - 'a', eq[3] - 'a');
    foreach (var eq in equations)
        if (eq[1] == '!' && uf.Connected(eq[0] - 'a', eq[3] - 'a')) return false;
    return true;
}
// ["a==b","b!=a"]          -> false
// ["b==a","a==b"]          -> true
// ["a==b","b==c","a!=c"]   -> false
// ["a!=a"]                 -> false (a is always connected to itself)
```

**Complexity:** O(n · α(26)) = O(n) time, O(1) space.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Union-find tracks disjoint sets with a parent array; two elements are connected exactly when their roots match.
- Use both path compression and union by rank/size: amortised O(α(n)), effectively constant.
- `Union` returning `false` means the elements were already connected: that is your cycle detector.
- Union-find only merges; it cannot split sets or delete edges, and it gives no paths.
- An MST connects all V vertices with V - 1 edges at minimum total weight; it is unique when weights are distinct.
- Kruskal: sort edges, add each one that joins two components. O(E log E).
- Prim: grow a tree with a min-heap of edge weights (lazy deletion); O(E log V), or O(V²) with an array for dense graphs.
- Both are greedy and justified by the cut property.
- The MST of the city graph totals 25: Pune-Mumbai 2, Pune-Nagpur 7, Pune-Bengaluru 8, Nagpur-Delhi 8.
- MST is not shortest path: Dijkstra's tree from Pune uses different edges than the MST in general.

**Cheat sheet**

```csharp
// Union-find (compact)
int[] parent = new int[n], size = new int[n];
for (int i = 0; i < n; i++) { parent[i] = i; size[i] = 1; }
int Find(int x) => parent[x] == x ? x : parent[x] = Find(parent[x]);
bool Union(int a, int b)
{
    int ra = Find(a), rb = Find(b);
    if (ra == rb) return false;
    if (size[ra] < size[rb]) (ra, rb) = (rb, ra);
    parent[rb] = ra; size[ra] += size[rb];
    return true;
}

// Kruskal
long total = 0; int used = 0;
foreach (var (u, v, w) in edges.OrderBy(e => e.w))
    if (Union(u, v)) { total += w; if (++used == n - 1) break; }

// Prim (lazy heap)
var inTree = new bool[n]; var pq = new PriorityQueue<int, int>(); pq.Enqueue(0, 0);
long cost = 0;
while (pq.TryDequeue(out int x, out int wt))
{
    if (inTree[x]) continue;
    inTree[x] = true; cost += wt;
    foreach (var (y, w) in g[x]) if (!inTree[y]) pq.Enqueue(y, w);
}
```

**Checklist**

- [ ] Write `UnionFind` with path compression and union by size from memory
- [ ] Explain what α(n) is and why it is treated as constant
- [ ] Dry-run a sequence of unions and finds on a parent array
- [ ] Use union-find for components, cycle detection and grouping problems
- [ ] Define spanning tree and MST; state the cut property
- [ ] Write Kruskal and dry-run it on a small graph
- [ ] Write Prim with a heap and explain lazy deletion
- [ ] Choose between Kruskal and Prim for sparse vs dense graphs
- [ ] Solve redundant connection and accounts merge

**Interview questions (short answers)**

1. **What is union-find?** A structure that keeps elements in disjoint sets and supports `Find` (which set?) and `Union` (merge two sets).
2. **What is path compression?** During `Find`, make every visited node point directly at the root, flattening the tree.
3. **What is union by rank/size?** Attach the smaller (or shorter) tree under the larger root so trees stay shallow.
4. **What is the complexity with both optimisations?** Amortised O(α(n)) per operation, where α is the inverse Ackermann function (≤ 4 in practice).
5. **How do you detect a cycle in an undirected graph with union-find?** For each edge, if both endpoints already have the same root, the edge closes a cycle.
6. **What can't union-find do?** Split sets, delete edges, or return paths between elements.
7. **Union-find vs BFS for connected components?** Same complexity on a static graph; union-find is better when edges are added over time, BFS when you need paths or distances.
8. **What is a minimum spanning tree?** A subset of V - 1 edges that connects all vertices without cycles at the minimum total weight.
9. **How does Kruskal work?** Sort edges by weight and add each edge that connects two different components, using union-find to check.
10. **How does Prim work?** Start from one vertex and repeatedly add the cheapest edge from the tree to a new vertex, using a min-heap.
11. **When is the MST unique?** When all edge weights are distinct (more generally, when no tie creates a choice).
12. **Kruskal or Prim for a dense graph?** Prim with an O(V²) array, because Kruskal must sort about V² edges.
13. **Is the MST the same as the shortest-path tree?** No. The MST minimises the total weight of the tree; the shortest-path tree minimises each vertex's distance from one source.
14. **What is the cut property?** For any partition of the vertices, the minimum-weight edge crossing it belongs to some MST.
