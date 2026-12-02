# Shortest Paths

Which shortest-path algorithm to use for which graph, and how each one works: BFS for unweighted graphs, Dijkstra with `PriorityQueue<TElement,TPriority>` for non-negative weights, Bellman-Ford for negative weights and negative-cycle detection, Floyd-Warshall for all pairs, relaxation in topological order for DAGs, plus 0-1 BFS and A* in brief.

## 1. Choosing the Algorithm

| Graph | Algorithm | Time | Notes |
| --- | --- | --- | --- |
| Unweighted (all edges cost 1) | BFS | O(V + E) | See BFS & DFS |
| Weights only 0 or 1 | 0-1 BFS (deque) | O(V + E) | Section 7 |
| Non-negative weights, single source | **Dijkstra** | O((V + E) log V) | The default for weighted graphs |
| Negative weights allowed, single source | **Bellman-Ford** | O(V · E) | Also detects negative cycles |
| DAG (any weights) | Topological order + relaxation | O(V + E) | Section 6 |
| All pairs, small V (≤ ~400) | **Floyd-Warshall** | O(V³) | Handles negative edges, not negative cycles |
| Single pair with a good heuristic (maps, grids) | A* | Depends on heuristic | Section 8 |

**Relaxation**, the operation every algorithm here shares:

```text
if dist[u] + w(u, v) < dist[v]:
    dist[v]   = dist[u] + w(u, v)
    parent[v] = u
```

The algorithms differ only in **which edges they relax and in what order**.

## 2. The Weighted City Graph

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

```csharp
string[] city = ["Pune", "Mumbai", "Delhi", "Nagpur", "Bengaluru"];
int[][] roads = [[0, 1, 2], [0, 3, 7], [0, 4, 8], [1, 3, 8], [1, 2, 14], [3, 2, 8], [3, 4, 11]];

var graph = new List<(int to, int weight)>[5];
for (int i = 0; i < 5; i++) graph[i] = [];
foreach (var r in roads)
{
    graph[r[0]].Add((r[1], r[2]));
    graph[r[1]].Add((r[0], r[2]));
}
```

## 3. Dijkstra's Algorithm

**Intuition:** grow a set of "settled" vertices outward from the source, always settling the unsettled vertex with the smallest known distance. With non-negative weights, no later path can make that vertex cheaper, because every other route goes through a vertex that is already at least as far.

**Lazy deletion:** .NET's `PriorityQueue<TElement, TPriority>` (.NET 6+) has no decrease-key. Instead, when a shorter distance is found, enqueue the vertex again with the new priority. When a stale entry is popped later (its priority is larger than the current `dist`), skip it.

```csharp
namespace Dsa.Graphs;

public static class ShortestPath
{
    public static (int[] Dist, int[] Parent) Dijkstra(List<(int to, int weight)>[] graph, int source)
    {
        int n = graph.Length;
        var dist = new int[n];
        var parent = new int[n];
        Array.Fill(dist, int.MaxValue);
        Array.Fill(parent, -1);
        dist[source] = 0;

        var pq = new PriorityQueue<int, int>();          // element = vertex, priority = distance
        pq.Enqueue(source, 0);

        while (pq.TryDequeue(out int u, out int d))
        {
            if (d > dist[u]) continue;                    // stale entry: lazy deletion
            foreach (var (v, w) in graph[u])
            {
                int nd = d + w;
                if (nd < dist[v])
                {
                    dist[v] = nd;
                    parent[v] = u;
                    pq.Enqueue(v, nd);
                }
            }
        }
        return (dist, parent);
    }
}
```

**Dry run from Pune (0)**

