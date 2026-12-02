# Dynamic Programming II: Classic Problems

The classic DP families every interview draws from: grid paths, 0/1 and unbounded knapsack, coin change, longest common subsequence, edit distance, longest increasing subsequence and subset sum, plus a short tour of interval DP, DP on trees and bitmask state compression. It builds on the recipe in Dynamic Programming I: Foundations.

## 1. 2D DP on Grids

### 1.1 Unique Paths

**Problem:** A robot starts at the top-left of an `m x n` grid and can only move right or down. How many paths reach the bottom-right?

- State: `dp[r][c]` = number of paths to cell `(r, c)`.
- Recurrence: you arrive from above or from the left: `dp[r][c] = dp[r-1][c] + dp[r][c-1]`.
- Base: first row and first column are all 1 (only one straight path).
- Answer: `dp[m-1][n-1]`.

**Dry run, 3 rows x 4 columns**

```text
        c0  c1  c2  c3
r0       1   1   1   1
r1       1   2   3   4
r2       1   3   6  10   <- answer 10
dp[2][2] = dp[1][2] + dp[2][1] = 3 + 3 = 6
```

```csharp
public static int UniquePaths(int m, int n)
{
    var row = new int[n];
    Array.Fill(row, 1);                       // first row
    for (int r = 1; r < m; r++)
        for (int c = 1; c < n; c++)
            row[c] += row[c - 1];             // row[c] (above) + row[c-1] (left)
    return row[n - 1];
}
```

Time O(m·n), space O(n) using one rolling row. The closed form is `C(m+n-2, m-1)`, but the DP generalises to grids with obstacles (set blocked cells to 0).

### 1.2 Minimum Path Sum

**Problem:** Each cell has a non-negative cost. Moving right or down, find the cheapest path from top-left to bottom-right.

- Recurrence: `dp[r][c] = grid[r][c] + min(dp[r-1][c], dp[r][c-1])`.

**Dry run, grid = [[1,3,1],[1,5,1],[4,2,1]]**

```text
grid          dp
1 3 1         1  4  5
1 5 1         2  7  6
4 2 1         6  8  7   <- answer 7  (1 -> 3 -> 1 -> 1 -> 1)
dp[1][1] = 5 + min(4, 2) = 7
dp[2][2] = 1 + min(6, 8) = 7
```

```csharp
public static int MinPathSum(int[][] grid)
{
    int rows = grid.Length, cols = grid[0].Length;
    var dp = new int[cols];
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
        {
            if (r == 0 && c == 0) dp[c] = grid[0][0];
            else if (r == 0) dp[c] = dp[c - 1] + grid[r][c];
            else if (c == 0) dp[c] = dp[c] + grid[r][c];
            else dp[c] = Math.Min(dp[c], dp[c - 1]) + grid[r][c];
        }
    return dp[cols - 1];
}
```

Time O(m·n), space O(n).

## 2. 0/1 Knapsack

**Problem:** Items have weight `w[i]` and value `v[i]`. Each item can be taken **at most once**. Maximise value with total weight ≤ `W`. Claims flavour: choose claims to investigate within an investigator-hours budget, maximising recovered amount.

- State: `dp[i][c]` = best value using the first `i` items with capacity `c`.
- Recurrence: skip item `i` or take it (if it fits):
  `dp[i][c] = max(dp[i-1][c], dp[i-1][c - w[i]] + v[i])`.
- Base: `dp[0][c] = 0` (no items), `dp[i][0] = 0`.
- Answer: `dp[n][W]`.

**Dry run: weights [1, 3, 4, 5], values [1, 4, 5, 7], W = 7**

