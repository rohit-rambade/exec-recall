# Stacks

A stack is a last-in, first-out (LIFO) collection: you only touch the top. This page implements stacks with an array and with linked nodes, covers `Stack<T>`, and works through the classic stack problems: bracket matching, postfix evaluation, min-stack and the monotonic stack pattern.

## 1. The LIFO Concept

Think of a pile of claim files on a desk: you add to the top and take from the top. The last file placed is the first one processed.

```mermaid
graph TD
    T[top: 1003] --> B[1002]
    B --> C[1001]
    C --> D[bottom]
```

**Core operations**

| Operation | Meaning | Time |
| --- | --- | --- |
| `Push(x)` | Put x on top | O(1) amortized |
| `Pop()` | Remove and return top | O(1) |
| `Peek()` | Read top without removing | O(1) |
| `Count` / `IsEmpty` | Size checks | O(1) |
| Search | Not part of the abstraction | O(n) |

Space is O(n) for n items.

```text
Push 1001   [1001]
Push 1002   [1001, 1002]
Push 1003   [1001, 1002, 1003]   <- top on the right
Pop  -> 1003 [1001, 1002]
Peek -> 1002 [1001, 1002]
```

## 2. Array-Based Stack

Keep an array and a `_count`. The top is `_items[_count - 1]`. When full, double the capacity (amortized O(1) push, see Big-O & Complexity Analysis).

```csharp
namespace Dsa.Stacks;

public sealed class ArrayStack<T>
{
    private T[] _items = new T[4];
    private int _count;

    public int Count => _count;
    public bool IsEmpty => _count == 0;

    public void Push(T item)
    {
        if (_count == _items.Length)
            Array.Resize(ref _items, _items.Length * 2);   // O(n) occasionally
        _items[_count++] = item;
    }

    public T Pop()
    {
        if (_count == 0) throw new InvalidOperationException("Stack is empty.");
        T item = _items[--_count];
        _items[_count] = default!;     // release reference for the GC
        return item;
    }

    public T Peek() =>
        _count == 0 ? throw new InvalidOperationException("Stack is empty.") : _items[_count - 1];

    public bool TryPop(out T item)
    {
        if (_count == 0) { item = default!; return false; }
        item = Pop();
        return true;
    }
}
```

**Why clear the slot on Pop?** For reference types the array would otherwise keep the popped object alive (a memory leak until overwritten). `Stack<T>` does the same when `T` contains references.

## 3. Linked Stack

Push and pop at the **head** of a singly linked list (see Linked Lists). No resizing, but one allocation per push.

```csharp
public sealed class LinkedStack<T>
{
    private sealed record Node(T Value, Node? Next);
    private Node? _top;
    public int Count { get; private set; }

    public void Push(T value) { _top = new Node(value, _top); Count++; }

    public T Pop()
    {
        var top = _top ?? throw new InvalidOperationException("Stack is empty.");
        _top = top.Next;
        Count--;
        return top.Value;
    }

    public T Peek() => (_top ?? throw new InvalidOperationException("Stack is empty.")).Value;
}
```

| | Array stack | Linked stack |
| --- | --- | --- |
| Push | O(1) amortized (occasional O(n) resize) | O(1) worst case |
| Memory | Compact, may have spare capacity | Node object per item |
| Cache locality | Good | Poor |
| Used by .NET | Yes (`Stack<T>`) | No |

## 4. Stack<T> in .NET

`System.Collections.Generic.Stack<T>` is an array-based stack.

```csharp
var stack = new Stack<int>();
stack.Push(45000);
stack.Push(120000);

int top = stack.Peek();                 // 120000
if (stack.TryPop(out int amount))       // safe: no exception when empty
    Console.WriteLine(amount);          // 120000
if (stack.TryPeek(out int next))        // 45000
    Console.WriteLine(next);

foreach (int x in new Stack<int>([1, 2, 3]))
    Console.Write(x);                   // 321: enumerates from top to bottom
```

