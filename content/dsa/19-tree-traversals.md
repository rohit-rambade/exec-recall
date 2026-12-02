# Tree Traversals

How to visit every node of a binary tree: depth-first orders (pre, in, post) both recursively and with an explicit stack, breadth-first level order with a queue, the common level-order variations, Morris traversal in O(1) space, and serialising a tree to a string and back.

## 1. The Shared TreeNode and the Sample Tree

Every page in the tree part of these notes uses the same node type. It is a class (not a record) because nodes are mutated when trees are built or rebalanced.

```csharp
namespace Dsa.Trees;

public class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)
{
    public int Val = val;
    public TreeNode? Left = left;
    public TreeNode? Right = right;
}
```

All dry runs on this page use this tree:

```mermaid
graph TD
    A[1] --> B[2]
    A --> C[3]
    B --> D[4]
    B --> E[5]
    C --> X[null]
    C --> F[6]
    style X stroke-dasharray: 5 5
```

```csharp
var root = new TreeNode(1,
    new TreeNode(2, new TreeNode(4), new TreeNode(5)),
    new TreeNode(3, null, new TreeNode(6)));
```

| Traversal | Order rule | Result on sample tree |
| --- | --- | --- |
| Pre-order | Node, Left, Right | 1 2 4 5 3 6 |
| In-order | Left, Node, Right | 4 2 5 1 3 6 |
| Post-order | Left, Right, Node | 4 5 2 6 3 1 |
| Level-order | Level by level, left to right | 1 2 3 4 5 6 |

Memory trick: the name says where the **node** goes relative to its children (pre = before, in = between, post = after). Left is always visited before right in the standard versions.

## 2. Depth-First Traversals: Recursive

Recursion uses the call stack as the stack. Each function is three lines that differ only in where the "visit" happens.

```csharp
public static class Dfs
{
    public static void PreOrder(TreeNode? node, List<int> output)
    {
        if (node is null) return;
        output.Add(node.Val);          // visit first
        PreOrder(node.Left, output);
        PreOrder(node.Right, output);
    }

    public static void InOrder(TreeNode? node, List<int> output)
    {
        if (node is null) return;
        InOrder(node.Left, output);
        output.Add(node.Val);          // visit between
        InOrder(node.Right, output);
    }

    public static void PostOrder(TreeNode? node, List<int> output)
    {
        if (node is null) return;
        PostOrder(node.Left, output);
        PostOrder(node.Right, output);
        output.Add(node.Val);          // visit last
    }
}
```

**Complexity:** O(n) time (each node visited once), O(h) space for the call stack where h is the height: O(log n) for a balanced tree, O(n) for a degenerate (linked-list shaped) tree. A deep degenerate tree (around 10^5 nodes) can overflow the default 1 MB stack, which is the main reason to know the iterative versions.

## 3. Depth-First Traversals: Iterative with an Explicit Stack

### 3.1 Iterative pre-order

Push the root; pop, visit, then push **right first** so left is popped first.

```csharp
public static List<int> PreOrderIterative(TreeNode? root)
{
    List<int> result = [];
    if (root is null) return result;
    var stack = new Stack<TreeNode>();
    stack.Push(root);
    while (stack.Count > 0)
    {
        var node = stack.Pop();
        result.Add(node.Val);
        if (node.Right is not null) stack.Push(node.Right);
        if (node.Left is not null) stack.Push(node.Left);
    }
    return result;
}
```

```text
step | pop | output        | stack after (top on right)
-----+-----+---------------+---------------------------
init |  -  |               | [1]
 1   |  1  | 1             | [3, 2]
 2   |  2  | 1 2           | [3, 5, 4]
 3   |  4  | 1 2 4         | [3, 5]
 4   |  5  | 1 2 4 5       | [3]
 5   |  3  | 1 2 4 5 3     | [6]
 6   |  6  | 1 2 4 5 3 6   | []
```

### 3.2 Iterative in-order

Walk left as far as possible pushing every node; when you cannot go left, pop, visit, then move to the right child.

```csharp
public static List<int> InOrderIterative(TreeNode? root)
{
    List<int> result = [];
    var stack = new Stack<TreeNode>();
    var current = root;
    while (current is not null || stack.Count > 0)
    {
        while (current is not null)       // go left as far as possible
        {
            stack.Push(current);
            current = current.Left;
        }
        current = stack.Pop();             // leftmost unvisited node
        result.Add(current.Val);
        current = current.Right;           // then its right subtree
    }
    return result;
}
```

