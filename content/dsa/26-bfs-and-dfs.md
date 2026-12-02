# BFS & DFS

The two ways to walk a graph: breadth-first search (level by level with a queue) and depth-first search (go deep with recursion or a stack). Covers shortest paths in unweighted graphs, path reconstruction, grid traversal, multi-source BFS, bidirectional BFS, and the visited-marking mistakes that cause wrong answers or time-outs.

## 1. The Example Graph

We use the unweighted version of the city network from Graphs Basics. Vertex ids: `0 Pune, 1 Mumbai, 2 Delhi, 3 Nagpur, 4 Bengaluru`.

```mermaid
graph LR
    P[0 Pune] --- M[1 Mumbai]
    P --- N[3 Nagpur]
    P --- B[4 Bengaluru]
    M --- N
    M --- D[2 Delhi]
    N --- D
    N --- B
```

Built from the edge list `(0,1) (0,3) (0,4) (1,3) (1,2) (3,2) (3,4)` in that order, the adjacency list is:

```text
0 Pune      -> 1, 3, 4
1 Mumbai    -> 0, 3, 2
2 Delhi     -> 1, 3
3 Nagpur    -> 0, 1, 2, 4
4 Bengaluru -> 0, 3
```

Neighbour order matters for the exact visit order, not for correctness.

```csharp
string[] city = ["Pune", "Mumbai", "Delhi", "Nagpur", "Bengaluru"];
int[][] roads = [[0, 1], [0, 3], [0, 4], [1, 3], [1, 2], [3, 2], [3, 4]];
var adj = new List<int>[5];
for (int i = 0; i < 5; i++) adj[i] = [];
foreach (var e in roads) { adj[e[0]].Add(e[1]); adj[e[1]].Add(e[0]); }
```

## 2. Breadth-First Search (BFS)

**Intuition:** explore all vertices at distance 1, then all at distance 2, and so on, like ripples. A FIFO `Queue<T>` guarantees that nodes come out in order of distance, so the **first time BFS reaches a node is along a shortest path** (in edges).

**Algorithm**

1. Mark the source visited, enqueue it.
2. Dequeue `u`; for each neighbour `v` not yet visited: mark it visited, record `parent[v] = u` and `dist[v] = dist[u] + 1`, enqueue it.
3. Repeat until the queue is empty.

```csharp
public static (int[] Dist, int[] Parent, List<int> Order) Bfs(List<int>[] adj, int source)
{
    int n = adj.Length;
    var dist = new int[n];
    var parent = new int[n];
    Array.Fill(dist, -1);                 // -1 = not reached (doubles as "visited")
    Array.Fill(parent, -1);
    var order = new List<int>();

    var queue = new Queue<int>();
    dist[source] = 0;
    queue.Enqueue(source);

    while (queue.TryDequeue(out int u))
    {
        order.Add(u);
        foreach (int v in adj[u])
        {
            if (dist[v] != -1) continue;  // already discovered
            dist[v] = dist[u] + 1;        // mark when ENQUEUING
            parent[v] = u;
            queue.Enqueue(v);
        }
    }
    return (dist, parent, order);
}
```

**Dry run from Pune (0)**

```text
Step | Dequeue      | New neighbours discovered           | Queue after       | dist
-----+--------------+-------------------------------------+-------------------+----------------
 0   |  -           | start: 0                            | [0]               | P=0
 1   | 0 Pune       | 1 Mumbai, 3 Nagpur, 4 Bengaluru     | [1, 3, 4]         | M=1 N=1 B=1
 2   | 1 Mumbai     | 2 Delhi (0, 3 already seen)         | [3, 4, 2]         | D=2
 3   | 3 Nagpur     | none (0, 1, 2, 4 all seen)          | [4, 2]            |
 4   | 4 Bengaluru  | none                                | [2]               |
 5   | 2 Delhi      | none                                | []                |

Visit order: Pune, Mumbai, Nagpur, Bengaluru, Delhi
Levels: 0 {Pune}  1 {Mumbai, Nagpur, Bengaluru}  2 {Delhi}
parent: Mumbai<-Pune, Nagpur<-Pune, Bengaluru<-Pune, Delhi<-Mumbai
```