```text
capacity c ->          0  1  2  3  4  5  6  7
i=0 (no items)         0  0  0  0  0  0  0  0
i=1 (w1,v1)            0  1  1  1  1  1  1  1
i=2 (w3,v4)            0  1  1  4  5  5  5  5
i=3 (w4,v5)            0  1  1  4  5  6  6  9
i=4 (w5,v7)            0  1  1  4  5  7  8  9   <- answer 9

Examples:
dp[2][4] = max(dp[1][4]=1, dp[1][1]+4=5) = 5
dp[3][7] = max(dp[2][7]=5, dp[2][3]+5=9) = 9   (items w3 + w4)
dp[4][6] = max(dp[3][6]=6, dp[3][1]+7=8) = 8   (items w1 + w5)
```

```csharp
public static int Knapsack01(int[] w, int[] v, int capacity)
{
    int n = w.Length;
    var dp = new int[n + 1, capacity + 1];
    for (int i = 1; i <= n; i++)
        for (int c = 0; c <= capacity; c++)
        {
            dp[i, c] = dp[i - 1, c];                                   // skip
            if (w[i - 1] <= c)
                dp[i, c] = Math.Max(dp[i, c], dp[i - 1, c - w[i - 1]] + v[i - 1]); // take
        }
    return dp[n, capacity];
}
```

Time O(n·W), space O(n·W). This is **pseudo-polynomial**: polynomial in the numeric value `W`, not in the input size.

### 2.1 1D Optimisation: iterate capacity backwards

Row `i` reads only row `i-1`. Use one array and loop capacity **from high to low**, so `dp[c - w]` still holds the previous row's value when you read it.

```csharp
public static int Knapsack01OneRow(int[] w, int[] v, int capacity)
{
    var dp = new int[capacity + 1];
    for (int i = 0; i < w.Length; i++)
        for (int c = capacity; c >= w[i]; c--)          // BACKWARDS = each item once
            dp[c] = Math.Max(dp[c], dp[c - w[i]] + v[i]);
    return dp[capacity];
}
```

**Why backwards?** Going forwards, `dp[c - w]` may already include item `i` from this same pass, so the item could be used twice. That is exactly unbounded knapsack.

```text
Item (w3, v4) on row [0 1 1 1 1 1 1 1], backwards:
c=7: max(1, dp[4]+4=5) = 5     dp[4] still old (1)
c=6: max(1, dp[3]+4=5) = 5
c=5: max(1, dp[2]+4=5) = 5
c=4: max(1, dp[1]+4=5) = 5
c=3: max(1, dp[0]+4=4) = 4
-> [0 1 1 4 5 5 5 5]  matches row i=2
```

Space drops to O(W).

## 3. Unbounded Knapsack and Coin Change

**Unbounded knapsack:** each item can be used any number of times. Same 1D code, but loop capacity **forwards**.

```csharp
public static int KnapsackUnbounded(int[] w, int[] v, int capacity)
{
    var dp = new int[capacity + 1];
    for (int i = 0; i < w.Length; i++)
        for (int c = w[i]; c <= capacity; c++)          // FORWARDS = reuse allowed
            dp[c] = Math.Max(dp[c], dp[c - w[i]] + v[i]);
    return dp[capacity];
}
```

### 3.1 Coin Change: minimum coins

**Problem:** Coin denominations (unlimited supply) and a target amount. Fewest coins to make the amount, or -1.

- State: `dp[a]` = fewest coins for amount `a`.
- Recurrence: `dp[a] = min over coins c ≤ a of dp[a - c] + 1`.
- Base: `dp[0] = 0`; others start at "infinity" (`amount + 1` works as a safe sentinel).

**Dry run: coins [1, 3, 4], amount 6**

```text
a    via 1        via 3        via 4        dp[a]
0    -            -            -            0
1    dp0+1=1      -            -            1
2    dp1+1=2      -            -            2
3    dp2+1=3      dp0+1=1      -            1
4    dp3+1=2      dp1+1=2      dp0+1=1      1
5    dp4+1=2      dp2+1=3      dp1+1=2      2
6    dp5+1=3      dp3+1=2      dp2+1=3      2   <- answer: 3 + 3
```