```text
action                    | stack (top right) | output
--------------------------+-------------------+-------------
push 1, push 2, push 4    | [1, 2, 4]         |
pop 4, go right (null)    | [1, 2]            | 4
pop 2, go right -> 5      | [1]               | 4 2
push 5; pop 5, right null | [1]               | 4 2 5
pop 1, go right -> 3      | []                | 4 2 5 1
push 3; pop 3, right -> 6 | []                | 4 2 5 1 3
push 6; pop 6, right null | []                | 4 2 5 1 3 6
```

### 3.3 Iterative post-order (the tricky one)

The node must be visited **after both children**, so when you see a node on top of the stack you need to know whether you are coming up from its left child (go right next) or from its right child (visit it now). Two standard approaches:

**Approach A: two stacks / reversed pre-order.** Do a pre-order that visits Node, Right, Left, then reverse the output. Node-Right-Left reversed is Left-Right-Node. Simple, but uses O(n) extra for the output reversal.

```csharp
public static List<int> PostOrderTwoStacks(TreeNode? root)
{
    List<int> result = [];
    if (root is null) return result;
    var stack = new Stack<TreeNode>();
    stack.Push(root);
    while (stack.Count > 0)
    {
        var node = stack.Pop();
        result.Add(node.Val);                        // N
        if (node.Left is not null) stack.Push(node.Left);   // pushed first, popped last
        if (node.Right is not null) stack.Push(node.Right); // R before L
    }
    result.Reverse();                                // N R L  ->  L R N
    return result;
}
```

**Approach B: one stack with `lastVisited`.** Peek at the top. If it has a right child that we have not just come back from, go right. Otherwise visit it and pop.

```csharp
public static List<int> PostOrderOneStack(TreeNode? root)
{
    List<int> result = [];
    var stack = new Stack<TreeNode>();
    TreeNode? current = root, lastVisited = null;
    while (current is not null || stack.Count > 0)
    {
        while (current is not null) { stack.Push(current); current = current.Left; }

        var top = stack.Peek();
        if (top.Right is not null && top.Right != lastVisited)
        {
            current = top.Right;            // right subtree not done yet
        }
        else
        {
            result.Add(top.Val);            // both subtrees done
            lastVisited = stack.Pop();
        }
    }
    return result;
}
```

```text
stack (top right) | top | right? / lastVisited     | action       | output
------------------+-----+--------------------------+--------------+-----------
[1, 2, 4]         |  4  | no right                 | visit 4      | 4
[1, 2]            |  2  | right=5, last=4          | go right     |
[1, 2, 5]         |  5  | no right                 | visit 5      | 4 5
[1, 2]            |  2  | right=5 == last          | visit 2      | 4 5 2
[1]               |  1  | right=3, last=2          | go right     |
[1, 3]            |  3  | right=6, last=2          | go right     |
[1, 3, 6]         |  6  | no right                 | visit 6      | 4 5 2 6
[1, 3]            |  3  | right=6 == last          | visit 3      | 4 5 2 6 3
[1]               |  1  | right=3 == last          | visit 1      | 4 5 2 6 3 1
```

**Complexity of all iterative versions:** O(n) time, O(h) stack space (Approach A also stores the output which you need anyway).

## 4. Breadth-First: Level-Order with a Queue

Use a `Queue<TreeNode>`. To group by level, take a snapshot of `queue.Count` at the start of each level and dequeue exactly that many.

```csharp
public static List<List<int>> LevelOrder(TreeNode? root)
{
    List<List<int>> levels = [];
    if (root is null) return levels;
    var queue = new Queue<TreeNode>();
    queue.Enqueue(root);
    while (queue.Count > 0)
    {
        int size = queue.Count;                 // nodes on this level
        var level = new List<int>(size);
        for (int i = 0; i < size; i++)
        {
            var node = queue.Dequeue();
            level.Add(node.Val);
            if (node.Left is not null) queue.Enqueue(node.Left);
            if (node.Right is not null) queue.Enqueue(node.Right);
        }
        levels.Add(level);
    }
    return levels;
}
```

