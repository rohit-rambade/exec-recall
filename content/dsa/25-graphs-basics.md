# Graphs Basics

What a graph is, the vocabulary interviewers expect, the three ways to store one (adjacency matrix, adjacency list, edge list) and how to build each in C#, grids as implicit graphs, and a small reusable `Graph` class. The traversal algorithms themselves are covered in BFS & DFS.

## 1. What Is a Graph?

A **graph** `G = (V, E)` is a set of **vertices** (nodes) and a set of **edges** (connections between pairs of vertices). Trees and linked lists are special graphs; a graph is the general case where any node can connect to any other, and cycles are allowed.

The running example on the graph pages is a small road network between five cities (weights are road distances in hundreds of km):

```mermaid
graph LR
    P[Pune] ---|2| M[Mumbai]
    P ---|7| N[Nagpur]
    P ---|8| B[Bengaluru]
    M ---|8| N
    M ---|14| D[Delhi]
    N ---|8| D
    N ---|11| B
```

We number the cities so they can be array indices:

```text
0 = Pune   1 = Mumbai   2 = Delhi   3 = Nagpur   4 = Bengaluru

Edge list (u, v, weight):
(0,1,2) (0,3,7) (0,4,8) (1,3,8) (1,2,14) (3,2,8) (3,4,11)
```

The second running example is an org chart, which is a directed graph (and a tree):

```mermaid
graph TD
    A[Anita] --> R[Rohit]
    A --> PR[Priya]
    A --> NE[Neha]
    A --> K[Kabir]
    A --> S[Sahil]
    R --> AM[Amit]
    NE --> PO[Pooja]
    K --> ME[Meera]
```

**Core vocabulary**

| Term | Meaning | City graph example |
| --- | --- | --- |
| Vertex / node | An entity | Pune |
| Edge | A connection between two vertices | Pune–Mumbai |
| Adjacent / neighbour | Joined by an edge | Mumbai is adjacent to Pune |
| Path | Sequence of vertices joined by edges | Pune → Nagpur → Delhi |
| Simple path | Path with no repeated vertex | Pune → Mumbai → Delhi |
| Cycle | Path that starts and ends at the same vertex | Pune → Mumbai → Nagpur → Pune |
| Degree | Number of edges touching a vertex | deg(Nagpur) = 4 |
| In-degree / out-degree | Edges coming in / going out (directed) | Anita: in 0, out 5 |
| Component | Maximal set of vertices all reachable from each other | The whole city graph is 1 component |

## 2. Kinds of Graphs

| Property | Options | Notes |
| --- | --- | --- |
| Direction | **Undirected** (roads both ways) vs **directed** (one-way: "manages", "depends on") | Directed edges are called arcs; `u → v` does not imply `v → u` |
| Weights | **Unweighted** vs **weighted** (distance, cost, time) | Unweighted = every edge costs 1 |
| Cycles | **Cyclic** vs **acyclic** | A directed acyclic graph is a **DAG**; an undirected acyclic connected graph is a **tree** |
| Connectivity | **Connected** (one component) vs disconnected | Directed graphs: **strongly connected** (every node reaches every node) vs weakly connected |
| Density | **Dense** (E close to V²) vs **sparse** (E close to V) | Most real graphs are sparse |
| Edges | **Simple** vs multigraph (parallel edges) vs self-loops | Interview graphs are usually simple |

**Counting facts worth remembering**

```text
Undirected simple graph:  max edges = V(V-1)/2
Directed simple graph:    max edges = V(V-1)
Tree with V nodes:        exactly V-1 edges, connected, no cycle
Handshake lemma:          sum of all degrees = 2E   (undirected)
Directed graph:           sum of in-degrees = sum of out-degrees = E
```

Check on the city graph: degrees are Pune 3, Mumbai 3, Delhi 2, Nagpur 4, Bengaluru 2 → sum 14 = 2 × 7 edges.

