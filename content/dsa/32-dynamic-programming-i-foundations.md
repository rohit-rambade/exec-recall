# Dynamic Programming I: Foundations

What dynamic programming is, how to turn a slow recursion into a fast one with memoisation or tabulation, a repeatable five-step recipe, and the core 1D DP problems (climbing stairs, min cost stairs, house robber, decode ways) with dry runs.

## 1. What Dynamic Programming Is

**Dynamic programming (DP)** is "recursion plus a cache". You solve a problem by combining answers to smaller versions of the same problem, and you store each smaller answer so it is computed only once.

A problem is a DP candidate when it has **both** properties:

| Property | Meaning | Example |
| --- | --- | --- |
| **Overlapping subproblems** | The same smaller problem is solved again and again by a naive recursion | `fib(3)` is computed many times inside `fib(6)` |
| **Optimal substructure** | The best answer for the whole is built from best answers of the parts | Shortest way to step `n` uses the shortest way to step `n-1` or `n-2` |

If subproblems do **not** overlap (merge sort halves are independent), it is plain divide and conquer, not DP (see Divide & Conquer). If the greedy choice is always safe, you may not need DP at all (see Greedy Algorithms).

**The core idea in one line:** define `dp[state]` = the answer to a subproblem, write how `dp[state]` depends on smaller states, and fill those states in an order where dependencies are already known.

## 2. Fibonacci Four Ways

`fib(0) = 0`, `fib(1) = 1`, `fib(n) = fib(n-1) + fib(n-2)`. It is the "hello world" of DP because the naive recursion is visibly wasteful.

### 2.1 Naive recursion: O(2^n)

```csharp
static long FibNaive(int n) => n < 2 ? n : FibNaive(n - 1) + FibNaive(n - 2);
```

The recursion tree for `fib(4)` already repeats work: `fib(2)` is computed twice, `fib(1)` three times.

```mermaid
graph TD
    A[fib 4] --> B[fib 3]
    A --> C[fib 2]
    B --> D[fib 2]
    B --> E[fib 1]
    D --> F[fib 1]
    D --> G[fib 0]
    C --> H[fib 1]
    C --> I[fib 0]
```

The number of calls grows roughly like `1.618^n` (the golden ratio). `FibNaive(45)` makes over two billion calls; it takes seconds. `FibNaive(80)` would not finish in your lifetime.

### 2.2 Memoisation (top-down): O(n)

Keep the recursion, but remember every answer the first time it is computed.

```csharp
// Dictionary version: works for sparse or non-integer states
static long FibMemo(int n, Dictionary<int, long> memo)
{
    if (n < 2) return n;
    if (memo.TryGetValue(n, out long cached)) return cached;
    long result = FibMemo(n - 1, memo) + FibMemo(n - 2, memo);
    memo[n] = result;
    return result;
}

// Array version: faster for dense integer states 0..n
static long FibMemoArray(int n)
{
    var memo = new long[n + 1];
    Array.Fill(memo, -1);
    return Go(n);

    long Go(int k)                       // local function captures memo
    {
        if (k < 2) return k;
        if (memo[k] != -1) return memo[k];
        return memo[k] = Go(k - 1) + Go(k - 2);
    }
}
```

Each `fib(k)` is now computed once; the tree collapses into a chain. Time O(n), space O(n) for the memo plus O(n) recursion depth.

### 2.3 Tabulation (bottom-up): O(n)

Fill a table from the smallest state upward. No recursion, no stack overflow risk.

```csharp
static long FibTab(int n)
{
    if (n < 2) return n;
    var dp = new long[n + 1];
    dp[0] = 0;
    dp[1] = 1;
    for (int i = 2; i <= n; i++)
        dp[i] = dp[i - 1] + dp[i - 2];
    return dp[n];
}
```

```text
i     : 0  1  2  3  4  5  6  7   8
dp[i] : 0  1  1  2  3  5  8  13  21
```

### 2.4 Space-optimised: O(n) time, O(1) space

`dp[i]` only reads the previous two cells, so keep two variables.