```text
level | size | dequeued  | queue after | level list
------+------+-----------+-------------+-----------
  0   |  1   | 1         | [2, 3]      | [1]
  1   |  2   | 2, 3      | [4, 5, 6]   | [2, 3]
  2   |  3   | 4, 5, 6   | []          | [4, 5, 6]
```

**Complexity:** O(n) time, O(w) space where w is the maximum width (up to about n/2 for the last level of a full tree).

## 5. Level-Order Variations

### 5.1 Zig-zag (spiral) order

Alternate direction per level. Keep normal BFS; fill each level list from the left or from the right depending on a flag. Using an array indexed by position avoids reversing.

```csharp
public static List<List<int>> ZigZag(TreeNode? root)
{
    List<List<int>> result = [];
    if (root is null) return result;
    var queue = new Queue<TreeNode>([root]);
    bool leftToRight = true;
    while (queue.Count > 0)
    {
        int size = queue.Count;
        var level = new int[size];
        for (int i = 0; i < size; i++)
        {
            var node = queue.Dequeue();
            level[leftToRight ? i : size - 1 - i] = node.Val;
            if (node.Left is not null) queue.Enqueue(node.Left);
            if (node.Right is not null) queue.Enqueue(node.Right);
        }
        result.Add([.. level]);
        leftToRight = !leftToRight;
    }
    return result;
}
// Sample tree: [[1], [3, 2], [4, 5, 6]]
```

### 5.2 Right side view

What you would see standing on the right: the **last** node of every level. (Left side view: the first.) A DFS alternative visits right before left and records the first node seen at each new depth.

```csharp
public static List<int> RightSideView(TreeNode? root)
{
    List<int> view = [];
    if (root is null) return view;
    var queue = new Queue<TreeNode>([root]);
    while (queue.Count > 0)
    {
        int size = queue.Count;
        for (int i = 0; i < size; i++)
        {
            var node = queue.Dequeue();
            if (i == size - 1) view.Add(node.Val);
            if (node.Left is not null) queue.Enqueue(node.Left);
            if (node.Right is not null) queue.Enqueue(node.Right);
        }
    }
    return view;
}
// Sample tree: [1, 3, 6]
```

### 5.3 Vertical order (brief)

Give the root column 0, a left child column `c - 1`, a right child `c + 1`. BFS so that nodes in the same column come out top to bottom, collect into a `SortedDictionary<int, List<int>>` (or track min/max column and use a plain dictionary).

```csharp
public static List<List<int>> VerticalOrder(TreeNode? root)
{
    var columns = new SortedDictionary<int, List<int>>();
    if (root is null) return [];
    var queue = new Queue<(TreeNode Node, int Col)>([(root, 0)]);
    while (queue.Count > 0)
    {
        var (node, col) = queue.Dequeue();
        if (!columns.TryGetValue(col, out var list)) columns[col] = list = [];
        list.Add(node.Val);
        if (node.Left is not null) queue.Enqueue((node.Left, col - 1));
        if (node.Right is not null) queue.Enqueue((node.Right, col + 1));
    }
    return [.. columns.Values];
}
// Sample tree: columns -2:[4] -1:[2] 0:[1,5] 1:[3] 2:[6]
```

Some variants require ties in the same row and column to be sorted by value; then store `(row, col, val)` and sort.

## 6. Morris Traversal (O(1) Space, Brief)

Morris in-order traversal avoids both recursion and a stack by temporarily threading the tree: for a node with a left subtree, find its in-order **predecessor** (rightmost node of the left subtree) and point that node's `Right` back to the current node. When you return through the thread you remove it, so the tree ends up unchanged.

```csharp
public static List<int> MorrisInOrder(TreeNode? root)
{
    List<int> result = [];
    var current = root;
    while (current is not null)
    {
        if (current.Left is null)
        {
            result.Add(current.Val);
            current = current.Right;          // may follow a thread
            continue;
        }
        var pred = current.Left;
        while (pred.Right is not null && pred.Right != current) pred = pred.Right;

        if (pred.Right is null)               // first time here: create thread
        {
            pred.Right = current;
            current = current.Left;
        }
        else                                  // second time: remove thread, visit
        {
            pred.Right = null;
            result.Add(current.Val);
            current = current.Right;
        }
    }
    return result;
}
```

