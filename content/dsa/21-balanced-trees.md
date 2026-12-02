# Balanced Trees

Self-balancing search trees keep height at O(log n) no matter the insert order. This page covers why balance matters, AVL trees with all four rotations and a C# insert, red-black trees (what .NET's `SortedSet<T>` and `SortedDictionary<TKey,TValue>` use), B-trees and B+ trees (what databases use), skip lists, and a comparison table.

## 1. Why Balance Matters

Every BST operation costs O(h). A plain BST built from sorted input (claim IDs 1001 to 1007 arriving in order) becomes a chain with h = n, so search is O(n). A **balanced** tree enforces an invariant that keeps h = O(log n) after every insert and delete.

| n | Degenerate height | Balanced height (about log2 n) |
| --- | --- | --- |
| 1,000 | 1,000 | 10 |
| 1,000,000 | 1,000,000 | 20 |
| 1,000,000,000 | 1,000,000,000 | 30 |

The repair tool for binary trees is the **rotation**: a constant-time local restructuring that changes heights but preserves the in-order (sorted) sequence.

**Height-balanced** (the usual interview definition): for every node, the heights of its left and right subtrees differ by at most 1. That is exactly the AVL invariant.

## 2. Rotations

**Right rotation at Y** (used when the left side is too tall): X moves up, Y becomes X's right child, and X's old right subtree (B) becomes Y's left subtree.

```mermaid
graph TD
    subgraph S1 ["Before"]
    Y[Y] --> X[X]
    Y --> C[C]
    X --> A[A]
    X --> B[B]
    end
    subgraph S2 ["After right rotation"]
    X2[X] --> A2[A]
    X2 --> Y2[Y]
    Y2 --> B2[B]
    Y2 --> C2[C]
    end
```

In-order before and after is the same: A X B Y C. A **left rotation** is the mirror image. Each rotation changes three pointers: O(1).

## 3. AVL Trees

Invented by Adelson-Velsky and Landis (1962), the first self-balancing BST.

- Each node stores its **height** (leaf = 1, null = 0).
- **Balance factor** = height(left) - height(right). Must stay in {-1, 0, +1}.
- After an insert or delete, walk back up the path; at the first node whose balance factor becomes +2 or -2, rotate.

### 3.1 The four imbalance cases

Name the case by the path from the unbalanced node Z towards the inserted key.

| Case | Shape | Balance of Z / child | Fix |
| --- | --- | --- | --- |
| LL | Left child's left subtree too tall | +2 / +1 (or 0 on delete) | Right rotate Z |
| RR | Right child's right subtree too tall | -2 / -1 | Left rotate Z |
| LR | Left child's right subtree too tall | +2 / -1 | Left rotate child, then right rotate Z |
| RL | Right child's left subtree too tall | -2 / +1 | Right rotate child, then left rotate Z |

**LL: insert 30, 20, 10**

```mermaid
graph TD
    subgraph S3 ["LL before"]
    A[30 bf+2] --> B[20 bf+1]
    B --> C[10]
    end
    subgraph S4 ["after right rotate 30"]
    D[20] --> E[10]
    D --> F[30]
    end
```

**RR: insert 10, 20, 30**

```mermaid
graph TD
    subgraph S5 ["RR before"]
    A[10 bf-2] --> B[20 bf-1]
    B --> C[30]
    end
    subgraph S6 ["after left rotate 10"]
    D[20] --> E[10]
    D --> F[30]
    end
```

**LR: insert 30, 10, 20**: first left-rotate 10 (turning it into LL), then right-rotate 30.

```mermaid
graph TD
    subgraph S7 ["LR before"]
    A[30 bf+2] --> B[10 bf-1]
    B --> C[20]
    end
    subgraph S8 ["after left rotate 10"]
    D[30] --> E[20]
    E --> F[10]
    end
    subgraph S9 ["after right rotate 30"]
    G[20] --> H[10]
    G --> I[30]
    end
```