```text
Initial: dist = [P 0, M inf, D inf, N inf, B inf]    PQ = {(P,0)}

Pop     | Relax                                          | dist after (P M D N B)  | PQ after
--------+------------------------------------------------+-------------------------+-------------------------
(P,0)   | M: 0+2=2 <inf  N: 0+7=7  B: 0+8=8              | 0  2  inf  7  8         | (M,2) (N,7) (B,8)
(M,2)   | P: 4 no   N: 2+8=10 no   D: 2+14=16            | 0  2  16   7  8         | (N,7) (B,8) (D,16)
(N,7)   | P no  M no  D: 7+8=15 <16 YES  B: 18 no        | 0  2  15   7  8         | (B,8) (D,15) (D,16)
(B,8)   | P: 16 no   N: 19 no                            | 0  2  15   7  8         | (D,15) (D,16)
(D,15)  | M: 29 no   N: 23 no                            | 0  2  15   7  8         | (D,16)
(D,16)  | stale: 16 > dist[D]=15, skip                   |                         | {}

Final: Pune 0, Mumbai 2, Delhi 15, Nagpur 7, Bengaluru 8
```

Delhi was first reached via Mumbai (16) and then improved via Nagpur (15); the old `(D,16)` entry is the stale one lazy deletion throws away.

### 3.1 Path reconstruction

```csharp
public static List<int> PathTo(int[] parent, int target)
{
    var path = new List<int>();
    for (int v = target; v != -1; v = parent[v]) path.Add(v);
    path.Reverse();
    return path;
}

var (dist, parent) = ShortestPath.Dijkstra(graph, 0);
Console.WriteLine($"{string.Join(" -> ", PathTo(parent, 2).Select(i => city[i]))} = {dist[2]}");
// Pune -> Nagpur -> Delhi = 15
```

Check `dist[target] == int.MaxValue` first: unreachable targets have no path.

### 3.2 Correctness, complexity, pitfalls

- **Complexity:** each edge can push one entry, so the heap holds O(E) items: **O((V + E) log V)** time (log E = O(log V)), O(V + E) space. With an array instead of a heap, O(V²), which is better for very dense graphs.
- **Negative edges break it.** Example: `0→1 (2)`, `0→2 (3)`, `2→1 (-2)`. Dijkstra settles vertex 1 at distance 2, but the true distance is 1. (The lazy version may happen to fix some cases by re-pushing, but it loses its complexity guarantee and still fails in general.)
- **Overflow:** `int.MaxValue + w` overflows to a negative number. The `d > dist[u]` check plus only relaxing from popped (finite) vertices avoids it here; use `long` when weights or paths can be large.
- **Early exit:** for a single target, return as soon as the target is popped (not when it is first pushed).
- **Grid Dijkstra:** encode cells as `r * cols + c` or use `PriorityQueue<(int r, int c), int>`.

## 4. Bellman-Ford

**Intuition:** a shortest path without cycles uses at most `V - 1` edges. Relax **every edge** `V - 1` times; after round `k`, all shortest paths using at most `k` edges are correct. Works with negative weights.

**Negative cycle:** if a `V`-th round can still relax some edge, a negative cycle is reachable and "shortest path" is undefined (you can go around forever).

```csharp
public static long[]? BellmanFord(int n, (int u, int v, int w)[] edges, int source)
{
    const long Inf = long.MaxValue / 4;
    var dist = new long[n];
    Array.Fill(dist, Inf);
    dist[source] = 0;

    for (int round = 1; round <= n - 1; round++)
    {
        bool changed = false;
        foreach (var (u, v, w) in edges)
        {
            if (dist[u] == Inf) continue;              // unreachable so far
            if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; changed = true; }
        }
        if (!changed) break;                           // early exit: already final
    }

    foreach (var (u, v, w) in edges)                   // V-th round: detection
        if (dist[u] != Inf && dist[u] + w < dist[v]) return null;   // negative cycle

    return dist;
}
```

**Dry run** (directed, edges processed in this order): `(0,1,4) (0,2,5) (1,2,-3) (2,3,4) (1,3,6)`, source 0.

```text
Round | 0->1 (4) | 0->2 (5) | 1->2 (-3)   | 2->3 (4)  | 1->3 (6)   | dist [0,1,2,3]
------+----------+----------+-------------+-----------+------------+----------------
start |          |          |             |           |            | [0, inf, inf, inf]
  1   | d1 = 4   | d2 = 5   | 4-3=1 < 5   | 1+4 = 5   | 4+6=10 no  | [0, 4, 1, 5]
  2   | no       | no       | no          | no        | no         | no change -> stop

Detection pass: nothing relaxes -> no negative cycle. Answer [0, 4, 1, 5]
```