### 2.1 Path reconstruction

Walk `parent` back from the target and reverse:

```csharp
public static List<int> BuildPath(int[] parent, int source, int target)
{
    var path = new List<int>();
    for (int v = target; v != -1; v = parent[v]) path.Add(v);
    path.Reverse();
    return path.Count > 0 && path[0] == source ? path : [];   // [] if unreachable
}

var (dist, parent, _) = Bfs(adj, 0);
Console.WriteLine(string.Join(" -> ", BuildPath(parent, 0, 2).Select(i => city[i])));
// Pune -> Mumbai -> Delhi   (2 roads; Pune -> Nagpur -> Delhi is equally short, found second)
```

For string or grid vertices use a `Dictionary<T, T>` as the parent map instead of an array.

### 2.2 Level-by-level BFS

When you need to know where one level ends (minimum steps, level order of a tree, "minutes" in rotting oranges), process the queue in batches of `queue.Count`:

```csharp
int level = 0;
while (queue.Count > 0)
{
    int size = queue.Count;               // nodes in the current level
    for (int i = 0; i < size; i++)
    {
        int u = queue.Dequeue();
        foreach (int v in adj[u])
            if (!visited[v]) { visited[v] = true; queue.Enqueue(v); }
    }
    level++;
}
```

On the org chart (Anita → Rohit, Priya, Neha, Kabir, Sahil; Rohit → Amit; Neha → Pooja; Kabir → Meera) this prints level 0 `Anita`, level 1 `Rohit Priya Neha Kabir Sahil`, level 2 `Amit Pooja Meera`: the management layers.

**Complexity:** O(V + E) time with an adjacency list (each vertex enqueued once, each edge examined once or twice), O(V) extra space for the queue and visited state.

## 3. Depth-First Search (DFS)

**Intuition:** go as deep as possible along one branch, then backtrack and try the next. The call stack (or an explicit `Stack<T>`) remembers where to come back to. DFS does **not** find shortest paths, but it is the natural fit for: reachability, counting components, cycle detection, topological sort, connected regions, and exhaustive search (Backtracking).

### 3.1 Recursive DFS

```csharp
public static List<int> DfsRecursive(List<int>[] adj, int source)
{
    var visited = new bool[adj.Length];
    var order = new List<int>();

    void Visit(int u)
    {
        visited[u] = true;
        order.Add(u);                       // pre-order: when first entered
        foreach (int v in adj[u])
            if (!visited[v]) Visit(v);
        // post-order work goes here (used by topological sort)
    }

    Visit(source);
    return order;
}
```

**Dry run from Pune (0)**

```text
Call stack (deepest last)          | Action
-----------------------------------+-----------------------------------------
Visit(0 Pune)                      | mark P; neighbours 1, 3, 4 -> go to 1
  Visit(1 Mumbai)                  | mark M; 0 seen; go to 3
    Visit(3 Nagpur)                | mark N; 0, 1 seen; go to 2
      Visit(2 Delhi)               | mark D; 1, 3 seen; return
    back in Nagpur                 | next neighbour 4 -> go to 4
      Visit(4 Bengaluru)           | mark B; 0, 3 seen; return
    Nagpur done, return
  Mumbai: neighbour 2 seen, return
Pune: 3 and 4 seen, return

Visit order: Pune, Mumbai, Nagpur, Delhi, Bengaluru
```

The DFS tree (edges used to discover each node) is a single chain plus one branch:

```mermaid
graph TD
    P[Pune] --> M[Mumbai]
    M --> N[Nagpur]
    N --> D[Delhi]
    N --> B[Bengaluru]
```

### 3.2 Iterative DFS with a Stack

Recursion depth equals the longest DFS path; a 10⁵-node chain or a 1000×1000 grid can overflow the 1 MB default stack. Use an explicit `Stack<int>`:

```csharp
public static List<int> DfsIterative(List<int>[] adj, int source)
{
    var visited = new bool[adj.Length];
    var order = new List<int>();
    var stack = new Stack<int>();
    stack.Push(source);

    while (stack.TryPop(out int u))
    {
        if (visited[u]) continue;           // may have been pushed twice
        visited[u] = true;                  // mark when POPPING for true DFS order
        order.Add(u);
        for (int i = adj[u].Count - 1; i >= 0; i--)   // reverse so first neighbour is on top
        {
            int v = adj[u][i];
            if (!visited[v]) stack.Push(v);
        }
    }
    return order;
}
```

```text
Pop | Mark      | Push (unvisited, reversed)  | Stack after (top on right)
----+-----------+-----------------------------+---------------------------
 0  | Pune      | 4, 3, 1                     | [4, 3, 1]
 1  | Mumbai    | 2, 3                        | [4, 3, 2, 3]
 3  | Nagpur    | 4, 2                        | [4, 3, 2, 4, 2]
 2  | Delhi     | -                           | [4, 3, 2, 4]
 4  | Bengaluru | -                           | [4, 3, 2]
 2,3,4 popped again: already visited, skipped

Order: Pune, Mumbai, Nagpur, Delhi, Bengaluru (same as recursive)
```

If you mark on push instead of on pop, the code is still a correct traversal (every node visited once) but the order is not true DFS order. That is fine for counting components, but wrong for anything that depends on DFS order (topological sort, cycle colouring).

### 3.3 Traversing every component

A single BFS/DFS only reaches the source's component. For "count components" or "process every node", wrap it:

```csharp
int components = 0;
var seen = new bool[n];
for (int s = 0; s < n; s++)
{
    if (seen[s]) continue;
    components++;
    // BFS or DFS from s, marking seen[]
}
```

## 4. Grid BFS and DFS

A grid is an implicit graph (Graphs Basics): neighbours come from a direction array, and the visited state can often be stored in the grid itself by overwriting cells.

### 4.1 Number of islands (DFS)

Count groups of `'1'` cells connected horizontally or vertically.

```csharp
public static int NumIslands(char[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length, count = 0;

    void Sink(int r, int c)
    {
        if (r < 0 || r >= rows || c < 0 || c >= cols || grid[r][c] != '1') return;
        grid[r][c] = '0';                    // mark visited by sinking
        Sink(r + 1, c); Sink(r - 1, c); Sink(r, c + 1); Sink(r, c - 1);
    }

    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            if (grid[r][c] == '1') { count++; Sink(r, c); }
    return count;
}
```

```text
1 1 0 0 0        A A . . .
1 1 0 0 0   ->   A A . . .      3 islands
0 0 1 0 0        . . B . .
0 0 0 1 1        . . . C C
```

Mutating the input is fine in interviews if you say so; otherwise use a `bool[,] visited`.

### 4.2 Flood fill (BFS)

Recolour the region connected to `(sr, sc)` that shares its starting colour.

```csharp
public static int[][] FloodFill(int[][] image, int sr, int sc, int color)
{
    int start = image[sr][sc];
    if (start == color) return image;        // otherwise infinite loop: cells never look "visited"
    int rows = image.Length, cols = image[0].Length;
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
    var q = new Queue<(int r, int c)>();
    image[sr][sc] = color;
    q.Enqueue((sr, sc));
    while (q.TryDequeue(out var cell))
    {
        foreach (var (dr, dc) in dirs)
        {
            int nr = cell.r + dr, nc = cell.c + dc;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || image[nr][nc] != start) continue;
            image[nr][nc] = color;           // recolouring = marking visited
            q.Enqueue((nr, nc));
        }
    }
    return image;
}
// [[1,1,1],[1,1,0],[1,0,1]], (1,1), 2  ->  [[2,2,2],[2,2,0],[2,0,1]]
```

## 5. Multi-Source BFS

Start BFS from **all sources at once** by putting them all in the queue at distance 0. Each cell then gets its distance to the nearest source in one O(V + E) pass, instead of one BFS per source.

Uses: rotting oranges, distance to nearest hospital, "walls and gates", 0-1 matrix distance.