**RL: insert 10, 30, 20**: right-rotate 30, then left-rotate 10. Result is again 20 with children 10 and 30.

### 3.2 AVL insert in C#

The shared `TreeNode` has no height field, so AVL uses its own node type.

```csharp
namespace Dsa.Trees;

public class AvlNode(int key)
{
    public int Key = key;
    public int Height = 1;             // leaf
    public AvlNode? Left, Right;
}

public class AvlTree
{
    public AvlNode? Root { get; private set; }
    public int Count { get; private set; }

    private static int H(AvlNode? n) => n?.Height ?? 0;
    private static int BalanceFactor(AvlNode n) => H(n.Left) - H(n.Right);
    private static void Update(AvlNode n) => n.Height = 1 + Math.Max(H(n.Left), H(n.Right));

    private static AvlNode RotateRight(AvlNode y)
    {
        var x = y.Left!;
        y.Left = x.Right;        // B moves across
        x.Right = y;
        Update(y);               // y is now lower: update it first
        Update(x);
        return x;
    }

    private static AvlNode RotateLeft(AvlNode x)
    {
        var y = x.Right!;
        x.Right = y.Left;
        y.Left = x;
        Update(x);
        Update(y);
        return y;
    }

    private static AvlNode Rebalance(AvlNode n)
    {
        Update(n);
        int bf = BalanceFactor(n);
        if (bf > 1)                                   // left heavy
        {
            if (BalanceFactor(n.Left!) < 0)           // LR
                n.Left = RotateLeft(n.Left!);
            return RotateRight(n);                    // LL
        }
        if (bf < -1)                                  // right heavy
        {
            if (BalanceFactor(n.Right!) > 0)          // RL
                n.Right = RotateRight(n.Right!);
            return RotateLeft(n);                     // RR
        }
        return n;                                     // already balanced
    }

    public void Insert(int key) => Root = Insert(Root, key);

    private AvlNode Insert(AvlNode? node, int key)
    {
        if (node is null) { Count++; return new AvlNode(key); }
        if (key < node.Key) node.Left = Insert(node.Left, key);
        else if (key > node.Key) node.Right = Insert(node.Right, key);
        else return node;                              // duplicate: ignore
        return Rebalance(node);                        // fix on the way back up
    }

    public bool Contains(int key)
    {
        var n = Root;
        while (n is not null)
        {
            if (key == n.Key) return true;
            n = key < n.Key ? n.Left : n.Right;
        }
        return false;
    }
}
```

**Delete** uses the normal BST delete (Binary Search Trees page) and then calls `Rebalance` on every node on the way back up. Unlike insert, a delete may need rotations at several levels (up to O(log n)).

**Dry run: insert 10, 20, 30, 40, 50, 25**

```text
insert | imbalance at   | case | action              | tree (root: children)
-------+----------------+------+---------------------+---------------------------------
10     | -              | -    | -                   | 10
20     | -              | -    | -                   | 10: -, 20
30     | 10 (bf -2)     | RR   | left rotate 10      | 20: 10, 30
40     | -              | -    | -                   | 20: 10, 30(-, 40)
50     | 30 (bf -2)     | RR   | left rotate 30      | 20: 10, 40(30, 50)
25     | 20 (bf -2)     | RL   | right rotate 40,    | 30: 20(10, 25), 40(-, 50)
       |                |      | then left rotate 20 |
```

At the last step, 25 goes 20 -> 40 -> 30 -> left of 30. Node 20 has left height 1, right height 3 (bf -2); its right child 40 has bf +1, so RL.

### 3.3 AVL guarantees

- Height is at most about 1.44 log2(n + 2): stricter than red-black.
- Search O(log n), insert O(log n) with at most **one** single or double rotation, delete O(log n) with up to O(log n) rotations.
- Extra space: one height (or 2-bit balance) per node.

## 4. Red-Black Trees

A BST where every node is coloured red or black, with these rules:

1. Every node is red or black.
2. The root is black.
3. Null leaves (NIL) count as black.
4. A red node cannot have a red child (no two reds in a row).
5. Every path from a node down to its NIL leaves has the same number of black nodes (the **black height**).

Rules 4 and 5 together mean the longest path (alternating red/black) is at most twice the shortest (all black), so h <= 2 log2(n + 1).

**Insert:** add as a normal BST leaf coloured red (keeps rule 5), then fix rule 4 violations: if the uncle is red, **recolour** (parent and uncle black, grandparent red) and move up; if the uncle is black, do one or two **rotations** plus a recolour, and stop.

```mermaid
graph TD
    A[20 B] --> B[10 B]
    A --> C[30 R]
    C --> D[25 B]
    C --> E[40 B]
```

**Why fewer rotations than AVL:** red-black balance is looser, so many inserts are fixed by recolouring alone. Insert needs at most 2 rotations, delete at most 3, and the amortised number of colour changes is O(1). AVL does more rotations on delete but gives slightly shorter trees.

**In .NET:** `SortedSet<T>` is a red-black tree (implemented as a 2-3-4 tree variant with top-down splitting), and `SortedDictionary<TKey,TValue>` wraps a `SortedSet<KeyValuePair<TKey,TValue>>` with a key comparer. Java's `TreeMap` and C++'s `std::map` are also red-black trees. Linux uses them in the scheduler and memory maps.

You are rarely asked to code a full red-black tree in an interview: know the rules, the height bound and the AVL trade-off.

## 5. B-Trees and B+ Trees

Binary trees are a poor fit for disk: each node visit can be a random disk/page read, and a balanced binary tree over 100 million rows is about 27 levels deep. A **B-tree** is a multi-way search tree where each node holds many keys (often hundreds) and fits in one disk page (8 KB in SQL Server).

**B-tree of order m (conceptually):**

- Each node holds up to m - 1 sorted keys and up to m children.
- Every non-root node is at least half full.
- All leaves are at the same depth: the tree is perfectly height-balanced.
- Insert into a full node **splits** it and pushes the median key up; the tree grows at the root, never at the leaves.

```mermaid
graph TD
    R[30 , 60] --> A[10 , 20]
    R --> B[40 , 50]
    R --> C[70 , 80 , 90]
```

**B+ tree** (what relational databases actually use):

- Internal nodes hold only keys for routing; **all data (or row pointers) live in the leaves**.
- Leaves are linked in a doubly linked list, so a range scan finds the start in O(log n) and then walks sideways.
- Higher fan-out because internal nodes carry no row data, so fewer levels.

```mermaid
graph TD
    R[40] --> I1[20]
    R --> I2[60]
    I1 --> L1[10 , 15]
    I1 --> L2[20 , 30]
    I2 --> L3[40 , 50]
    I2 --> L4[60 , 70]
    L1 -.-> L2
    L2 -.-> L3
    L3 -.-> L4
```

**Why databases use them:** with fan-out around 500, three or four levels index billions of rows, so a lookup is 3-4 page reads (and the top levels are usually cached in memory). Clustered indexes in SQL Server store the table rows in the B+ tree leaves; non-clustered indexes store keys plus a row locator. See the SQL Server section's **Indexes** page for how this shows up in seeks, scans and key lookups.

## 6. Skip Lists (Brief)

A skip list is a sorted linked list with extra "express lane" levels. Each inserted node is promoted to the next level with probability 1/2 (a coin flip with `Random.Shared.Next(2)`), so level k has about n / 2^k nodes. Search starts at the top level and drops down when the next node would overshoot.

```text
L3: head -------------------------> 50 ----------------> nil
L2: head -------> 20 -------------> 50 -------> 70 ----> nil
L1: head -> 10 -> 20 -> 30 -> 40 -> 50 -> 60 -> 70 ----> nil
```