Add an edge `3 → 1 (-8)`: the cycle `1 → 2 → 3 → 1` costs `-3 + 4 - 8 = -7`, so the detection pass relaxes an edge and the method returns `null`.

**Complexity:** O(V · E) time, O(V) space. **SPFA** (queue-based Bellman-Ford) is often faster in practice but has the same worst case.

**Limited edges variant:** stopping after `k` rounds gives the shortest path using **at most k edges**, provided each round relaxes from a copy of the previous round's distances (Cheapest flights, section 9).

## 5. Floyd-Warshall (All Pairs)

**Intuition:** dynamic programming over intermediate vertices. After processing `k`, `d[i][j]` is the shortest path from `i` to `j` that only uses vertices `0..k` in between:

```text
d[i][j] = min(d[i][j], d[i][k] + d[k][j])
```

```csharp
public static long[,] FloydWarshall(int n, (int u, int v, int w)[] edges)
{
    const long Inf = long.MaxValue / 4;
    var d = new long[n, n];
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++)
            d[i, j] = i == j ? 0 : Inf;
    foreach (var (u, v, w) in edges) d[u, v] = Math.Min(d[u, v], w);   // directed

    for (int k = 0; k < n; k++)                   // k MUST be the outer loop
        for (int i = 0; i < n; i++)
        {
            if (d[i, k] == Inf) continue;
            for (int j = 0; j < n; j++)
                if (d[i, k] + d[k, j] < d[i, j])
                    d[i, j] = d[i, k] + d[k, j];
        }

    // Negative cycle check: any d[i, i] < 0
    return d;
}
```

**Dry run** on a directed graph: `0→1 (4)`, `1→2 (1)`, `0→2 (7)`, `2→0 (2)`.

```text
Start             k = 0 (via 0)         k = 1 (via 1)         k = 2 (via 2)
   0   1   2        0   1   2             0   1   2             0   1   2
0 [0   4   7]     0 [0   4   7]         0 [0   4   5]         0 [0   4   5]
1 [inf 0   1]     1 [inf 0   1]         1 [inf 0   1]         1 [3   0   1]
2 [2  inf  0]     2 [2   6   0]         2 [2   6   0]         2 [2   6   0]

k=0: 2->1 via 0 = 2+4 = 6
k=1: 0->2 via 1 = 4+1 = 5 (< 7)
k=2: 1->0 via 2 = 1+2 = 3
```

**Complexity:** O(V³) time, O(V²) space. Fine for V up to a few hundred; for sparse graphs, running Dijkstra from every vertex (O(V (V + E) log V)) is faster.

## 6. Shortest Paths in a DAG

In a DAG, relax edges in **topological order**: when you process `u`, every path into `u` has already been relaxed. One pass, O(V + E), and negative weights are fine (no cycles to exploit). Negate weights to get the **longest** path, e.g. the critical path of the claim workflow when each step has a duration.

```csharp
public static long[] DagShortest(int n, List<(int to, int weight)>[] graph, int source, int[] topoOrder)
{
    const long Inf = long.MaxValue / 4;
    var dist = new long[n];
    Array.Fill(dist, Inf);
    dist[source] = 0;
    foreach (int u in topoOrder)
    {
        if (dist[u] == Inf) continue;
        foreach (var (v, w) in graph[u])
            dist[v] = Math.Min(dist[v], dist[u] + w);
    }
    return dist;
}
```

Get `topoOrder` from Topological Sort & Cycle Detection (Kahn or DFS).

## 7. 0-1 BFS (briefly)

When every edge weight is 0 or 1, use a deque: push 0-weight neighbours to the **front** and 1-weight neighbours to the **back**. The deque stays sorted by distance, so you get Dijkstra's result in O(V + E). .NET has no `Deque<T>`; `LinkedList<T>` works (or a ring buffer; see Queues & Deques).

