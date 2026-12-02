# Trees & Binary Trees

Hierarchical, non-linear data: tree vocabulary, the kinds of binary tree, a `TreeNode` class, building a tree from a level-order array, recursive height/size/leaf counts, the array layout of complete trees, general n-ary trees (an org chart) and a template for solving tree problems. Traversal orders are covered in Tree Traversals.

## 1. What Is a Tree

A **tree** is a set of nodes connected by edges where there is exactly one path between any two nodes: connected, no cycles, `n` nodes and `n - 1` edges. One node is chosen as the **root**; every other node has exactly one **parent**.

```mermaid
graph TD
    A[1] --> B[2]
    A --> C[3]
    B --> D[4]
    B --> E[5]
    C --> F[6]
    E --> G[7]
```

| Term | Meaning | In the diagram |
| --- | --- | --- |
| Root | The top node, no parent | 1 |
| Parent / child | Directly connected nodes, one level apart | 2 is the parent of 4 and 5 |
| Siblings | Nodes with the same parent | 4 and 5 |
| Leaf (external node) | Node with no children | 4, 7, 6 |
| Internal node | Node with at least one child | 1, 2, 3, 5 |
| Edge | Link between parent and child | 6 edges for 7 nodes |
| Path | Sequence of nodes connected by edges | 4 - 2 - 1 - 3 - 6 |
| Depth of a node | Edges from the root down to it | depth(1) = 0, depth(7) = 3 |
| Level | Depth (sometimes counted from 1) | 4, 5, 6 are on level 2 |
| Height of a node | Edges on the longest path down to a leaf | height(2) = 2, height(leaf) = 0 |
| Height of the tree | Height of the root | 3 |
| Degree | Number of children | degree(2) = 2, degree(3) = 1 |
| Subtree | A node plus all its descendants | Subtree at 2 = {2, 4, 5, 7} |
| Ancestor / descendant | Any node on the path up / down | 1 and 2 are ancestors of 7 |

**Height convention warning:** formal definitions count **edges** (a single node has height 0, empty tree -1). Many interview problems ("maximum depth") count **nodes** (single node = 1, empty = 0). Say which one you use.

**Where trees appear:** file systems, the HTML DOM, JSON/XML documents, org charts, C# expression trees and Roslyn syntax trees, database B-tree indexes, `SortedSet<T>` (red-black tree), heaps for `PriorityQueue`, tries for autocomplete, decision trees, recursion call trees.

## 2. Types of Binary Trees

A **binary tree** is a tree where every node has at most two children, called **left** and **right** (order matters).

| Type | Definition | Property |
| --- | --- | --- |
| **Full** (proper, strict) | Every node has 0 or 2 children | leaves = internal nodes + 1 |
| **Complete** | Every level full except possibly the last, which is filled left to right | Fits perfectly in an array; heaps are complete |
| **Perfect** | All internal nodes have 2 children and all leaves are at the same level | Exactly `2^(h+1) - 1` nodes for height h (edges) |
| **Balanced** (height-balanced) | For every node, left and right subtree heights differ by at most 1 | Height O(log n); AVL and red-black trees stay balanced |
| **Degenerate** (skewed) | Every internal node has one child | Behaves like a linked list; height n - 1 |

```text
Full (not complete)     Complete (not full)     Perfect              Degenerate
       1                       1                   1                 1
      / \                     / \                 / \                 \
     2   3                   2   3               2   3                 2
        / \                 / \                 / \ / \                 \
       4   5               4   5               4  5 6  7                 3
                          /                                               \
                         6                                                 4
```

**Key numbers**

- A binary tree of height h (edges) has at most `2^(h+1) - 1` nodes; level `k` has at most `2^k` nodes.
- A binary tree with n nodes has height at least `floor(log2 n)` and at most `n - 1`.
- Most tree algorithms cost O(n) time and O(h) stack space, so h decides whether recursion is safe: O(log n) for balanced trees, O(n) for degenerate ones.

## 3. The TreeNode Class

