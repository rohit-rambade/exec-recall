# Backtracking

Backtracking builds candidate solutions one choice at a time and abandons ("backtracks" from) a partial candidate as soon as it cannot lead to a valid answer. This page covers the choose → explore → un-choose template, the recursion tree, subsets, permutations, combinations, combination sum, handling duplicates, N-Queens, a sudoku solver outline, word search, and how pruning tames exponential running times. It builds on Recursion.

## 1. The Template: Choose → Explore → Un-choose

Every backtracking solution walks a **decision tree**. Each node is a partial solution (`path`), each edge is a choice. At each node:

1. **Base case:** if `path` is a complete solution, record a **copy** of it.
2. For each available **choice**:
   - **Choose:** apply it (add to `path`, mark as used).
   - **Explore:** recurse.
   - **Un-choose:** undo it exactly, so the next choice starts from the same state.

```csharp
void Backtrack(State state, List<int> path, List<List<int>> result)
{
    if (IsComplete(path)) { result.Add([.. path]); return; }   // copy!
    foreach (var choice in Choices(state, path))
    {
        if (!IsValid(choice, path)) continue;                   // prune
        path.Add(choice);                                       // choose
        Backtrack(Next(state, choice), path, result);           // explore
        path.RemoveAt(path.Count - 1);                          // un-choose
    }
}
```

**Why one shared `path` and a copy at the end?** Sharing one mutable list avoids allocating a new list at every node; undoing after each recursive call restores it. Forgetting the copy (`result.Add(path)`) stores the same list object many times, and it ends up empty.

**Three questions to design any backtracking solution**

| Question | Subsets | Permutations | N-Queens |
| --- | --- | --- | --- |
| What is `path`? | Chosen elements | Ordered elements | Queen column per row |
| What are the choices at each step? | Any element after the last chosen index | Any unused element | Any safe column in the next row |
| When is it complete? | Every node is an answer | `path.Count == n` | Row == n |

## 2. Recursion Tree for Subsets of [1, 2, 3]

Using the "start index" form: each node is a subset, and its children add one element with a larger index. Every node is recorded, so the 8 nodes are the 8 subsets.

```mermaid
graph TD
    R["[]"] --> A["[1]"]
    R --> B["[2]"]
    R --> C["[3]"]
    A --> AB["[1,2]"]
    A --> AC["[1,3]"]
    AB --> ABC["[1,2,3]"]
    B --> BC["[2,3]"]
```

The equivalent **include/exclude** view is a full binary tree of depth 3: at level i you decide "take nums[i]" or "skip nums[i]", and the 2³ = 8 leaves are the subsets. Both give O(2ⁿ) nodes.

## 3. Subsets

```csharp
namespace Dsa.Backtracking;

public static class Combinatorics
{
    public static List<List<int>> Subsets(int[] nums)
    {
        var result = new List<List<int>>();
        var path = new List<int>();

        void Backtrack(int start)
        {
            result.Add([.. path]);                       // every node is a subset
            for (int i = start; i < nums.Length; i++)
            {
                path.Add(nums[i]);                       // choose
                Backtrack(i + 1);                        // explore (only later elements)
                path.RemoveAt(path.Count - 1);           // un-choose
            }
        }

        Backtrack(0);
        return result;
    }
}
```

**Dry run** on `[1, 2, 3]`:

```text
Call             | path     | Recorded   | Loop
-----------------+----------+------------+------------------------------
Backtrack(0)     | []       | []         | i=0 add 1
 Backtrack(1)    | [1]      | [1]        | i=1 add 2
  Backtrack(2)   | [1,2]    | [1,2]      | i=2 add 3
   Backtrack(3)  | [1,2,3]  | [1,2,3]    | loop empty, return; remove 3
  back           | [1,2]    |            | loop done; remove 2
 back            | [1]      |            | i=2 add 3
  Backtrack(3)   | [1,3]    | [1,3]      | return; remove 3
 back            | [1]      |            | done; remove 1
back             | []       |            | i=1 add 2
 Backtrack(2)    | [2]      | [2]        | i=2 add 3
  Backtrack(3)   | [2,3]    | [2,3]      | return; remove 3, remove 2
back             | []       |            | i=2 add 3
 Backtrack(3)    | [3]      | [3]        | return

Result: [] [1] [1,2] [1,2,3] [1,3] [2] [2,3] [3]
```

