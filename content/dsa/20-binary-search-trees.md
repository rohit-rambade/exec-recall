# Binary Search Trees

A binary search tree (BST) keeps keys ordered so that search, insert and delete follow one root-to-leaf path. This page covers the BST property, the core operations (including the three delete cases), validation, successor/predecessor, kth smallest, LCA, building a balanced BST from a sorted array, the degenerate case, and `SortedSet<T>` as .NET's built-in ordered set.

## 1. The BST Property

For **every** node: all keys in its left subtree are smaller, all keys in its right subtree are larger. (Duplicates are either disallowed, counted in the node, or consistently sent to one side.) The rule applies to whole subtrees, not just to direct children.

Sample BST used on this page (insert order 50, 30, 70, 20, 40, 60, 80):

```mermaid
graph TD
    A[50] --> B[30]
    A --> C[70]
    B --> D[20]
    B --> E[40]
    C --> F[60]
    C --> G[80]
```

The same `TreeNode` class as on the Tree Traversals page:

```csharp
namespace Dsa.Trees;

public class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)
{
    public int Val = val;
    public TreeNode? Left = left;
    public TreeNode? Right = right;
}
```

**Key consequence:** an in-order traversal (Left, Node, Right) of a BST visits keys in ascending order. For the sample: 20 30 40 50 60 70 80. Many BST problems reduce to "do an in-order walk and use the sorted sequence".

## 2. Search, Insert, Min and Max

At each node compare and go left or right: you discard one subtree per step, like binary search on an array.

```csharp
public class Bst
{
    public TreeNode? Root { get; private set; }

    public bool Contains(int key)
    {
        var node = Root;
        while (node is not null)
        {
            if (key == node.Val) return true;
            node = key < node.Val ? node.Left : node.Right;
        }
        return false;
    }

    public void Insert(int key) => Root = Insert(Root, key);

    private static TreeNode Insert(TreeNode? node, int key)
    {
        if (node is null) return new TreeNode(key);       // empty spot found
        if (key < node.Val) node.Left = Insert(node.Left, key);
        else if (key > node.Val) node.Right = Insert(node.Right, key);
        // key == node.Val: duplicate ignored (set semantics)
        return node;
    }

    public static TreeNode Min(TreeNode node)
    {
        while (node.Left is not null) node = node.Left;   // leftmost
        return node;
    }

    public static TreeNode Max(TreeNode node)
    {
        while (node.Right is not null) node = node.Right; // rightmost
        return node;
    }
}
```

**Dry run: search for 60**

```text
at | compare  | go
---+----------+------
50 | 60 > 50  | right
70 | 60 < 70  | left
60 | 60 == 60 | found (3 comparisons)
```

**Dry run: insert 65** follows 50 -> 70 -> 60, then 65 > 60 and `60.Right` is null, so 65 becomes the right child of 60.

## 3. Delete: The Three Cases

Find the node, then:

| Case | Situation | Action |
| --- | --- | --- |
| 1 | Leaf (no children) | Remove it (return null to the parent) |
| 2 | One child | Replace the node with its only child |
| 3 | Two children | Copy the in-order **successor** (min of right subtree) into the node, then delete the successor from the right subtree |

**Case 1: delete 20 (leaf)**

```mermaid
graph TD
    A[50] --> B[30]
    A --> C[70]
    B --> X[null]
    B --> E[40]
    C --> F[60]
    C --> G[80]
    style X stroke-dasharray: 5 5
```

**Case 2: delete 30 after 20 is gone (one child, 40)**: 40 moves up into 30's place.

```mermaid
graph TD
    A[50] --> E[40]
    A --> C[70]
    C --> F[60]
    C --> G[80]
```

**Case 3: delete 50 from the original tree (two children)**: successor is 60 (leftmost of right subtree). Copy 60 into the root, then delete the old 60 (a leaf or a node with only a right child, so case 1 or 2).

```mermaid
graph TD
    A[60] --> B[30]
    A --> C[70]
    B --> D[20]
    B --> E[40]
    C --> X[null]
    C --> G[80]
    style X stroke-dasharray: 5 5
```

```csharp
public void Delete(int key) => Root = Delete(Root, key);

private static TreeNode? Delete(TreeNode? node, int key)
{
    if (node is null) return null;                         // not found
    if (key < node.Val) { node.Left = Delete(node.Left, key); return node; }
    if (key > node.Val) { node.Right = Delete(node.Right, key); return node; }

    // found it
    if (node.Left is null) return node.Right;              // case 1 and case 2 (right child)
    if (node.Right is null) return node.Left;              // case 2 (left child)

    var successor = Min(node.Right);                       // case 3
    node.Val = successor.Val;
    node.Right = Delete(node.Right, successor.Val);
    return node;
}
```