| Member | Cost | Note |
| --- | --- | --- |
| `Push` | O(1) amortized | Doubles the internal array when full |
| `Pop`, `Peek` | O(1) | Throw `InvalidOperationException` if empty |
| `TryPop`, `TryPeek` | O(1) | Return false if empty (.NET Core 2.0+) |
| `Contains` | O(n) | |
| `ToArray()` | O(n) | Top item first |
| `EnsureCapacity`, `TrimExcess` | O(n) | Pre-size / shrink |

**Gotchas:** constructing from a collection pushes items in order, so the **last** item becomes the top. There is no indexer. `ConcurrentStack<T>` is the thread-safe variant (lock-free, `TryPop`, `PushRange`).

## 5. Where Stacks Appear

- **Undo/redo:** push each action on an undo stack; undo pops it and pushes to a redo stack; a new action clears redo.
- **Call stack:** each method call pushes a frame (locals, return address). Deep recursion overflows it (see Recursion).
- **DFS:** an explicit stack replaces recursion for depth-first search (see BFS & DFS).
- **Parsing:** bracket matching, expression evaluation, XML/HTML tag nesting, compilers.
- **Backtracking:** browser history "back", maze solving.
- **Monotonic stack:** next greater/smaller element problems (section 9).

```csharp
// Undo / redo for a claim editor
var undo = new Stack<string>();
var redo = new Stack<string>();

void Do(string action) { undo.Push(action); redo.Clear(); }
void Undo() { if (undo.TryPop(out var a)) redo.Push(a); }
void Redo() { if (redo.TryPop(out var a)) undo.Push(a); }
```

## 6. Balanced Brackets

**Intuition:** every closing bracket must match the most recent unmatched opening bracket. "Most recent" means a stack.

```csharp
public static bool IsBalanced(string s)
{
    var stack = new Stack<char>();
    foreach (char c in s)
    {
        switch (c)
        {
            case '(' or '[' or '{':
                stack.Push(c);
                break;
            case ')' or ']' or '}':
                char expected = c switch { ')' => '(', ']' => '[', _ => '{' };
                if (!stack.TryPop(out char open) || open != expected) return false;
                break;
        }
    }
    return stack.Count == 0;      // leftovers mean unclosed brackets
}
```

**Dry run on `{[()]}(`**

```text
char  action          stack
{     push            {
[     push            { [
(     push            { [ (
)     pop ( matches   { [
]     pop [ matches   {
}     pop { matches   (empty)
(     push            (
end   stack not empty -> false
```

**Edge cases:** empty string (true), only closers like `)` (pop fails), only openers (non-empty at end). Time O(n), space O(n).

## 7. Postfix (Reverse Polish Notation)

In postfix, operators come **after** their operands: `3 4 + 2 *` means `(3 + 4) * 2`. No parentheses or precedence rules needed.

**Algorithm:** scan tokens; push numbers; on an operator pop `b` then `a` and push `a op b`. The order matters for `-` and `/`.

```csharp
public static int EvalRpn(string[] tokens)
{
    var stack = new Stack<int>();
    foreach (string t in tokens)
    {
        if (t is "+" or "-" or "*" or "/")
        {
            int b = stack.Pop(), a = stack.Pop();     // b is the right operand
            stack.Push(t switch
            {
                "+" => a + b,
                "-" => a - b,
                "*" => a * b,
                _   => a / b                          // C# truncates toward zero
            });
        }
        else stack.Push(int.Parse(t));
    }
    return stack.Pop();
}
```

```text
tokens: 3 4 + 2 *
token  stack
3      3
4      3 4
+      7          (3 + 4)
2      7 2
*      14         (7 * 2)
```

Time O(n), space O(n).

### Infix to postfix (shunting-yard, briefly)

Dijkstra's shunting-yard algorithm converts `3 + 4 * 2` to `3 4 2 * +` using an operator stack.