**Complexity:** O(n) time (each edge is walked at most a constant number of times), O(1) extra space. Trade-offs: it mutates the tree temporarily (not thread-safe, not usable on read-only trees) and is harder to get right. Mention it in interviews when asked "can you do it without a stack?".

## 7. Which Traversal for Which Problem

| Problem type | Traversal | Why |
| --- | --- | --- |
| Copy / serialise a tree, print directory structure | Pre-order | Parent is produced before children, so it can be rebuilt top-down |
| Sorted output from a BST, validate BST, kth smallest | In-order | In-order of a BST is ascending |
| Delete/free a tree, compute heights, subtree sums, diameter | Post-order | Children's answers are needed before the parent's |
| Shortest path in edges, minimum depth, level averages | Level-order (BFS) | Processes nodes in order of depth |
| Views (left/right/top/bottom), zig-zag, connect next pointers | Level-order | Needs per-level grouping |
| Path sums from root, root-to-leaf paths | Pre-order DFS with backtracking | Carry state down from parent |
| Lowest common ancestor | Post-order | A node decides based on results from both subtrees |
| O(1) extra space required | Morris | No stack |

Rule of thumb: "information flows down" (path from root) means pre-order; "information flows up" (combine children) means post-order; "by depth" means BFS.

## 8. Serialise and Deserialise a Tree

Pre-order with explicit null markers uniquely describes a tree. In-order alone does not (many trees share an in-order).

```text
Sample tree pre-order with nulls (# = null):
1,2,4,#,#,5,#,#,3,#,6,#,#
```

```csharp
public static class TreeCodec
{
    public static string Serialize(TreeNode? root)
    {
        var sb = new System.Text.StringBuilder();
        Write(root);
        return sb.ToString().TrimEnd(',');

        void Write(TreeNode? node)
        {
            if (node is null) { sb.Append("#,"); return; }
            sb.Append(node.Val).Append(',');
            Write(node.Left);
            Write(node.Right);
        }
    }

    public static TreeNode? Deserialize(string data)
    {
        var tokens = data.Split(',');
        int index = 0;
        return Read();

        TreeNode? Read()
        {
            string token = tokens[index++];
            if (token == "#") return null;
            var node = new TreeNode(int.Parse(token));
            node.Left = Read();                 // same order as Serialize
            node.Right = Read();
            return node;
        }
    }
}
```

Level-order serialisation (`1,2,3,4,5,#,6`) is the format LeetCode uses to display trees; it works too but needs a queue on both sides. Both are O(n) time and space.

## 9. Practice Problems

### 1. Binary tree in-order traversal without recursion (Easy)

**Problem:** return the in-order sequence of a binary tree using an explicit stack.

**Approach:** push the left spine, pop and visit, move to the right child (Section 3.2).

```csharp
public List<int> InorderTraversal(TreeNode? root)
{
    List<int> result = [];
    var stack = new Stack<TreeNode>();
    var cur = root;
    while (cur is not null || stack.Count > 0)
    {
        while (cur is not null) { stack.Push(cur); cur = cur.Left; }
        cur = stack.Pop();
        result.Add(cur.Val);
        cur = cur.Right;
    }
    return result;
}
// Sample tree -> [4, 2, 5, 1, 3, 6]
```

**Complexity:** O(n) time, O(h) space.

### 2. Level order traversal (Medium)

**Problem:** return node values grouped by depth, top to bottom, left to right.

**Approach:** BFS, snapshot the queue size per level (Section 4).

```csharp
public List<List<int>> LevelOrder(TreeNode? root)
{
    List<List<int>> result = [];
    if (root is null) return result;
    var q = new Queue<TreeNode>([root]);
    while (q.Count > 0)
    {
        List<int> level = [];
        for (int i = q.Count; i > 0; i--)
        {
            var n = q.Dequeue();
            level.Add(n.Val);
            if (n.Left is not null) q.Enqueue(n.Left);
            if (n.Right is not null) q.Enqueue(n.Right);
        }
        result.Add(level);
    }
    return result;
}
// Sample tree -> [[1], [2, 3], [4, 5, 6]]
```

**Complexity:** O(n) time, O(w) space.

### 3. Zig-zag level order (Medium)

**Problem:** like level order, but alternate left-to-right and right-to-left on each level.