**Dense vs sparse in practice:** a road network of 10,000 junctions has maybe 30,000 roads (sparse; E ≈ 3V). A complete graph of 10,000 nodes would have about 50 million edges (dense). This difference decides the representation.

## 3. Representations

### 3.1 Adjacency matrix

A `V × V` grid where `matrix[u, v]` is 1 (or the weight) if there is an edge `u → v`, else 0 (or infinity). Undirected graphs give a symmetric matrix.

```text
        P   M   D   N   B
  P  [  0   2   0   7   8 ]
  M  [  2   0  14   8   0 ]
  D  [  0  14   0   8   0 ]
  N  [  7   8   8   0  11 ]
  B  [  8   0   0  11   0 ]
```

```csharp
int n = 5;
var matrix = new int[n, n];                 // 0 = no edge
int[][] edges = [[0, 1, 2], [0, 3, 7], [0, 4, 8], [1, 3, 8], [1, 2, 14], [3, 2, 8], [3, 4, 11]];
foreach (var e in edges)
{
    matrix[e[0], e[1]] = e[2];
    matrix[e[1], e[0]] = e[2];             // undirected: mirror it
}
bool connected = matrix[0, 1] != 0;         // O(1) edge check
```

Good for dense graphs, Floyd-Warshall, and O(1) "is there an edge?" questions. Wasteful for sparse graphs: 100,000 nodes need 10¹⁰ cells.

### 3.2 Adjacency list

Each vertex stores the list of its neighbours. This is the default for interviews and real code.

```text
0 Pune      -> [1 (2), 3 (7), 4 (8)]
1 Mumbai    -> [0 (2), 3 (8), 2 (14)]
2 Delhi     -> [1 (14), 3 (8)]
3 Nagpur    -> [0 (7), 1 (8), 2 (8), 4 (11)]
4 Bengaluru -> [0 (8), 3 (11)]
```

Two common C# shapes:

```csharp
// Vertices are 0..n-1: array of lists (fastest, used on these pages)
List<int>[] adj = new List<int>[n];
for (int i = 0; i < n; i++) adj[i] = [];

// Vertices are arbitrary keys (ints, strings): dictionary of lists
var adjByKey = new Dictionary<int, List<int>>();

// Weighted: list of (to, weight) tuples
List<(int to, int weight)>[] wadj = new List<(int to, int weight)>[n];
```

### 3.3 Edge list

Just a list of `(u, v, w)` triples. No neighbour lookup, but perfect when an algorithm processes edges globally: Kruskal sorts them, Bellman-Ford loops over them. Most problem inputs arrive as an edge list, so step one is usually converting it.

```csharp
List<(int u, int v, int w)> edgeList = [(0, 1, 2), (0, 3, 7), (0, 4, 8), (1, 3, 8), (1, 2, 14), (3, 2, 8), (3, 4, 11)];
edgeList.Sort((a, b) => a.w.CompareTo(b.w));     // e.g. for Kruskal
```

### 3.4 Cost comparison

| Operation | Adjacency matrix | Adjacency list | Edge list |
| --- | --- | --- | --- |
| Space | O(V²) | O(V + E) | O(E) |
| Add edge | O(1) | O(1) | O(1) |
| Remove edge | O(1) | O(deg(u)) | O(E) |
| Is `u–v` an edge? | **O(1)** | O(deg(u)) (O(1) with `HashSet` neighbours) | O(E) |
| Iterate neighbours of u | O(V) | **O(deg(u))** | O(E) |
| Iterate all edges | O(V²) | O(V + E) | **O(E)** |
| BFS / DFS total | O(V²) | **O(V + E)** | O(V · E) naive |
| Best for | Dense graphs, Floyd-Warshall | Sparse graphs, BFS/DFS/Dijkstra | Kruskal, Bellman-Ford, input format |

**Rule of thumb:** use an adjacency list unless you have a reason not to. Use `List<HashSet<int>>` when you need fast edge-existence checks and edge removal.

## 4. Building Graphs from Edge Lists in C#