```csharp
namespace Dsa.Trees;

public sealed class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)   // primary constructor (C# 12)
{
    public int Val { get; set; } = val;
    public TreeNode? Left { get; set; } = left;
    public TreeNode? Right { get; set; } = right;

    public bool IsLeaf => Left is null && Right is null;
    public override string ToString() => Val.ToString();
}

// Build the diagram from section 1 by hand
var root = new TreeNode(1,
    new TreeNode(2, new TreeNode(4), new TreeNode(5, null, new TreeNode(7))),
    new TreeNode(3, null, new TreeNode(6)));
```

**Class or record?** Use a mutable class. Tree algorithms rewire `Left` / `Right` (invert, delete, rotate), and a record's value equality would compare entire subtrees recursively, which is surprising and slow. A generic `TreeNode<T>` works the same way with `T Value`.

**Big-O for a plain (unordered) binary tree**

| Operation | Time | Notes |
| --- | --- | --- |
| Access node by position | O(n) | No index; must traverse |
| Search for a value | O(n) | Must visit every node in the worst case; a BST gives O(h) |
| Insert (next free slot, level order) | O(n) | BFS to find the first missing child |
| Delete a node | O(n) | Find it, replace with the deepest node, remove the deepest |
| Traverse all nodes | O(n) | Each node visited once |
| Space | O(n) nodes, O(h) recursion stack | |

**.NET built-ins:** there is no general-purpose public binary tree type. `SortedSet<T>` and `SortedDictionary<TKey,TValue>` are red-black trees (see Balanced Trees), `PriorityQueue<TElement,TPriority>` is an array-backed d-ary heap (see Heaps & Priority Queues), and `System.Linq.Expressions.Expression`, `XDocument` and Roslyn's `SyntaxTree` are domain-specific trees. For interview problems you write your own `TreeNode`.

## 4. Building a Tree from a Level-Order Array

Interview platforms describe trees as a level-order list with `null` for missing children: `[3, 9, 20, null, null, 15, 7]`. Build it with a queue: each dequeued parent consumes the next two values as its left and right children.

```csharp
public static class TreeBuilder
{
    public static TreeNode? FromLevelOrder(int?[] values)
    {
        if (values.Length == 0 || values[0] is null) return null;
        var root = new TreeNode(values[0]!.Value);
        var queue = new Queue<TreeNode>([root]);
        int i = 1;
        while (queue.Count > 0 && i < values.Length)
        {
            var parent = queue.Dequeue();
            if (i < values.Length && values[i] is int l)
            {
                parent.Left = new TreeNode(l);
                queue.Enqueue(parent.Left);
            }
            i++;
            if (i < values.Length && values[i] is int r)
            {
                parent.Right = new TreeNode(r);
                queue.Enqueue(parent.Right);
            }
            i++;
        }
        return root;
    }

    // Inverse: tree -> level-order list, trailing nulls trimmed (handy for checking answers)
    public static List<int?> ToLevelOrder(TreeNode? root)
    {
        var result = new List<int?>();
        var queue = new Queue<TreeNode?>();
        queue.Enqueue(root);
        while (queue.Count > 0)
        {
            var node = queue.Dequeue();
            result.Add(node?.Val);
            if (node is null) continue;
            queue.Enqueue(node.Left);
            queue.Enqueue(node.Right);
        }
        while (result.Count > 0 && result[^1] is null) result.RemoveAt(result.Count - 1);
        return result;
    }
}

var tree = TreeBuilder.FromLevelOrder([3, 9, 20, null, null, 15, 7]);
```

**Dry run:** `[3, 9, 20, null, null, 15, 7]`

```text
step | dequeue | values[i], values[i+1] | children attached     | queue after
-----+---------+------------------------+-----------------------+------------
  0  |    -    | root = 3               |                       | [3]
  1  |    3    | 9, 20                  | 3.L = 9, 3.R = 20     | [9, 20]
  2  |    9    | null, null             | none                  | [20]
  3  |   20    | 15, 7                  | 20.L = 15, 20.R = 7   | [15, 7]
  i = 7 = Length: stop
```

```mermaid
graph TD
    A[3] --> B[9]
    A --> C[20]
    C --> D[15]
    C --> E[7]
```

**Note:** nulls do not reserve slots for their (non-existent) children. This is different from the pure array layout in section 6, where every position is reserved.