```csharp
static long FibTwoVars(int n)
{
    if (n < 2) return n;
    long prev2 = 0, prev1 = 1;          // fib(i-2), fib(i-1)
    for (int i = 2; i <= n; i++)
        (prev2, prev1) = (prev1, prev1 + prev2);   // tuple swap
    return prev1;
}
```

| Version | Time | Space | Notes |
| --- | --- | --- | --- |
| Naive recursion | O(φ^n) ≈ O(1.618^n) | O(n) stack | Unusable past ~n=40 |
| Memoisation | O(n) | O(n) memo + O(n) stack | Easiest to derive from recursion |
| Tabulation | O(n) | O(n) | No recursion |
| Two variables | O(n) | O(1) | Best for interviews once you see it |

Note: `long` overflows after `fib(92)`. Use `System.Numerics.BigInteger` for larger `n`, or return the answer modulo `1_000_000_007` as many problems ask.

## 3. The DP Recipe

Use these five steps for every DP problem. Write them down before coding.

1. **Define the state.** What does `dp[i]` (or `dp[i][j]`) mean, in words? "`dp[i]` = number of ways to reach step `i`." A vague state is the main source of bugs.
2. **Write the recurrence.** How does `dp[i]` depend on smaller states? Think about the **last decision**: "the last move was 1 step or 2 steps".
3. **Set the base cases.** The smallest states you can answer directly: `dp[0]`, `dp[1]`, empty string, zero capacity.
4. **Choose the order.** Fill states so every dependency is already computed: left to right for `dp[i-1]`, row by row for grids, by increasing length for intervals.
5. **Locate the answer.** Usually `dp[n]`, sometimes `max(dp)` over all states, sometimes `dp[n][m]`.

Then optimise: if `dp[i]` only reads a fixed window of previous states, replace the array with variables.

```mermaid
graph LR
    A[State] --> B[Recurrence]
    B --> C[Base cases]
    C --> D[Fill order]
    D --> E[Answer]
    E --> F[Space optimise]
```

## 4. Climbing Stairs

**Problem:** You climb a staircase of `n` steps, taking 1 or 2 steps at a time. How many distinct ways reach the top?

**Recipe**

- State: `dp[i]` = number of ways to stand on step `i`.
- Recurrence: the last move was either 1 step (from `i-1`) or 2 steps (from `i-2`), so `dp[i] = dp[i-1] + dp[i-2]`.
- Base: `dp[0] = 1` (one way to be at the ground: do nothing), `dp[1] = 1`.
- Order: `i` from 2 to `n`. Answer: `dp[n]`.

**Dry run, n = 5**

```text
i     : 0  1  2  3  4  5
dp[i] : 1  1  2  3  5  8
                        ^ answer 8
dp[3] = dp[2] + dp[1] = 2 + 1 = 3   ({1,1,1}, {1,2}, {2,1})
```

```csharp
public static int ClimbStairs(int n)
{
    ArgumentOutOfRangeException.ThrowIfNegative(n);
    int prev2 = 1, prev1 = 1;          // dp[0], dp[1]
    for (int i = 2; i <= n; i++)
        (prev2, prev1) = (prev1, prev1 + prev2);
    return prev1;
}
```

Time O(n), space O(1). It is Fibonacci shifted by one: `ClimbStairs(n) = fib(n+1)`.

**Variation:** steps allowed from a set `{1, 3, 5}`: `dp[i] = sum of dp[i - s]` for each allowed `s ≤ i`. That is the "count ways" shape that leads to coin change (see Dynamic Programming II: Classic Problems).

## 5. Min Cost Climbing Stairs

**Problem:** `cost[i]` is what you pay when you step **off** stair `i`. You may start at stair 0 or 1 and move 1 or 2 stairs. Reach the top (index `n`, just past the last stair) as cheaply as possible.

- State: `dp[i]` = minimum cost to arrive at position `i`.
- Recurrence: `dp[i] = min(dp[i-1] + cost[i-1], dp[i-2] + cost[i-2])`.
- Base: `dp[0] = dp[1] = 0` (starting is free).
- Answer: `dp[n]`.

**Dry run, cost = [10, 15, 20]**