**Complexity:** 2ⁿ subsets, each copied in O(n): **O(n · 2ⁿ)** time, O(n) recursion depth (plus output).

## 4. Permutations

Order matters, so every unused element is a choice at every level. A `bool[] used` array tracks what is already in `path`.

```csharp
public static List<List<int>> Permutations(int[] nums)
{
    var result = new List<List<int>>();
    var path = new List<int>(nums.Length);
    var used = new bool[nums.Length];

    void Backtrack()
    {
        if (path.Count == nums.Length) { result.Add([.. path]); return; }
        for (int i = 0; i < nums.Length; i++)
        {
            if (used[i]) continue;
            used[i] = true; path.Add(nums[i]);           // choose
            Backtrack();                                 // explore
            path.RemoveAt(path.Count - 1); used[i] = false;   // un-choose
        }
    }

    Backtrack();
    return result;
}
// [1,2,3] -> [1,2,3] [1,3,2] [2,1,3] [2,3,1] [3,1,2] [3,2,1]
```

**Complexity:** n! leaves, O(n) per copy: **O(n · n!)** time, O(n) extra space.

## 5. Combinations (choose k of 1..n)

Like subsets, but only record when `path.Count == k`. **Pruning:** if fewer numbers remain than slots left to fill, stop the loop early.

```csharp
public static List<List<int>> Combine(int n, int k)
{
    var result = new List<List<int>>();
    var path = new List<int>(k);

    void Backtrack(int start)
    {
        if (path.Count == k) { result.Add([.. path]); return; }
        int need = k - path.Count;
        for (int i = start; i <= n - need + 1; i++)    // prune: leave room for the rest
        {
            path.Add(i);
            Backtrack(i + 1);
            path.RemoveAt(path.Count - 1);
        }
    }

    Backtrack(1);
    return result;
}
// n = 4, k = 2 -> [1,2] [1,3] [1,4] [2,3] [2,4] [3,4]
```

**Complexity:** O(k · C(n, k)) time.

## 6. Combination Sum (with and without reuse)

### 6.1 Reuse allowed

Find all unique combinations of distinct `candidates` that add up to `target`; each number may be used any number of times. Recurse with `i` (not `i + 1`) to allow reuse, and sort first so the loop can `break` once a candidate is too large.

```csharp
public static List<List<int>> CombinationSum(int[] candidates, int target)
{
    Array.Sort(candidates);
    var result = new List<List<int>>();
    var path = new List<int>();

    void Backtrack(int start, int remaining)
    {
        if (remaining == 0) { result.Add([.. path]); return; }
        for (int i = start; i < candidates.Length; i++)
        {
            if (candidates[i] > remaining) break;        // sorted: the rest are bigger too
            path.Add(candidates[i]);
            Backtrack(i, remaining - candidates[i]);     // i, not i + 1: reuse allowed
            path.RemoveAt(path.Count - 1);
        }
    }

    Backtrack(0, target);
    return result;
}
```

```text
candidates [2,3,6,7], target 7
[2] rem 5 -> [2,2] rem 3 -> [2,2,2] rem 1 -> 2 > 1 break
                          -> [2,2,3] rem 0  RECORD
          -> [2,3] rem 2 -> 3 > 2 break
          -> 6 > 5 break
[3] rem 4 -> [3,3] rem 1 -> break ; 6 > 4 break
[6] rem 1 -> break
[7] rem 0  RECORD
Result: [2,2,3] [7]
```

### 6.2 No reuse, input with duplicates

Each candidate may be used once, and the input can contain duplicates, but the output must not repeat a combination. Recurse with `i + 1`, and **sort + skip** equal values at the same depth.

