# Recursion

A function that solves a problem by calling itself on a smaller version of the same problem: base and recursive cases, how the call stack works, recursion vs iteration, stack overflow limits in .NET, memoisation, and the standard recursive patterns on arrays, strings and trees.

## 1. Base Case and Recursive Case

Every recursive function has two parts:

- **Base case:** the smallest input, answered directly without recursion. It stops the recursion.
- **Recursive case:** reduce the problem to a smaller instance, call yourself, then combine the result.

```csharp
static long Factorial(int n)
{
    ArgumentOutOfRangeException.ThrowIfNegative(n);
    if (n <= 1) return 1;              // base case
    return n * Factorial(n - 1);       // recursive case: smaller input
}
```

**Three rules for correct recursion**

1. There is at least one base case.
2. Every recursive call moves **toward** a base case (n shrinks, index grows to length, range narrows).
3. Trust the recursive call: assume `Factorial(n - 1)` is correct and only think about how to use it ("leap of faith").

**Common bugs**

| Bug | Symptom |
| --- | --- |
| Missing base case | `StackOverflowException` |
| Recursive call does not shrink input (`F(n)` calls `F(n)`) | `StackOverflowException` |
| Base case wrong (`n == 0` but input can be negative) | Infinite recursion or wrong answer |
| Forgetting to `return` the recursive result | Wrong answer |

## 2. The Call Stack

Each call gets a **stack frame** holding its parameters, local variables and return address. Frames are pushed when a call starts and popped when it returns. The caller waits until the callee returns.

**Trace of `Factorial(4)`**

```text
Call phase (stack grows)              Return phase (stack unwinds)
-------------------------             -----------------------------
Factorial(4) waits for F(3)           F(1) returns 1
  Factorial(3) waits for F(2)         F(2) returns 2 * 1 = 2
    Factorial(2) waits for F(1)       F(3) returns 3 * 2 = 6
      Factorial(1) -> base case       F(4) returns 4 * 6 = 24

Stack at deepest point (top = most recent):
| Factorial(1) |
| Factorial(2) |
| Factorial(3) |
| Factorial(4) |
| Main         |
```

```mermaid
graph TD
    A[F 4 = 4 x F 3 = 24] --> B[F 3 = 3 x F 2 = 6]
    B --> C[F 2 = 2 x F 1 = 2]
    C --> D[F 1 = 1 base case]
```

**Key consequences**

- Recursion depth = maximum number of frames alive at once = O(depth) space.
- Work done **before** the recursive call happens on the way down; work **after** happens on the way back up.

```csharp
static void CountDown(int n) { if (n == 0) return; Console.Write(n + " "); CountDown(n - 1); }  // 3 2 1
static void CountUp(int n)   { if (n == 0) return; CountUp(n - 1); Console.Write(n + " "); }    // 1 2 3
```

## 3. Recursion vs Iteration

Any recursion can be converted to iteration (with an explicit stack if needed), and vice versa.

| Aspect | Recursion | Iteration |
| --- | --- | --- |
| Readability | Natural for trees, divide and conquer, backtracking | Natural for linear scans |
| Space | O(depth) stack frames | Usually O(1), or explicit stack on the heap |
| Speed | Call overhead per frame | Slightly faster |
| Risk | Stack overflow on deep inputs | None from depth |
| State | Implicit (parameters, locals) | Explicit variables |
| Best for | Trees, graphs (DFS), permutations, subsets, merge/quick sort | Arrays, lists, simple counting |

```csharp
// Same function, two styles
static int SumRec(int n) => n == 0 ? 0 : n + SumRec(n - 1);   // O(n) space

static int SumIter(int n)                                        // O(1) space
{
    int total = 0;
    for (int i = 1; i <= n; i++) total += i;
    return total;
}
```

**Converting recursion to an explicit stack** (useful when depth could be large):