## 5. Recursive Measures: Height, Size, Leaves

Almost every tree function follows the same shape: handle the empty tree, recurse on both children, combine.

```csharp
public static class TreeStats
{
    // Height in nodes: empty = 0, single node = 1 ("maximum depth")
    public static int Height(TreeNode? n) => n is null ? 0 : 1 + Math.Max(Height(n.Left), Height(n.Right));

    // Total number of nodes
    public static int Size(TreeNode? n) => n is null ? 0 : 1 + Size(n.Left) + Size(n.Right);

    // Number of leaves
    public static int Leaves(TreeNode? n) => n switch
    {
        null => 0,
        { Left: null, Right: null } => 1,                 // property pattern: leaf
        _ => Leaves(n.Left) + Leaves(n.Right),
    };

    public static int Sum(TreeNode? n) => n is null ? 0 : n.Val + Sum(n.Left) + Sum(n.Right);

    public static int Max(TreeNode? n) => n is null
        ? int.MinValue
        : Math.Max(n.Val, Math.Max(Max(n.Left), Max(n.Right)));

    // Depth (edges from root) of the first node holding 'target', or -1
    public static int DepthOf(TreeNode? n, int target, int depth = 0)
    {
        if (n is null) return -1;
        if (n.Val == target) return depth;
        int left = DepthOf(n.Left, target, depth + 1);
        return left != -1 ? left : DepthOf(n.Right, target, depth + 1);
    }
}
```

**Recursion trace** of `Height` on the section 1 tree (nodes 1..7)

```text
Height(4) = 1 + max(0, 0) = 1
Height(7) = 1
Height(5) = 1 + max(0, Height(7)=1) = 2
Height(2) = 1 + max(Height(4)=1, Height(5)=2) = 3
Height(6) = 1
Height(3) = 1 + max(0, 1) = 2
Height(1) = 1 + max(3, 2) = 4      -> 4 nodes on the longest path (1-2-5-7), 3 edges
Size(1) = 7,  Leaves(1) = 3 (4, 7, 6)
```

**Complexity:** O(n) time for each (every node visited once), O(h) stack. For a degenerate tree with 100,000 nodes, recursion may overflow the stack: use an iterative BFS/DFS with an explicit `Stack<T>`/`Queue<T>` instead (see Tree Traversals).

```csharp
// Iterative height using level-order BFS: no recursion depth risk
public static int HeightIterative(TreeNode? root)
{
    if (root is null) return 0;
    var q = new Queue<TreeNode>([root]);
    int levels = 0;
    while (q.Count > 0)
    {
        levels++;
        for (int k = q.Count; k > 0; k--)          // process exactly one level
        {
            var n = q.Dequeue();
            if (n.Left is not null) q.Enqueue(n.Left);
            if (n.Right is not null) q.Enqueue(n.Right);
        }
    }
    return levels;
}
```

## 6. Array Representation of Complete Trees

A complete binary tree has no gaps, so it can live in a plain array with no pointers. For 0-based index `i`:

```text
left(i)   = 2i + 1
right(i)  = 2i + 2
parent(i) = (i - 1) / 2       (integer division)
leaves    = indexes n/2 .. n-1
```

```text
array:  [10, 20, 30, 40, 50, 60]
index:    0   1   2   3   4   5

            10 (0)
          /        \
      20 (1)       30 (2)
      /    \        /
  40 (3)  50 (4)  60 (5)

children of 1 (20): 2*1+1 = 3 (40), 2*1+2 = 4 (50)
parent of 5 (60):   (5-1)/2 = 2 (30)
```

With 1-based indexing (common in textbooks and segment trees): `left = 2i`, `right = 2i + 1`, `parent = i / 2`.

**Why it matters:** binary heaps (`PriorityQueue<TElement,TPriority>`) and segment trees use this layout for cache-friendly, allocation-free trees. For a sparse or skewed tree it wastes space: a degenerate tree of height h would need `2^(h+1) - 1` slots.