```csharp
namespace Dsa.Graphs;

public static class GraphBuilder
{
    // Undirected, unweighted, vertices 0..n-1
    public static List<int>[] Undirected(int n, int[][] edges)
    {
        var adj = new List<int>[n];
        for (int i = 0; i < n; i++) adj[i] = [];
        foreach (var e in edges)
        {
            adj[e[0]].Add(e[1]);
            adj[e[1]].Add(e[0]);
        }
        return adj;
    }

    // Directed, unweighted (u -> v)
    public static List<int>[] Directed(int n, int[][] edges)
    {
        var adj = new List<int>[n];
        for (int i = 0; i < n; i++) adj[i] = [];
        foreach (var e in edges) adj[e[0]].Add(e[1]);
        return adj;
    }

    // Undirected, weighted: edges are [u, v, w]
    public static List<(int to, int weight)>[] Weighted(int n, int[][] edges)
    {
        var adj = new List<(int to, int weight)>[n];
        for (int i = 0; i < n; i++) adj[i] = [];
        foreach (var e in edges)
        {
            adj[e[0]].Add((e[1], e[2]));
            adj[e[1]].Add((e[0], e[2]));
        }
        return adj;
    }

    // Named vertices: map names to ids once, then work with ints
    public static (List<int>[] Adj, Dictionary<string, int> Id, string[] Name)
        FromNames(IEnumerable<(string From, string To)> edges)
    {
        var id = new Dictionary<string, int>();
        var names = new List<string>();
        int GetId(string s)
        {
            if (!id.TryGetValue(s, out int x)) { x = names.Count; id[s] = x; names.Add(s); }
            return x;
        }
        var pairs = edges.Select(e => (GetId(e.From), GetId(e.To))).ToList();
        var adj = new List<int>[names.Count];
        for (int i = 0; i < adj.Length; i++) adj[i] = [];
        foreach (var (u, v) in pairs) adj[u].Add(v);      // directed
        return (adj, id, names.ToArray());
    }
}
```

Building the org chart from `(manager, report)` pairs:

```csharp
var (orgAdj, orgId, orgName) = GraphBuilder.FromNames(
[
    ("Anita", "Rohit"), ("Anita", "Priya"), ("Anita", "Neha"), ("Anita", "Kabir"), ("Anita", "Sahil"),
    ("Rohit", "Amit"), ("Neha", "Pooja"), ("Kabir", "Meera")
]);

int anita = orgId["Anita"];
Console.WriteLine(string.Join(", ", orgAdj[anita].Select(i => orgName[i])));
// Rohit, Priya, Neha, Kabir, Sahil
```

**Tips**

- Always initialise every list (`adj[i] = []`); forgetting is the most common `NullReferenceException` in graph code.
- Check whether input vertices are 0-based or 1-based. For 1-based, allocate `n + 1` lists and ignore index 0.
- For undirected graphs add both directions; for directed add one. Mixing this up silently gives wrong answers.
- Mapping strings to ints up front keeps the algorithm code simple and fast.

## 5. Grids as Implicit Graphs

A 2D grid is a graph without an explicit adjacency list: each cell `(r, c)` is a vertex and its neighbours are the cells one step away. You generate neighbours on the fly with **direction arrays**.

```text
4-directional             8-directional
      (r-1,c)              (r-1,c-1) (r-1,c) (r-1,c+1)
(r,c-1) (r,c) (r,c+1)      (r,c-1)    (r,c)   (r,c+1)
      (r+1,c)              (r+1,c-1) (r+1,c) (r+1,c+1)
```

```csharp
static readonly (int dr, int dc)[] Dirs4 = [(-1, 0), (1, 0), (0, -1), (0, 1)];
static readonly (int dr, int dc)[] Dirs8 =
    [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)];

static IEnumerable<(int r, int c)> Neighbours(char[][] grid, int r, int c)
{
    int rows = grid.Length, cols = grid[0].Length;
    foreach (var (dr, dc) in Dirs4)
    {
        int nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] != '#')
            yield return (nr, nc);
    }
}
```