**Approach:** BFS with a direction flag; write into a fixed-size array at index `i` or `size - 1 - i` (Section 5.1). A `LinkedList<int>` with `AddFirst`/`AddLast` also works.

```csharp
public List<List<int>> ZigzagLevelOrder(TreeNode? root)
{
    List<List<int>> result = [];
    if (root is null) return result;
    var q = new Queue<TreeNode>([root]);
    for (bool ltr = true; q.Count > 0; ltr = !ltr)
    {
        int size = q.Count;
        var level = new int[size];
        for (int i = 0; i < size; i++)
        {
            var n = q.Dequeue();
            level[ltr ? i : size - 1 - i] = n.Val;
            if (n.Left is not null) q.Enqueue(n.Left);
            if (n.Right is not null) q.Enqueue(n.Right);
        }
        result.Add([.. level]);
    }
    return result;
}
// Sample tree -> [[1], [3, 2], [4, 5, 6]]
```

**Complexity:** O(n) time, O(w) space.

### 4. Right side view (Medium)

**Problem:** return the values visible when looking at the tree from the right, top to bottom.

**Approach:** DFS visiting right child first; the first node reached at each new depth is visible.

```csharp
public List<int> RightSideView(TreeNode? root)
{
    List<int> view = [];
    Visit(root, 0);
    return view;

    void Visit(TreeNode? node, int depth)
    {
        if (node is null) return;
        if (depth == view.Count) view.Add(node.Val);   // first time at this depth
        Visit(node.Right, depth + 1);
        Visit(node.Left, depth + 1);
    }
}
// Sample tree -> [1, 3, 6]
// Tree 1 -> left 2 -> left 4 (no right children) -> [1, 2, 4]: left nodes are visible too
```

**Complexity:** O(n) time, O(h) space.

### 5. Lowest common ancestor of a binary tree (Medium)

**Problem:** given two nodes `p` and `q` that both exist in a (non-search) binary tree, return their deepest shared ancestor. A node counts as its own ancestor.

**Approach:** post-order. Return `p` or `q` when found; if a node gets non-null results from both subtrees, it is the LCA; otherwise pass up whichever side is non-null.

```csharp
public TreeNode? LowestCommonAncestor(TreeNode? root, TreeNode p, TreeNode q)
{
    if (root is null || root == p || root == q) return root;
    var left = LowestCommonAncestor(root.Left, p, q);
    var right = LowestCommonAncestor(root.Right, p, q);
    if (left is not null && right is not null) return root;   // split point
    return left ?? right;
}
// Sample tree: LCA(4, 5) = 2, LCA(4, 6) = 1, LCA(2, 5) = 2
```

**Complexity:** O(n) time, O(h) space.

### 6. Serialize and deserialize a binary tree (Hard)

**Problem:** design two functions: one turns a tree into a string, the other rebuilds an identical tree from that string.

**Approach:** pre-order with `#` for null (Section 8). The deserialiser consumes tokens in the same order with a shared index. To avoid deep recursion on huge degenerate trees, an iterative BFS version is below.

```csharp
public string Serialize(TreeNode? root)
{
    if (root is null) return "";
    List<string> parts = [];
    var q = new Queue<TreeNode?>([root]);
    while (q.Count > 0)
    {
        var n = q.Dequeue();
        if (n is null) { parts.Add("#"); continue; }
        parts.Add(n.Val.ToString());
        q.Enqueue(n.Left);
        q.Enqueue(n.Right);
    }
    return string.Join(',', parts);
}

public TreeNode? Deserialize(string data)
{
    if (data.Length == 0) return null;
    var t = data.Split(',');
    var root = new TreeNode(int.Parse(t[0]));
    var q = new Queue<TreeNode>([root]);
    int i = 1;
    while (q.Count > 0)
    {
        var n = q.Dequeue();
        if (t[i] != "#") { n.Left = new TreeNode(int.Parse(t[i])); q.Enqueue(n.Left); }
        i++;
        if (t[i] != "#") { n.Right = new TreeNode(int.Parse(t[i])); q.Enqueue(n.Right); }
        i++;
    }
    return root;
}
// Sample tree -> "1,2,3,4,5,#,6,#,#,#,#,#,#" -> rebuilds the same tree
```