```csharp
public static int[] ZeroOneBfs(List<(int to, int weight)>[] graph, int source)
{
    var dist = new int[graph.Length];
    Array.Fill(dist, int.MaxValue);
    dist[source] = 0;
    var dq = new LinkedList<int>();
    dq.AddFirst(source);
    while (dq.Count > 0)
    {
        int u = dq.First!.Value; dq.RemoveFirst();
        foreach (var (v, w) in graph[u])
        {
            if (dist[u] + w >= dist[v]) continue;
            dist[v] = dist[u] + w;
            if (w == 0) dq.AddFirst(v); else dq.AddLast(v);
        }
    }
    return dist;
}
```

Typical problems: minimum walls to break in a grid, minimum arrow flips to reach the corner.

## 8. A* Search (briefly)

A* is Dijkstra for a **single target** whose priority is `g(v) + h(v)`: distance so far plus a **heuristic** estimate of the remaining distance. If `h` never overestimates (admissible), the first time the target is popped its distance is optimal. Good heuristics: Manhattan distance on 4-direction grids, straight-line distance on maps.

```csharp
public static int AStarGrid(int[][] grid, (int r, int c) start, (int r, int c) goal)
{
    int rows = grid.Length, cols = grid[0].Length;
    int H(int r, int c) => Math.Abs(r - goal.r) + Math.Abs(c - goal.c);   // Manhattan
    var g = new int[rows * cols];                        // cost so far, cell id = r * cols + c
    Array.Fill(g, int.MaxValue);
    g[start.r * cols + start.c] = 0;
    var open = new PriorityQueue<(int r, int c), int>();
    open.Enqueue(start, H(start.r, start.c));
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
    while (open.TryDequeue(out var cur, out int f))
    {
        int cg = g[cur.r * cols + cur.c];
        if (cur == goal) return cg;
        if (f > cg + H(cur.r, cur.c)) continue;          // stale entry
        foreach (var (dr, dc) in dirs)
        {
            int nr = cur.r + dr, nc = cur.c + dc;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] == 1) continue;
            int ng = cg + 1;
            if (ng >= g[nr * cols + nc]) continue;
            g[nr * cols + nc] = ng;
            open.Enqueue((nr, nc), ng + H(nr, nc));
        }
    }
    return -1;
}
```

With `h = 0`, A* is exactly Dijkstra. With a heuristic that overestimates, it becomes faster but may return a non-optimal path.

## 9. Complexity Comparison

| Algorithm | Time | Space | Negative edges | Negative cycle detection | Scope |
| --- | --- | --- | --- | --- | --- |
| BFS | O(V + E) | O(V) | n/a (unweighted) | n/a | Single source |
| 0-1 BFS | O(V + E) | O(V) | No | No | Single source |
| Dijkstra (binary heap) | O((V + E) log V) | O(V + E) | **No** | No | Single source |
| Dijkstra (array) | O(V²) | O(V) | No | No | Single source, dense |
| Bellman-Ford | O(V · E) | O(V) | Yes | **Yes** | Single source |
| DAG relaxation | O(V + E) | O(V) | Yes | n/a (no cycles) | Single source |
| Floyd-Warshall | O(V³) | O(V²) | Yes | Yes (`d[i][i] < 0`) | All pairs |
| A* | ≤ Dijkstra with good h | O(V) | No | No | Single pair |

## 10. Practice Problems

### 1. Network delay time (Medium)

`times[i] = [u, v, w]` is a directed edge taking `w` ms; nodes are `1..n`. A signal starts at `k`. Return the time for all nodes to receive it, or -1 if some never do.

**Approach:** Dijkstra from `k`; answer is the maximum distance.