**Encoding a cell as one int:** `id = r * cols + c`, and back with `r = id / cols`, `c = id % cols`. Useful for `visited` arrays, union-find, or `PriorityQueue<int, int>`.

| Grid fact | Value |
| --- | --- |
| Vertices | rows × cols |
| Edges (4-dir) | about 2 × rows × cols |
| BFS / DFS cost | O(rows × cols) |
| Typical uses | Islands, flood fill, maze shortest path, rotting oranges |

Grid code avoids building a graph entirely; it is still O(V + E) because each cell has at most 4 (or 8) neighbours.

## 6. A Reusable Graph Class

A small from-scratch class for directed or undirected, optionally weighted graphs with integer vertices. It is the shape the later pages assume.

```csharp
namespace Dsa.Graphs;

public sealed class Graph
{
    private readonly List<(int to, int weight)>[] _adj;
    public int VertexCount { get; }
    public int EdgeCount { get; private set; }
    public bool Directed { get; }

    public Graph(int vertexCount, bool directed = false)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(vertexCount);
        VertexCount = vertexCount;
        Directed = directed;
        _adj = new List<(int to, int weight)>[vertexCount];
        for (int i = 0; i < vertexCount; i++) _adj[i] = [];
    }

    public void AddEdge(int u, int v, int weight = 1)
    {
        Validate(u); Validate(v);
        _adj[u].Add((v, weight));
        if (!Directed) _adj[v].Add((u, weight));
        EdgeCount++;
    }

    public bool HasEdge(int u, int v) => _adj[u].Exists(e => e.to == v);   // O(deg u)

    public IReadOnlyList<(int to, int weight)> Neighbours(int u) { Validate(u); return _adj[u]; }

    public int OutDegree(int u) => _adj[u].Count;

    public int[] InDegrees()
    {
        var indeg = new int[VertexCount];
        foreach (var list in _adj)
            foreach (var (to, _) in list) indeg[to]++;
        return indeg;
    }

    public IEnumerable<(int u, int v, int w)> Edges()
    {
        for (int u = 0; u < VertexCount; u++)
            foreach (var (v, w) in _adj[u])
                if (Directed || u < v)            // report each undirected edge once
                    yield return (u, v, w);
    }

    private void Validate(int v)
    {
        if ((uint)v >= (uint)VertexCount) throw new ArgumentOutOfRangeException(nameof(v));
    }
}
```

```csharp
var cities = new Graph(5);
cities.AddEdge(0, 1, 2);  cities.AddEdge(0, 3, 7);  cities.AddEdge(0, 4, 8);
cities.AddEdge(1, 3, 8);  cities.AddEdge(1, 2, 14); cities.AddEdge(3, 2, 8);
cities.AddEdge(3, 4, 11);

Console.WriteLine(cities.EdgeCount);       // 7
Console.WriteLine(cities.OutDegree(3));    // 4 (Nagpur)
Console.WriteLine(cities.HasEdge(2, 0));   // False (no direct Delhi-Pune road)
```

**There is no built-in graph type in .NET.** You compose one from `List<T>`, `Dictionary<TKey, TValue>` and `HashSet<T>`. Libraries such as QuikGraph exist, but interviews expect you to build the adjacency list yourself.

| Design choice | Option | When |
| --- | --- | --- |
| Vertex ids | `int` 0..n-1 with arrays | Fastest; map names to ids first |
| Vertex ids | `Dictionary<TKey, List<TKey>>` | Sparse or unknown keys |
| Neighbour container | `List<int>` | Default; allows parallel edges |
| Neighbour container | `HashSet<int>` | Fast `HasEdge`, edge removal |
| Weights | `(int to, int weight)` tuples | Dijkstra, Prim |

## 7. Real-World Graphs