**Complexity:** O(n) time and space for both.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Pre = node first, in = node between, post = node last; left before right.
- Every traversal is O(n) time; DFS space is O(h), BFS space is O(w).
- Recursive DFS can overflow the stack on degenerate trees; iterative versions use a heap-allocated `Stack<T>`.
- Iterative pre-order: push right then left. Iterative in-order: push left spine, pop, go right.
- Iterative post-order: reverse a Node-Right-Left pre-order, or use one stack with a `lastVisited` pointer.
- Level grouping: snapshot `queue.Count` before the inner loop.
- In-order of a BST is sorted; post-order is for "combine children"; pre-order is for "copy / serialise".
- Morris traversal gives O(1) extra space by temporarily threading predecessors to their successors.
- Pre-order or level-order with null markers uniquely identifies a tree; in-order alone does not.
- Pre-order + in-order (with distinct values) also uniquely determines a tree.

**Cheat sheet**

```csharp
// Recursive template
void Dfs(TreeNode? n) { if (n is null) return; /*pre*/ Dfs(n.Left); /*in*/ Dfs(n.Right); /*post*/ }

// Iterative in-order
var st = new Stack<TreeNode>(); var cur = root;
while (cur is not null || st.Count > 0)
{
    while (cur is not null) { st.Push(cur); cur = cur.Left; }
    cur = st.Pop(); Visit(cur); cur = cur.Right;
}

// Iterative post-order (reverse of N-R-L)
var s = new Stack<TreeNode>([root]); List<int> outp = [];
while (s.Count > 0) { var n = s.Pop(); outp.Add(n.Val);
    if (n.Left is not null) s.Push(n.Left); if (n.Right is not null) s.Push(n.Right); }
outp.Reverse();

// BFS with levels
var q = new Queue<TreeNode>([root]);
while (q.Count > 0)
{
    for (int i = q.Count; i > 0; i--)
    {
        var n = q.Dequeue(); /* visit */
        if (n.Left is not null) q.Enqueue(n.Left);
        if (n.Right is not null) q.Enqueue(n.Right);
    }
    /* end of level */
}

// LCA in a binary tree
TreeNode? Lca(TreeNode? r, TreeNode p, TreeNode q) =>
    r is null || r == p || r == q ? r
    : (Lca(r.Left, p, q), Lca(r.Right, p, q)) switch
      { (not null, not null) => r, (var l, var rr) => l ?? rr };
```

**Checklist**

- [ ] Write pre/in/post-order recursively from memory
- [ ] Write iterative pre-order and in-order with `Stack<TreeNode>`
- [ ] Write iterative post-order both ways (two-stack and `lastVisited`)
- [ ] Do BFS with per-level grouping
- [ ] Derive zig-zag and right side view from level order
- [ ] Explain vertical order column numbering
- [ ] Explain how Morris traversal threads and unthreads the tree
- [ ] Serialise and deserialise with null markers
- [ ] Pick the right traversal for a problem from the table

**Interview questions (short answers)**

1. **What are the three DFS orders?** Pre-order (N L R), in-order (L N R), post-order (L R N).
2. **Time and space of a traversal?** O(n) time; O(h) space for DFS, O(w) for BFS.
3. **Why use an iterative traversal?** To avoid stack overflow on deep trees and to allow pausing (iterators).
4. **How do you do iterative post-order with one stack?** Peek; if the right child exists and was not the last visited, go right; otherwise visit and pop, recording `lastVisited`.
5. **Which traversal gives sorted output for a BST?** In-order.
6. **How do you group BFS output by level?** Read `queue.Count` at the start of each level and dequeue exactly that many nodes.
7. **What is the right side view?** The last node of each level (or first node per depth in a right-first DFS).
8. **What is Morris traversal?** An in-order traversal using O(1) extra space by temporarily linking each in-order predecessor back to its successor.
9. **Can in-order alone reconstruct a tree?** No; you need pre-order or post-order with it, or a traversal with null markers.
10. **Which traversal deletes a tree safely?** Post-order, so children are freed before the parent.
11. **BFS vs DFS for minimum depth?** BFS: it stops at the first leaf found, which is the shallowest.
12. **How does LCA in a binary tree work?** Post-order: the first node that receives a match from both subtrees is the answer.
13. **What is the maximum queue size in BFS of a perfect tree?** About n/2, the size of the last level.
14. **How do you serialise a tree?** Pre-order or level-order with a marker for null children, joined with a separator.