Greedy (take the largest coin first) gives `4 + 1 + 1` = 3 coins, which is wrong. That is why coin change is DP, not greedy, for arbitrary coin systems.

```csharp
public static int CoinChange(int[] coins, int amount)
{
    var dp = new int[amount + 1];
    Array.Fill(dp, amount + 1);                 // "infinity"
    dp[0] = 0;
    for (int a = 1; a <= amount; a++)
        foreach (int c in coins)
            if (c <= a) dp[a] = Math.Min(dp[a], dp[a - c] + 1);
    return dp[amount] > amount ? -1 : dp[amount];
}
```

Time O(amount · coins), space O(amount).

### 3.2 Coin Change II: number of ways

**Problem:** Count the combinations (order does not matter) that make the amount.

- Recurrence: `dp[a] += dp[a - c]`, with **coins in the outer loop** so each combination is counted once in a fixed coin order.
- Base: `dp[0] = 1`.

**Dry run: coins [1, 2, 5], amount 5**

```text
amount a        0  1  2  3  4  5
start           1  0  0  0  0  0
after coin 1    1  1  1  1  1  1
after coin 2    1  1  2  2  3  3
after coin 5    1  1  2  2  3  4   <- answer 4
Combinations: 5 | 2+2+1 | 2+1+1+1 | 1+1+1+1+1
```

```csharp
public static int CoinChangeWays(int[] coins, int amount)
{
    var dp = new int[amount + 1];
    dp[0] = 1;
    foreach (int c in coins)                    // outer: coins -> combinations
        for (int a = c; a <= amount; a++)
            dp[a] += dp[a - c];
    return dp[amount];
}
```

**Loop order matters:** swapping the loops (amount outer, coins inner) counts **permutations** (1+2 and 2+1 counted separately). For `[1,2,5]`, amount 5 that gives 9.

| Variant | Loops | Capacity direction |
| --- | --- | --- |
| 0/1 knapsack / subset sum | items outer | backwards |
| Unbounded knapsack / min coins | items outer (or amount outer) | forwards |
| Count combinations | coins outer | forwards |
| Count permutations (ordered) | amount outer | forwards |

## 4. Longest Common Subsequence (LCS)

A **subsequence** keeps order but may skip characters (`"ACE"` in `"ABCDE"`). LCS is the longest subsequence shared by two strings. Used in diff tools and DNA comparison.

- State: `dp[i][j]` = LCS length of `a[0..i)` and `b[0..j)`.
- Recurrence:
  - If `a[i-1] == b[j-1]`: `dp[i][j] = dp[i-1][j-1] + 1`.
  - Else: `dp[i][j] = max(dp[i-1][j], dp[i][j-1])`.
- Base: row 0 and column 0 are 0 (empty prefix).

**Dry run: a = "ABCBDAB", b = "BDCABA"**

```text
            ""  B  D  C  A  B  A
       ""    0  0  0  0  0  0  0
       A     0  0  0  0  1  1  1
       B     0  1  1  1  1  2  2
       C     0  1  1  2  2  2  2
       B     0  1  1  2  2  3  3
       D     0  1  2  2  2  3  3
       A     0  1  2  2  3  3  4
       B     0  1  2  2  3  4  4   <- answer 4

Examples:
(C, C) match: dp[3][3] = dp[2][2] + 1 = 2
(B, A) no match: dp[4][4] = max(dp[3][4]=2, dp[4][3]=2) = 2
One LCS of length 4: "BCBA"
```