```csharp
// Recursive DFS on a tree becomes a loop with Stack<T>
static int SumTree(Node? root)
{
    if (root is null) return 0;
    int sum = 0;
    var stack = new Stack<Node>([root]);
    while (stack.Count > 0)
    {
        var node = stack.Pop();
        sum += node.Value;
        if (node.Right is not null) stack.Push(node.Right);
        if (node.Left is not null) stack.Push(node.Left);
    }
    return sum;
}

public record Node(int Value, Node? Left = null, Node? Right = null);
```

## 4. StackOverflowException and Depth Limits in .NET

- The default thread stack is **1 MB** on Windows (main thread), typically 8 MB on Linux/macOS main threads, and 1.5 MB for thread-pool threads on some platforms. The exact limit depends on OS and frame size.
- A simple recursive method with a few locals overflows after roughly **10,000–100,000** frames. Do not rely on a specific number.
- **`StackOverflowException` cannot be caught.** Since .NET 2.0 the process is terminated. You must prevent it.

```csharp
static int Depth(int n) => Depth(n + 1);   // crashes the process; try/catch does not help
```

**How to avoid it**

1. Convert deep recursion (linked lists, degenerate trees, DFS on large graphs) to iteration with `Stack<T>`.
2. Use recursion where depth is O(log n) (balanced trees, binary search, merge sort) or bounded by a small constant.
3. If you really need deep recursion, run it on a thread with a larger stack:

```csharp
int result = 0;
var t = new Thread(() => result = DeepRecursiveWork(1_000_000), maxStackSize: 256 * 1024 * 1024);
t.Start();
t.Join();
```

4. `RuntimeHelpers.EnsureSufficientExecutionStack()` throws a catchable `InsufficientExecutionStackException` when the stack is nearly exhausted; `RuntimeHelpers.TryEnsureSufficientExecutionStack()` returns `bool`. Parsers and the Roslyn compiler use this.

```csharp
static int SafeDepth(int n)
{
    if (!RuntimeHelpers.TryEnsureSufficientExecutionStack())
        throw new InvalidOperationException("Recursion too deep");
    return n == 0 ? 0 : 1 + SafeDepth(n - 1);
}
```

## 5. Tail Recursion

A call is a **tail call** if it is the very last action: the function returns the recursive call's result directly, with nothing left to do afterwards.

```csharp
// NOT tail recursive: multiply happens after the call returns
static long Fact(int n) => n <= 1 ? 1 : n * Fact(n - 1);

// Tail recursive: accumulator carries the partial result
static long FactTail(int n, long acc = 1) => n <= 1 ? acc : FactTail(n - 1, acc * n);
```