| Domain | Vertices | Edges | Typical question | Algorithm |
| --- | --- | --- | --- | --- |
| Maps / navigation | Junctions, cities | Roads (weighted, some one-way) | Shortest route | Dijkstra, A* |
| Social networks | People | Friendship (undirected) or follow (directed) | Friends of friends, communities | BFS, union-find |
| Dependency graphs | Packages, build targets, courses | "depends on" (directed, must be a DAG) | Build order, detect circular dependency | Topological sort |
| Org charts | Employees | "manages" (directed tree) | Who reports to whom, depth of hierarchy | DFS / BFS |
| Hospital networks | Hospitals | Referral or transfer routes | Nearest hospital that accepts a claim type | Multi-source BFS / Dijkstra |
| Workflows | Claim steps | "must happen before" | Valid processing order | Topological sort |
| Web | Pages | Links (directed) | Crawling, ranking | BFS, PageRank |
| Networks | Routers, servers | Cables (weighted) | Cheapest way to connect all | Minimum spanning tree |

**How to spot a graph problem:** look for "connections", "relationships", "dependencies", "prerequisites", "routes", "friends", "islands", "reachable", "minimum steps". If the input is pairs, a grid, or a word list where items transform into each other, it is probably a graph.

## 8. Practice Problems

### 1. Find if path exists (Easy)

Given `n` vertices and an undirected edge list, return whether `destination` can be reached from `source`.

**Approach:** build an adjacency list, then BFS from the source with a visited array (BFS & DFS explains this in depth). Union-find also works.

```csharp
public static bool ValidPath(int n, int[][] edges, int source, int destination)
{
    var adj = GraphBuilder.Undirected(n, edges);
    var visited = new bool[n];
    var queue = new Queue<int>();
    queue.Enqueue(source);
    visited[source] = true;
    while (queue.TryDequeue(out int u))
    {
        if (u == destination) return true;
        foreach (int v in adj[u])
            if (!visited[v]) { visited[v] = true; queue.Enqueue(v); }
    }
    return false;
}
// n = 3, edges [[0,1],[1,2],[2,0]], 0 -> 2 : true
// n = 6, edges [[0,1],[0,2],[3,5],[5,4],[4,3]], 0 -> 5 : false
```

**Complexity:** O(V + E) time and space.

### 2. Find the town judge (Easy)

People are labelled `1..n`. `trust[i] = [a, b]` means a trusts b. The judge trusts nobody and is trusted by everyone else. Return the judge's label or -1.

**Approach:** in a directed graph the judge has out-degree 0 and in-degree `n - 1`. Track one score: `+1` for each incoming edge, `-1` for each outgoing edge; the judge is the node with score `n - 1`.

```csharp
public static int FindJudge(int n, int[][] trust)
{
    var score = new int[n + 1];               // 1-based
    foreach (var t in trust)
    {
        score[t[0]]--;                         // trusts someone: cannot be the judge
        score[t[1]]++;
    }
    for (int i = 1; i <= n; i++)
        if (score[i] == n - 1) return i;
    return -1;
}
// n = 3, trust [[1,3],[2,3]] -> 3
// n = 3, trust [[1,3],[2,3],[3,1]] -> -1
```

**Complexity:** O(E + n) time, O(n) space.

**Variation: centre of a star graph.** A star with `n` nodes has `n - 1` edges all touching the centre, so the centre is the vertex shared by the first two edges: O(1).

```csharp
public static int FindCenter(int[][] edges) =>
    edges[0][0] == edges[1][0] || edges[0][0] == edges[1][1] ? edges[0][0] : edges[0][1];
// [[1,2],[2,3],[4,2]] -> 2
```

### 3. Number of provinces (Medium)

Given an `n × n` adjacency matrix `isConnected` (1 if city i and j are directly connected), count the connected components.

**Approach:** loop over every city; each unvisited city starts a new component, and a DFS marks everything reachable from it. This is the preview of the traversal patterns in BFS & DFS; union-find (Union-Find & Minimum Spanning Trees) solves it too.