```csharp
public static int LongestCommonSubsequence(string a, string b)
{
    var dp = new int[a.Length + 1, b.Length + 1];
    for (int i = 1; i <= a.Length; i++)
        for (int j = 1; j <= b.Length; j++)
            dp[i, j] = a[i - 1] == b[j - 1]
                ? dp[i - 1, j - 1] + 1
                : Math.Max(dp[i - 1, j], dp[i, j - 1]);
    return dp[a.Length, b.Length];
}

// Reconstruct one LCS by walking back from the bottom-right
public static string LcsString(string a, string b, int[,] dp)
{
    var sb = new System.Text.StringBuilder();
    int i = a.Length, j = b.Length;
    while (i > 0 && j > 0)
    {
        if (a[i - 1] == b[j - 1]) { sb.Insert(0, a[i - 1]); i--; j--; }
        else if (dp[i - 1, j] >= dp[i, j - 1]) i--;
        else j--;
    }
    return sb.ToString();
}
```

Time O(n·m), space O(n·m), reducible to O(min(n, m)) with two rows (but then you cannot reconstruct the string directly).

## 5. Edit Distance (Levenshtein)

**Problem:** Minimum number of single-character inserts, deletes and replaces to turn `a` into `b`. Used in spell checkers and fuzzy matching of hospital names.

- State: `dp[i][j]` = edits to turn `a[0..i)` into `b[0..j)`.
- Recurrence:
  - If `a[i-1] == b[j-1]`: `dp[i][j] = dp[i-1][j-1]` (free).
  - Else `1 + min(dp[i-1][j-1] (replace), dp[i-1][j] (delete from a), dp[i][j-1] (insert into a))`.
- Base: `dp[i][0] = i` (delete everything), `dp[0][j] = j` (insert everything).

**Dry run: a = "horse", b = "ros"**

```text
          ""  r  o  s
     ""    0  1  2  3
     h     1  1  2  3
     o     2  2  1  2
     r     3  2  2  2
     s     4  3  3  2
     e     5  4  4  3   <- answer 3

horse -> rorse (replace h with r) -> rose (delete r) -> ros (delete e)
dp[2][2] ('o','o' match) = dp[1][1] = 1
dp[5][3] = 1 + min(dp[4][2]=3, dp[4][3]=2, dp[5][2]=4) = 3
```

```csharp
public static int EditDistance(string a, string b)
{
    int n = a.Length, m = b.Length;
    var prev = new int[m + 1];
    var cur = new int[m + 1];
    for (int j = 0; j <= m; j++) prev[j] = j;
    for (int i = 1; i <= n; i++)
    {
        cur[0] = i;
        for (int j = 1; j <= m; j++)
            cur[j] = a[i - 1] == b[j - 1]
                ? prev[j - 1]
                : 1 + Math.Min(prev[j - 1], Math.Min(prev[j], cur[j - 1]));
        (prev, cur) = (cur, prev);                 // swap rows
    }
    return prev[m];
}
```

Time O(n·m), space O(m) with two rows.

## 6. Longest Increasing Subsequence (LIS)

**Problem:** Length of the longest strictly increasing subsequence. `[10, 9, 2, 5, 3, 7, 101, 18]` → 4 (`2, 3, 7, 18`).

### 6.1 O(n²) DP

- State: `dp[i]` = LIS length **ending at** index `i`.
- Recurrence: `dp[i] = 1 + max(dp[j])` for `j < i` with `nums[j] < nums[i]`.
- Answer: `max(dp)` (not `dp[n-1]`).

```text
i      0   1   2   3   4   5   6    7
nums   10  9   2   5   3   7   101  18
dp     1   1   1   2   2   3   4    4     max = 4
dp[5] (7): from 2(1), 5(2), 3(2) -> 1 + 2 = 3
```

```csharp
public static int LisQuadratic(int[] nums)
{
    var dp = new int[nums.Length];
    int best = 0;
    for (int i = 0; i < nums.Length; i++)
    {
        dp[i] = 1;
        for (int j = 0; j < i; j++)
            if (nums[j] < nums[i]) dp[i] = Math.Max(dp[i], dp[j] + 1);
        best = Math.Max(best, dp[i]);
    }
    return best;
}
```

### 6.2 O(n log n) patience sorting

Keep `tails[k]` = the smallest possible tail of an increasing subsequence of length `k+1`. `tails` is always sorted, so for each `x` binary-search the first tail `>= x` and replace it (or append if none).