- Number: append to output.
- `(`: push.
- `)`: pop operators to output until `(`, then discard `(`.
- Operator `op`: while the top is an operator with higher precedence (or equal, for left-associative ops), pop it to output; then push `op`.
- End: pop all remaining operators to output.

```csharp
public static List<string> ToPostfix(IEnumerable<string> tokens)
{
    static int Prec(string op) => op is "*" or "/" ? 2 : op is "+" or "-" ? 1 : 0;
    var output = new List<string>();
    var ops = new Stack<string>();
    foreach (var t in tokens)
    {
        if (int.TryParse(t, out _)) output.Add(t);
        else if (t == "(") ops.Push(t);
        else if (t == ")")
        {
            while (ops.Peek() != "(") output.Add(ops.Pop());
            ops.Pop();                                   // discard "("
        }
        else
        {
            while (ops.TryPeek(out var top) && Prec(top) >= Prec(t)) output.Add(ops.Pop());
            ops.Push(t);
        }
    }
    while (ops.Count > 0) output.Add(ops.Pop());
    return output;
}
// ["3","+","4","*","2"]  => 3 4 2 * +
// ["(","3","+","4",")","*","2"] => 3 4 + 2 *
```

`Prec("(")` is 0, so an open paren on the stack is never popped by an operator.

## 8. Min-Stack in O(1)

**Goal:** `Push`, `Pop`, `Top` and `GetMin` all O(1).

**Intuition:** store, alongside each value, the minimum of the stack at the moment it was pushed. When you pop, the previous minimum is automatically restored.

```csharp
public sealed class MinStack
{
    private readonly Stack<(int Value, int Min)> _stack = new();

    public void Push(int value)
    {
        int min = _stack.TryPeek(out var top) ? Math.Min(value, top.Min) : value;
        _stack.Push((value, min));
    }

    public void Pop() => _stack.Pop();
    public int Top() => _stack.Peek().Value;
    public int GetMin() => _stack.Peek().Min;
}
```

```text
op         stack (value,min)            GetMin
Push 5     (5,5)                        5
Push 3     (5,5) (3,3)                  3
Push 7     (5,5) (3,3) (7,3)            3
Pop        (5,5) (3,3)                  3
Pop        (5,5)                        5
```

**Space-saving variation:** a second stack that only pushes when `value <= currentMin`, and pops when the popped value equals the current min. Note the `<=`: duplicates of the minimum must be pushed too.

## 9. The Monotonic Stack Pattern

A **monotonic stack** keeps its elements in sorted order (increasing or decreasing). Before pushing a new element, you pop everything that breaks the order; **the moment an element is popped, the new element is its answer** (its next greater or next smaller element).

Each index is pushed once and popped at most once, so the whole scan is **O(n)** even though there is a nested `while`.

| Want for each element | Stack holds (bottom to top) | Pop while |
| --- | --- | --- |
| Next greater to the right | Decreasing values | `nums[top] < nums[i]` |
| Next smaller to the right | Increasing values | `nums[top] > nums[i]` |
| Previous greater / smaller | Same, but read the top after popping | |

Store **indices**, not values: you usually need the distance or position.

### Next greater element

```csharp
public static int[] NextGreater(int[] nums)
{
    var result = new int[nums.Length];
    Array.Fill(result, -1);
    var stack = new Stack<int>();                      // indices, values decreasing
    for (int i = 0; i < nums.Length; i++)
    {
        while (stack.Count > 0 && nums[stack.Peek()] < nums[i])
            result[stack.Pop()] = nums[i];
        stack.Push(i);
    }
    return result;
}
```

**Dry run on claim amounts (in thousands) `[45, 120, 30, 85, 250, 60, 15]`**