```csharp
// Distance (in road hops) from every city to the nearest city with a network hospital
public static int[] NearestHospital(List<int>[] adj, int[] hospitals)
{
    var dist = new int[adj.Length];
    Array.Fill(dist, -1);
    var q = new Queue<int>();
    foreach (int h in hospitals) { dist[h] = 0; q.Enqueue(h); }
    while (q.TryDequeue(out int u))
        foreach (int v in adj[u])
            if (dist[v] == -1) { dist[v] = dist[u] + 1; q.Enqueue(v); }
    return dist;
}
// Hospitals in Delhi (2) and Bengaluru (4):
// Pune 1, Mumbai 1, Delhi 0, Nagpur 1, Bengaluru 0
```

The full rotting oranges solution is in the practice problems.

## 6. Bidirectional BFS (briefly)

For a single source and single target, run BFS from both ends and stop when the frontiers meet. If each node has `b` neighbours and the answer is `d` steps away, one-sided BFS explores about `b^d` nodes; two halves explore about `2 · b^(d/2)`. Huge win for word ladder-style puzzles with large branching.

```text
Rules:
- Keep two visited sets (or dist maps), one per side.
- Always expand the smaller frontier, one full level at a time.
- When a node generated from one side is in the other side's visited set, answer = distA + distB + 1.
```

Only applies when you know the target and edges can be walked backwards (undirected graphs, or you have the reverse graph).

## 7. BFS vs DFS

| Aspect | BFS | DFS |
| --- | --- | --- |
| Data structure | `Queue<T>` (FIFO) | Recursion or `Stack<T>` (LIFO) |
| Order | Level by level | Deep first, then backtrack |
| Shortest path (unweighted) | **Yes** | No |
| Memory | O(width of graph); can be large on wide graphs | O(depth); can overflow recursion on deep graphs |
| Time | O(V + E) | O(V + E) |
| Natural for | Minimum steps, levels, nearest X, multi-source spread | Components, cycle detection, topological sort, paths/backtracking, connectivity |
| Grid | Minimum moves in a maze | Count/size of regions |
| Tree analogue | Level-order traversal | Pre/in/post-order traversal |

**Pick BFS** when the question says *minimum*, *shortest*, *nearest*, *fewest steps*, *levels*. **Pick DFS** when it says *all paths*, *any path*, *connected*, *components*, *order of dependencies*, *detect cycle*, or when recursion makes the code much simpler.

## 8. Visited-Marking Pitfalls