```csharp
public static int NetworkDelayTime(int[][] times, int n, int k)
{
    var graph = new List<(int to, int weight)>[n + 1];
    for (int i = 0; i <= n; i++) graph[i] = [];
    foreach (var t in times) graph[t[0]].Add((t[1], t[2]));

    var (dist, _) = ShortestPath.Dijkstra(graph, k);
    int worst = 0;
    for (int i = 1; i <= n; i++)
    {
        if (dist[i] == int.MaxValue) return -1;
        worst = Math.Max(worst, dist[i]);
    }
    return worst;
}
// [[2,1,1],[2,3,1],[3,4,1]], n = 4, k = 2 -> 2
// [[1,2,1]], n = 2, k = 2 -> -1
```

**Complexity:** O((V + E) log V) time, O(V + E) space.

### 2. Cheapest flights within K stops (Medium)

`flights[i] = [from, to, price]`. Find the cheapest price from `src` to `dst` with at most `k` stops (so at most `k + 1` flights), or -1.

**Approach:** Bellman-Ford limited to `k + 1` rounds. Each round relaxes from a **copy** of the previous round so one round cannot chain several flights.

```csharp
public static int FindCheapestPrice(int n, int[][] flights, int src, int dst, int k)
{
    const int Inf = int.MaxValue;
    var dist = new int[n];
    Array.Fill(dist, Inf);
    dist[src] = 0;
    for (int round = 0; round <= k; round++)
    {
        var next = (int[])dist.Clone();
        foreach (var f in flights)
        {
            int u = f[0], v = f[1], price = f[2];
            if (dist[u] == Inf) continue;
            if (dist[u] + price < next[v]) next[v] = dist[u] + price;
        }
        dist = next;
    }
    return dist[dst] == Inf ? -1 : dist[dst];
}
```

```text
n = 4, flights [[0,1,100],[1,2,100],[2,0,100],[1,3,600],[2,3,200]], 0 -> 3, k = 1
Round 0 (1 flight):  dist = [0, 100, inf, inf]
Round 1 (2 flights): from 1: 2 = 200, 3 = 700        dist = [0, 100, 200, 700]
Answer 700  (0 -> 1 -> 2 -> 3 costs only 400 but uses 2 stops)
```

**Complexity:** O(k · E) time, O(V) space. Plain Dijkstra is wrong here because the cheapest path may use too many stops.

### 3. Path with minimum effort (Medium)

In a height grid, the effort of a path is the **maximum** absolute height difference between consecutive cells. Find the minimum effort from top-left to bottom-right.

**Approach:** Dijkstra where a path's cost is `max(costSoFar, |h1 - h2|)` instead of a sum. Still valid because the cost never decreases along a path.

```csharp
public static int MinimumEffortPath(int[][] heights)
{
    int rows = heights.Length, cols = heights[0].Length;
    var effort = new int[rows * cols];
    Array.Fill(effort, int.MaxValue);
    effort[0] = 0;
    var pq = new PriorityQueue<int, int>();
    pq.Enqueue(0, 0);
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];

    while (pq.TryDequeue(out int id, out int e))
    {
        if (e > effort[id]) continue;
        int r = id / cols, c = id % cols;
        if (r == rows - 1 && c == cols - 1) return e;
        foreach (var (dr, dc) in dirs)
        {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
            int ne = Math.Max(e, Math.Abs(heights[nr][nc] - heights[r][c]));
            int nid = nr * cols + nc;
            if (ne < effort[nid]) { effort[nid] = ne; pq.Enqueue(nid, ne); }
        }
    }
    return 0;   // single cell
}
// [[1,2,2],[3,8,2],[5,3,5]] -> 2   (1,3,5,3,5 path: max step 2)
// [[1,2,3],[3,8,4],[5,3,5]] -> 1
```

**Complexity:** O(R·C · log(R·C)) time, O(R·C) space. Alternatives: binary search on the answer + BFS, or union-find adding edges by increasing difference.

### 4. City with the smallest number of neighbours within a threshold (Medium)

`n` cities, undirected weighted edges, and `distanceThreshold`. Return the city with the fewest other cities reachable within the threshold; on ties, the city with the **largest** index.

**Approach:** Floyd-Warshall for all pairs, then count per city.