In languages with **tail call optimisation (TCO)** (F#, Scheme, Scala with `@tailrec`), the compiler reuses the frame so depth is O(1).

**C# does not guarantee TCO.** The C# compiler never emits the IL `tail.` prefix. The x64 JIT may turn some tail calls into jumps in Release builds, but you cannot rely on it (Debug builds never do it). Treat tail recursion in C# as O(n) stack, and if depth matters, rewrite it as a loop. The accumulator version converts mechanically:

```csharp
static long FactLoop(int n)
{
    long acc = 1;
    while (n > 1) { acc *= n; n--; }     // the "recursive call" becomes parameter updates
    return acc;
}
```

## 6. The Recursion Tree and Exponential Cost of Fibonacci

```csharp
static long Fib(int n) => n < 2 ? n : Fib(n - 1) + Fib(n - 2);
```

```mermaid
graph TD
    A[fib 5] --> B[fib 4]
    A --> C[fib 3]
    B --> D[fib 3]
    B --> E[fib 2]
    C --> F[fib 2]
    C --> G[fib 1]
    D --> H[fib 2]
    D --> I[fib 1]
```

(Lower levels omitted.) `fib(3)` is computed 2 times, `fib(2)` 3 times, `fib(1)` 5 times. The tree has about 2ⁿ nodes.

| n | Calls made by naive Fib |
| --- | --- |
| 10 | 177 |
| 20 | 21,891 |
| 30 | 2,692,537 |
| 40 | 331,160,281 |
| 50 | ~4 × 10¹⁰ (minutes) |

**Complexity:** O(2ⁿ) time (tight bound ≈ O(1.618ⁿ)), O(n) space (maximum depth). The problem is **overlapping subproblems**: the same inputs are solved again and again.

## 7. Memoisation with Dictionary (Preview of DP)

**Memoisation** caches the result for each input the first time it is computed. Later calls return the cached value in O(1).

```csharp
static long FibMemo(int n, Dictionary<int, long>? memo = null)
{
    memo ??= [];
    if (n < 2) return n;
    if (memo.TryGetValue(n, out long cached)) return cached;
    long result = FibMemo(n - 1, memo) + FibMemo(n - 2, memo);
    memo[n] = result;
    return result;
}
// FibMemo(50) = 12586269025 instantly
```

```text
FibMemo(5): compute 5 -> 4 -> 3 -> 2 -> 1,0 (base)
memo after: {2:1, 3:2, 4:3, 5:5}
fib(3) on the right branch of 5 -> cache hit, no recursion
```

**Complexity:** O(n) time (each n computed once), O(n) space (memo + stack).

For dense integer keys an array is faster than a dictionary:

```csharp
static long FibArrayMemo(int n)
{
    var memo = new long[n + 1];
    Array.Fill(memo, -1);
    return Go(n);

    long Go(int k)                          // local function captures memo
    {
        if (k < 2) return k;
        if (memo[k] != -1) return memo[k];
        return memo[k] = Go(k - 1) + Go(k - 2);
    }
}
```

**Top-down (memoisation) vs bottom-up (tabulation):** tabulation fills a table iteratively from base cases and avoids recursion entirely. Dynamic Programming I: Foundations covers both in depth.

```csharp
static long FibIter(int n)
{
    if (n < 2) return n;
    long prev = 0, cur = 1;
    for (int i = 2; i <= n; i++) (prev, cur) = (cur, prev + cur);
    return cur;
}
// O(n) time, O(1) space
```

## 8. The Helper-Function Pattern

Public API takes clean parameters; a private recursive helper carries the extra state (indices, accumulators, results list). In modern C# a **local function** is a neat way to do this.

```csharp
public static bool IsSorted(int[] a)
{
    return Check(0);

    bool Check(int i) => i >= a.Length - 1 || (a[i] <= a[i + 1] && Check(i + 1));
}

public static List<string> AllBinaryStrings(int n)
{
    var results = new List<string>();
    var buffer = new char[n];
    Build(0);
    return results;

    void Build(int pos)
    {
        if (pos == n) { results.Add(new string(buffer)); return; }
        buffer[pos] = '0'; Build(pos + 1);
        buffer[pos] = '1'; Build(pos + 1);
    }
}
```

**Typical extra state:** current index, `lo`/`hi` range, running sum, path so far, shared results list, memo table, visited set.

Pass indices rather than slicing arrays or substrings: `Substring` and `a[1..]` copy, turning an O(n) recursion into O(n²).

## 9. Recursion on Arrays and Strings

### Sum of an array

```csharp
static int Sum(int[] a, int i = 0) => i == a.Length ? 0 : a[i] + Sum(a, i + 1);
```

```text
Sum([3, 5, 2], 0) = 3 + Sum(1)
                      = 5 + Sum(2)
                            = 2 + Sum(3) = 0
                          = 2
                    = 7
                = 10
```

O(n) time, O(n) stack.

### Sum with divide and conquer (O(log n) depth)

```csharp
static long SumRange(int[] a, int lo, int hi)        // inclusive lo..hi
{
    if (lo > hi) return 0;
    if (lo == hi) return a[lo];
    int mid = lo + (hi - lo) / 2;
    return SumRange(a, lo, mid) + SumRange(a, mid + 1, hi);
}
```

Same O(n) time but depth is only O(log n), so no stack overflow risk on large arrays.

### Reverse a string

```csharp
static string Reverse(string s)
{
    var chars = s.ToCharArray();
    Swap(0, chars.Length - 1);
    return new string(chars);

    void Swap(int l, int r)
    {
        if (l >= r) return;
        (chars[l], chars[r]) = (chars[r], chars[l]);
        Swap(l + 1, r - 1);
    }
}
```

O(n) time, O(n) space (char array + n/2 frames). The tempting `Reverse(s[1..]) + s[0]` is O(n²) because each step copies.

### Palindrome check

```csharp
static bool IsPalindrome(string s, int l, int r) =>
    l >= r || (s[l] == s[r] && IsPalindrome(s, l + 1, r - 1));
// IsPalindrome("racecar", 0, 6) -> true
```

```text
l r   s[l] s[r]
0 6   r    r    equal -> recurse
1 5   a    a    equal
2 4   c    c    equal
3 3   l >= r -> true
```

### Binary search (recursive)

```csharp
static int BinarySearch(int[] a, int target, int lo, int hi)
{
    if (lo > hi) return -1;
    int mid = lo + (hi - lo) / 2;
    if (a[mid] == target) return mid;
    return a[mid] < target ? BinarySearch(a, target, mid + 1, hi)
                           : BinarySearch(a, target, lo, mid - 1);
}
```

O(log n) time and stack depth.

## 10. Recursion on Trees (Preview)

Trees are recursive by definition: a tree is a node plus left and right subtrees. Almost every tree algorithm is "handle null, recurse left, recurse right, combine".

```csharp
public record TreeNode(int Val, TreeNode? Left = null, TreeNode? Right = null);

static int Height(TreeNode? n) => n is null ? 0 : 1 + Math.Max(Height(n.Left), Height(n.Right));
static int CountNodes(TreeNode? n) => n is null ? 0 : 1 + CountNodes(n.Left) + CountNodes(n.Right);
static int SumTree(TreeNode? n) => n is null ? 0 : n.Val + SumTree(n.Left) + SumTree(n.Right);
```

```mermaid
graph TD
    A[10] --> B[5]
    A --> C[15]
    B --> D[3]
    B --> E[7]
```

```text
Height(10) = 1 + max(Height(5), Height(15))
Height(5)  = 1 + max(Height(3)=1, Height(7)=1) = 2
Height(15) = 1 + max(0, 0) = 1
Height(10) = 1 + 2 = 3
```

O(n) time, O(h) space where h is tree height (O(log n) balanced, O(n) skewed). See Trees & Binary Trees and Tree Traversals.

## 11. Practice Problems

### 1. Power x^n with fast exponentiation (Medium)

Compute x raised to an integer power n (n may be negative) in O(log n) multiplications.

**Approach:** x^n = (x^(n/2))² when n is even, and x · (x^(n/2))² when odd. Compute the half once. For negative n, compute 1 / x^(-n), using `long` so that `int.MinValue` can be negated.

```text
Power(2, 10): half = Power(2, 5)
  Power(2, 5): half = Power(2, 2) -> odd -> 2 * half * half
    Power(2, 2): half = Power(2, 1) -> even -> half * half
      Power(2, 1): half = Power(2, 0) = 1 -> odd -> 2 * 1 * 1 = 2
    = 2 * 2 = 4
  = 2 * 4 * 4 = 32
= 32 * 32 = 1024
```

```csharp
static double Power(double x, int n)
{
    long e = n;
    if (e < 0) { x = 1 / x; e = -e; }
    return Pow(x, e);

    static double Pow(double x, long e)
    {
        if (e == 0) return 1;
        double half = Pow(x, e / 2);
        return e % 2 == 0 ? half * half : x * half * half;
    }
}
// Power(2, 10) = 1024, Power(2, -2) = 0.25
```

**Complexity:** O(log n) time, O(log n) stack. Calling `Pow(x, e/2)` twice instead of storing `half` makes it O(n).

### 2. Reverse a string recursively (Easy)

Reverse a string without loops.

**Approach:** swap the outer characters of a char array and recurse inward (shown in section 9). Alternative that builds a new string with a `StringBuilder`:

```csharp
static string ReverseString(string s)
{
    var sb = new StringBuilder(s.Length);
    Append(s.Length - 1);
    return sb.ToString();

    void Append(int i)
    {
        if (i < 0) return;
        sb.Append(s[i]);
        Append(i - 1);
    }
}
// "claims" -> "smialc"
```

**Complexity:** O(n) time, O(n) space (builder + stack).

### 3. Sum of digits (Easy)

Return the sum of the decimal digits of a non-negative integer.

```csharp
static int DigitSum(int n)
{
    ArgumentOutOfRangeException.ThrowIfNegative(n);
    return n < 10 ? n : n % 10 + DigitSum(n / 10);
}
// DigitSum(1007) = 1 + 0 + 0 + 7 = 8
```

```text
DigitSum(1007) = 7 + DigitSum(100)
               = 7 + 0 + DigitSum(10)
               = 7 + 0 + 0 + DigitSum(1) = 1
               = 8
```

**Complexity:** O(d) time and space, where d = number of digits = O(log₁₀ n).

### 4. Generate all binary strings of length n (Medium)

Return every string of `'0'` and `'1'` of length n.

**Approach:** at each position, choose '0' then recurse, choose '1' then recurse (the `AllBinaryStrings` helper in section 8). This is the template for all "choose / recurse" backtracking.

```text
n = 2:
""  -> "0" -> "00", "01"
    -> "1" -> "10", "11"
Output: 00, 01, 10, 11
```

```csharp
static List<string> BinaryStrings(int n)
{
    var result = new List<string>(1 << n);
    var buf = new char[n];
    Go(0);
    return result;

    void Go(int i)
    {
        if (i == n) { result.Add(new string(buf)); return; }
        foreach (char c in "01") { buf[i] = c; Go(i + 1); }
    }
}
```

**Complexity:** O(n · 2ⁿ) time (2ⁿ strings, each costs n to create), O(n) recursion depth plus O(n · 2ⁿ) output.

### 5. Tower of Hanoi (Medium)

Move n disks from peg A to peg C using peg B, moving one disk at a time and never placing a larger disk on a smaller one. Return the list of moves.

**Approach:** to move n disks from `from` to `to`: move n-1 disks to the spare peg, move the largest disk, then move the n-1 disks onto it.

```text
n = 2, A -> C using B:
Hanoi(1, A, B, C): move 1 A -> B
move 2 A -> C
Hanoi(1, B, C, A): move 1 B -> C
3 moves = 2^2 - 1
```

```csharp
static List<string> Hanoi(int n, char from = 'A', char to = 'C', char via = 'B')
{
    var moves = new List<string>();
    Move(n, from, to, via);
    return moves;

    void Move(int k, char src, char dst, char spare)
    {
        if (k == 0) return;
        Move(k - 1, src, spare, dst);
        moves.Add($"disk {k}: {src} -> {dst}");
        Move(k - 1, spare, dst, src);
    }
}
// Hanoi(3).Count == 7
```

**Complexity:** T(n) = 2T(n-1) + 1 gives 2ⁿ - 1 moves: O(2ⁿ) time, O(n) stack depth.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Every recursion needs a base case and must move toward it on each call.
- Trust the recursive call; only think about one level: what to do with the sub-result.
- Each call uses a stack frame: space is O(max depth) even with no allocations.
- `StackOverflowException` cannot be caught in .NET; it kills the process. Convert deep recursion to iteration with `Stack<T>`.
- C# does not guarantee tail call optimisation; rewrite tail recursion as a loop if depth is large.
- Naive branching recursion is O(branches^depth); overlapping subproblems signal memoisation.
- Memoise with `Dictionary<TKey,TValue>` or an array for dense integer keys; this is top-down DP.
- Use a helper or local function to carry indices, accumulators and results lists.
- Pass indices instead of slicing (`Substring`, `a[1..]`) to avoid O(n²) copying.
- Divide-and-conquer recursion has O(log n) depth and is safe for large inputs.

**Cheat sheet**

```csharp
// Template
T Solve(Input x)
{
    if (IsBase(x)) return BaseAnswer(x);
    var sub = Solve(Smaller(x));
    return Combine(x, sub);
}

// Helper / local function
public static List<string> Run(int n) { var res = new List<string>(); Go(0); return res; void Go(int i) { /* ... */ } }

// Memoisation
long F(int n, Dictionary<int, long> memo)
{
    if (n < 2) return n;
    if (memo.TryGetValue(n, out var v)) return v;
    return memo[n] = F(n - 1, memo) + F(n - 2, memo);
}

// Fast power
double Pow(double x, long e) { if (e == 0) return 1; var h = Pow(x, e / 2); return e % 2 == 0 ? h * h : x * h * h; }

// Recursion -> explicit stack
var stack = new Stack<Node>([root]);
while (stack.Count > 0) { var n = stack.Pop(); /* visit */ if (n.Right is not null) stack.Push(n.Right); if (n.Left is not null) stack.Push(n.Left); }

// Depth guard
if (!RuntimeHelpers.TryEnsureSufficientExecutionStack()) throw new InvalidOperationException("Too deep");
```

**Checklist**

- [ ] Identify base and recursive cases for any recursive function
- [ ] Trace the call stack of `Factorial(4)` on paper
- [ ] Explain why `StackOverflowException` cannot be caught and how to avoid it
- [ ] Explain tail recursion and why C# does not guarantee TCO
- [ ] Draw the recursion tree for `Fib(5)` and state its complexity
- [ ] Add memoisation to a recursive function with a dictionary
- [ ] Write fast exponentiation in O(log n)
- [ ] Convert a recursive DFS to an iterative one with `Stack<T>`
- [ ] Solve Tower of Hanoi and explain the 2ⁿ - 1 moves

**Interview questions (short answers)**

1. **What is recursion?** A function solving a problem by calling itself on smaller instances until reaching a base case.
2. **What happens without a base case?** Infinite recursion until the stack is exhausted and the process crashes with `StackOverflowException`.
3. **Can you catch `StackOverflowException` in .NET?** No; the runtime terminates the process.
4. **What is the space complexity of recursion?** O(maximum depth) for stack frames, plus any allocated data.
5. **Recursion or iteration, which is faster?** Iteration usually, as it avoids call overhead and stack growth; recursion is often clearer for trees and backtracking.
6. **What is tail recursion?** The recursive call is the last operation, so no work remains in the current frame after it returns.
7. **Does C# optimise tail calls?** Not guaranteed; the compiler doesn't emit tail calls and the JIT only sometimes does, so treat it as O(n) stack.
8. **Why is naive Fibonacci slow?** It recomputes the same subproblems, producing about 2ⁿ calls.
9. **What is memoisation?** Caching results of function calls keyed by input so each subproblem is solved once.
10. **Memoisation vs tabulation?** Top-down recursion with a cache vs bottom-up iterative table filling.
11. **How do you convert recursion to iteration?** Use an explicit `Stack<T>` holding what the frames would hold, or for tail recursion, update parameters in a loop.
12. **Why prefer passing indices over substrings?** Substrings copy O(n) characters per call, making the algorithm O(n²).
13. **Complexity of fast exponentiation?** O(log n) because the exponent halves each call.
14. **How many moves does Tower of Hanoi need for n disks?** 2ⁿ - 1.
15. **When is recursion depth safe?** When it is O(log n) (balanced trees, binary search, merge sort) or bounded by a small known value.