```csharp
public static int FindCircleNum(int[][] isConnected)
{
    int n = isConnected.Length, provinces = 0;
    var visited = new bool[n];

    void Dfs(int u)
    {
        visited[u] = true;
        for (int v = 0; v < n; v++)
            if (isConnected[u][v] == 1 && !visited[v]) Dfs(v);
    }

    for (int i = 0; i < n; i++)
        if (!visited[i]) { provinces++; Dfs(i); }
    return provinces;
}
// [[1,1,0],[1,1,0],[0,0,1]] -> 2
// [[1,0,0],[0,1,0],[0,0,1]] -> 3
```

**Complexity:** O(n²) time (matrix input), O(n) space for visited and recursion.

### 4. Clone graph (Medium)

Given a reference to a node in a connected undirected graph, return a deep copy. Each node has a value and a list of neighbours.

**Approach:** DFS with a `Dictionary<Node, Node>` from original to clone. Register the clone **before** recursing into neighbours, otherwise cycles cause infinite recursion.

```csharp
public sealed class Node(int val)
{
    public int Val { get; } = val;
    public List<Node> Neighbors { get; } = [];
}

public static Node? CloneGraph(Node? node)
{
    if (node is null) return null;
    var map = new Dictionary<Node, Node>();

    Node Clone(Node original)
    {
        if (map.TryGetValue(original, out var existing)) return existing;
        var copy = new Node(original.Val);
        map[original] = copy;                         // before visiting neighbours
        foreach (var nb in original.Neighbors) copy.Neighbors.Add(Clone(nb));
        return copy;
    }

    return Clone(node);
}
// Square 1-2-3-4-1: returns a new square with the same values and links, no shared nodes
```

**Complexity:** O(V + E) time, O(V) space for the map and recursion.

### 5. Build an adjacency list from prerequisites (Easy)

Given `numCourses` and pairs `[course, prereq]` (you must take `prereq` before `course`), build the directed graph `prereq → course` and the in-degree of each course. This is the setup step for Topological Sort & Cycle Detection.

```csharp
public static (List<int>[] Adj, int[] InDegree) BuildCourseGraph(int numCourses, int[][] prerequisites)
{
    var adj = new List<int>[numCourses];
    for (int i = 0; i < numCourses; i++) adj[i] = [];
    var indeg = new int[numCourses];
    foreach (var p in prerequisites)
    {
        int course = p[0], pre = p[1];
        adj[pre].Add(course);                  // edge points from prerequisite to course
        indeg[course]++;
    }
    return (adj, indeg);
}
// numCourses = 4, [[1,0],[2,0],[3,1],[3,2]]
// adj: 0 -> [1,2], 1 -> [3], 2 -> [3], 3 -> []
// indeg: [0, 1, 1, 2]
```

**Complexity:** O(V + E) time and space. The usual bug is reversing the edge direction; write down "edge = must come before" explicitly.

### 6. Count edges and degrees (Easy)

Given an undirected edge list for `n` vertices, return the degree of each vertex, the edge count, and the vertex with the highest degree. Also check the handshake lemma.

```csharp
public static (int[] Degrees, int EdgeCount, int MaxDegreeVertex) DegreeStats(int n, int[][] edges)
{
    var deg = new int[n];
    foreach (var e in edges) { deg[e[0]]++; deg[e[1]]++; }
    int best = 0;
    for (int i = 1; i < n; i++) if (deg[i] > deg[best]) best = i;
    System.Diagnostics.Debug.Assert(deg.Sum() == 2 * edges.Length);   // handshake lemma
    return (deg, edges.Length, best);
}
// City graph: degrees [3, 3, 2, 4, 2], 7 edges, max degree vertex 3 (Nagpur)
```

**Complexity:** O(V + E) time, O(V) space. For a directed graph keep separate `inDeg` and `outDeg` arrays.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A graph is vertices plus edges; trees are connected acyclic graphs with exactly V - 1 edges.
- Decide early: directed or undirected, weighted or not, 0- or 1-based vertex labels, can it have cycles, can it be disconnected.
- Adjacency list is the default: O(V + E) space and neighbour iteration in O(deg).
- Adjacency matrix suits dense graphs and O(1) edge checks; edge list suits Kruskal and Bellman-Ford.
- Map string vertices to int ids once, then use arrays.
- A grid is an implicit graph: neighbours come from direction arrays, no adjacency list needed.
- Sum of degrees = 2E in an undirected graph; in a directed graph in-degrees and out-degrees each sum to E.
- Disconnected graphs need an outer loop over all vertices, or some vertices are never visited.
- .NET has no graph type; compose from `List<T>`, `Dictionary<K,V>`, `HashSet<T>`.