The successor has no left child (it is the leftmost), so deleting it is always case 1 or 2: the recursion never hits case 3 twice. Using the predecessor (max of left subtree) is equally valid; alternating between them helps keep random-delete trees more balanced.

## 4. Complexity and the Degenerate Case

Every operation walks one path, so its cost is **O(h)**.

| Operation | Balanced (h = log n) | Degenerate (h = n) | Space |
| --- | --- | --- | --- |
| Search | O(log n) | O(n) | O(1) iterative |
| Insert | O(log n) | O(n) | O(h) recursive |
| Delete | O(log n) | O(n) | O(h) recursive |
| Min / Max | O(log n) | O(n) | O(1) |
| In-order traversal | O(n) | O(n) | O(h) |
| Successor / predecessor | O(log n) | O(n) | O(1) |

**Degenerate case:** inserting already-sorted keys (claim IDs 1001, 1002, ..., 1007 in order) gives every node only a right child: a linked list.

```mermaid
graph TD
    A[1001] --> B[1002]
    B --> C[1003]
    C --> D[1004]
    D --> E[...]
```

Search is then O(n) and recursive operations risk stack overflow. Real data often arrives sorted (IDs, timestamps), so a plain BST is rarely used in production. **Self-balancing trees** (AVL, red-black, see Balanced Trees) guarantee h = O(log n) by rotating after inserts and deletes. Shuffling input first gives expected O(log n) height but no guarantee.

## 5. Validate a BST (Range Method)

**The trap:** checking only `left.Val < node.Val < right.Val` at each node is wrong. This tree passes the parent check but is not a BST, because 60 is in the left subtree of 50:

```mermaid
graph TD
    A[50] --> B[30]
    A --> C[70]
    B --> D[20]
    B --> E[60]
```

**Correct approach:** pass down the allowed open range `(low, high)`. Going left tightens `high` to the node's value; going right tightens `low`. Use `long` (or nullable bounds) so `int.MinValue`/`int.MaxValue` keys work.

```csharp
public static bool IsValidBst(TreeNode? root) => Valid(root, long.MinValue, long.MaxValue);

private static bool Valid(TreeNode? node, long low, long high)
{
    if (node is null) return true;
    if (node.Val <= low || node.Val >= high) return false;
    return Valid(node.Left, low, node.Val) && Valid(node.Right, node.Val, high);
}
```

```text
node | allowed range  | ok?
-----+----------------+-----
50   | (-inf, +inf)   | yes
30   | (-inf, 50)     | yes
20   | (-inf, 30)     | yes
60   | (30, 50)       | NO  -> not a BST
```

**Alternative:** in-order traversal must be strictly increasing; keep the previous value and compare. Both are O(n) time, O(h) space.

## 6. Successor and Predecessor

The in-order **successor** of key `x` is the smallest key greater than `x`.

- If the node has a right subtree: successor = min of the right subtree.
- Otherwise: walk down from the root; every time you go **left**, the current node is a candidate (it is bigger than `x`). The last candidate is the answer.

The search-from-root version handles both cases at once and does not need parent pointers:

```csharp
public static TreeNode? Successor(TreeNode? root, int key)
{
    TreeNode? candidate = null;
    while (root is not null)
    {
        if (key < root.Val) { candidate = root; root = root.Left; }   // root is bigger: candidate
        else root = root.Right;                                        // too small or equal: go right
    }
    return candidate;
}

public static TreeNode? Predecessor(TreeNode? root, int key)
{
    TreeNode? candidate = null;
    while (root is not null)
    {
        if (key > root.Val) { candidate = root; root = root.Right; }
        else root = root.Left;
    }
    return candidate;
}
```

```text
Successor(40) in sample tree:
at 50: 40 < 50 -> candidate 50, go left
at 30: 40 >= 30 -> go right
at 40: 40 >= 40 -> go right (null)
answer 50
```

Both are O(h). The same idea gives **floor** (largest <= x) and **ceiling** (smallest >= x) by changing the comparisons to include equality.

## 7. Kth Smallest

In-order visits keys in sorted order, so stop at the kth visit. Iterative in-order lets you stop early without unwinding recursion.

```csharp
public static int KthSmallest(TreeNode root, int k)
{
    var stack = new Stack<TreeNode>();
    TreeNode? cur = root;
    while (true)
    {
        while (cur is not null) { stack.Push(cur); cur = cur.Left; }
        cur = stack.Pop();
        if (--k == 0) return cur.Val;
        cur = cur.Right;
    }
}
// Sample tree, k = 3 -> 20, 30, 40 -> 40
```