- Expected O(log n) search, insert and delete; O(n) expected space.
- No rotations: inserts only splice pointers locally, which makes concurrent (lock-free) versions much simpler than concurrent trees.
- Used by Redis sorted sets (ZSET) and in LevelDB/RocksDB memtables. Java has `ConcurrentSkipListMap`; .NET has no built-in skip list.

## 7. Comparison Table

| Property | AVL | Red-black | B-tree / B+ tree | Skip list |
| --- | --- | --- | --- | --- |
| Balance rule | Subtree heights differ by <= 1 | Colour rules, equal black height | All leaves same depth, nodes half full | Probabilistic levels |
| Max height | ~1.44 log2 n | ~2 log2 n | log_m n (m = fan-out) | O(log n) expected |
| Search | O(log n), fastest lookups | O(log n) | O(log n) with few page reads | O(log n) expected |
| Insert rotations | <= 2 | <= 2 | Node splits | None |
| Delete rotations | Up to O(log n) | <= 3 | Merges/borrows | None |
| Best for | Read-heavy in-memory | Mixed read/write in-memory | Disk and pages (databases, file systems) | Concurrent ordered maps |
| Real use | Some databases' in-memory indexes | .NET `SortedSet`, Java `TreeMap`, C++ `std::map` | SQL Server, PostgreSQL, MySQL InnoDB, NTFS | Redis ZSET, LevelDB memtable |

All are O(log n) for search, insert and delete; they differ in constants, rotation counts, and memory layout.

## 8. Practice Problems

### 1. Check if a binary tree is height-balanced (Easy)

**Problem:** return true if, at every node, the left and right subtree heights differ by at most 1.

**Approach:** post-order: compute heights bottom-up and return -1 as a sentinel as soon as any subtree is unbalanced. Calling a separate `Height` from every node would be O(n^2) on a skewed tree.

```csharp
public bool IsBalanced(TreeNode? root) => Height(root) != -1;

private static int Height(TreeNode? node)
{
    if (node is null) return 0;
    int lh = Height(node.Left);
    if (lh == -1) return -1;
    int rh = Height(node.Right);
    if (rh == -1) return -1;
    return Math.Abs(lh - rh) > 1 ? -1 : 1 + Math.Max(lh, rh);
}
// 1(2(4,5), 3(-,6)) -> heights 2 and 2 -> true
// 1(2(3(4))) -> at node 2: left 2, right 0 -> false
```

**Complexity:** O(n) time, O(h) space.

### 2. Implement AVL insert (Medium)

**Problem:** write insert for a self-balancing AVL tree and show the tree stays balanced for sorted input.

**Approach:** standard recursive BST insert; on the way back up update the height and call `Rebalance` which applies LL, RR, LR or RL rotations (full code in Section 3.2).

```csharp
var avl = new AvlTree();
foreach (int id in (int[])[1001, 1002, 1003, 1004, 1005, 1006, 1007]) avl.Insert(id);
Console.WriteLine(avl.Root!.Key);      // 1004
Console.WriteLine(avl.Root.Height);    // 3: a perfect tree, not a chain of 7
```

```text
after 1003: RR at 1001 -> root 1002 (1001, 1003)
after 1005: RR at 1003 -> 1002 (1001, 1004(1003, 1005))
after 1006: RR at 1002 -> 1004 (1002(1001, 1003), 1005(-, 1006))
after 1007: RR at 1005 -> 1004 (1002(1001, 1003), 1006(1005, 1007))
```

**Complexity:** O(log n) per insert, O(log n) recursion depth.

### 3. Balance a BST (Medium)

**Problem:** given any BST (possibly degenerate), return a height-balanced BST with the same keys.

**Approach:** in-order traversal gives sorted keys; rebuild with the middle element as root (as in "sorted array to BST").