```text
x     tails after            action
10    [10]                   append
9     [9]                    replace 10
2     [2]                    replace 9
5     [2, 5]                 append
3     [2, 3]                 replace 5
7     [2, 3, 7]              append
101   [2, 3, 7, 101]         append
18    [2, 3, 7, 18]          replace 101     length = 4
```

`tails` is not itself an LIS; only its length is meaningful.

```csharp
public static int LisFast(int[] nums)
{
    var tails = new List<int>();
    foreach (int x in nums)
    {
        int i = tails.BinarySearch(x);       // negative = ~insertionPoint
        if (i < 0) i = ~i;                   // first index with tails[i] > x
        if (i == tails.Count) tails.Add(x);
        else tails[i] = x;                   // equal x: overwrite itself (strict LIS)
    }
    return tails.Count;
}
```

Time O(n log n), space O(n). For non-decreasing LIS, search for the first tail **strictly greater** than `x` (upper bound) instead.

## 7. Partition Equal Subset Sum

**Problem:** Can the array be split into two subsets with equal sums? `[1, 5, 11, 5]` → true (`11` and `1+5+5`).

This is 0/1 subset sum with target `total / 2`. If `total` is odd, the answer is false immediately.

- State: `can[s]` = some subset of processed items sums to `s`.
- Recurrence (backwards, each item once): `can[s] |= can[s - x]`.

```text
target = 11, can[0] = true
after 1:  sums {0, 1}
after 5:  sums {0, 1, 5, 6}
after 11: sums {0, 1, 5, 6, 11, ...}  -> can[11] = true
```

```csharp
public static bool CanPartition(int[] nums)
{
    int total = nums.Sum();
    if (total % 2 == 1) return false;
    int target = total / 2;
    var can = new bool[target + 1];
    can[0] = true;
    foreach (int x in nums)
        for (int s = target; s >= x; s--)
            can[s] |= can[s - x];
    return can[target];
}
```

Time O(n · target), space O(target). A `System.Collections.BitArray` or `UInt128` shift trick (`bits |= bits << x`) can speed this up for small targets.

## 8. Interval DP (brief)

When the answer for a range `[i, j]` depends on smaller ranges inside it, fill by **increasing length**.

**Longest palindromic subsequence:** `"bbbab"` → 4 (`"bbbb"`).

- `dp[i][j]` = LPS length in `s[i..j]`.
- If `s[i] == s[j]`: `dp[i][j] = dp[i+1][j-1] + 2`, else `max(dp[i+1][j], dp[i][j-1])`.

```csharp
public static int LongestPalindromeSubseq(string s)
{
    int n = s.Length;
    var dp = new int[n, n];
    for (int i = n - 1; i >= 0; i--)            // i descending so dp[i+1,*] is ready
    {
        dp[i, i] = 1;
        for (int j = i + 1; j < n; j++)
            dp[i, j] = s[i] == s[j]
                ? dp[i + 1, j - 1] + 2
                : Math.Max(dp[i + 1, j], dp[i, j - 1]);
    }
    return dp[0, n - 1];
}
```

Other interval DP problems: matrix chain multiplication, burst balloons, minimum cost to cut a stick. They typically try every split point `k` in `[i, j]`, giving O(n³).

## 9. DP on Trees (brief)

Compute a small tuple of answers per node in a post-order traversal and combine children (see Tree Traversals).

**House robber on a tree:** you cannot rob a node and its direct child.

```csharp
public sealed class TreeNode(int val, TreeNode? left = null, TreeNode? right = null)
{
    public int Val = val; public TreeNode? Left = left, Right = right;
}

public static int RobTree(TreeNode? root)
{
    var (rob, skip) = Go(root);
    return Math.Max(rob, skip);

    static (int rob, int skip) Go(TreeNode? node)
    {
        if (node is null) return (0, 0);
        var l = Go(node.Left);
        var r = Go(node.Right);
        int rob = node.Val + l.skip + r.skip;                       // children must be skipped
        int skip = Math.Max(l.rob, l.skip) + Math.Max(r.rob, r.skip);
        return (rob, skip);
    }
}
```