**Complexity:** O(h + k) time, O(h) space. **Follow-up:** if the tree changes often and kth queries are frequent, store a `Size` (subtree count) in every node; then kth smallest is O(h): if `k <= leftSize` go left, if `k == leftSize + 1` return the node, else go right with `k - leftSize - 1`. This is an *order-statistic tree* (see Balanced Trees).

## 8. Lowest Common Ancestor in a BST

Because of ordering you do not need to search both sides: if both keys are smaller than the node go left, if both are larger go right, otherwise the node is the split point and therefore the LCA.

```csharp
public static TreeNode? LcaBst(TreeNode? root, int p, int q)
{
    while (root is not null)
    {
        if (p < root.Val && q < root.Val) root = root.Left;
        else if (p > root.Val && q > root.Val) root = root.Right;
        else return root;                 // split (or equal to p or q)
    }
    return null;
}
// Sample: LCA(20, 40) = 30, LCA(20, 80) = 50, LCA(60, 70) = 70
```

O(h) time, O(1) space, compared with O(n) for the general binary-tree LCA on the Tree Traversals page.

## 9. Sorted Array to Balanced BST

Pick the middle element as the root so each side gets half the elements, then recurse. Height is ceil(log2(n + 1)).

```csharp
public static TreeNode? SortedArrayToBst(ReadOnlySpan<int> sorted)
{
    if (sorted.IsEmpty) return null;
    int mid = sorted.Length / 2;
    return new TreeNode(sorted[mid],
        SortedArrayToBst(sorted[..mid]),
        SortedArrayToBst(sorted[(mid + 1)..]));
}
```

```text
input [20, 30, 40, 50, 60, 70, 80]
mid index 3 -> 50
  left  [20, 30, 40] -> mid 30, children 20 and 40
  right [60, 70, 80] -> mid 70, children 60 and 80
result: the sample tree from Section 1
```

O(n) time (each element becomes one node), O(log n) recursion depth. `ReadOnlySpan<T>` slicing avoids copying sub-arrays.

## 10. SortedSet&lt;T&gt;: The Built-in BST

.NET has no public `BinarySearchTree<T>` class. The ordered collections are:

| Type | Structure | Use for |
| --- | --- | --- |
| `SortedSet<T>` | Red-black tree | Ordered unique values, range queries, min/max |
| `SortedDictionary<TKey,TValue>` | Red-black tree (wraps a `SortedSet` of pairs) | Ordered key/value map with fast insert/delete |
| `SortedList<TKey,TValue>` | Two sorted arrays | Ordered map, small or mostly read; O(n) insert, indexable |

Useful `SortedSet<T>` members:

```csharp
var amounts = new SortedSet<int> { 45000, 120000, 30000, 85000, 250000, 60000, 15000 };

int smallest = amounts.Min;                    // 15000, O(log n)
int largest = amounts.Max;                     // 250000
bool has = amounts.Contains(85000);            // true, O(log n)
amounts.Add(85000);                            // false: duplicate ignored
amounts.Remove(30000);                         // O(log n)

// Range query: inclusive on both ends; the view is live (reflects later changes)
var mid = amounts.GetViewBetween(40000, 100000);   // 45000, 60000, 85000
int countInRange = mid.Count;                      // 3

foreach (int a in amounts.Reverse()) { }       // descending
// floor / ceiling via views:
int? floor = amounts.GetViewBetween(int.MinValue, 70000) is { Count: > 0 } v ? v.Max : null;   // 60000
```

**How it differs from a hand-written BST:**

- Always balanced (red-black), so O(log n) guaranteed.
- No direct access to nodes, so no successor-by-node or kth smallest in O(log n); `ElementAt(k)` is O(k) via enumeration.
- Set semantics: duplicates are rejected. For a multiset use `SortedDictionary<T, int>` with counts, or a custom comparer that breaks ties.
- Custom ordering via `IComparer<T>`: `new SortedSet<Claim>(Comparer<Claim>.Create((a, b) => (a.Amount, a.Id).CompareTo((b.Amount, b.Id))))`. The tie-breaker matters: if the comparer returns 0, the set treats them as the same element.
- `GetViewBetween` is cheap to create, but `Count` on a view walks the range (O(k)), so avoid calling it in tight loops.

## 11. Practice Problems

### 1. Validate binary search tree (Medium)

**Problem:** decide whether a binary tree satisfies the BST property for every subtree (strictly increasing, no duplicates).

**Approach:** in-order traversal must be strictly increasing; track the previous value. (The range method in Section 5 is equally good.)