```text
i  val  pops (index:val -> answer)   stack (values)   
0  45   -                            45
1  120  0:45 -> 120                  120
2  30   -                            120 30
3  85   2:30 -> 85                   120 85
4  250  3:85 -> 250, 1:120 -> 250    250
5  60   -                            250 60
6  15   -                            250 60 15
end: remaining keep -1
result: [120, 250, 85, 250, -1, -1, -1]
```

### Daily temperatures

For each day, how many days until a warmer one? Same pattern, answer is `i - poppedIndex`.

```csharp
public static int[] DailyTemperatures(int[] temps)
{
    var answer = new int[temps.Length];
    var stack = new Stack<int>();
    for (int i = 0; i < temps.Length; i++)
    {
        while (stack.Count > 0 && temps[stack.Peek()] < temps[i])
        {
            int j = stack.Pop();
            answer[j] = i - j;
        }
        stack.Push(i);
    }
    return answer;
}
// [73,74,75,71,69,72,76,73] => [1,1,4,2,1,1,0,0]
```

### Largest rectangle in a histogram

For each bar, the widest rectangle using that bar's height stretches left and right until a **shorter** bar. Keep an **increasing** stack; when the current bar is shorter than the top, the top bar's right boundary is `i` and its left boundary is the new top after popping.

```csharp
public static int LargestRectangle(int[] heights)
{
    var stack = new Stack<int>();                       // indices, heights increasing
    int best = 0;
    for (int i = 0; i <= heights.Length; i++)
    {
        int h = i == heights.Length ? 0 : heights[i];   // sentinel 0 flushes the stack
        while (stack.Count > 0 && heights[stack.Peek()] >= h)
        {
            int height = heights[stack.Pop()];
            int left = stack.Count == 0 ? -1 : stack.Peek();
            int width = i - left - 1;
            best = Math.Max(best, height * width);
        }
        stack.Push(i);
    }
    return best;
}
```

```text
heights [2,1,5,6,2,3]
i  h  pops (height x width)                  stack (indices)  best
0  2  -                                      0                0
1  1  idx0: 2 x (1-(-1)-1)=2x1=2             1                2
2  5  -                                      1 2              2
3  6  -                                      1 2 3            2
4  2  idx3: 6 x (4-2-1)=6; idx2: 5 x (4-1-1)=10   1 4         10
5  3  -                                      1 4 5            10
6  0  idx5: 3x1=3; idx4: 2x(6-1-1)=8; idx1: 1x6=6  6          10
answer 10
```

Time O(n), space O(n).

## 10. Practice Problems

### 1. Valid Parentheses (Easy)

Given a string of `()[]{}`, decide whether every bracket is closed by the correct type in the correct order. Similar to the LeetCode-style "valid parentheses".

**Approach:** push openers; on a closer, pop and compare (section 6). A dictionary keeps the mapping tidy.

```csharp
public static bool IsValid(string s)
{
    if (s.Length % 2 == 1) return false;            // quick reject
    var pairs = new Dictionary<char, char> { [')'] = '(', [']'] = '[', ['}'] = '{' };
    var stack = new Stack<char>();
    foreach (char c in s)
    {
        if (pairs.TryGetValue(c, out char open))
        {
            if (!stack.TryPop(out char top) || top != open) return false;
        }
        else stack.Push(c);
    }
    return stack.Count == 0;
}
// "()[]{}" => true, "(]" => false, "([)]" => false, "{[]}" => true
```

Time O(n), space O(n).

### 2. Min Stack (Medium)

Design a stack supporting push, pop, top and retrieving the minimum, all in O(1).

**Approach:** store `(value, minSoFar)` pairs (section 8).

```csharp
public sealed class MinStack
{
    private readonly Stack<(int Value, int Min)> _s = new();
    public void Push(int v) => _s.Push((v, _s.Count == 0 ? v : Math.Min(v, _s.Peek().Min)));
    public void Pop() => _s.Pop();
    public int Top() => _s.Peek().Value;
    public int GetMin() => _s.Peek().Min;
}
// Push -2, 0, -3; GetMin -> -3; Pop; Top -> 0; GetMin -> -2
```