```csharp
// Convert a complete tree stored in an array into linked nodes
public static TreeNode? FromArray(int[] a, int i = 0) =>
    i >= a.Length ? null : new TreeNode(a[i], FromArray(a, 2 * i + 1), FromArray(a, 2 * i + 2));
```

## 7. General (N-ary) Trees: An Org Chart

When a node can have any number of children, store them in a list. An organisation chart is the classic example.

```mermaid
graph TD
    A[Anita] --> R[Rohit]
    A --> P[Priya]
    A --> N[Neha]
    A --> K[Kabir]
    A --> S[Sahil]
    R --> M[Amit]
    K --> E[Meera]
```

```csharp
public sealed class OrgNode(int id, string name)
{
    public int Id { get; } = id;
    public string Name { get; } = name;
    public List<OrgNode> Reports { get; } = [];
}

public sealed record EmployeeRow(int EmpId, string Name, int? ManagerId);

public static class OrgChart
{
    // Build the tree from flat rows (as stored in an Employees table with a self-referencing ManagerId)
    public static OrgNode Build(IEnumerable<EmployeeRow> rows)
    {
        var rowList = rows.ToList();
        var nodes = rowList.ToDictionary(r => r.EmpId, r => new OrgNode(r.EmpId, r.Name));
        OrgNode? root = null;
        foreach (var r in rowList)
        {
            if (r.ManagerId is int m) nodes[m].Reports.Add(nodes[r.EmpId]);
            else root = nodes[r.EmpId];                 // no manager: the CEO
        }
        return root ?? throw new InvalidOperationException("No root employee.");
    }

    public static void Print(OrgNode node, int depth = 0)
    {
        Console.WriteLine($"{new string(' ', depth * 2)}{node.Name}");
        foreach (var child in node.Reports) Print(child, depth + 1);
    }

    // Everyone below this person (direct and indirect reports)
    public static int Headcount(OrgNode node) => node.Reports.Sum(c => 1 + Headcount(c));

    // Levels in the chart (height in nodes)
    public static int Levels(OrgNode node) => 1 + (node.Reports.Count == 0 ? 0 : node.Reports.Max(Levels));

    // Chain of command from the root down to a given employee, or null if not found
    public static List<string>? PathTo(OrgNode node, string name)
    {
        if (node.Name == name) return [node.Name];
        foreach (var child in node.Reports)
            if (PathTo(child, name) is { } path) { path.Insert(0, node.Name); return path; }
        return null;
    }
}

EmployeeRow[] rows =
[
    new(1, "Anita", null), new(2, "Rohit", 1), new(3, "Amit", 2), new(4, "Priya", 1),
    new(5, "Neha", 1),     new(6, "Kabir", 1), new(7, "Meera", 6), new(8, "Sahil", 1),
];

var ceo = OrgChart.Build(rows);
OrgChart.Print(ceo);
Console.WriteLine(OrgChart.Headcount(ceo));                       // 7
Console.WriteLine(OrgChart.Levels(ceo));                          // 3
Console.WriteLine(string.Join(" > ", OrgChart.PathTo(ceo, "Meera")!));   // Anita > Kabir > Meera
```

```text
Anita
  Rohit
    Amit
  Priya
  Neha
  Kabir
    Meera
  Sahil
```

**Notes**

- Building from rows is O(n) with a dictionary; the naive "for each row, scan for its children" is O(n^2).
- Real data can contain cycles (bad `ManagerId` data). A tree walk on a cycle never ends; track visited IDs if the data is not trusted.
- **Left-child right-sibling** representation turns any n-ary tree into a binary tree: `Left` = first child, `Right` = next sibling.
- Other n-ary trees: file systems (`Directory.EnumerateDirectories` recursion), the DOM, category menus, tries (Tries).

## 8. Tree Problem Template: Return Values vs Global State

Most tree problems fit one of three shapes. Picking the right one is half the solution.

| Shape | Information flows | Typical problems |
| --- | --- | --- |
| **Bottom-up (return values)** | Children compute, parent combines (postorder) | Height, size, balanced check, same tree, subtree sums |
| **Top-down (parameters)** | Parent passes state down (preorder) | Depth of each node, path sums, max-so-far on path, valid BST bounds |
| **Bottom-up + global answer** | Return one thing to the parent, but update a separate best answer at every node | Diameter, max path sum, longest univalue path |