```csharp
public static int FindTheCity(int n, int[][] edges, int distanceThreshold)
{
    const int Inf = 1_000_000_000;
    var d = new int[n, n];
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) d[i, j] = i == j ? 0 : Inf;
    foreach (var e in edges) { d[e[0], e[1]] = e[2]; d[e[1], e[0]] = e[2]; }

    for (int k = 0; k < n; k++)
        for (int i = 0; i < n; i++)
            for (int j = 0; j < n; j++)
                if (d[i, k] + d[k, j] < d[i, j]) d[i, j] = d[i, k] + d[k, j];   // Inf + Inf fits in int

    int best = -1, bestCount = int.MaxValue;
    for (int i = 0; i < n; i++)
    {
        int count = 0;
        for (int j = 0; j < n; j++) if (i != j && d[i, j] <= distanceThreshold) count++;
        if (count <= bestCount) { bestCount = count; best = i; }   // <= keeps the larger index
    }
    return best;
}
```

```text
n = 4, edges [[0,1,3],[1,2,1],[1,3,4],[2,3,1]], threshold 4
Distances: 0->1 3, 0->2 4, 0->3 5   -> city 0 reaches {1,2}       = 2
           1->0 3, 1->2 1, 1->3 2   -> city 1 reaches {0,2,3}     = 3
           2->0 4, 2->1 1, 2->3 1   -> city 2 reaches {0,1,3}     = 3
           3->0 5, 3->1 2, 3->2 1   -> city 3 reaches {1,2}       = 2
Tie between 0 and 3 -> answer 3
```

**Complexity:** O(n³) time, O(n²) space.

### 5. Shortest path in a grid with obstacle elimination (Hard)

Grid of 0 (empty) and 1 (obstacle). Move in 4 directions; you may remove at most `k` obstacles. Return the minimum steps from top-left to bottom-right, or -1.

**Approach:** BFS over **states** `(r, c, remaining)`. The visited key must include `remaining`, otherwise a path that arrived with fewer eliminations blocks a better one. Prune: if `k ≥ rows + cols - 2`, the Manhattan path is always possible.

```csharp
public static int ShortestPathWithElimination(int[][] grid, int k)
{
    int rows = grid.Length, cols = grid[0].Length;
    if (k >= rows + cols - 2) return rows + cols - 2;
    var seen = new bool[rows, cols, k + 1];
    var q = new Queue<(int r, int c, int left)>();
    q.Enqueue((0, 0, k));
    seen[0, 0, k] = true;
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];

    for (int steps = 0; q.Count > 0; steps++)
    {
        for (int i = q.Count; i > 0; i--)
        {
            var (r, c, left) = q.Dequeue();
            if (r == rows - 1 && c == cols - 1) return steps;
            foreach (var (dr, dc) in dirs)
            {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                int nl = left - grid[nr][nc];
                if (nl < 0 || seen[nr, nc, nl]) continue;
                seen[nr, nc, nl] = true;
                q.Enqueue((nr, nc, nl));
            }
        }
    }
    return -1;
}
// [[0,0,0],[1,1,0],[0,0,0],[0,1,1],[0,0,0]], k = 1 -> 6
// [[0,1,1],[1,1,1],[1,0,0]], k = 1 -> -1
```

**Complexity:** O(R · C · k) time and space.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Match the algorithm to the weights: none → BFS, 0/1 → 0-1 BFS, non-negative → Dijkstra, negative → Bellman-Ford, DAG → topo relaxation, all pairs → Floyd-Warshall.
- Every algorithm is built on relaxation: `dist[u] + w < dist[v]`.
- Dijkstra with `PriorityQueue<int, int>` uses lazy deletion: push duplicates, skip entries whose priority exceeds `dist`.
- Dijkstra fails with negative edges; Bellman-Ford handles them and detects negative cycles with a V-th round.
- Bellman-Ford limited to k rounds (with a copy per round) answers "at most k edges".
- Floyd-Warshall: `k` is the outer loop; O(V³); negative cycle if any `d[i][i] < 0`.
- Store `parent[v]` on every successful relaxation to rebuild paths.
- Watch for overflow with `int.MaxValue`; use `long` or a safe infinity like `long.MaxValue / 4`.
- Grid problems: encode cells as `r * cols + c`; include extra state (eliminations left) in the visited key.