O(n) time, O(h) stack. Same shape: tree diameter, max path sum, minimum cameras.

## 10. State Compression (bitmask DP, mention)

When the state is "which subset of up to ~20 items is used", encode the subset as bits of an `int`: `dp[mask][i]`. Classic example: travelling salesman over `n ≤ 16` cities in O(2^n · n²) instead of O(n!).

```csharp
// dp[mask, last] = min cost to visit cities in mask, ending at last
// dp[mask | (1 << next), next] = min(..., dp[mask, last] + dist[last, next])
// Use BitOperations.PopCount(mask) to know how many cities are visited.
```

Also: assign `n` tasks to `n` workers, "can partition into k equal subsets", shortest path visiting all nodes. See Bit Manipulation for mask operations.

## 11. Practice Problems

### 1. Coin Change (Medium)

**Problem:** Fewest coins (unlimited supply of each denomination) to make an amount, or -1 if impossible. `[1, 2, 5]`, 11 → 3 (`5+5+1`); `[2]`, 3 → -1.

**Approach:** `dp[a] = min(dp[a - c] + 1)`; sentinel `amount + 1` for unreachable.

```csharp
public static int CoinChange(int[] coins, int amount)
{
    var dp = new int[amount + 1];
    Array.Fill(dp, amount + 1);
    dp[0] = 0;
    foreach (int c in coins)
        for (int a = c; a <= amount; a++)
            dp[a] = Math.Min(dp[a], dp[a - c] + 1);
    return dp[amount] > amount ? -1 : dp[amount];
}
```

Time O(amount · k), space O(amount). (Coins outer also works for min, because order does not matter for a minimum.)

### 2. Coin Change II (Medium)

**Problem:** Count the combinations of coins that sum to an amount. `amount 5, [1, 2, 5]` → 4; `amount 3, [2]` → 0.

**Approach:** Coins in the outer loop, `dp[a] += dp[a - c]`, `dp[0] = 1`.

```csharp
public static int Change(int amount, int[] coins)
{
    var dp = new long[amount + 1];
    dp[0] = 1;
    foreach (int c in coins)
        for (int a = c; a <= amount; a++)
            dp[a] += dp[a - c];
    return (int)dp[amount];
}
```

Time O(amount · k), space O(amount).

### 3. Longest Common Subsequence (Medium)

**Problem:** Length of the longest subsequence common to two strings. `"abcde"`, `"ace"` → 3; `"abc"`, `"def"` → 0.

**Approach:** 2D table on prefixes, rolled into two rows.

```csharp
public static int Lcs(string a, string b)
{
    var prev = new int[b.Length + 1];
    var cur = new int[b.Length + 1];
    foreach (char ca in a)
    {
        for (int j = 1; j <= b.Length; j++)
            cur[j] = ca == b[j - 1] ? prev[j - 1] + 1 : Math.Max(prev[j], cur[j - 1]);
        (prev, cur) = (cur, prev);
    }
    return prev[b.Length];
}
```

Time O(n·m), space O(m).

### 4. Edit Distance (Hard)

**Problem:** Minimum inserts, deletes and replacements to transform one word into another. `"horse"` → `"ros"` = 3; `"intention"` → `"execution"` = 5.

**Approach:** `dp[i][j]` on prefixes; match is free, else 1 + min of replace, delete, insert. Code as in section 5:

```csharp
public static int MinDistance(string a, string b)
{
    var dp = new int[a.Length + 1, b.Length + 1];
    for (int i = 0; i <= a.Length; i++) dp[i, 0] = i;
    for (int j = 0; j <= b.Length; j++) dp[0, j] = j;
    for (int i = 1; i <= a.Length; i++)
        for (int j = 1; j <= b.Length; j++)
            dp[i, j] = a[i - 1] == b[j - 1]
                ? dp[i - 1, j - 1]
                : 1 + Math.Min(dp[i - 1, j - 1], Math.Min(dp[i - 1, j], dp[i, j - 1]));
    return dp[a.Length, b.Length];
}
```

Time O(n·m), space O(n·m).

### 5. Longest Increasing Subsequence (Medium)

**Problem:** Length of the longest strictly increasing subsequence. `[0, 1, 0, 3, 2, 3]` → 4; `[7, 7, 7]` → 1.

**Approach:** Patience sorting with a lower-bound binary search over `tails`.

```csharp
public static int LengthOfLis(int[] nums)
{
    var tails = new int[nums.Length];
    int size = 0;
    foreach (int x in nums)
    {
        int lo = 0, hi = size;                  // lower bound in tails[0..size)
        while (lo < hi)
        {
            int mid = lo + (hi - lo) / 2;
            if (tails[mid] < x) lo = mid + 1; else hi = mid;
        }
        tails[lo] = x;
        if (lo == size) size++;
    }
    return size;
}
```

Dry run `[7,7,7]`: each 7 lower-bounds to index 0, size stays 1. Time O(n log n), space O(n).

### 6. Partition Equal Subset Sum (Medium)

**Problem:** Decide whether an array of positive integers splits into two equal-sum halves. `[1, 5, 11, 5]` → true; `[1, 2, 3, 5]` → false (total 11 is odd).

**Approach:** Subset sum to `total / 2` with a backwards boolean array (code in section 7). Time O(n · total), space O(total).

### 7. Word Break (Medium)

**Problem:** Can a string be split into a sequence of dictionary words (reuse allowed)? `"leetcode"`, `["leet","code"]` → true; `"catsandog"`, `["cats","dog","sand","and","cat"]` → false.

**Approach:** `ok[i]` = prefix of length `i` can be segmented. `ok[i] = any j < i with ok[j] && dict contains s[j..i)`. Limit `j` by the longest dictionary word.

```csharp
public static bool WordBreak(string s, IList<string> wordDict)
{
    var dict = new HashSet<string>(wordDict);
    var lookup = dict.GetAlternateLookup<ReadOnlySpan<char>>();   // .NET 9+: no substring allocations
    int maxLen = wordDict.Max(w => w.Length);
    var ok = new bool[s.Length + 1];
    ok[0] = true;
    for (int i = 1; i <= s.Length; i++)
        for (int j = Math.Max(0, i - maxLen); j < i && !ok[i]; j++)
            if (ok[j] && lookup.Contains(s.AsSpan(j, i - j)))
                ok[i] = true;
    return ok[s.Length];
}
```

Dry run `"leetcode"`: `ok[4]` (`"leet"`) true, `ok[8]` via `ok[4]` and `"code"` → true. Time O(n · L) lookups, each O(L) hashing; space O(n).

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Grid DP: `dp[r][c]` from top and left; one rolling row is enough.
- 0/1 knapsack: `max(skip, take)`; in 1D iterate capacity **backwards** so each item is used once.
- Unbounded knapsack and coin change iterate capacity **forwards** so items can repeat.
- Counting combinations: coins outer loop; counting ordered sequences: amount outer loop.
- Greedy fails for coin change with arbitrary denominations (`[1,3,4]`, 6).
- LCS and edit distance use `dp[i][j]` on prefixes with an extra empty row and column.
- LIS: O(n²) with `dp[i]` ending at `i`; O(n log n) with `tails` + binary search; answer is `max(dp)`, not `dp[n-1]`.
- Partition equal subset sum = subset sum to half the total; odd total is an instant false.
- Interval DP fills by increasing length; tree DP returns tuples from post-order; bitmask DP fits n ≤ ~20.
- Knapsack-style DPs are pseudo-polynomial: O(n·W) depends on the numeric value of `W`.