```csharp
// 1. Bottom-up: answer comes back up through return values
int Solve(TreeNode? n)
{
    if (n is null) return BaseValue;
    int l = Solve(n.Left), r = Solve(n.Right);
    return Combine(n.Val, l, r);
}

// 2. Top-down: state flows down through parameters
void Visit(TreeNode? n, State fromParent)
{
    if (n is null) return;
    var mine = Update(fromParent, n.Val);
    Record(n, mine);
    Visit(n.Left, mine);
    Visit(n.Right, mine);
}

// 3. Return one thing, track another: diameter is the classic case
int best = 0;
int Depth(TreeNode? n)
{
    if (n is null) return 0;
    int l = Depth(n.Left), r = Depth(n.Right);
    best = Math.Max(best, l + r);          // the answer "through" this node
    return 1 + Math.Max(l, r);             // what the parent needs
}
```

**Tips**

- Prefer a local variable captured by a local function (or a tuple return like `(int height, bool balanced)`) over a mutable static field; static state leaks between test cases.
- Decide what the function returns for `null` first; it fixes most edge cases.
- When the parent needs two facts from a child, return a tuple instead of calling two separate recursive functions (avoids O(n^2)).
- Edge cases to test: empty tree, single node, skewed left, skewed right, duplicates, negative values.

## 9. Practice Problems

### 1. Maximum Depth of a Binary Tree (Easy)

Return the number of nodes on the longest path from the root down to a leaf.

**Approach:** bottom-up: `1 + max(depth(left), depth(right))`, empty tree = 0.

```csharp
public static int MaxDepth(TreeNode? root) =>
    root is null ? 0 : 1 + Math.Max(MaxDepth(root.Left), MaxDepth(root.Right));

MaxDepth(TreeBuilder.FromLevelOrder([3, 9, 20, null, null, 15, 7]));   // 3
MaxDepth(TreeBuilder.FromLevelOrder([1, null, 2]));                     // 2
```

**Complexity:** O(n) time, O(h) space. Iterative BFS counting levels avoids deep recursion (section 5).

### 2. Same Tree (Easy)

Return true if two binary trees have the same shape and the same values in the same positions.

**Approach:** both null: true; one null or values differ: false; otherwise both subtrees must match.

```csharp
public static bool IsSameTree(TreeNode? p, TreeNode? q) => (p, q) switch
{
    (null, null) => true,
    (null, _) or (_, null) => false,
    _ => p.Val == q.Val && IsSameTree(p.Left, q.Left) && IsSameTree(p.Right, q.Right),
};

IsSameTree(TreeBuilder.FromLevelOrder([1, 2, 3]), TreeBuilder.FromLevelOrder([1, 2, 3]));     // true
IsSameTree(TreeBuilder.FromLevelOrder([1, 2]), TreeBuilder.FromLevelOrder([1, null, 2]));     // false
```

**Complexity:** O(min(n, m)) time (stops at the first difference), O(h) space.

### 3. Invert a Binary Tree (Easy)

Mirror the tree: swap the left and right child of every node.

**Approach:** swap the children at the current node, then invert both subtrees (preorder; postorder also works).

```csharp
public static TreeNode? InvertTree(TreeNode? root)
{
    if (root is null) return null;
    (root.Left, root.Right) = (InvertTree(root.Right), InvertTree(root.Left));
    return root;
}

var t = InvertTree(TreeBuilder.FromLevelOrder([4, 2, 7, 1, 3, 6, 9]));
TreeBuilder.ToLevelOrder(t);   // [4, 7, 2, 9, 6, 3, 1]
```

```text
     4                4
   /   \            /   \
  2     7    ->    7     2
 / \   / \        / \   / \
1   3 6   9      9   6 3   1
```

**Complexity:** O(n) time, O(h) space.

### 4. Symmetric Tree (Easy)

Return true if the tree is a mirror image of itself around its centre.

**Approach:** compare the left subtree with the right subtree as mirrors: outer pairs (`a.Left` with `b.Right`) and inner pairs (`a.Right` with `b.Left`) must match.