```csharp
public static List<List<int>> CombinationSum2(int[] candidates, int target)
{
    Array.Sort(candidates);
    var result = new List<List<int>>();
    var path = new List<int>();

    void Backtrack(int start, int remaining)
    {
        if (remaining == 0) { result.Add([.. path]); return; }
        for (int i = start; i < candidates.Length; i++)
        {
            if (i > start && candidates[i] == candidates[i - 1]) continue;   // skip duplicate branch
            if (candidates[i] > remaining) break;
            path.Add(candidates[i]);
            Backtrack(i + 1, remaining - candidates[i]);                     // each used once
            path.RemoveAt(path.Count - 1);
        }
    }

    Backtrack(0, target);
    return result;
}
// [10,1,2,7,6,1,5], 8 -> sorted [1,1,2,5,6,7,10] -> [1,1,6] [1,2,5] [1,7] [2,6]
```

**Claims flavour:** "which claims from IDs 1001–1007 (amounts 45000, 120000, 30000, 85000, 250000, 60000, 15000) exactly use a 150000 settlement budget?" is `CombinationSum2` on the amounts. It returns two combinations: `[15000, 30000, 45000, 60000]` (claims 1007, 1003, 1001, 1006) and `[30000, 120000]` (claims 1003, 1002). No combination containing 85000 works, and 250000 is pruned immediately by the sorted `break`.

## 7. Handling Duplicates: Sort + Skip

When the input has duplicate values, the same output can be generated from different positions. The fix is always the same:

1. **Sort** so equal values are adjacent.
2. At the **same depth** (same loop), skip a value equal to the previous one: `if (i > start && nums[i] == nums[i - 1]) continue;`

It is `i > start`, not `i > 0`: picking the second `2` **after** the first one at a deeper level is fine (that gives `[2, 2]`); picking it **instead of** the first one at the same level is the duplicate.

```csharp
public static List<List<int>> SubsetsWithDup(int[] nums)
{
    Array.Sort(nums);
    var result = new List<List<int>>();
    var path = new List<int>();
    void Backtrack(int start)
    {
        result.Add([.. path]);
        for (int i = start; i < nums.Length; i++)
        {
            if (i > start && nums[i] == nums[i - 1]) continue;
            path.Add(nums[i]);
            Backtrack(i + 1);
            path.RemoveAt(path.Count - 1);
        }
    }
    Backtrack(0);
    return result;
}
// [1,2,2] -> [] [1] [1,2] [1,2,2] [2] [2,2]
```

**Permutations with duplicates:** sort, then skip `nums[i]` if `nums[i] == nums[i - 1] && !used[i - 1]` (only use the copies of a value left to right).

## 8. N-Queens with Pruning

Place n queens on an n × n board so no two share a row, column or diagonal. Put one queen per row; the choices are columns. **Pruning** with three sets makes the safety check O(1):

- `cols[c]` - column taken
- `diag[r - c + n - 1]` - "\" diagonal taken (r - c is constant along it)
- `anti[r + c]` - "/" diagonal taken (r + c is constant along it)

```csharp
public static int TotalNQueens(int n)
{
    var cols = new bool[n];
    var diag = new bool[2 * n - 1];
    var anti = new bool[2 * n - 1];
    int count = 0;

    void Place(int r)
    {
        if (r == n) { count++; return; }
        for (int c = 0; c < n; c++)
        {
            if (cols[c] || diag[r - c + n - 1] || anti[r + c]) continue;   // prune
            cols[c] = diag[r - c + n - 1] = anti[r + c] = true;           // choose
            Place(r + 1);                                                 // explore
            cols[c] = diag[r - c + n - 1] = anti[r + c] = false;          // un-choose
        }
    }

    Place(0);
    return count;
}
// n = 4 -> 2, n = 8 -> 92, n = 1 -> 1, n = 2 or 3 -> 0
```

```text
n = 4, first solution found
Row 0: try c0 -> row 1: c0 col, c1 diag -> c2 ok -> row 2: nothing safe -> back
       row 1: c3 ok -> row 2: c1 ok -> row 3: nothing safe -> back ... -> dead end for c0
Row 0: c1 -> row 1: c3 -> row 2: c0 -> row 3: c2   SOLUTION  . Q . . / . . . Q / Q . . . / . . Q .
```

**Complexity:** O(n!) upper bound (row r has at most n - r choices); pruning makes it far smaller in practice. A bitmask version (Bit Manipulation) is the fastest common variant.

## 9. Sudoku Solver (outline)