All operations O(1); space O(n).

### 3. Evaluate Reverse Polish Notation (Medium)

Evaluate an arithmetic expression given in postfix tokens with `+ - * /` (integer division truncates toward zero).

**Approach:** operand stack; pop right operand first (section 7).

```csharp
public static int EvalRpn(string[] tokens)
{
    var st = new Stack<int>();
    foreach (var t in tokens)
    {
        if (t.Length == 1 && "+-*/".Contains(t[0]))
        {
            int b = st.Pop(), a = st.Pop();
            st.Push(t[0] switch { '+' => a + b, '-' => a - b, '*' => a * b, _ => a / b });
        }
        else st.Push(int.Parse(t));
    }
    return st.Pop();
}
// ["2","1","+","3","*"] => 9
// ["4","13","5","/","+"] => 6   (13/5 = 2, 4+2)
```

The `t.Length == 1` check keeps negative numbers like `"-11"` as operands. Time O(n), space O(n).

### 4. Next Greater Element (Medium)

For each element in an array, find the first element to its right that is strictly larger, or -1. Variation: circular array (wrap around once).

**Approach:** decreasing monotonic stack of indices (section 9). For the circular version, loop `2n` times using `i % n` and only push during the first pass.

```csharp
public static int[] NextGreaterCircular(int[] nums)
{
    int n = nums.Length;
    var result = new int[n];
    Array.Fill(result, -1);
    var stack = new Stack<int>();
    for (int k = 0; k < 2 * n; k++)
    {
        int i = k % n;
        while (stack.Count > 0 && nums[stack.Peek()] < nums[i])
            result[stack.Pop()] = nums[i];
        if (k < n) stack.Push(i);
    }
    return result;
}
// [1,2,1] => [2,-1,2]
// [45,120,30,85,250,60,15] => [120,250,85,250,-1,120,45]   (60 wraps to 120, 15 wraps to 45)
```

Time O(n), space O(n).

### 5. Daily Temperatures (Medium)

For each day, return how many days you wait for a strictly warmer temperature, or 0 if none.

**Approach:** decreasing stack of indices; answer is the index distance when popped (section 9).

```csharp
public static int[] DailyTemperatures(int[] t)
{
    var ans = new int[t.Length];
    var st = new Stack<int>();
    for (int i = 0; i < t.Length; i++)
    {
        while (st.Count > 0 && t[st.Peek()] < t[i]) { int j = st.Pop(); ans[j] = i - j; }
        st.Push(i);
    }
    return ans;
}
// [73,74,75,71,69,72,76,73] => [1,1,4,2,1,1,0,0]
// [30,40,50,60] => [1,1,1,0]
```

Time O(n), space O(n).

### 6. Largest Rectangle in Histogram (Hard)

Given bar heights of width 1, return the area of the largest rectangle that fits under the skyline.

**Approach:** increasing stack; when a shorter bar arrives, popped bars know both boundaries (section 9). A trailing height 0 flushes the stack.

```csharp
public static int LargestRectangleArea(int[] heights)
{
    var st = new Stack<int>();
    int best = 0;
    for (int i = 0; i <= heights.Length; i++)
    {
        int h = i == heights.Length ? 0 : heights[i];
        while (st.Count > 0 && heights[st.Peek()] >= h)
        {
            int height = heights[st.Pop()];
            int width = st.Count == 0 ? i : i - st.Peek() - 1;
            best = Math.Max(best, height * width);
        }
        st.Push(i);
    }
    return best;
}
// [2,1,5,6,2,3] => 10;  [2,4] => 4;  [3,3,3] => 9
```