```text
i     cost[i]  dp[i]
0     10       0
1     15       0
2     20       min(dp1+15, dp0+10) = min(15, 10) = 10
3     (top)    min(dp2+20, dp1+15) = min(30, 15) = 15   <- answer
```

Start on stair 1, pay 15, jump 2 to the top.

```csharp
public static int MinCostClimbingStairs(int[] cost)
{
    int prev2 = 0, prev1 = 0;                          // dp[i-2], dp[i-1]
    for (int i = 2; i <= cost.Length; i++)
    {
        int cur = Math.Min(prev1 + cost[i - 1], prev2 + cost[i - 2]);
        (prev2, prev1) = (prev1, cur);
    }
    return prev1;
}
```

Time O(n), space O(1). For `[1,100,1,1,1,100,1,1,100,1]` the answer is 6 (step only on the 1s).

## 6. House Robber

**Problem:** Houses in a row hold amounts `nums[i]`. You cannot rob two adjacent houses. Maximise the total. Claims flavour: pick non-adjacent claims for an audit sample to maximise covered amount.

- State: `dp[i]` = best total using houses `0..i`.
- Recurrence (last decision: rob house `i` or not): `dp[i] = max(dp[i-1], dp[i-2] + nums[i])`.
- Base: `dp[0] = nums[0]`, `dp[1] = max(nums[0], nums[1])`.
- Answer: `dp[n-1]`.

**Dry run, nums = [2, 7, 9, 3, 1]**

```text
i  nums  skip i (dp[i-1])  rob i (dp[i-2]+nums[i])  dp[i]
0  2     -                 2                        2
1  7     2                 7                        7
2  9     7                 2+9 = 11                 11
3  3     11                7+3 = 10                 11
4  1     11                11+1 = 12                12   <- rob 2, 9, 1
```

```csharp
public static int Rob(int[] nums)
{
    int prev2 = 0, prev1 = 0;          // best up to i-2, best up to i-1
    foreach (int x in nums)
    {
        int cur = Math.Max(prev1, prev2 + x);
        (prev2, prev1) = (prev1, cur);
    }
    return prev1;
}
```

Starting both variables at 0 removes the special cases for `n = 0` and `n = 1`. Time O(n), space O(1).

**Reconstruct which houses** (useful in follow-ups): keep the full `dp` array, then walk backwards: if `dp[i] == dp[i-1]` house `i` was skipped, else it was robbed and jump to `i-2`.

## 7. Decode Ways

**Problem:** Letters map to numbers `A=1 ... Z=26`. Given a digit string, count how many ways it can be decoded. `"226"` → `"BZ"`, `"VF"`, `"BBF"` = 3.

- State: `dp[i]` = number of ways to decode the first `i` characters.
- Recurrence: look at the last one or two digits.
  - If `s[i-1]` is `'1'..'9'`, it can be a single letter: add `dp[i-1]`.
  - If `s[i-2..i-1]` is `"10".."26"`, it can be a two-digit letter: add `dp[i-2]`.
- Base: `dp[0] = 1` (empty prefix has one decoding), `dp[1] = s[0] == '0' ? 0 : 1`.
- Answer: `dp[n]`.

**Dry run, s = "226"**

```text
i  prefix  one digit         two digits        dp[i]
0  ""      -                 -                 1
1  "2"     '2' ok -> dp0=1   -                 1
2  "22"    '2' ok -> dp1=1   "22" ok -> dp0=1  2
3  "226"   '6' ok -> dp2=2   "26" ok -> dp1=1  3   <- answer
```

**Zeros are the trap:** `"06"` → 0 (no letter is `0` and `"06"` is not 6). `"10"` → 1. `"100"` → 0.

```csharp
public static int NumDecodings(string s)
{
    if (s.Length == 0 || s[0] == '0') return 0;
    int prev2 = 1, prev1 = 1;                         // dp[i-2], dp[i-1]
    for (int i = 2; i <= s.Length; i++)
    {
        int cur = 0;
        if (s[i - 1] != '0') cur += prev1;            // single digit
        int two = (s[i - 2] - '0') * 10 + (s[i - 1] - '0');
        if (two is >= 10 and <= 26) cur += prev2;     // pattern matching range
        (prev2, prev1) = (prev1, cur);
    }
    return prev1;
}
```