1. Precompute `rows[9, 10]`, `cols[9, 10]`, `boxes[9, 10]` flags for digits already used; box index = `(r / 3) * 3 + c / 3`.
2. Collect empty cells.
3. Backtrack over empty cells in order: for digit 1..9, if not used in that row, column or box, place it (set three flags), recurse to the next empty cell; if recursion returns true, propagate true; otherwise clear the flags and the cell.
4. If no digit fits, return false so the caller tries its next digit.

```csharp
public static bool SolveSudoku(char[][] board)
{
    var row = new bool[9, 10]; var col = new bool[9, 10]; var box = new bool[9, 10];
    var empty = new List<(int r, int c)>();
    for (int r = 0; r < 9; r++)
        for (int c = 0; c < 9; c++)
            if (board[r][c] == '.') empty.Add((r, c));
            else { int d = board[r][c] - '0'; row[r, d] = col[c, d] = box[r / 3 * 3 + c / 3, d] = true; }

    bool Solve(int k)
    {
        if (k == empty.Count) return true;
        var (r, c) = empty[k];
        int b = r / 3 * 3 + c / 3;
        for (int d = 1; d <= 9; d++)
        {
            if (row[r, d] || col[c, d] || box[b, d]) continue;
            row[r, d] = col[c, d] = box[b, d] = true; board[r][c] = (char)('0' + d);
            if (Solve(k + 1)) return true;
            row[r, d] = col[c, d] = box[b, d] = false; board[r][c] = '.';
        }
        return false;
    }

    return Solve(0);
}
```

**Better pruning:** pick the empty cell with the **fewest** legal digits next (minimum remaining values); this solves hard puzzles dramatically faster. Worst case is O(9^m) for m empty cells.

## 10. Word Search on a Grid

Does a word exist in a letter grid as a path of horizontally/vertically adjacent cells, each used at most once?

**Approach:** start DFS from every cell matching the first letter. Mark the cell as used by temporarily overwriting it (choose), explore 4 neighbours for the next letter, then restore it (un-choose).

```csharp
public static bool Exist(char[][] board, string word)
{
    int rows = board.Length, cols = board[0].Length;

    bool Dfs(int r, int c, int k)
    {
        if (k == word.Length) return true;
        if (r < 0 || r >= rows || c < 0 || c >= cols || board[r][c] != word[k]) return false;
        char saved = board[r][c];
        board[r][c] = '#';                                     // choose: mark used
        bool found = Dfs(r + 1, c, k + 1) || Dfs(r - 1, c, k + 1)
                  || Dfs(r, c + 1, k + 1) || Dfs(r, c - 1, k + 1);
        board[r][c] = saved;                                   // un-choose: restore
        return found;
    }

    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            if (Dfs(r, c, 0)) return true;
    return false;
}
```

```text
A B C E
S F C S       "ABCCED" -> true   (A B C along row 0, down to C, down to E, left to D)
A D E E       "SEE"    -> true
              "ABCB"   -> false  (B would be reused)
```

**Complexity:** O(R · C · 3^L) for word length L (after the first step, each cell has at most 3 unvisited directions); O(L) recursion depth. Pruning ideas: check that the board has enough of each letter first; if the last letter is rarer than the first, search the reversed word.

## 11. Complexity and Pruning Strategies

| Problem | Number of results / leaves | Time |
| --- | --- | --- |
| Subsets | 2ⁿ | O(n · 2ⁿ) |
| Permutations | n! | O(n · n!) |
| Combinations C(n, k) | C(n, k) | O(k · C(n, k)) |
| Combination sum | Depends on target / min candidate | Exponential: O(n^(T/m)) bound |
| N-Queens | ≤ n! | O(n!) |
| Sudoku | | O(9^m) for m empty cells |
| Word search | | O(R · C · 3^L) |
| Generate parentheses | Catalan(n) ≈ 4ⁿ / (n^1.5) | O(4ⁿ / √n) |

Backtracking is exponential by nature; when the output itself is exponential (all subsets, all permutations), you cannot do better. What you can do is **cut branches early**:

| Strategy | Example |
| --- | --- |
| Validity check before recursing | N-Queens column/diagonal sets |
| Sort + break when a bound is exceeded | Combination sum: `if (c > remaining) break;` |
| Count-based bounds | Combinations: stop when too few numbers remain |
| Sort + skip duplicates | Subsets II, combination sum II |
| Most-constrained choice first | Sudoku: fewest candidates cell |
| Memoise repeated sub-states | Turns some backtracking into DP (Dynamic Programming I: Foundations) |
| Feasibility pre-check | Word search letter counts; partition-to-k-subsets total divisible by k |
| Early exit | Return as soon as one solution is found when only existence is asked |

**When to choose backtracking:** "find all", "generate all", "list every", "can you place", constraint satisfaction, small n (≤ 20 for subsets, ≤ 10 for permutations). If the question asks only for a **count** or **best value** and subproblems repeat, consider DP instead.

## 12. Practice Problems

### 1. Subsets (Medium)

Return all subsets of an array of distinct integers. Section 3 shows the backtracking version; here is the **bitmask** alternative (each of the 2ⁿ masks says which elements are in).

```csharp
public static List<List<int>> SubsetsBitmask(int[] nums)
{
    int n = nums.Length;
    var result = new List<List<int>>(1 << n);
    for (int mask = 0; mask < (1 << n); mask++)
    {
        var subset = new List<int>();
        for (int i = 0; i < n; i++)
            if ((mask & (1 << i)) != 0) subset.Add(nums[i]);
        result.Add(subset);
    }
    return result;
}
// [1,2,3] -> [] [1] [2] [1,2] [3] [1,3] [2,3] [1,2,3]
```

**Complexity:** O(n · 2ⁿ) time, O(n) extra. Only works for n ≤ 30 with `int` masks.

### 2. Permutations (Medium)

Return all permutations of distinct integers. Section 4 uses a `used` array; the **swap** version builds permutations in place: position `k` swaps in each element from `k..n-1`, recurses, and swaps back.

```csharp
public static List<List<int>> PermuteBySwap(int[] nums)
{
    var result = new List<List<int>>();
    void Backtrack(int k)
    {
        if (k == nums.Length) { result.Add([.. nums]); return; }
        for (int i = k; i < nums.Length; i++)
        {
            (nums[k], nums[i]) = (nums[i], nums[k]);   // choose
            Backtrack(k + 1);                          // explore
            (nums[k], nums[i]) = (nums[i], nums[k]);   // un-choose
        }
    }
    Backtrack(0);
    return result;
}
// [1,2,3] -> [1,2,3] [1,3,2] [2,1,3] [2,3,1] [3,2,1] [3,1,2]
```

**Complexity:** O(n · n!) time, O(n) recursion depth.

### 3. Combination sum (Medium)

Distinct candidates, unlimited reuse, list combinations summing to the target. Solution and dry run in section 6.1: `[2,3,6,7], 7 -> [2,2,3] [7]`; `[2,3,5], 8 -> [2,2,2,2] [2,3,3] [3,5]`.

```csharp
var sums = Combinatorics.CombinationSum([2, 3, 5], 8);   // [[2,2,2,2],[2,3,3],[3,5]]
```

**Complexity:** exponential; bounded by O(n^(T/m)) where T is the target and m the smallest candidate, times O(T/m) per copy.

### 4. Generate parentheses (Medium)

Generate all well-formed strings of `n` pairs of parentheses.

**Approach:** build the string character by character. Add `(` while `open < n`; add `)` only while `close < open`. These two rules prune every invalid prefix, so every leaf is valid.

```csharp
public static List<string> GenerateParenthesis(int n)
{
    var result = new List<string>();
    var sb = new System.Text.StringBuilder(2 * n);
    void Backtrack(int open, int close)
    {
        if (sb.Length == 2 * n) { result.Add(sb.ToString()); return; }
        if (open < n)
        {
            sb.Append('('); Backtrack(open + 1, close); sb.Length--;
        }
        if (close < open)
        {
            sb.Append(')'); Backtrack(open, close + 1); sb.Length--;
        }
    }
    Backtrack(0, 0);
    return result;
}
// n = 3 -> ((())) (()()) (())() ()(()) ()()()
```