```csharp
public static bool IsSymmetric(TreeNode? root)
{
    return root is null || Mirror(root.Left, root.Right);

    static bool Mirror(TreeNode? a, TreeNode? b) => (a, b) switch
    {
        (null, null) => true,
        (null, _) or (_, null) => false,
        _ => a.Val == b.Val && Mirror(a.Left, b.Right) && Mirror(a.Right, b.Left),
    };
}

IsSymmetric(TreeBuilder.FromLevelOrder([1, 2, 2, 3, 4, 4, 3]));          // true
IsSymmetric(TreeBuilder.FromLevelOrder([1, 2, 2, null, 3, null, 3]));    // false
```

**Complexity:** O(n) time, O(h) space. Iterative version: a queue of node pairs.

### 5. Diameter of a Binary Tree (Easy)

Return the number of edges on the longest path between any two nodes; the path need not pass through the root.

**Approach:** "return one thing, track another". Each call returns its depth (in nodes) to the parent; at each node, `left + right` is the longest path bending through that node. Keep the maximum.

```csharp
public static int DiameterOfBinaryTree(TreeNode? root)
{
    int best = 0;
    Depth(root);
    return best;

    int Depth(TreeNode? n)
    {
        if (n is null) return 0;
        int l = Depth(n.Left), r = Depth(n.Right);
        best = Math.Max(best, l + r);
        return 1 + Math.Max(l, r);
    }
}

DiameterOfBinaryTree(TreeBuilder.FromLevelOrder([1, 2, 3, 4, 5]));   // 3   (4-2-1-3 or 5-2-1-3)
DiameterOfBinaryTree(TreeBuilder.FromLevelOrder([1, 2]));             // 1
```

```text
Depth(4)=1, Depth(5)=1 -> at 2: l+r = 2, return 2
Depth(3)=1             -> at 3: l+r = 0, return 1
at 1: l+r = 2+1 = 3 (best), return 3
```

**Complexity:** O(n) time, O(h) space. Calling a separate `Height` at every node instead would be O(n^2) on skewed trees.

### 6. Count Good Nodes (Medium)

A node is "good" if no node on the path from the root to it has a larger value. Count the good nodes.

**Approach:** top-down: pass the maximum value seen on the path so far. A node is good if `Val >= maxSoFar`.

```csharp
public static int GoodNodes(TreeNode? root)
{
    return Count(root, int.MinValue);

    static int Count(TreeNode? n, int maxSoFar)
    {
        if (n is null) return 0;
        int good = n.Val >= maxSoFar ? 1 : 0;
        int next = Math.Max(maxSoFar, n.Val);
        return good + Count(n.Left, next) + Count(n.Right, next);
    }
}

GoodNodes(TreeBuilder.FromLevelOrder([3, 1, 4, 3, null, 1, 5]));   // 4   (3, 3, 4, 5)
GoodNodes(TreeBuilder.FromLevelOrder([3, 3, null, 4, 2]));         // 3   (3, 3, 4)
```

```text
          3 (good, max 3)
        /    \
  1 (no)      4 (good, max 4)
   /          /    \
 3 (good)   1 (no)  5 (good)
```

**Complexity:** O(n) time, O(h) space.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A tree with n nodes has n - 1 edges, one root, and a unique path between any two nodes.
- Depth is measured from the root down; height from the node down to its deepest leaf. State whether you count edges or nodes.
- Full = 0 or 2 children; complete = filled level by level, left to right; perfect = full and all leaves on one level; balanced = subtree heights differ by at most 1; degenerate = a linked list.
- Most tree algorithms are O(n) time and O(h) space; h is O(log n) when balanced, O(n) when skewed.
- Use a mutable class for `TreeNode`, not a record.
- Level-order input with nulls is built with a queue; nulls do not reserve child slots.
- Complete trees fit in an array: children `2i + 1`, `2i + 2`, parent `(i - 1) / 2`.
- N-ary trees store a `List<Node>` of children; build them from flat parent-ID rows with a dictionary in O(n).
- Choose bottom-up (return values), top-down (parameters) or return-one-track-another before coding.
- Deep recursion on skewed trees can overflow the stack; switch to an explicit stack or queue.