```csharp
public TreeNode? BalanceBst(TreeNode? root)
{
    List<int> sorted = [];
    Collect(root);
    return Build(0, sorted.Count - 1);

    void Collect(TreeNode? n)
    {
        if (n is null) return;
        Collect(n.Left); sorted.Add(n.Val); Collect(n.Right);
    }

    TreeNode? Build(int lo, int hi)
    {
        if (lo > hi) return null;
        int mid = lo + (hi - lo) / 2;
        return new TreeNode(sorted[mid], Build(lo, mid - 1), Build(mid + 1, hi));
    }
}
// chain 1 -> 2 -> 3 -> 4 (right children) -> sorted [1,2,3,4] -> root 2 (1, 3(-, 4))
```

**Complexity:** O(n) time, O(n) space. (Day-Stout-Warren rebalances in place with O(1) extra space using rotations, if asked.)

### 4. Count nodes in a complete binary tree in O(log^2 n) (Medium)

**Problem:** a complete tree has every level full except possibly the last, which is filled from the left. Count its nodes faster than O(n).

**Approach:** measure the leftmost depth and rightmost depth. If equal, the subtree is perfect: 2^h - 1 nodes. Otherwise recurse into both children; one of them is always perfect, so only one recursion goes deep. O(log n) levels times O(log n) height measurement.

```csharp
public int CountNodes(TreeNode? root)
{
    if (root is null) return 0;
    int lh = 0, rh = 0;
    for (var n = root; n is not null; n = n.Left) lh++;
    for (var n = root; n is not null; n = n.Right) rh++;
    if (lh == rh) return (1 << lh) - 1;                 // perfect subtree
    return 1 + CountNodes(root.Left) + CountNodes(root.Right);
}
// 1(2(4,5), 3(6,-)): lh=3, rh=2 -> 1 + Count(2(4,5)) + Count(3(6,-))
//   2(4,5): lh=rh=2 -> 3;  3(6,-): lh=2, rh=1 -> 1 + 1 + 0 = 2  -> total 6
```

**Complexity:** O(log^2 n) time, O(log n) space.

### 5. Design a sorted set with order statistics (Hard, outline)

**Problem:** support `Add`, `Remove`, `Contains`, `Rank(x)` (how many keys are < x) and `Select(k)` (kth smallest), all in O(log n). For example, "what rank is claim amount 85000 among all claim amounts?".

**Approach:** augment a balanced tree (AVL is easiest) with a `Size` field = nodes in the subtree. Update `Size` alongside `Height` in `Update`, including inside rotations. `SortedSet<T>` cannot do this because it hides its nodes.

```csharp
public class OsNode(int key)
{
    public int Key = key, Height = 1, Size = 1;
    public OsNode? Left, Right;
}

static int Size(OsNode? n) => n?.Size ?? 0;
// in Update(n): n.Size = 1 + Size(n.Left) + Size(n.Right);

static int Select(OsNode? n, int k)           // 0-based kth smallest
{
    while (n is not null)
    {
        int left = Size(n.Left);
        if (k < left) n = n.Left;
        else if (k == left) return n.Key;
        else { k -= left + 1; n = n.Right; }
    }
    throw new ArgumentOutOfRangeException(nameof(k));
}

static int Rank(OsNode? n, int x)             // count of keys < x
{
    int rank = 0;
    while (n is not null)
    {
        if (x <= n.Key) n = n.Left;
        else { rank += Size(n.Left) + 1; n = n.Right; }
    }
    return rank;
}
// amounts {15000, 30000, 45000, 60000, 85000, 120000, 250000}:
// Rank(85000) = 4, Select(0) = 15000, Select(6) = 250000
```

**Complexity:** O(log n) for every operation; O(n) space. Alternatives: a Fenwick tree over compressed values (Advanced Trees page) if all values are known in advance.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Unbalanced BSTs degrade to O(n); balanced trees guarantee O(log n) height.
- Rotations are O(1) and preserve in-order order.
- AVL: balance factor in {-1, 0, 1}; four cases LL, RR, LR, RL; double rotations for LR and RL.
- Update the lower node's height first after a rotation.
- Red-black: no red-red, equal black height; height <= 2 log2(n + 1); fewer rotations than AVL.
- .NET `SortedSet<T>` and `SortedDictionary<K,V>` are red-black trees.
- B-trees/B+ trees store many keys per node to minimise disk reads; B+ trees keep data in linked leaves for range scans.
- Skip lists achieve expected O(log n) with randomness and no rotations; good for concurrency.
- Augmenting a balanced tree with subtree sizes gives O(log n) rank and select.