Time O(n), space O(1).

## 8. Memoisation vs Tabulation

| Aspect | Memoisation (top-down) | Tabulation (bottom-up) |
| --- | --- | --- |
| How you write it | Recursive function + cache | Loops filling a table |
| Derivation | Direct from the brute-force recursion | Needs an explicit fill order |
| States computed | Only those actually reached | All states in the table |
| Stack overflow risk | Yes, depth can be O(n) (1 MB default stack in .NET) | No |
| Constant factor | Slower (calls, dictionary lookups) | Faster (array access, cache friendly) |
| Space optimisation | Hard | Easy (rolling rows / variables) |
| Best when | State space is sparse or order is awkward (e.g. trees, bitmasks) | State space is dense and order is obvious |

**Practical workflow in interviews:** write the brute-force recursion, add a memo (now correct and polynomial), then if asked convert to tabulation and shrink space.

**Memo key choices in C#:**

```csharp
var memo1 = new int[n + 1];                       // dense 1D int state
var memo2 = new int[n + 1, m + 1];                // dense 2D, rectangular array
var memo3 = new Dictionary<(int i, int j), long>(); // sparse; tuple keys hash well
var memo4 = new Dictionary<string, bool>();        // string states (word break)
```

Use a sentinel (`-1`, `int.MinValue`) or a `bool[] seen` array when 0 is a valid answer.

## 9. Recognising a DP Problem

| Clue in the problem | Typical state | Example |
| --- | --- | --- |
| "Count the number of ways" | `dp[i]` = ways to reach / form `i` | Climbing stairs, decode ways, coin change II |
| "Minimum / maximum cost, sum, length" | `dp[i]` = best value for prefix or position `i` | House robber, min cost stairs, LIS |
| "Can you reach / is it possible" | `dp[i]` = bool | Word break, partition subset sum, jump game |
| Two strings compared | `dp[i][j]` on prefixes | LCS, edit distance |
| Grid moves right/down | `dp[r][c]` | Unique paths, min path sum |
| Choose items under a capacity | `dp[i][w]` | Knapsack |
| Choices that affect the next choice | Add a dimension for "state" (holding stock, last colour) | Stock with cooldown, paint house |

**Red flags that it is NOT plain DP:** "list all combinations" (backtracking, output is exponential), "shortest path in a graph with cycles" (BFS/Dijkstra), "greedy choice provably safe" (intervals, activity selection).

**Debugging tips**

- Print the `dp` table for a tiny input and compare with a hand dry run.
- Check off-by-one: does `dp[i]` mean "first `i` items" (size `n+1`) or "item `i`" (size `n`)?
- Check the fill order: does every cell read only cells already filled?
- Check the base case represents an empty input correctly (`dp[0] = 1` for counting, `0` for sums, `true` for reachability).

## 10. Practice Problems

### 1. Climbing Stairs (Easy)

**Problem:** Count the distinct ways to climb `n` steps moving 1 or 2 at a time (similar to LeetCode-style "climbing stairs"). `n = 3` → 3, `n = 5` → 8.

**Approach:** `ways(n) = ways(n-1) + ways(n-2)` with two rolling variables.

```csharp
public static int ClimbStairs(int n)
{
    int a = 1, b = 1;                  // ways(0), ways(1)
    for (int i = 2; i <= n; i++) (a, b) = (b, a + b);
    return b;
}
```

Time O(n), space O(1).

### 2. House Robber (Medium)

**Problem:** Maximise the sum of chosen values from an array when no two chosen values are neighbours. `[1, 2, 3, 1]` → 4 (1 + 3); `[2, 7, 9, 3, 1]` → 12.

**Approach:** `best(i) = max(best(i-1), best(i-2) + nums[i])`.

```csharp
public static int Rob(int[] nums)
{
    int skip = 0, take = 0;            // best up to i-2, best up to i-1
    foreach (int x in nums) (skip, take) = (take, Math.Max(take, skip + x));
    return take;
}
```