**Cheat sheet**

```csharp
public sealed class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)
{ public int Val = val; public TreeNode? Left = left, Right = right; }

int Height(TreeNode? n) => n is null ? 0 : 1 + Math.Max(Height(n.Left), Height(n.Right));
int Size(TreeNode? n)   => n is null ? 0 : 1 + Size(n.Left) + Size(n.Right);
int Leaves(TreeNode? n) => n is null ? 0 : n.Left is null && n.Right is null ? 1 : Leaves(n.Left) + Leaves(n.Right);

bool Same(TreeNode? a, TreeNode? b) => a is null || b is null ? a == b
    : a.Val == b.Val && Same(a.Left, b.Left) && Same(a.Right, b.Right);

TreeNode? Invert(TreeNode? n) { if (n is null) return null; (n.Left, n.Right) = (Invert(n.Right), Invert(n.Left)); return n; }

// Array layout (0-based)
int Left(int i) => 2 * i + 1;  int Right(int i) => 2 * i + 2;  int Parent(int i) => (i - 1) / 2;

// Return-one-track-another
int best = 0;
int Depth(TreeNode? n) { if (n is null) return 0; int l = Depth(n.Left), r = Depth(n.Right);
    best = Math.Max(best, l + r); return 1 + Math.Max(l, r); }

// Level-by-level BFS
var q = new Queue<TreeNode>([root]);
while (q.Count > 0) for (int k = q.Count; k > 0; k--) { var x = q.Dequeue(); /* enqueue children */ }
```

**Checklist**

- [ ] Define root, leaf, depth, height, degree and subtree on a drawn tree
- [ ] Distinguish full, complete, perfect, balanced and degenerate trees with examples
- [ ] Write a `TreeNode` class and build a tree from `[3, 9, 20, null, null, 15, 7]`
- [ ] Write height, size and leaf count recursively and state their complexity
- [ ] Use the `2i + 1`, `2i + 2`, `(i - 1) / 2` formulas without hesitation
- [ ] Build an n-ary org chart from rows with a parent ID in O(n)
- [ ] Explain the three tree-problem shapes and pick one for a new problem
- [ ] Solve diameter without the O(n^2) trap
- [ ] Explain when recursion depth becomes a problem and the iterative fix

**Interview questions (short answers)**

1. **What is a tree?** A connected acyclic graph; with a chosen root, every node except the root has exactly one parent.
2. **How many edges does a tree with n nodes have?** n - 1.
3. **Depth vs height?** Depth is the distance from the root down to a node; height is the distance from a node down to its deepest leaf.
4. **Full vs complete binary tree?** Full: every node has 0 or 2 children. Complete: every level filled except possibly the last, which is filled from the left.
5. **How many nodes in a perfect binary tree of height h?** `2^(h+1) - 1` (height in edges).
6. **What is a balanced binary tree?** One where, for every node, the left and right subtree heights differ by at most 1, giving O(log n) height.
7. **What is a degenerate tree and why is it bad?** Every node has one child, so it is a linked list: height n - 1 and O(n) operations.
8. **How are complete trees stored in arrays?** Node i has children at `2i + 1` and `2i + 2` and parent `(i - 1) / 2`; heaps use this.
9. **Time and space of a recursive tree traversal?** O(n) time, O(h) stack space.
10. **Why not use a record for `TreeNode`?** Records have value equality that compares whole subtrees, and tree algorithms mutate child links.
11. **Does .NET have a built-in binary tree?** Not a general one; `SortedSet<T>` and `SortedDictionary` are internal red-black trees, and `PriorityQueue` is an array heap.
12. **How do you represent an n-ary tree?** Each node holds a list of children, or use left-child right-sibling to convert it to a binary tree.
13. **How do you compute the diameter efficiently?** One postorder pass returning depth and updating a best `left + right` at every node: O(n).
14. **Top-down vs bottom-up recursion?** Top-down passes state to children via parameters; bottom-up combines results returned by children.
15. **How do you avoid stack overflow on very deep trees?** Use an iterative traversal with an explicit `Stack<T>` or `Queue<T>`.
