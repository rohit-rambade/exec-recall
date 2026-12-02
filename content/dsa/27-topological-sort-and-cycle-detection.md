# Topological Sort & Cycle Detection

How to order the vertices of a directed acyclic graph so every edge points forward (Kahn's algorithm and DFS post-order), and how to detect cycles in directed graphs (three-colour DFS) and undirected graphs (parent tracking or union-find). These two problems are the same problem viewed from two sides: a directed graph has a topological order exactly when it has no cycle.

## 1. DAGs and Topological Order

A **DAG** is a directed acyclic graph. A **topological order** is a linear ordering of its vertices such that for every edge `u → v`, `u` comes before `v`. Think "do the prerequisites first".

**Running example: claim processing workflow.** Each step can start only after the steps pointing into it are finished.

```text
0 Register   1 VerifyPolicy   2 CollectDocuments   3 Assess   4 Approve   5 Settle

Edges (before -> after), in this order:
0 -> 1, 0 -> 2, 1 -> 3, 2 -> 3, 3 -> 4, 4 -> 5
```

```mermaid
graph LR
    R[0 Register] --> V[1 VerifyPolicy]
    R --> C[2 CollectDocuments]
    V --> A[3 Assess]
    C --> A
    A --> AP[4 Approve]
    AP --> S[5 Settle]
```

Valid orders include `0 1 2 3 4 5` and `0 2 1 3 4 5`. `0 3 ...` is invalid because Assess needs both VerifyPolicy and CollectDocuments first.

**Facts**

- A topological order exists **if and only if** the directed graph has no cycle.
- It is usually **not unique**; it is unique exactly when every consecutive pair in the order is joined by an edge (a Hamiltonian path).
- Every DAG has at least one vertex with in-degree 0 (a source) and one with out-degree 0 (a sink).
- Undirected graphs have no topological order; the concept is only for directed graphs.

## 2. Kahn's Algorithm (BFS with In-Degrees)

**Intuition:** a vertex with in-degree 0 has no unfinished prerequisites, so it can go next. Output it, "remove" its outgoing edges by decrementing its neighbours' in-degrees, and any neighbour that drops to 0 becomes ready.

```csharp
namespace Dsa.Graphs;

public static class TopoSort
{
    /// Returns a topological order, or an empty array if the graph has a cycle.
    public static int[] Kahn(int n, List<int>[] adj)
    {
        var indeg = new int[n];
        foreach (var list in adj)
            foreach (int v in list) indeg[v]++;

        var ready = new Queue<int>();
        for (int i = 0; i < n; i++)
            if (indeg[i] == 0) ready.Enqueue(i);

        var order = new List<int>(n);
        while (ready.TryDequeue(out int u))
        {
            order.Add(u);
            foreach (int v in adj[u])
                if (--indeg[v] == 0) ready.Enqueue(v);
        }

        return order.Count == n ? [.. order] : [];   // leftovers sit on a cycle
    }
}
```

**Dry run on the claim workflow**

```text
Initial in-degree: R0 V1 C1 A2 Ap1 S1      ready = [R]

Step | Dequeue | Decrement                    | Newly ready | Queue   | Order so far
-----+---------+------------------------------+-------------+---------+------------------
 1   | R (0)   | V 1->0, C 1->0               | V, C        | [V, C]  | R
 2   | V (1)   | A 2->1                       | -           | [C]     | R V
 3   | C (2)   | A 1->0                       | A           | [A]     | R V C
 4   | A (3)   | Ap 1->0                      | Ap          | [Ap]    | R V C A
 5   | Ap (4)  | S 1->0                       | S           | [S]     | R V C A Ap
 6   | S (5)   | -                            | -           | []      | R V C A Ap S

order.Count = 6 = n  -> valid: Register, VerifyPolicy, CollectDocuments, Assess, Approve, Settle
```

**Cycle detection for free:** if there is a cycle, the vertices on it never reach in-degree 0, so `order.Count < n`. Add an edge `Settle → Assess` and Kahn stops after `R V C` with A, Ap, S stuck.

**Variations**

- Use a `PriorityQueue<int, int>` (or `SortedSet<int>`) instead of a `Queue` to get the **lexicographically smallest** order: O((V + E) log V).
- Process the queue level by level (`queue.Count` batches) to get the **minimum number of rounds** when independent tasks can run in parallel (Parallel courses, section 7).

**Complexity:** O(V + E) time, O(V) extra space.

## 3. DFS-Based Topological Sort

**Intuition:** in DFS, a vertex **finishes** (post-order) only after everything reachable from it has finished. So if `u → v`, `v` finishes before `u`. Reversing the finish order puts every `u` before its `v`.

```csharp
public static int[] DfsTopo(int n, List<int>[] adj)
{
    var visited = new bool[n];
    var postOrder = new List<int>(n);

    void Dfs(int u)
    {
        visited[u] = true;
        foreach (int v in adj[u])
            if (!visited[v]) Dfs(v);
        postOrder.Add(u);                 // finished: all descendants done
    }

    for (int i = 0; i < n; i++)
        if (!visited[i]) Dfs(i);

    postOrder.Reverse();
    return [.. postOrder];
}
```

This version assumes the input is a DAG; combine it with the colouring in section 4 to detect cycles at the same time. (A `Stack<int>` that you push onto at finish time gives the reversed order directly.)

**Dry run**

```text
Dfs(0 R) -> neighbours 1, 2
  Dfs(1 V) -> 3
    Dfs(3 A) -> 4
      Dfs(4 Ap) -> 5
        Dfs(5 S): no neighbours, finish S       post: [5]
      finish Ap                                  post: [5, 4]
    finish A                                     post: [5, 4, 3]
  finish V                                       post: [5, 4, 3, 1]
  Dfs(2 C) -> 3 already visited, finish C        post: [5, 4, 3, 1, 2]
finish R                                         post: [5, 4, 3, 1, 2, 0]

Reversed: 0 2 1 3 4 5  = Register, CollectDocuments, VerifyPolicy, Assess, Approve, Settle  (valid)
```

Note the result differs from Kahn's (`0 1 2 3 4 5`); both are correct.

| | Kahn (BFS) | DFS post-order |
| --- | --- | --- |
| Idea | Repeatedly remove in-degree 0 vertices | Reverse of finish times |
| Cycle detection | `order.Count < n` | Needs grey/black colouring |
| Extra info | Natural "levels" / rounds; easy lexicographic variant | Fits recursive code, SCC algorithms |
| Risk | None special | Recursion depth on long chains |
| Complexity | O(V + E) | O(V + E) |

## 4. Cycle Detection in Directed Graphs (Three Colours)

A plain `visited` flag is **not enough** for directed graphs. Reaching an already-visited vertex might just mean another path leads to it (like `C → A` after `V → A` above), not a cycle.

Use three states:

| Colour | Meaning |
| --- | --- |
| White (0) | Not visited yet |
| Grey (1) | On the current DFS path (recursion stack) |
| Black (2) | Fully explored; no cycle through it |

A cycle exists **exactly when DFS meets a grey vertex** (a back edge to an ancestor on the current path).

```csharp
public static bool HasCycleDirected(int n, List<int>[] adj)
{
    var color = new byte[n];                       // 0 white, 1 grey, 2 black

    bool Dfs(int u)
    {
        color[u] = 1;
        foreach (int v in adj[u])
        {
            if (color[v] == 1) return true;        // back edge -> cycle
            if (color[v] == 0 && Dfs(v)) return true;
        }
        color[u] = 2;
        return false;
    }

    for (int i = 0; i < n; i++)
        if (color[i] == 0 && Dfs(i)) return true;
    return false;
}
```

**Dry run with a bad edge `5 Settle → 3 Assess`**

```text
Dfs(0) grey{0}
 Dfs(1) grey{0,1}
  Dfs(3) grey{0,1,3}
   Dfs(4) grey{0,1,3,4}
    Dfs(5) grey{0,1,3,4,5}
     neighbour 3 is GREY -> cycle found: Assess -> Approve -> Settle -> Assess
```

To **report the cycle**, keep a `parent` array and walk from `u` back to `v` when the back edge `u → v` is found.

**Complexity:** O(V + E) time, O(V) space.

## 5. Cycle Detection in Undirected Graphs

In an undirected graph every edge appears in both directions, so the neighbour you just came from always looks visited. The rule becomes: **a visited neighbour that is not your parent means a cycle**.

### 5.1 DFS with parent tracking

```csharp
public static bool HasCycleUndirected(int n, List<int>[] adj)
{
    var visited = new bool[n];

    bool Dfs(int u, int parent)
    {
        visited[u] = true;
        foreach (int v in adj[u])
        {
            if (!visited[v]) { if (Dfs(v, u)) return true; }
            else if (v != parent) return true;     // visited and not where we came from
        }
        return false;
    }

    for (int i = 0; i < n; i++)
        if (!visited[i] && Dfs(i, -1)) return true;
    return false;
}
```

On the city graph (Pune–Mumbai–Nagpur–Pune is a triangle) this returns `true`. On the org chart as an undirected tree it returns `false`.

**Caveat:** with parallel edges (two separate `u–v` edges), skipping "the parent" hides a real 2-cycle. Track the parent **edge id** instead of the parent vertex if multigraphs are possible.

### 5.2 Union-find

Process edges one by one; if both endpoints are already in the same set, adding the edge closes a cycle. See Union-Find & Minimum Spanning Trees for the `UnionFind` class.

```csharp
public static bool HasCycleUnionFind(int n, int[][] edges)
{
    var uf = new UnionFind(n);
    foreach (var e in edges)
        if (!uf.Union(e[0], e[1])) return true;   // Union returns false if already connected
    return false;
}
```

**Shortcut:** a connected undirected graph with V vertices is acyclic exactly when it has V - 1 edges.

| Graph type | Method | Detects cycle when |
| --- | --- | --- |
| Directed | Three-colour DFS | Edge to a grey vertex |
| Directed | Kahn | Fewer than V vertices output |
| Undirected | DFS + parent | Visited neighbour that isn't the parent |
| Undirected | Union-find | Edge joins two vertices already in the same set |

## 6. Real Uses and All Topological Orders

| Use | Vertices | Edge `u → v` means |
| --- | --- | --- |
| Build systems (MSBuild, make, Bazel) | Projects / targets | v depends on u, build u first |
| Package managers (NuGet restore) | Packages | v references u |
| Course prerequisites | Courses | u is a prerequisite of v |
| Task scheduling / workflow engines | Steps | u must finish before v (claim workflow above) |
| DI containers | Services | v's constructor needs u; a cycle is "circular dependency" |
| Spreadsheet recalculation | Cells | v's formula reads u |
| Database migrations | Migrations | v requires u |

**All topological orders (briefly).** Backtracking over Kahn's choices: at each step try every in-degree-0 vertex not yet used, recurse, then undo. There can be up to V! orders, so this is only for small graphs.

```csharp
public static List<List<int>> AllTopoOrders(int n, List<int>[] adj)
{
    var indeg = new int[n];
    foreach (var l in adj) foreach (int v in l) indeg[v]++;
    var used = new bool[n];
    var current = new List<int>();
    var result = new List<List<int>>();

    void Backtrack()
    {
        if (current.Count == n) { result.Add([.. current]); return; }
        for (int u = 0; u < n; u++)
        {
            if (used[u] || indeg[u] != 0) continue;
            used[u] = true; current.Add(u);
            foreach (int v in adj[u]) indeg[v]--;
            Backtrack();
            foreach (int v in adj[u]) indeg[v]++;      // undo
            current.RemoveAt(current.Count - 1); used[u] = false;
        }
    }

    Backtrack();
    return result;
}
// Claim workflow: [0,1,2,3,4,5] and [0,2,1,3,4,5]
```

## 7. Practice Problems

### 1. Course schedule I (Medium)

`numCourses` courses and pairs `[a, b]` meaning course `b` must be taken before `a`. Can you finish all courses?

**Approach:** build `b → a`, run Kahn, check that every course was output.

```csharp
public static bool CanFinish(int numCourses, int[][] prerequisites)
{
    var adj = new List<int>[numCourses];
    for (int i = 0; i < numCourses; i++) adj[i] = [];
    var indeg = new int[numCourses];
    foreach (var p in prerequisites) { adj[p[1]].Add(p[0]); indeg[p[0]]++; }

    var q = new Queue<int>();
    for (int i = 0; i < numCourses; i++) if (indeg[i] == 0) q.Enqueue(i);
    int taken = 0;
    while (q.TryDequeue(out int u))
    {
        taken++;
        foreach (int v in adj[u]) if (--indeg[v] == 0) q.Enqueue(v);
    }
    return taken == numCourses;
}
// 2, [[1,0]]        -> true
// 2, [[1,0],[0,1]]  -> false
```

**Complexity:** O(V + E) time and space.

### 2. Course schedule II (Medium)

Same input; return one valid order, or an empty array if impossible.

```csharp
public static int[] FindOrder(int numCourses, int[][] prerequisites)
{
    var adj = new List<int>[numCourses];
    for (int i = 0; i < numCourses; i++) adj[i] = [];
    foreach (var p in prerequisites) adj[p[1]].Add(p[0]);
    return TopoSort.Kahn(numCourses, adj);
}
// 4, [[1,0],[2,0],[3,1],[3,2]] -> [0,1,2,3]  ([0,2,1,3] is also valid)
// 1, []                         -> [0]
```

**Complexity:** O(V + E) time and space.

### 3. Detect a cycle in a directed graph (Medium)

Given `n` and directed edges, return the vertices of one cycle (in order) or an empty list.

**Approach:** three-colour DFS with a parent array; on finding a back edge `u → v` (v grey), walk parents from `u` back to `v`.

```csharp
public static List<int> FindCycle(int n, int[][] edges)
{
    var adj = new List<int>[n];
    for (int i = 0; i < n; i++) adj[i] = [];
    foreach (var e in edges) adj[e[0]].Add(e[1]);
    var color = new byte[n];
    var parent = new int[n];
    Array.Fill(parent, -1);
    List<int> cycle = [];

    bool Dfs(int u)
    {
        color[u] = 1;
        foreach (int v in adj[u])
        {
            if (color[v] == 0) { parent[v] = u; if (Dfs(v)) return true; }
            else if (color[v] == 1)
            {
                for (int x = u; x != v; x = parent[x]) cycle.Add(x);
                cycle.Add(v);
                cycle.Reverse();                   // v ... u, and u -> v closes it
                return true;
            }
        }
        color[u] = 2;
        return false;
    }

    for (int i = 0; i < n && cycle.Count == 0; i++)
        if (color[i] == 0) Dfs(i);
    return cycle;
}
// Claim workflow plus 5 -> 3: [3, 4, 5]   (Assess -> Approve -> Settle -> Assess)
// Claim workflow as is: []
```

**Complexity:** O(V + E) time, O(V) space.

### 4. Alien dictionary (Hard)

You are given words sorted in an unknown alphabet. Derive a possible letter order, or return `""` if the input is inconsistent.

**Approach:** compare each adjacent pair of words; the first differing letters `a ≠ b` give an edge `a → b`. If a word is followed by its own proper prefix (`"abc"` before `"ab"`), the input is invalid. Then Kahn over the letters that appear; a cycle means invalid.

```csharp
public static string AlienOrder(string[] words)
{
    var adj = new Dictionary<char, HashSet<char>>();
    var indeg = new Dictionary<char, int>();
    foreach (var w in words)
        foreach (char ch in w) { adj.TryAdd(ch, []); indeg.TryAdd(ch, 0); }

    for (int i = 0; i + 1 < words.Length; i++)
    {
        string a = words[i], b = words[i + 1];
        int len = Math.Min(a.Length, b.Length), j = 0;
        while (j < len && a[j] == b[j]) j++;
        if (j == len)
        {
            if (a.Length > b.Length) return "";          // "abc" before "ab"
            continue;
        }
        if (adj[a[j]].Add(b[j])) indeg[b[j]]++;          // HashSet avoids double-counting
    }

    var q = new Queue<char>(indeg.Where(kv => kv.Value == 0).Select(kv => kv.Key));
    var sb = new System.Text.StringBuilder();
    while (q.TryDequeue(out char c))
    {
        sb.Append(c);
        foreach (char nxt in adj[c])
            if (--indeg[nxt] == 0) q.Enqueue(nxt);
    }
    return sb.Length == indeg.Count ? sb.ToString() : "";
}
```

```text
["wrt","wrf","er","ett","rftt"]
wrt/wrf -> t<f   wrf/er -> w<e   er/ett -> r<t   ett/rftt -> e<r
Edges: t->f, w->e, r->t, e->r      In-degree 0: w
Kahn: w, e, r, t, f  -> "wertf"

["z","x","z"] -> z<x and x<z: cycle -> ""
["abc","ab"]  -> ""
```

**Complexity:** O(C) to compare words (C = total characters) plus O(U + E) for Kahn, where U ≤ 26 letters.

### 5. Parallel courses: minimum semesters (Medium)

Courses `1..n` with relations `[prev, next]`. Each semester you may take any number of courses whose prerequisites are all done. Return the minimum number of semesters, or -1 if impossible.

**Approach:** Kahn processed level by level; each level is a semester.

```csharp
public static int MinimumSemesters(int n, int[][] relations)
{
    var adj = new List<int>[n + 1];
    for (int i = 0; i <= n; i++) adj[i] = [];
    var indeg = new int[n + 1];
    foreach (var r in relations) { adj[r[0]].Add(r[1]); indeg[r[1]]++; }

    var q = new Queue<int>();
    for (int i = 1; i <= n; i++) if (indeg[i] == 0) q.Enqueue(i);
    int semesters = 0, done = 0;
    while (q.Count > 0)
    {
        semesters++;
        for (int k = q.Count; k > 0; k--)
        {
            int u = q.Dequeue();
            done++;
            foreach (int v in adj[u]) if (--indeg[v] == 0) q.Enqueue(v);
        }
    }
    return done == n ? semesters : -1;
}
// 3, [[1,3],[2,3]]       -> 2   (semester 1: {1,2}, semester 2: {3})
// 3, [[1,2],[2,3],[3,1]] -> -1
// Claim workflow (1-based) -> 5 rounds: {R} {V,C} {A} {Ap} {S}
```

The answer equals the number of vertices on the longest path in the DAG.

**Complexity:** O(V + E) time and space.

### 6. Find eventual safe states (Medium)

In a directed graph, a node is **safe** if every path starting from it ends at a terminal node (no outgoing edges), i.e. it cannot reach a cycle. Return all safe nodes in ascending order.

**Approach:** three-colour DFS. A node is safe if DFS from it finishes (turns black) without meeting grey. Nodes left grey after a failed search are unsafe, and stay grey so later searches fail fast.

```csharp
public static IList<int> EventualSafeNodes(int[][] graph)
{
    int n = graph.Length;
    var color = new byte[n];                // 0 white, 1 grey (visiting or unsafe), 2 safe

    bool IsSafe(int u)
    {
        if (color[u] != 0) return color[u] == 2;
        color[u] = 1;
        foreach (int v in graph[u])
            if (!IsSafe(v)) return false;   // leave u grey: it reaches a cycle
        color[u] = 2;
        return true;
    }

    var result = new List<int>();
    for (int i = 0; i < n; i++) if (IsSafe(i)) result.Add(i);
    return result;
}
// [[1,2],[2,3],[5],[0],[5],[],[]] -> [2,4,5,6]
// (0 -> 1 -> 3 -> 0 is a cycle, so 0, 1, 3 are unsafe)
```

**Alternative:** reverse every edge and run Kahn starting from terminal nodes; nodes that get output are safe.

**Complexity:** O(V + E) time, O(V) space.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Topological order exists if and only if the directed graph is acyclic (a DAG).
- Kahn: start with in-degree 0 vertices, remove them, decrement neighbours; fewer than V outputs means a cycle.
- DFS topo: reverse post-order (finish order).
- Directed cycle detection needs three colours; reaching a grey vertex means a back edge.
- Undirected cycle detection: a visited neighbour that is not the parent, or a union that fails.
- Get the edge direction right: "b is a prerequisite of a" means edge `b → a`.
- Level-by-level Kahn gives the minimum number of parallel rounds (longest path in vertices).
- Use a priority queue in Kahn for the lexicographically smallest order.
- Topological orders are usually not unique; tests that check a single answer may accept any valid one.
- All operations here are O(V + E).

**Cheat sheet**

```csharp
// Kahn
var indeg = new int[n];
foreach (var l in adj) foreach (int v in l) indeg[v]++;
var q = new Queue<int>();
for (int i = 0; i < n; i++) if (indeg[i] == 0) q.Enqueue(i);
var order = new List<int>();
while (q.TryDequeue(out int u))
{
    order.Add(u);
    foreach (int v in adj[u]) if (--indeg[v] == 0) q.Enqueue(v);
}
bool isDag = order.Count == n;

// DFS topo (assumes DAG)
var seen = new bool[n]; var stack = new Stack<int>();
void Dfs(int u) { seen[u] = true; foreach (int v in adj[u]) if (!seen[v]) Dfs(v); stack.Push(u); }
for (int i = 0; i < n; i++) if (!seen[i]) Dfs(i);
// stack pops in topological order

// Directed cycle: 0 white, 1 grey, 2 black
var color = new byte[n];
bool Cyc(int u)
{
    color[u] = 1;
    foreach (int v in adj[u]) if (color[v] == 1 || (color[v] == 0 && Cyc(v))) return true;
    color[u] = 2; return false;
}

// Undirected cycle with parent
bool UCyc(int u, int p)
{
    seen[u] = true;
    foreach (int v in adj[u]) if (!seen[v] ? UCyc(v, u) : v != p) return true;
    return false;
}
```

**Checklist**

- [ ] Define a DAG and a topological order
- [ ] Write Kahn's algorithm and use it to detect a cycle
- [ ] Write DFS topological sort and explain why reversed post-order works
- [ ] Explain why one visited flag is not enough for directed cycle detection
- [ ] Write three-colour cycle detection and extract the cycle
- [ ] Write undirected cycle detection with parent tracking
- [ ] Solve course schedule I and II
- [ ] Solve alien dictionary including the prefix edge case
- [ ] Compute minimum semesters with level-by-level Kahn

**Interview questions (short answers)**

1. **What is a topological sort?** A linear order of a DAG's vertices where every edge goes from earlier to later.
2. **When does a topological order exist?** Only for directed acyclic graphs.
3. **Is the order unique?** Usually not; it is unique only when the order forms a path where each consecutive pair is joined by an edge.
4. **How does Kahn's algorithm detect a cycle?** Vertices on a cycle never reach in-degree 0, so the output contains fewer than V vertices.
5. **Why does reversed DFS post-order give a topological order?** For any edge u → v, v finishes before u, so reversing puts u before v.
6. **Why three colours for directed cycle detection?** A visited (black) vertex reached by another path is not a cycle; only a vertex still on the current path (grey) closes a cycle.
7. **How do you detect a cycle in an undirected graph?** DFS where a visited neighbour other than the parent means a cycle, or union-find where an edge joins an already-connected pair.
8. **Time complexity of both topological sorts?** O(V + E).
9. **How do you get the lexicographically smallest topological order?** Kahn with a min-priority queue instead of a FIFO queue.
10. **How do you find the minimum number of rounds to finish tasks with dependencies?** Level-by-level Kahn; the number of levels is the answer (longest path).
11. **Where are topological sorts used in practice?** Build systems, package restore, course planning, workflow engines, DI containers, spreadsheet recalculation, migrations.
12. **What does a DI container report when services depend on each other in a loop?** A circular dependency: the service graph has a cycle, so there is no valid construction order.
13. **In alien dictionary, when is the input invalid?** When the derived letter graph has a cycle, or a longer word appears before its own prefix.