```csharp
public bool IsValidBst(TreeNode? root)
{
    long prev = long.MinValue;
    var stack = new Stack<TreeNode>();
    var cur = root;
    while (cur is not null || stack.Count > 0)
    {
        while (cur is not null) { stack.Push(cur); cur = cur.Left; }
        cur = stack.Pop();
        if (cur.Val <= prev) return false;
        prev = cur.Val;
        cur = cur.Right;
    }
    return true;
}
// Sample tree -> true; tree with 60 under 30 (Section 5) -> in-order 20 30 60 50 ... -> false
```

**Complexity:** O(n) time, O(h) space.

### 2. Kth smallest element in a BST (Medium)

**Problem:** return the kth smallest key (1-based).

**Approach:** iterative in-order, stop on the kth pop (Section 7).

```csharp
public int KthSmallest(TreeNode root, int k)
{
    var st = new Stack<TreeNode>();
    TreeNode? cur = root;
    while (true)
    {
        while (cur is not null) { st.Push(cur); cur = cur.Left; }
        cur = st.Pop();
        if (--k == 0) return cur.Val;
        cur = cur.Right;
    }
}
// Sample tree: k=1 -> 20, k=4 -> 50, k=7 -> 80
```

**Complexity:** O(h + k) time, O(h) space.

### 3. Lowest common ancestor of a BST (Medium)

**Problem:** given a BST and two keys that exist in it, return the node that is their lowest common ancestor.

**Approach:** walk from the root; go left if both keys are smaller, right if both larger, else stop (Section 8).

```csharp
public TreeNode LowestCommonAncestor(TreeNode root, TreeNode p, TreeNode q)
{
    var node = root;
    while (true)
    {
        if (p.Val < node.Val && q.Val < node.Val) node = node.Left!;
        else if (p.Val > node.Val && q.Val > node.Val) node = node.Right!;
        else return node;
    }
}
// Sample: (20, 40) -> 30; (40, 60) -> 50; (70, 80) -> 70
```

**Complexity:** O(h) time, O(1) space.

### 4. Insert into a BST (Medium)

**Problem:** insert a new key (guaranteed not present) and return the root.

**Approach:** iterative walk to the null spot, attach there. Avoids recursion depth issues.

```csharp
public TreeNode InsertIntoBst(TreeNode? root, int val)
{
    var fresh = new TreeNode(val);
    if (root is null) return fresh;
    var cur = root;
    while (true)
    {
        if (val < cur.Val)
        {
            if (cur.Left is null) { cur.Left = fresh; break; }
            cur = cur.Left;
        }
        else
        {
            if (cur.Right is null) { cur.Right = fresh; break; }
            cur = cur.Right;
        }
    }
    return root;
}
// Insert 65 into sample -> becomes right child of 60
```

**Complexity:** O(h) time, O(1) space.

### 5. Delete node in a BST (Medium)

**Problem:** remove a key if present and return the (possibly new) root, keeping the BST property.

**Approach:** the three cases from Section 3. This version splices the successor instead of copying values, which is preferable when nodes carry extra data or are referenced elsewhere.

```csharp
public TreeNode? DeleteNode(TreeNode? root, int key)
{
    if (root is null) return null;
    if (key < root.Val) { root.Left = DeleteNode(root.Left, key); return root; }
    if (key > root.Val) { root.Right = DeleteNode(root.Right, key); return root; }

    if (root.Left is null) return root.Right;
    if (root.Right is null) return root.Left;

    // two children: detach the successor and put it in root's place
    TreeNode parent = root, succ = root.Right;
    while (succ.Left is not null) { parent = succ; succ = succ.Left; }
    if (parent != root)
    {
        parent.Left = succ.Right;      // successor's right child takes its place
        succ.Right = root.Right;
    }
    succ.Left = root.Left;
    return succ;
}
// Delete 50 from sample -> root 60 with left 30(20,40), right 70(-,80)
```

**Complexity:** O(h) time, O(h) space for recursion.

### 6. Convert sorted array to BST (Easy)

**Problem:** build a height-balanced BST from a strictly increasing array.

**Approach:** middle element as root, recurse on both halves with index bounds.

```csharp
public TreeNode? SortedArrayToBst(int[] nums) => Build(nums, 0, nums.Length - 1);

private static TreeNode? Build(int[] a, int lo, int hi)
{
    if (lo > hi) return null;
    int mid = lo + (hi - lo) / 2;
    return new TreeNode(a[mid], Build(a, lo, mid - 1), Build(a, mid + 1, hi));
}
// [-10, -3, 0, 5, 9] -> root 0; left -10 with right child -3; right 5 with right child 9
```