Time O(n), space O(1).

### 3. House Robber II: Circular Street (Medium)

**Problem:** Same as house robber, but the houses form a circle, so the first and last are neighbours. `[2, 3, 2]` → 3; `[1, 2, 3, 1]` → 4.

**Approach:** The first and last houses cannot both be robbed, so solve two linear problems: houses `0..n-2` and houses `1..n-1`, and take the max. Handle `n = 1` separately.

```csharp
public static int RobCircular(int[] nums)
{
    if (nums.Length == 1) return nums[0];
    return Math.Max(RobRange(nums, 0, nums.Length - 2),
                    RobRange(nums, 1, nums.Length - 1));
}

static int RobRange(int[] nums, int lo, int hi)
{
    int skip = 0, take = 0;
    for (int i = lo; i <= hi; i++) (skip, take) = (take, Math.Max(take, skip + nums[i]));
    return take;
}
```

Dry run `[2, 3, 2]`: range `[2, 3]` → 3, range `[3, 2]` → 3, answer 3. Time O(n), space O(1).

### 4. Min Cost Climbing Stairs (Easy)

**Problem:** Each stair has a cost paid when you leave it; start at stair 0 or 1; move 1 or 2 stairs; reach just past the last stair at minimum cost. `[10, 15, 20]` → 15.

**Approach:** `dp[i] = min(dp[i-1] + cost[i-1], dp[i-2] + cost[i-2])`, `dp[0] = dp[1] = 0`.

```csharp
public static int MinCost(int[] cost)
{
    int a = 0, b = 0;                  // dp[i-2], dp[i-1]
    for (int i = 2; i <= cost.Length; i++)
        (a, b) = (b, Math.Min(b + cost[i - 1], a + cost[i - 2]));
    return b;
}
```

Time O(n), space O(1).

### 5. Decode Ways (Medium)

**Problem:** Count the decodings of a digit string where `1..26` map to `A..Z`. `"12"` → 2 (`AB`, `L`), `"226"` → 3, `"06"` → 0.

**Approach:** Add `dp[i-1]` when the last digit is non-zero; add `dp[i-2]` when the last two digits form 10..26.

```csharp
public static int NumDecodings(string s)
{
    if (s is "" || s[0] == '0') return 0;
    int a = 1, b = 1;                                   // dp[i-2], dp[i-1]
    for (int i = 2; i <= s.Length; i++)
    {
        int cur = s[i - 1] != '0' ? b : 0;
        if (s[i - 2] == '1' || (s[i - 2] == '2' && s[i - 1] <= '6')) cur += a;
        (a, b) = (b, cur);
    }
    return b;
}
```

Dry run `"12"`: i=2, last digit `'2'` → cur = 1; `"12"` valid → cur = 2. Time O(n), space O(1).

### 6. Maximum Product Subarray (Medium)

**Problem:** Find the largest product of any contiguous non-empty subarray. `[2, 3, -2, 4]` → 6 (`[2, 3]`); `[-2, 0, -1]` → 0.

**Approach:** Unlike max sum (Kadane), a negative number turns the smallest product into the largest. Track both the max and min product ending at each index. `curMax = max(x, x*prevMax, x*prevMin)`, `curMin = min(...)`.

**Dry run [2, 3, -2, 4]**

```text
x    candidates (x, x*max, x*min)   max   min   best
2    -                              2     2     2
3    3, 6, 6                        6     3     6
-2   -2, -12, -6                    -2    -12   6
4    4, -8, -48                     4     -48   6   <- answer
```

```csharp
public static int MaxProduct(int[] nums)
{
    int max = nums[0], min = nums[0], best = nums[0];
    for (int i = 1; i < nums.Length; i++)
    {
        int x = nums[i];
        int a = x * max, b = x * min;
        max = Math.Max(x, Math.Max(a, b));
        min = Math.Min(x, Math.Min(a, b));
        best = Math.Max(best, max);
    }
    return best;
}
```