**Cheat sheet**

```csharp
// Unweighted adjacency list (undirected)
var adj = new List<int>[n];
for (int i = 0; i < n; i++) adj[i] = [];
foreach (var e in edges) { adj[e[0]].Add(e[1]); adj[e[1]].Add(e[0]); }

// Weighted adjacency list
var wadj = new List<(int to, int weight)>[n];
for (int i = 0; i < n; i++) wadj[i] = [];
foreach (var e in edges) { wadj[e[0]].Add((e[1], e[2])); wadj[e[1]].Add((e[0], e[2])); }

// Dictionary-based (arbitrary keys)
var g = new Dictionary<string, List<string>>();
void AddEdge(string u, string v)
{
    if (!g.TryGetValue(u, out var list)) g[u] = list = [];
    list.Add(v);
}

// In-degrees for a directed graph
var indeg = new int[n];
foreach (var e in edges) indeg[e[1]]++;

// Grid neighbours
(int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
foreach (var (dr, dc) in dirs)
{
    int nr = r + dr, nc = c + dc;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
    // use (nr, nc)
}

// Cell <-> id
int id = r * cols + c; int rr = id / cols, cc = id % cols;
```

**Checklist**

- [ ] Define vertex, edge, degree, path, cycle, component, DAG
- [ ] Draw the adjacency matrix and adjacency list for a small graph
- [ ] State the space and edge-check cost of each representation
- [ ] Build a directed, undirected and weighted adjacency list from an edge list
- [ ] Map string names to integer ids
- [ ] Write 4- and 8-direction arrays and a bounds check from memory
- [ ] Explain when to choose a matrix over a list
- [ ] Solve town judge with in/out degree reasoning

**Interview questions (short answers)**

1. **What is a graph?** A set of vertices and a set of edges connecting pairs of them; edges can be directed and weighted.
2. **Difference between a tree and a graph?** A tree is a connected, acyclic, undirected graph with V - 1 edges and a unique path between any two nodes; a general graph may have cycles and be disconnected.
3. **Adjacency matrix vs adjacency list?** Matrix: O(V²) space, O(1) edge check, O(V) to list neighbours. List: O(V + E) space, O(deg) neighbours, slower edge check.
4. **When would you use an edge list?** When the algorithm works on all edges at once, like Kruskal (sort edges) or Bellman-Ford (relax every edge).
5. **What is a DAG?** A directed acyclic graph; it has a topological order. Build systems and course prerequisites are DAGs.
6. **What is the maximum number of edges in a simple undirected graph?** V(V-1)/2; directed is V(V-1).
7. **What is the handshake lemma?** The sum of degrees in an undirected graph is 2E, so the number of odd-degree vertices is even.
8. **Dense vs sparse graph?** Dense has E close to V², sparse has E close to V. Most real graphs are sparse.
9. **How do you model a grid as a graph?** Each cell is a vertex; neighbours are the 4 or 8 adjacent cells within bounds, generated by direction arrays.
10. **Strongly vs weakly connected?** Strongly: every vertex reaches every other following edge directions. Weakly: connected if you ignore directions.
11. **Does .NET have a graph class?** No. Build one from `List<T>[]` or `Dictionary<TKey, List<TKey>>`.
12. **How do you handle vertices that are strings?** Assign each a unique int id with a dictionary, store names in an array for output, and run algorithms on ints.
13. **Why is BFS/DFS O(V²) with a matrix but O(V + E) with a list?** With a matrix you scan a full row of V cells per vertex; with a list you only touch real edges.