**Cheat sheet**

```csharp
// Grid paths
for (r..) for (c..) row[c] += row[c - 1];

// 0/1 knapsack (each item once)
for (int i = 0; i < n; i++)
    for (int c = W; c >= w[i]; c--) dp[c] = Math.Max(dp[c], dp[c - w[i]] + v[i]);

// Unbounded / min coins (reuse)
for (int c = coin; c <= amount; c++) dp[c] = Math.Min(dp[c], dp[c - coin] + 1);

// Count combinations
dp[0] = 1; foreach (var coin in coins) for (int a = coin; a <= amount; a++) dp[a] += dp[a - coin];

// LCS
dp[i, j] = a[i-1] == b[j-1] ? dp[i-1, j-1] + 1 : Math.Max(dp[i-1, j], dp[i, j-1]);

// Edit distance
dp[i, j] = a[i-1] == b[j-1] ? dp[i-1, j-1] : 1 + Min(dp[i-1, j-1], dp[i-1, j], dp[i, j-1]);

// LIS O(n log n)
int i = tails.BinarySearch(x); if (i < 0) i = ~i; if (i == tails.Count) tails.Add(x); else tails[i] = x;

// Subset sum
can[0] = true; foreach (var x in nums) for (int s = T; s >= x; s--) can[s] |= can[s - x];
```

**Checklist**

- [ ] Fill a unique paths and min path sum table by hand
- [ ] Draw the 0/1 knapsack table and explain each cell
- [ ] Explain backwards vs forwards capacity loops
- [ ] Show why greedy fails for coins `[1, 3, 4]`, amount 6
- [ ] Explain why coin order (outer loop) counts combinations
- [ ] Fill an LCS table and reconstruct the subsequence
- [ ] Fill an edit distance table and name each of the three moves
- [ ] Code LIS in O(n log n) and explain what `tails` means
- [ ] Reduce partition equal subset sum to subset sum
- [ ] Name one interval DP, one tree DP and one bitmask DP problem

**Interview questions (short answers)**

1. **0/1 vs unbounded knapsack?** 0/1 allows each item once (iterate capacity backwards in 1D); unbounded allows repeats (iterate forwards).
2. **Why is knapsack "pseudo-polynomial"?** O(n·W) is polynomial in the value `W`, but `W` takes only log W bits to write, so it is exponential in input size.
3. **Why does greedy fail for coin change?** Taking the largest coin can block a better combination: `[1,3,4]` for 6 gives 4+1+1 instead of 3+3.
4. **Combinations vs permutations in coin change?** Coins outer counts combinations; amount outer counts ordered sequences.
5. **LCS recurrence?** Match: diagonal + 1; otherwise max of top and left.
6. **Edit distance operations?** Insert (left cell), delete (top cell), replace (diagonal), each +1; matching characters copy the diagonal.
7. **Subsequence vs substring?** A subsequence may skip characters; a substring is contiguous.
8. **LIS in O(n log n)?** Maintain sorted `tails`; for each element replace the first tail ≥ it or append; the length of `tails` is the answer.
9. **Is `tails` the actual LIS?** No; to rebuild the sequence store predecessor indices alongside.
10. **How do you reduce LCS space?** Keep two rows (O(min(n,m))); reconstruction then needs Hirschberg's algorithm.
11. **How is partition equal subset sum solved?** Subset sum to total/2 with a boolean DP; odd total means false.
12. **What is interval DP?** DP over ranges `[i, j]`, filled by increasing length, often trying each split point.
13. **How does DP on trees work?** Post-order traversal returning a small tuple per node (e.g. rob/skip) combined from children.
14. **When is bitmask DP viable?** When the state includes a subset of up to about 20 elements; 2^20 ≈ 1 million states.
15. **Word break complexity?** O(n²) substring checks naively; O(n·L) when you cap the split by the longest word length L.