| Pitfall | Symptom | Fix |
| --- | --- | --- |
| BFS marks visited when **dequeuing** instead of enqueuing | Same node enqueued many times; time-outs on dense graphs; still correct distances but slow | Mark at enqueue time |
| No visited set at all | Infinite loop on any cycle | Always track visited for graphs (trees don't need it) |
| Visited reset inside the outer component loop | Quadratic time, components counted twice | One visited array for the whole run |
| Flood fill where new colour = old colour | Infinite loop | Return early |
| Visited keyed by node only when state includes more (keys held, obstacles removed, direction) | Wrong answers: good states pruned | Key visited by the whole state tuple `(r, c, k)` |
| Recursion on 10⁶-cell grids | `StackOverflowException` (cannot be caught in .NET) | Iterative BFS/DFS |
| Using a `List` for the queue with `RemoveAt(0)` | O(n) per dequeue → O(n²) | `Queue<T>` |
| Checking the target only at dequeue in BFS | Correct but explores one extra level | Check when generating neighbours if you need speed |

## 9. Practice Problems

### 1. Number of islands (Medium)

Covered in section 4.1 with DFS. **BFS variant** (no recursion depth risk):

```csharp
public static int NumIslandsBfs(char[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length, count = 0;
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
    var q = new Queue<(int, int)>();
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
        {
            if (grid[r][c] != '1') continue;
            count++;
            grid[r][c] = '0';
            q.Enqueue((r, c));
            while (q.TryDequeue(out var cell))
            {
                var (cr, cc) = cell;
                foreach (var (dr, dc) in dirs)
                {
                    int nr = cr + dr, nc = cc + dc;
                    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] != '1') continue;
                    grid[nr][nc] = '0';
                    q.Enqueue((nr, nc));
                }
            }
        }
    return count;
}
```

**Complexity:** O(R·C) time, O(min(R, C)) queue in typical cases, O(R·C) worst case.

### 2. Flood fill (Easy)

Covered in section 4.2. **DFS version:**

```csharp
public static int[][] FloodFillDfs(int[][] image, int sr, int sc, int color)
{
    int start = image[sr][sc];
    if (start == color) return image;
    void Fill(int r, int c)
    {
        if (r < 0 || r >= image.Length || c < 0 || c >= image[0].Length || image[r][c] != start) return;
        image[r][c] = color;
        Fill(r + 1, c); Fill(r - 1, c); Fill(r, c + 1); Fill(r, c - 1);
    }
    Fill(sr, sc);
    return image;
}
```

**Complexity:** O(R·C) time and recursion depth in the worst case.

### 3. Rotting oranges (Medium)

Grid cells: 0 empty, 1 fresh, 2 rotten. Each minute, fresh oranges next to rotten ones become rotten. Return the minutes until no fresh orange remains, or -1 if impossible.

**Approach:** multi-source BFS from all rotten oranges, level by level; each level is one minute. Count fresh oranges up front and decrement as they rot.

```csharp
public static int OrangesRotting(int[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length, fresh = 0, minutes = 0;
    var q = new Queue<(int r, int c)>();
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            if (grid[r][c] == 2) q.Enqueue((r, c));
            else if (grid[r][c] == 1) fresh++;

    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
    while (q.Count > 0 && fresh > 0)
    {
        for (int i = q.Count; i > 0; i--)            // one minute = one level
        {
            var (r, c) = q.Dequeue();
            foreach (var (dr, dc) in dirs)
            {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] != 1) continue;
                grid[nr][nc] = 2;
                fresh--;
                q.Enqueue((nr, nc));
            }
        }
        minutes++;
    }
    return fresh == 0 ? minutes : -1;
}
```

```text
[[2,1,1],        minute 1: (0,1),(1,0) rot
 [1,1,0],        minute 2: (0,2),(1,1) rot
 [0,1,1]]        minute 3: (2,1) rots
                 minute 4: (2,2) rots   -> answer 4
[[2,1,1],[0,1,1],[1,0,1]] -> -1  (bottom-left orange is isolated)
[[0,2]] -> 0
```

**Complexity:** O(R·C) time and space.

### 4. Shortest path in a binary matrix (Medium)

In an `n × n` grid of 0 (open) and 1 (blocked), find the length (number of cells) of the shortest path from top-left to bottom-right moving in **8 directions**, or -1.

**Approach:** plain BFS from `(0,0)`; the first time we dequeue the target, its distance is minimal. Store the distance in the grid to avoid a separate visited array.

```csharp
public static int ShortestPathBinaryMatrix(int[][] grid)
{
    int n = grid.Length;
    if (grid[0][0] == 1 || grid[n - 1][n - 1] == 1) return -1;
    (int dr, int dc)[] dirs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)];
    var q = new Queue<(int r, int c)>();
    q.Enqueue((0, 0));
    grid[0][0] = 1;                                   // reuse grid: value = path length so far
    while (q.TryDequeue(out var cell))
    {
        var (r, c) = cell;
        int d = grid[r][c];
        if (r == n - 1 && c == n - 1) return d;
        foreach (var (dr, dc) in dirs)
        {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= n || nc < 0 || nc >= n || grid[nr][nc] != 0) continue;
            grid[nr][nc] = d + 1;
            q.Enqueue((nr, nc));
        }
    }
    return -1;
}
// [[0,1],[1,0]] -> 2
// [[0,0,0],[1,1,0],[1,1,0]] -> 4
// [[1,0,0],[1,1,0],[1,1,0]] -> -1
```

**Complexity:** O(n²) time and space.

### 5. Word ladder (Hard)

Given `begin`, `end` and a word list, find the number of words in the shortest transformation sequence where each step changes exactly one letter and every intermediate word is in the list. Return 0 if impossible.

**Approach:** words are vertices, one-letter differences are edges, so BFS gives the minimum. Generate neighbours by trying all 26 letters at each position and checking a `HashSet<string>`; remove words from the set when enqueued (that is the visited marking).

```csharp
public static int LadderLength(string begin, string end, IList<string> wordList)
{
    var dict = new HashSet<string>(wordList);
    if (!dict.Contains(end)) return 0;
    var q = new Queue<string>();
    q.Enqueue(begin);
    dict.Remove(begin);
    int steps = 1;
    while (q.Count > 0)
    {
        for (int i = q.Count; i > 0; i--)
        {
            char[] w = q.Dequeue().ToCharArray();
            for (int p = 0; p < w.Length; p++)
            {
                char original = w[p];
                for (char ch = 'a'; ch <= 'z'; ch++)
                {
                    if (ch == original) continue;
                    w[p] = ch;
                    string next = new(w);
                    if (!dict.Remove(next)) continue;      // not a word, or already visited
                    if (next == end) return steps + 1;
                    q.Enqueue(next);
                }
                w[p] = original;
            }
        }
        steps++;
    }
    return 0;
}
// "hit" -> "cog", [hot,dot,dog,lot,log,cog] -> 5 (hit, hot, dot, dog, cog)
// "hit" -> "cog", [hot,dot,dog,lot,log]     -> 0
```

**Complexity:** O(N · L · 26) neighbour generations, each building an O(L) string: O(N · L² · 26) time, O(N · L) space. Bidirectional BFS (section 6) cuts the explored set dramatically on large dictionaries.

### 6. Pacific Atlantic water flow (Medium)

An `R × C` height map borders the Pacific (top and left edges) and the Atlantic (bottom and right edges). Water flows from a cell to a neighbour with height less than or equal to it. Return cells from which water can reach both oceans.

**Approach:** reverse the flow. Run multi-source BFS from all Pacific border cells moving **uphill or level** (to neighbours with height ≥ current), and the same from Atlantic border cells. Answer = cells reached by both.

```csharp
public static IList<IList<int>> PacificAtlantic(int[][] heights)
{
    int rows = heights.Length, cols = heights[0].Length;
    (int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];

    bool[,] Reach(IEnumerable<(int r, int c)> starts)
    {
        var seen = new bool[rows, cols];
        var q = new Queue<(int r, int c)>();
        foreach (var s in starts)
            if (!seen[s.r, s.c]) { seen[s.r, s.c] = true; q.Enqueue(s); }
        while (q.TryDequeue(out var cell))
        {
            var (r, c) = cell;
            foreach (var (dr, dc) in dirs)
            {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || seen[nr, nc]) continue;
                if (heights[nr][nc] < heights[r][c]) continue;   // water can't flow uphill to us
                seen[nr, nc] = true;
                q.Enqueue((nr, nc));
            }
        }
        return seen;
    }

    var pacificStarts = Enumerable.Range(0, cols).Select(c => (0, c))
        .Concat(Enumerable.Range(0, rows).Select(r => (r, 0)));
    var atlanticStarts = Enumerable.Range(0, cols).Select(c => (rows - 1, c))
        .Concat(Enumerable.Range(0, rows).Select(r => (r, cols - 1)));

    var pac = Reach(pacificStarts);
    var atl = Reach(atlanticStarts);
    var result = new List<IList<int>>();
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            if (pac[r, c] && atl[r, c]) result.Add([r, c]);
    return result;
}
// [[1,2,2,3,5],[3,2,3,4,4],[2,4,5,3,1],[6,7,1,4,5],[5,1,1,2,4]]
// -> [0,4],[1,3],[1,4],[2,2],[3,0],[3,1],[4,0]
```

**Complexity:** O(R·C) time and space (two BFS passes). Running a search from every cell instead would be O((R·C)²).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- BFS uses a queue and explores in order of distance; it finds shortest paths in **unweighted** graphs.
- DFS uses recursion or a stack; it is the base of cycle detection, topological sort, components and backtracking.
- Both are O(V + E) time with an adjacency list, O(V) extra space.
- In BFS, mark visited when **enqueuing**; in iterative DFS that must follow true DFS order, mark when popping.
- Record `parent[v]` to reconstruct paths; walk back from the target and reverse.
- Process `queue.Count` items per round for level-aware BFS (minutes, steps, layers).
- Multi-source BFS: seed the queue with every source at distance 0.
- Grids: direction arrays, bounds checks, and mark visited by overwriting the cell when allowed.
- Deep recursion can overflow the stack and `StackOverflowException` cannot be caught; go iterative for large inputs.
- If the visited state depends on more than position (keys, eliminations), include it in the visited key.

**Cheat sheet**

```csharp
// BFS with distances
var dist = new int[n]; Array.Fill(dist, -1);
var q = new Queue<int>(); dist[src] = 0; q.Enqueue(src);
while (q.TryDequeue(out int u))
    foreach (int v in adj[u])
        if (dist[v] == -1) { dist[v] = dist[u] + 1; q.Enqueue(v); }

// Level-by-level BFS
for (int level = 0; q.Count > 0; level++)
    for (int i = q.Count; i > 0; i--) { int u = q.Dequeue(); /* expand u */ }

// Recursive DFS
var seen = new bool[n];
void Dfs(int u) { seen[u] = true; foreach (int v in adj[u]) if (!seen[v]) Dfs(v); }

// Iterative DFS
var st = new Stack<int>(); st.Push(src);
while (st.TryPop(out int u))
{
    if (seen[u]) continue; seen[u] = true;
    foreach (int v in adj[u]) if (!seen[v]) st.Push(v);
}

// Grid BFS
(int dr, int dc)[] dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
var gq = new Queue<(int r, int c)>();
while (gq.TryDequeue(out var cell))
    foreach (var (dr, dc) in dirs)
    {
        int nr = cell.r + dr, nc = cell.c + dc;
        if (nr < 0 || nr >= R || nc < 0 || nc >= C || visited[nr, nc]) continue;
        visited[nr, nc] = true; gq.Enqueue((nr, nc));
    }

// Path reconstruction
var path = new List<int>();
for (int v = target; v != -1; v = parent[v]) path.Add(v);
path.Reverse();
```

**Checklist**

- [ ] Write BFS with distances and parents from memory
- [ ] Reconstruct a path from a parent array
- [ ] Write recursive and iterative DFS and explain why their orders can differ
- [ ] Do level-by-level BFS using `queue.Count`
- [ ] Solve number of islands with both DFS and BFS
- [ ] Solve rotting oranges with multi-source BFS
- [ ] Explain why BFS gives shortest paths only for unweighted graphs
- [ ] Name three visited-marking bugs and their fixes
- [ ] Explain when bidirectional BFS helps

**Interview questions (short answers)**

1. **Why does BFS find the shortest path in an unweighted graph?** The FIFO queue processes vertices in non-decreasing distance order, so the first discovery of a node is via a minimum number of edges.
2. **Does BFS work for weighted shortest paths?** No (unless all weights are equal). Use Dijkstra for non-negative weights or 0-1 BFS for 0/1 weights.
3. **Time complexity of BFS and DFS?** O(V + E) with an adjacency list, O(V²) with an adjacency matrix.
4. **Space complexity?** O(V) for visited plus the queue (BFS, up to the widest level) or stack (DFS, up to the deepest path).
5. **Why mark visited at enqueue time in BFS?** Otherwise a node can be enqueued by several neighbours before it is processed, wasting time and memory.
6. **Recursive vs iterative DFS?** Same complexity; iterative avoids stack overflow on deep graphs. Mark on pop to keep true DFS order.
7. **How do you count connected components?** Loop over all vertices; start a BFS/DFS from each unvisited one and increment a counter.
8. **What is multi-source BFS?** BFS seeded with several sources at distance 0; gives each node its distance to the nearest source in one pass.
9. **When is DFS preferred over BFS?** For cycle detection, topological sort, exploring all paths, connectivity questions, and when the graph is wide but shallow paths aren't required.
10. **How does bidirectional BFS help?** Searching from both ends meets in the middle, reducing explored nodes from about b^d to 2·b^(d/2).
11. **How do you handle grids?** Treat cells as vertices; use direction arrays and bounds checks; mark visited in a separate array or by mutating the grid.
12. **What happens if you forget the visited set?** Infinite loops on cycles, or exponential re-exploration.
13. **How do you reconstruct the shortest path?** Store each node's parent at discovery, then follow parents from the target back to the source and reverse.