Time O(n), space O(1). Zeros reset both trackers naturally because `x = 0` wins or ties.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DP = overlapping subproblems + optimal substructure; it trades memory for time.
- Naive Fibonacci is exponential; memoisation or tabulation makes it O(n); two variables make it O(1) space.
- Always define the state in words before writing code.
- Derive the recurrence from the **last decision** (last step size, rob or skip the last house, last one or two digits).
- Base cases encode the empty input: `1` way for counting, `0` for sums, `true` for reachability.
- Top-down is easiest to derive; bottom-up avoids stack overflow and enables rolling-variable space optimisation.
- If `dp[i]` reads only `dp[i-1]` and `dp[i-2]`, two variables suffice.
- Circular variants are usually solved by running the linear solution twice on two ranges.
- Products need both max and min trackers because of negatives.
- "Count ways", "min/max", "is it possible" plus choices at each step are the strongest DP signals.

**Cheat sheet**

```csharp
// Top-down template
int[] memo = new int[n + 1]; Array.Fill(memo, -1);
int Solve(int i)
{
    if (i <= 1) return Base(i);
    if (memo[i] != -1) return memo[i];
    return memo[i] = Combine(Solve(i - 1), Solve(i - 2));
}

// Bottom-up template
var dp = new int[n + 1];
dp[0] = base0; dp[1] = base1;
for (int i = 2; i <= n; i++) dp[i] = Combine(dp[i - 1], dp[i - 2]);

// Rolling variables
int a = base0, b = base1;
for (int i = 2; i <= n; i++) (a, b) = (b, Combine(b, a));

// Common recurrences
// stairs:   dp[i] = dp[i-1] + dp[i-2]
// robber:   dp[i] = max(dp[i-1], dp[i-2] + nums[i])
// min cost: dp[i] = min(dp[i-1] + cost[i-1], dp[i-2] + cost[i-2])
// decode:   dp[i] = (s[i-1] != '0' ? dp[i-1] : 0) + (10 <= two <= 26 ? dp[i-2] : 0)
```

**Checklist**

- [ ] State the two properties that make a problem DP
- [ ] Write Fibonacci naive, memoised, tabulated and with two variables
- [ ] Draw the recursion tree for `fib(4)` and point out repeated calls
- [ ] Apply the five-step recipe to a new problem out loud
- [ ] Solve climbing stairs and house robber in O(1) space
- [ ] Handle zeros correctly in decode ways
- [ ] Solve house robber II by splitting into two ranges
- [ ] Explain when memoisation beats tabulation and vice versa
- [ ] Explain why max product subarray tracks a minimum too

**Interview questions (short answers)**

1. **What is dynamic programming?** Solving a problem by combining solutions to overlapping subproblems and storing each one so it is computed once.
2. **What are overlapping subproblems?** The same smaller problem appears many times in the naive recursion.
3. **What is optimal substructure?** An optimal solution can be built from optimal solutions to its subproblems.
4. **Memoisation vs tabulation?** Memoisation is top-down recursion with a cache; tabulation fills a table bottom-up with loops.
5. **Why can memoisation fail on large inputs in .NET?** Recursion depth can exceed the default 1 MB thread stack and throw `StackOverflowException`, which cannot be caught.
6. **Time of naive Fibonacci?** Exponential, about O(1.618^n); with DP it is O(n).
7. **How do you reduce DP space?** Keep only the previous states the recurrence reads: rolling variables or two rows.
8. **DP vs divide and conquer?** Both split problems; D&C subproblems are independent, DP subproblems overlap and are cached.
9. **DP vs greedy?** Greedy commits to one locally best choice; DP considers all choices for each state. Greedy is faster but only correct when the greedy-choice property holds.
10. **How do you pick the state?** Ask what information you need to answer the remaining problem: usually an index, maybe plus a capacity or flag.
11. **Why is `dp[0] = 1` in counting problems?** There is exactly one way to do nothing (the empty decoding or empty climb), which seeds the sums.
12. **How does house robber II differ?** The circle forbids taking both ends, so take the max of the linear answer without the first and without the last house.
13. **How do you reconstruct the chosen items, not just the value?** Keep the full table and walk backwards checking which choice produced each cell.
14. **What is the complexity of a DP in general?** Number of states times work per state.