**Cheat sheet**

```csharp
int H(AvlNode? n) => n?.Height ?? 0;
void Update(AvlNode n) => n.Height = 1 + Math.Max(H(n.Left), H(n.Right));

AvlNode RotateRight(AvlNode y) { var x = y.Left!; y.Left = x.Right; x.Right = y; Update(y); Update(x); return x; }
AvlNode RotateLeft(AvlNode x)  { var y = x.Right!; x.Right = y.Left; y.Left = x; Update(x); Update(y); return y; }

AvlNode Rebalance(AvlNode n)
{
    Update(n);
    int bf = H(n.Left) - H(n.Right);
    if (bf > 1)  { if (H(n.Left!.Left) < H(n.Left.Right)) n.Left = RotateLeft(n.Left); return RotateRight(n); }
    if (bf < -1) { if (H(n.Right!.Right) < H(n.Right.Left)) n.Right = RotateRight(n.Right); return RotateLeft(n); }
    return n;
}

// Height-balanced check (sentinel -1)
int Hb(TreeNode? n) { if (n is null) return 0; int l = Hb(n.Left), r = Hb(n.Right);
    return l < 0 || r < 0 || Math.Abs(l - r) > 1 ? -1 : 1 + Math.Max(l, r); }
```

**Checklist**

- [ ] Explain why a plain BST can be O(n) and what invariant fixes it
- [ ] Draw left and right rotations and show in-order is preserved
- [ ] Identify LL, RR, LR, RL from a balance factor pair
- [ ] Write AVL insert with rebalancing from memory
- [ ] State the five red-black rules and the 2 log n height bound
- [ ] Explain why .NET's sorted collections use red-black trees
- [ ] Explain why databases use B+ trees (fan-out, page reads, linked leaves)
- [ ] Describe a skip list and its expected complexity
- [ ] Check if a tree is height-balanced in O(n)
- [ ] Count nodes in a complete tree in O(log^2 n)

**Interview questions (short answers)**

1. **Why do we need balanced trees?** To guarantee O(log n) height; plain BSTs can degrade to O(n).
2. **What is a balance factor?** Height of left subtree minus height of right subtree; AVL keeps it in {-1, 0, 1}.
3. **What are the AVL rotation cases?** LL (right rotate), RR (left rotate), LR (left then right), RL (right then left).
4. **Does a rotation change in-order order?** No, it only changes the shape.
5. **How many rotations does an AVL insert need?** At most one single or one double rotation.
6. **What are the red-black rules?** Nodes red or black, black root, black NIL leaves, no red-red parent/child, equal black height on all paths.
7. **AVL vs red-black?** AVL is more strictly balanced (faster lookups); red-black does fewer rotations (faster inserts/deletes) and is the common library choice.
8. **What does .NET's `SortedDictionary` use?** A red-black tree (via `SortedSet` of key/value pairs).
9. **What is a B-tree?** A balanced multi-way search tree with many keys per node and all leaves at the same depth, designed for block storage.
10. **B-tree vs B+ tree?** B+ trees keep all data in leaves and link the leaves, making range scans efficient and internal nodes smaller.
11. **Why do databases use B+ trees instead of binary trees?** High fan-out means 3-4 page reads for billions of rows, and linked leaves make range queries cheap.
12. **What is a skip list?** A layered sorted linked list with randomly promoted nodes giving expected O(log n) operations without rotations.
13. **How do you check if a tree is height-balanced in O(n)?** Post-order height computation that returns -1 as soon as any subtree is unbalanced.
14. **How do you get O(log n) kth smallest?** Augment a balanced tree with subtree sizes (order-statistic tree).