**Complexity:** O(n) time, O(log n) space.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- BST property applies to entire subtrees: all left < node < all right.
- In-order traversal of a BST is sorted; use it for validation, kth smallest, range output.
- Search, insert, delete, min, max, successor are all O(h).
- h is O(log n) only if the tree is balanced; sorted input makes a plain BST degenerate to O(n).
- Delete with two children: replace with in-order successor (or predecessor), then delete that node.
- Validate with a (low, high) range or a strictly increasing in-order, never just parent-child checks.
- LCA in a BST is the first node where p and q split, O(h).
- Sorted array to balanced BST: middle element as root, recurse.
- `SortedSet<T>` and `SortedDictionary<K,V>` are red-black trees; `SortedList<K,V>` is sorted arrays.
- `SortedSet<T>` rejects duplicates and treats comparer result 0 as equal; add tie-breakers.

**Cheat sheet**

```csharp
// Search (iterative)
TreeNode? Find(TreeNode? n, int k) { while (n is not null && n.Val != k) n = k < n.Val ? n.Left : n.Right; return n; }

// Insert (recursive)
TreeNode Insert(TreeNode? n, int k)
{
    if (n is null) return new TreeNode(k);
    if (k < n.Val) n.Left = Insert(n.Left, k);
    else if (k > n.Val) n.Right = Insert(n.Right, k);
    return n;
}

// Delete
TreeNode? Delete(TreeNode? n, int k)
{
    if (n is null) return null;
    if (k < n.Val) n.Left = Delete(n.Left, k);
    else if (k > n.Val) n.Right = Delete(n.Right, k);
    else
    {
        if (n.Left is null) return n.Right;
        if (n.Right is null) return n.Left;
        var s = n.Right; while (s.Left is not null) s = s.Left;
        n.Val = s.Val; n.Right = Delete(n.Right, s.Val);
    }
    return n;
}

// Validate
bool Valid(TreeNode? n, long lo = long.MinValue, long hi = long.MaxValue) =>
    n is null || (lo < n.Val && n.Val < hi && Valid(n.Left, lo, n.Val) && Valid(n.Right, n.Val, hi));

// Built-in
var set = new SortedSet<int>([5, 1, 9]);
int min = set.Min, max = set.Max;
var range = set.GetViewBetween(2, 8);
```

**Checklist**

- [ ] State the BST property precisely (subtrees, not children)
- [ ] Write search, insert, min, max iteratively
- [ ] Write delete with all three cases and draw them
- [ ] Validate a BST with the range method and explain the parent-only trap
- [ ] Find successor/predecessor without parent pointers
- [ ] Find kth smallest with early-exit in-order
- [ ] Solve LCA in a BST in O(h)
- [ ] Build a balanced BST from a sorted array
- [ ] Explain the degenerate case and why balancing matters
- [ ] Use `SortedSet<T>` with `Min`, `Max`, `GetViewBetween` and a tie-breaking comparer

**Interview questions (short answers)**

1. **What is a BST?** A binary tree where every key in a node's left subtree is smaller and every key in its right subtree is larger.
2. **Time complexity of BST search?** O(h): O(log n) balanced, O(n) worst case.
3. **When does a BST degenerate?** When keys are inserted in sorted (or reverse-sorted) order; it becomes a linked list.
4. **How do you delete a node with two children?** Replace its value with the in-order successor (min of right subtree) and delete the successor.
5. **Why can the successor be deleted easily?** It has no left child, so its deletion is the leaf or one-child case.
6. **Why is checking each node against its children not enough to validate?** A deeper node can violate an ancestor's bound; you must pass ranges down.
7. **What does in-order traversal of a BST produce?** Keys in ascending order.
8. **How do you find the kth smallest efficiently?** In-order with early exit in O(h + k); with subtree sizes, O(h).
9. **LCA in a BST vs binary tree?** BST: follow the split point in O(h). Binary tree: post-order search in O(n).
10. **How do you build a balanced BST from sorted data?** Recursively take the middle element as the root.
11. **What does .NET use for `SortedSet<T>`?** A red-black tree.
12. **`SortedDictionary` vs `SortedList`?** Both ordered; `SortedDictionary` is a tree with O(log n) insert, `SortedList` is arrays with O(n) insert but less memory and index access.
13. **How do you store duplicates in a `SortedSet`?** You cannot directly; use counts in a `SortedDictionary<T,int>` or a comparer with a unique tie-breaker.
14. **What is `GetViewBetween`?** A live view of the set restricted to an inclusive range, useful for range queries, floor and ceiling.