**Cheat sheet**

```csharp
// Dijkstra
var dist = new int[n]; Array.Fill(dist, int.MaxValue); dist[s] = 0;
var pq = new PriorityQueue<int, int>(); pq.Enqueue(s, 0);
while (pq.TryDequeue(out int u, out int d))
{
    if (d > dist[u]) continue;
    foreach (var (v, w) in g[u])
        if (d + w < dist[v]) { dist[v] = d + w; pq.Enqueue(v, dist[v]); }
}

// Bellman-Ford
const long Inf = long.MaxValue / 4;
var bf = new long[n]; Array.Fill(bf, Inf); bf[s] = 0;
for (int i = 1; i < n; i++)
    foreach (var (u, v, w) in edges)
        if (bf[u] != Inf && bf[u] + w < bf[v]) bf[v] = bf[u] + w;
bool negCycle = edges.Any(e => bf[e.u] != Inf && bf[e.u] + e.w < bf[e.v]);

// Floyd-Warshall
for (int k = 0; k < n; k++)
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++)
            if (d[i, k] + d[k, j] < d[i, j]) d[i, j] = d[i, k] + d[k, j];

// 0-1 BFS: weight 0 -> AddFirst, weight 1 -> AddLast on a LinkedList<int> deque
```

**Checklist**

- [ ] Pick the right algorithm from the weights and the question (single source, all pairs, k edges)
- [ ] Write Dijkstra with `PriorityQueue<int, int>` and lazy deletion from memory
- [ ] Dry-run Dijkstra and show a stale entry being skipped
- [ ] Reconstruct a path from the parent array
- [ ] Give a counter-example where Dijkstra fails with a negative edge
- [ ] Write Bellman-Ford with negative-cycle detection
- [ ] Write Floyd-Warshall and explain why `k` is outermost
- [ ] Solve cheapest flights within K stops and explain why Dijkstra alone is wrong
- [ ] Explain 0-1 BFS and A* in two sentences each

**Interview questions (short answers)**

1. **Why can't BFS find shortest paths in weighted graphs?** BFS minimises the number of edges, not the total weight; a path with more but lighter edges can be cheaper.
2. **What is relaxation?** Improving `dist[v]` using `dist[u] + w(u, v)` when that is smaller.
3. **Why doesn't Dijkstra work with negative edges?** It finalises a vertex when popped, assuming no later path can be cheaper; a negative edge can make a later path cheaper.
4. **How do you do decrease-key with .NET's `PriorityQueue`?** You don't; enqueue the vertex again with the new priority and skip stale entries when popped (lazy deletion).
5. **Complexity of Dijkstra?** O((V + E) log V) with a binary heap; O(V²) with an array scan.
6. **How does Bellman-Ford detect a negative cycle?** If any edge can still be relaxed after V - 1 rounds, a reachable negative cycle exists.
7. **Why V - 1 rounds in Bellman-Ford?** A shortest simple path has at most V - 1 edges, and each round fixes at least one more edge of it.
8. **When would you use Floyd-Warshall?** All-pairs distances on small graphs (V up to a few hundred), or when the input is already a matrix.
9. **Why must `k` be the outer loop in Floyd-Warshall?** The DP state is "paths using only intermediates 0..k"; each `k` layer must be complete before the next.
10. **How do you find shortest paths in a DAG with negative weights?** Relax edges in topological order: O(V + E).
11. **What is 0-1 BFS?** BFS with a deque for 0/1 weights: 0-edges to the front, 1-edges to the back; O(V + E).
12. **What is A*?** Dijkstra ordered by `g + h` with an admissible heuristic `h`, focusing the search toward one target.
13. **How do you handle "at most k stops"?** Bellman-Ford for k + 1 rounds using a copy of distances per round, or BFS/Dijkstra over states `(node, stops)`.
14. **How do you return the actual path, not just the distance?** Record `parent[v] = u` on each successful relaxation and walk back from the target.