**Complexity:** O(4ⁿ / √n) results (Catalan number), each of length 2n.

### 5. N-Queens (Hard)

Return every board for n queens, each as a list of strings with `Q` and `.`.

```csharp
public static List<List<string>> SolveNQueens(int n)
{
    var result = new List<List<string>>();
    var queenCol = new int[n];
    var cols = new bool[n]; var diag = new bool[2 * n - 1]; var anti = new bool[2 * n - 1];

    void Place(int r)
    {
        if (r == n)
        {
            var board = new List<string>(n);
            foreach (int c in queenCol)
                board.Add(new string('.', c) + 'Q' + new string('.', n - c - 1));
            result.Add(board);
            return;
        }
        for (int c = 0; c < n; c++)
        {
            if (cols[c] || diag[r - c + n - 1] || anti[r + c]) continue;
            queenCol[r] = c;
            cols[c] = diag[r - c + n - 1] = anti[r + c] = true;
            Place(r + 1);
            cols[c] = diag[r - c + n - 1] = anti[r + c] = false;
        }
    }

    Place(0);
    return result;
}
// n = 4 -> [".Q..","...Q","Q...","..Q."], ["..Q.","Q...","...Q",".Q.."]
```

`queenCol[r]` does not need resetting on un-choose: it is overwritten before it is read again.

**Complexity:** O(n!) time (much less with pruning), O(n) space besides output.

### 6. Letter combinations of a phone number (Medium)

Digits 2–9 map to letters as on a phone keypad. Return all letter strings the digits could represent.

```csharp
public static List<string> LetterCombinations(string digits)
{
    if (digits.Length == 0) return [];
    string[] map = ["", "", "abc", "def", "ghi", "jkl", "mno", "pqrs", "tuv", "wxyz"];
    var result = new List<string>();
    var buffer = new char[digits.Length];
    void Backtrack(int k)
    {
        if (k == digits.Length) { result.Add(new string(buffer)); return; }
        foreach (char ch in map[digits[k] - '0'])
        {
            buffer[k] = ch;           // overwriting acts as choose + un-choose
            Backtrack(k + 1);
        }
    }
    Backtrack(0);
    return result;
}
// "23" -> ad ae af bd be bf cd ce cf
// ""   -> []
```

**Complexity:** O(4ⁿ · n) time for n digits, O(n) extra space.

### 7. Palindrome partitioning (Medium)

Split a string into pieces so every piece is a palindrome; return all such partitions.

**Approach:** at position `start`, try every end `i`; if `s[start..i]` is a palindrome, choose it and recurse from `i + 1`. Precomputing a palindrome table (`isPal[i, j]`) removes the repeated checks.

```csharp
public static List<List<string>> Partition(string s)
{
    int n = s.Length;
    var isPal = new bool[n, n];
    for (int i = n - 1; i >= 0; i--)
        for (int j = i; j < n; j++)
            isPal[i, j] = s[i] == s[j] && (j - i < 2 || isPal[i + 1, j - 1]);

    var result = new List<List<string>>();
    var path = new List<string>();
    void Backtrack(int start)
    {
        if (start == n) { result.Add([.. path]); return; }
        for (int end = start; end < n; end++)
        {
            if (!isPal[start, end]) continue;                 // prune
            path.Add(s[start..(end + 1)]);
            Backtrack(end + 1);
            path.RemoveAt(path.Count - 1);
        }
    }
    Backtrack(0);
    return result;
}
// "aab" -> ["a","a","b"], ["aa","b"]
// "a"   -> ["a"]
```

**Complexity:** O(n · 2ⁿ) time in the worst case (`"aaaa..."`, every split valid), O(n²) for the table.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Backtracking = DFS over a decision tree with undo: choose, explore, un-choose.
- Record a **copy** of the path (`[.. path]`), never the shared list itself.
- Undo must exactly reverse the choose step (remove from path, clear used flags, restore grid cells).
- Subsets: recurse with `i + 1`, record every node. Combinations: record at size k. Permutations: `used[]` array, loop from 0.
- Reuse allowed: recurse with `i`; no reuse: `i + 1`.
- Duplicates: sort, then `if (i > start && a[i] == a[i - 1]) continue;`.
- Prune as early as possible: validity sets, sorted break, count bounds, most-constrained-first.
- Complexity is exponential; state it in terms of output size (2ⁿ, n!, C(n, k)).
- Recursion depth is the path length, usually small, so stack overflow is rarely a concern.
- Ask "only count or best value?" If yes and subproblems repeat, DP is likely better.