Time O(n), space O(n). Brute force (expand from each bar) is O(n^2).

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A stack is LIFO: push, pop and peek at the top only, all O(1).
- `Stack<T>` is array-backed; push is amortized O(1); it enumerates top to bottom.
- Prefer `TryPop`/`TryPeek` over checking `Count` then calling `Pop`.
- "Most recent unmatched thing" problems (brackets, tags, undo) are stack problems.
- In RPN, pop the right operand first: `b = Pop(); a = Pop(); push(a op b)`.
- Min-stack: store the running minimum with each element.
- Monotonic stack: pop while the new element breaks the order; popped elements get their answer from the new element.
- Monotonic stack is O(n) total because each index is pushed and popped at most once.
- Store indices in the stack when you need distances or widths.
- Recursion uses the call stack; an explicit `Stack<T>` avoids `StackOverflowException` for deep inputs.

**Cheat sheet**

```csharp
// Basic
var st = new Stack<int>(); st.Push(1); if (st.TryPop(out var x)) { } if (st.TryPeek(out var y)) { }

// Brackets
foreach (char c in s)
    if (c is '(' or '[' or '{') st2.Push(c);
    else if (!st2.TryPop(out var o) || o != Match(c)) return false;
return st2.Count == 0;

// RPN
int b = st.Pop(), a = st.Pop(); st.Push(a - b);

// Min-stack
var ms = new Stack<(int V, int Min)>();
ms.Push((v, ms.Count == 0 ? v : Math.Min(v, ms.Peek().Min)));

// Monotonic stack: next greater to the right
for (int i = 0; i < a.Length; i++)
{
    while (st.Count > 0 && a[st.Peek()] < a[i]) res[st.Pop()] = a[i];
    st.Push(i);
}

// Histogram: increasing stack + sentinel 0 at i == n
// width = st.Count == 0 ? i : i - st.Peek() - 1
```

**Checklist**

- [ ] Implement an array stack with resize and slot clearing
- [ ] Implement a linked stack and compare it with the array version
- [ ] Use `TryPop`/`TryPeek` and know that `Stack<T>` enumerates top first
- [ ] Solve balanced brackets and explain each leftover case
- [ ] Evaluate RPN and convert simple infix to postfix
- [ ] Build a min-stack with O(1) `GetMin`
- [ ] Write next greater element and daily temperatures with a monotonic stack
- [ ] Explain why the monotonic stack is O(n)
- [ ] Solve largest rectangle in histogram with the sentinel trick

**Interview questions (short answers)**

1. **What is a stack?** A LIFO collection where you add and remove only at the top.
2. **Complexity of push and pop?** O(1); array-based push is amortized O(1) because of occasional resizing.
3. **How is `Stack<T>` implemented?** An array plus a count; it doubles the array when full.
4. **Pop vs TryPop?** `Pop` throws `InvalidOperationException` when empty; `TryPop` returns false.
5. **In what order does `foreach` visit a `Stack<T>`?** From top to bottom (most recently pushed first).
6. **Why does a stack solve bracket matching?** Each closer must match the most recent unmatched opener, which is exactly the top.
7. **How do you evaluate a postfix expression?** Push operands; on an operator pop two (right first), apply, push the result.
8. **How do you get the minimum in O(1)?** Store the minimum-so-far with each element, or keep a parallel min stack.
9. **What is a monotonic stack?** A stack kept sorted by popping elements that violate the order before each push; used for next greater/smaller problems.
10. **Why is a monotonic stack O(n) despite the inner loop?** Every element is pushed once and popped at most once.
11. **How does recursion relate to stacks?** Each call pushes a frame on the call stack; any recursion can be rewritten with an explicit stack.
12. **Array vs linked stack?** Array: compact, cache friendly, amortized push. Linked: worst-case O(1) push but an allocation per item.
13. **Thread-safe stack in .NET?** `ConcurrentStack<T>`, a lock-free implementation with `TryPop` and `PushRange`.
14. **How do you implement undo/redo?** Two stacks: undo pops into redo; a new action clears redo.