**Cheat sheet**

```csharp
// Subsets / combinations (start index)
void Sub(int start)
{
    result.Add([.. path]);                         // or: if (path.Count == k) { add; return; }
    for (int i = start; i < a.Length; i++)
    {
        if (i > start && a[i] == a[i - 1]) continue;   // only if duplicates (array sorted)
        path.Add(a[i]); Sub(i + 1); path.RemoveAt(path.Count - 1);
    }
}

// Permutations (used array)
void Perm()
{
    if (path.Count == a.Length) { result.Add([.. path]); return; }
    for (int i = 0; i < a.Length; i++)
    {
        if (used[i]) continue;
        used[i] = true; path.Add(a[i]); Perm(); path.RemoveAt(path.Count - 1); used[i] = false;
    }
}

// Target sum with reuse (sorted)
void Sum(int start, int rem)
{
    if (rem == 0) { result.Add([.. path]); return; }
    for (int i = start; i < a.Length && a[i] <= rem; i++)
    { path.Add(a[i]); Sum(i, rem - a[i]); path.RemoveAt(path.Count - 1); }
}

// Grid DFS with mark/restore
bool Dfs(int r, int c, int k)
{
    if (k == word.Length) return true;
    if (r < 0 || r >= R || c < 0 || c >= C || grid[r][c] != word[k]) return false;
    char t = grid[r][c]; grid[r][c] = '#';
    bool ok = Dfs(r + 1, c, k + 1) || Dfs(r - 1, c, k + 1) || Dfs(r, c + 1, k + 1) || Dfs(r, c - 1, k + 1);
    grid[r][c] = t; return ok;
}
```

**Checklist**

- [ ] Write the choose → explore → un-choose template from memory
- [ ] Draw the recursion tree for subsets of [1, 2, 3]
- [ ] Write subsets, permutations and combinations and state their complexity
- [ ] Explain `i` vs `i + 1` in combination sum
- [ ] Explain why the duplicate skip is `i > start`, not `i > 0`
- [ ] Solve N-Queens with O(1) diagonal checks
- [ ] Solve word search with mark-and-restore
- [ ] List four pruning strategies
- [ ] Decide between backtracking and DP for a given problem

**Interview questions (short answers)**

1. **What is backtracking?** A DFS over the space of partial solutions that undoes each choice after exploring it and abandons branches that cannot succeed.
2. **Backtracking vs plain recursion?** Backtracking is recursion plus explicit undo of shared state and pruning of invalid branches.
3. **Backtracking vs DP?** Backtracking enumerates solutions; DP reuses overlapping subproblem results to count or optimise without enumerating.
4. **Why add a copy of the path to the result?** The path list is shared and mutated; storing the reference would leave every result pointing to the same (finally empty) list.
5. **How many subsets and permutations does an n-element set have?** 2ⁿ subsets and n! permutations.
6. **How do you avoid duplicate results when the input has duplicates?** Sort, then skip an element equal to the previous one at the same recursion depth.
7. **How do you allow reusing an element in combination sum?** Recurse with the same index `i` instead of `i + 1`.
8. **How do you check diagonals in O(1) for N-Queens?** Track `r - c` and `r + c` in boolean arrays; each value identifies one diagonal.
9. **What is pruning?** Skipping a branch as soon as you can prove it cannot produce a valid or better solution.
10. **Time complexity of word search?** O(R · C · 3^L): each start cell, then up to 3 directions per letter.
11. **How do you mark a cell visited in grid backtracking without extra memory?** Overwrite it with a sentinel like `'#'` and restore it after exploring.
12. **What is the complexity of generating parentheses?** Proportional to the Catalan number, O(4ⁿ / √n).
13. **How would you speed up a sudoku solver?** Use row/column/box flag arrays for O(1) checks and always fill the cell with the fewest legal digits first.
