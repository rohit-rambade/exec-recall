# Arrays in Depth

The most fundamental data structure: how arrays sit in memory, the .NET array-like types (`T[]`, `List<T>`, `Span<T>`, `Memory<T>`, `ArraySegment<T>`), multi-dimensional and jagged arrays, in-place algorithms, matrix operations, Kadane's algorithm and the Dutch national flag partition.

## 1. Contiguous Memory and O(1) Indexing

An array is a fixed-size block of **contiguous** memory holding elements of the same type. The address of element `i` is computed directly:

```text
address(a[i]) = baseAddress + i * sizeof(T)

int[] a = [45000, 120000, 30000, 85000];   (sizeof(int) = 4 bytes)

index:    0        1        2        3
        +--------+--------+--------+--------+
value:  | 45000  | 120000 | 30000  | 85000  |
        +--------+--------+--------+--------+
address: 1000     1004     1008     1012
```

**Consequences**

- **O(1) random access:** one multiplication and addition, no matter the size.
- **Cache friendly:** sequential scans load neighbouring elements into the CPU cache together, so arrays beat linked structures in practice even at equal Big-O.
- **Fixed size:** `T[]` cannot grow. Growing means allocating a new array and copying (O(n)).
- **Insert/delete in the middle is O(n):** elements after the position must shift.

**.NET details**

- Arrays are reference types on the heap with a header (type handle, length). `a.Length` is O(1).
- Elements are zero-initialised (`0`, `false`, `null`).
- Indexing is bounds-checked; out-of-range throws `IndexOutOfRangeException`. The JIT removes checks in simple `for (i = 0; i < a.Length; i++)` loops.
- An array of a reference type stores references (8 bytes each on 64-bit), not the objects themselves; an array of structs stores the values inline.
- Arrays over 85,000 bytes go on the Large Object Heap.

### Big-O for arrays

| Operation | Time | Notes |
| --- | --- | --- |
| Access `a[i]` | O(1) | Address arithmetic |
| Update `a[i] = x` | O(1) | |
| Search (unsorted) | O(n) | Linear scan |
| Search (sorted) | O(log n) | Binary search |
| Insert at end (dynamic array) | O(1) amortised | `List<T>.Add` |
| Insert / delete at index i | O(n) | Shift elements |
| Space | O(n) | |

## 2. `T[]` vs `List<T>` vs `Span<T>` / `Memory<T>` / `ArraySegment<T>`

| Type | What it is | Size | Allocates? | Can live on heap? | Use for |
| --- | --- | --- | --- | --- | --- |
| `T[]` | Fixed array | Fixed | Yes | Yes | Known-size data, DSA working arrays |
| `List<T>` | Dynamic array wrapping `T[]` | Grows (doubling) | Yes | Yes | Unknown size, frequent appends |
| `Span<T>` | `ref struct` view over contiguous memory (array, stack, native) | Fixed view | No | **No** (stack only) | Zero-copy slicing in synchronous code |
| `ReadOnlySpan<T>` | Read-only span | Fixed view | No | No | Parsing, string slicing |
| `Memory<T>` | Heap-storable view over an array | Fixed view | No | Yes | Slicing across `await`, storing in fields |
| `ArraySegment<T>` | Older struct: array + offset + count | Fixed view | No | Yes | Legacy APIs; prefer `Span`/`Memory` |

```csharp
int[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];

// Span: slice without copying
Span<int> middle = amounts.AsSpan(2, 3);      // [30000, 85000, 250000]
middle[0] = 31000;                            // writes through to amounts[2]
Span<int> tail = amounts.AsSpan()[^2..];      // [60000, 15000] (ranges work on spans)

// Range on an ARRAY copies
int[] copy = amounts[2..5];                   // new array, O(k)

// Stack memory for small buffers
Span<int> counts = stackalloc int[26];        // no heap allocation

// Memory<T> survives await
Memory<int> chunk = amounts.AsMemory(0, 4);
await ProcessAsync(chunk);

// List<T> exposes its backing array as a span (.NET 5+); don't add/remove while holding it
List<int> list = [1, 2, 3];
Span<int> listSpan = CollectionsMarshal.AsSpan(list);

static Task ProcessAsync(Memory<int> m) { Console.WriteLine(m.Span.Length); return Task.CompletedTask; }
```

**Rules for `Span<T>`:** cannot be a field of a class, cannot be boxed, cannot cross `await` or `yield` (C# 13 relaxed some of these for `ref struct` locals in async methods as long as they don't span an `await`). Use `Memory<T>` when you need to store or await.

**Many DSA helpers accept spans**, which lets one method work on arrays, slices and stack buffers:

```csharp
static int SumSpan(ReadOnlySpan<int> s) { int t = 0; foreach (var x in s) t += x; return t; }
SumSpan(amounts);                 // whole array
SumSpan(amounts.AsSpan(1, 3));    // slice, no copy
```

## 3. Multi-dimensional vs Jagged Arrays

| Aspect | Rectangular `int[,]` | Jagged `int[][]` |
| --- | --- | --- |
| Memory | One contiguous block | Array of separate row arrays |
| Row lengths | All equal | Can differ |
| Access syntax | `m[r, c]` | `m[r][c]` |
| Dimensions | `m.GetLength(0)`, `m.GetLength(1)` | `m.Length`, `m[r].Length` |
| Speed | Index math via helper; historically slower | Usually faster (JIT optimises single-dim arrays) |
| Row as span | Not directly | `m[r].AsSpan()` |
| Typical DSA use | Fixed grids | Most LeetCode-style grids, adjacency lists |

```csharp
// Rectangular
int[,] grid = new int[3, 4];
grid[1, 2] = 5;
int rows = grid.GetLength(0), cols = grid.GetLength(1);

int[,] literal = { { 1, 2, 3 }, { 4, 5, 6 } };

// Jagged
int[][] jagged = new int[3][];
for (int r = 0; r < 3; r++) jagged[r] = new int[4];
jagged[1][2] = 5;

int[][] triangle = [[1], [1, 1], [1, 2, 1]];     // rows of different length

// Row-major traversal (cache friendly)
for (int r = 0; r < rows; r++)
    for (int c = 0; c < cols; c++)
        _ = grid[r, c];
```

**Iterate row by row** (outer loop rows, inner loop columns). Column-first order jumps through memory and causes cache misses.

**Grid neighbour directions** (used constantly in grid BFS/DFS):

```csharp
ReadOnlySpan<(int dr, int dc)> dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
foreach (var (dr, dc) in dirs)
{
    int nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) { /* visit */ }
}
```

## 4. Useful `Array` Methods

| Method | Purpose | Complexity |
| --- | --- | --- |
| `Array.Copy(src, srcIdx, dst, dstIdx, len)` | Copy a range (handles overlap correctly) | O(len) |
| `src.CopyTo(dst, idx)` / `span.CopyTo(dst)` | Copy whole array or span | O(n) |
| `Array.Fill(a, value)` / `span.Fill(v)` | Set every element | O(n) |
| `Array.Clear(a)` / `span.Clear()` | Reset to default | O(n) |
| `Array.Reverse(a)` / `Array.Reverse(a, i, len)` | Reverse whole or range in place | O(n) |
| `Array.Resize(ref a, newSize)` | Allocate new array and copy | O(n) |
| `Array.IndexOf(a, v)` / `LastIndexOf` | Linear search | O(n) |
| `Array.BinarySearch(a, v)` | Search sorted array; returns `~insertionPoint` if missing | O(log n) |
| `Array.Sort(a)` / `Array.Sort(keys, items)` | Introsort, in place, not stable | O(n log n) |
| `Array.Sort(a, (x, y) => y.CompareTo(x))` | Custom comparison | O(n log n) |
| `Array.Exists`, `Array.Find`, `Array.FindIndex` | Predicate search | O(n) |
| `a.AsSpan().SequenceEqual(b)` | Fast element-wise compare | O(n) |
| `Array.Empty<T>()` / `[]` | Cached empty array | O(1) |

```csharp
int[] a = [5, 3, 8, 1];
Array.Sort(a);                               // [1, 3, 5, 8]
int pos = Array.BinarySearch(a, 4);          // negative: ~pos = 2 is where 4 would go
int insertAt = pos >= 0 ? pos : ~pos;        // 2

Array.Resize(ref a, 6);                      // [1, 3, 5, 8, 0, 0]
Array.Fill(a, -1, startIndex: 4, count: 2);  // [1, 3, 5, 8, -1, -1]

int[] sortedDesc = [.. a.OrderDescending()]; // .NET 7+, allocates
```

## 5. In-place Algorithms

**In place** means O(1) extra memory: you rearrange the input itself.

### Reverse

```csharp
static void Reverse(Span<int> a)
{
    for (int l = 0, r = a.Length - 1; l < r; l++, r--)
        (a[l], a[r]) = (a[r], a[l]);
}
```

### Rotate right by k with the reversal trick

Rotating `[1,2,3,4,5,6,7]` right by 3 gives `[5,6,7,1,2,3,4]`. Instead of shifting one step k times (O(n·k)) or using a copy (O(n) space), reverse three times.

```text
k = 3, n = 7 (k %= n first)
Start:                [1, 2, 3, 4, 5, 6, 7]
1. Reverse all:       [7, 6, 5, 4, 3, 2, 1]
2. Reverse first k:   [5, 6, 7, 4, 3, 2, 1]
3. Reverse rest:      [5, 6, 7, 1, 2, 3, 4]
```

```csharp
static void RotateRight(int[] a, int k)
{
    if (a.Length == 0) return;
    k %= a.Length;
    if (k < 0) k += a.Length;               // negative k = rotate left
    var s = a.AsSpan();
    s.Reverse();
    s[..k].Reverse();
    s[k..].Reverse();
}
```

O(n) time, O(1) space. Rotate left by k = rotate right by n - k.

### Move zeros to the end (keep order of non-zeros)

**Idea:** a write pointer `w` marks where the next non-zero goes; a read pointer scans.

```text
a = [0, 1, 0, 3, 12]
r  a[r]  action                  a                  w
0  0     skip                    [0,1,0,3,12]       0
1  1     swap a[0],a[1]          [1,0,0,3,12]       1
2  0     skip                    [1,0,0,3,12]       1
3  3     swap a[1],a[3]          [1,3,0,0,12]       2
4  12    swap a[2],a[4]          [1,3,12,0,0]       3
```

```csharp
static void MoveZeros(int[] a)
{
    int w = 0;
    for (int r = 0; r < a.Length; r++)
        if (a[r] != 0)
        {
            (a[w], a[r]) = (a[r], a[w]);
            w++;
        }
}
```

O(n) time, O(1) space, stable for non-zeros. The same read/write pattern removes duplicates from a sorted array or filters elements in place.

### Remove duplicates from a sorted array

```csharp
static int Dedupe(int[] a)              // returns new logical length
{
    if (a.Length == 0) return 0;
    int w = 1;
    for (int r = 1; r < a.Length; r++)
        if (a[r] != a[w - 1]) a[w++] = a[r];
    return w;
}
// [1,1,2,3,3] -> [1,2,3,...], returns 3
```

## 6. Matrix Operations

### Transpose (square matrix, in place)

Swap `m[r][c]` with `m[c][r]` for cells above the diagonal.

```csharp
static void Transpose(int[][] m)
{
    int n = m.Length;
    for (int r = 0; r < n; r++)
        for (int c = r + 1; c < n; c++)
            (m[r][c], m[c][r]) = (m[c][r], m[r][c]);
}
```

For a non-square matrix, allocate `new int[cols][]` and copy `t[c][r] = m[r][c]`.

### Rotate 90° clockwise (in place)

Rotate clockwise = transpose, then reverse each row. (Counter-clockwise = transpose, then reverse each column, or reverse rows then transpose.)

```text
1 2 3      transpose     1 4 7     reverse rows     7 4 1
4 5 6     ---------->    2 5 8    ------------->    8 5 2
7 8 9                    3 6 9                      9 6 3
```

```csharp
static void RotateClockwise(int[][] m)
{
    Transpose(m);
    foreach (var row in m) Array.Reverse(row);
}
```

O(n²) time, O(1) space.

### Spiral order

Walk the boundary layer by layer, shrinking four bounds: `top`, `bottom`, `left`, `right`.

```text
1  2  3  4
5  6  7  8
9 10 11 12

top row left->right:      1 2 3 4      top = 1
right col top->bottom:    8 12         right = 2
bottom row right->left:   11 10 9      bottom = 1
left col bottom->top:     5            left = 1
top row:                  6 7          top = 2 > bottom -> stop
Result: 1 2 3 4 8 12 11 10 9 5 6 7
```

```csharp
static List<int> SpiralOrder(int[][] m)
{
    var result = new List<int>();
    if (m.Length == 0) return result;
    int top = 0, bottom = m.Length - 1, left = 0, right = m[0].Length - 1;

    while (top <= bottom && left <= right)
    {
        for (int c = left; c <= right; c++) result.Add(m[top][c]);
        top++;
        for (int r = top; r <= bottom; r++) result.Add(m[r][right]);
        right--;
        if (top <= bottom)
        {
            for (int c = right; c >= left; c--) result.Add(m[bottom][c]);
            bottom--;
        }
        if (left <= right)
        {
            for (int r = bottom; r >= top; r--) result.Add(m[r][left]);
            left++;
        }
    }
    return result;
}
```

O(rows · cols) time, O(1) extra space besides output. The two `if` checks prevent double-counting a single remaining row or column.

## 7. Kadane's Algorithm: Maximum Subarray Sum

**Problem:** find the contiguous subarray with the largest sum.

**Intuition:** walk left to right keeping `cur` = best sum of a subarray **ending here**. At each element, either extend the previous subarray or start fresh: `cur = max(x, cur + x)`. If the running sum is negative, it can only hurt, so drop it. Track the global best.

```text
a = [-2, 1, -3, 4, -1, 2, 1, -5, 4]

i  x    cur = max(x, cur + x)     best
0  -2   -2                        -2
1  1    max(1, -1)  = 1           1
2  -3   max(-3, -2) = -2          1
3  4    max(4, 2)   = 4           4
4  -1   max(-1, 3)  = 3           4
5  2    max(2, 5)   = 5           5
6  1    max(1, 6)   = 6           6     <- subarray [4, -1, 2, 1]
7  -5   max(-5, 1)  = 1           6
8  4    max(4, 5)   = 5           6
Answer: 6
```

```csharp
static (int Sum, int Start, int End) MaxSubarray(int[] a)
{
    ArgumentOutOfRangeException.ThrowIfZero(a.Length);
    int best = a[0], cur = a[0];
    int start = 0, bestStart = 0, bestEnd = 0;

    for (int i = 1; i < a.Length; i++)
    {
        if (cur + a[i] < a[i]) { cur = a[i]; start = i; }   // start fresh
        else cur += a[i];                                    // extend

        if (cur > best) { best = cur; bestStart = start; bestEnd = i; }
    }
    return (best, bestStart, bestEnd);
}
// [-2,1,-3,4,-1,2,1,-5,4] -> (6, 3, 6)
```

**Complexity:** O(n) time, O(1) space. Brute force over all subarrays is O(n²) (O(n³) if summing each from scratch).

**Edge cases:** all negative (answer is the largest single element; initialising `best = 0` would be wrong), single element, overflow (use `long` for large values).

**Variations:** maximum product subarray (track max and min, since a negative flips them), maximum circular subarray (max of Kadane and total - minimum subarray), best time to buy and sell stock (Kadane on daily differences). Kadane is a tiny dynamic programming solution: see Dynamic Programming I: Foundations.

## 8. Dutch National Flag (Three-way Partition)

**Problem:** sort an array containing only 0, 1 and 2 in a single pass, in place. Generalises to partitioning around a pivot into `< pivot`, `== pivot`, `> pivot` (used in 3-way quicksort).

**Pointers:** `low` = next slot for 0, `mid` = current element, `high` = next slot for 2.
Invariant: `[0, low)` are 0s, `[low, mid)` are 1s, `(high, end]` are 2s, `[mid, high]` unknown.

```text
a = [2, 0, 2, 1, 1, 0]
low mid high  a[mid]  action                   array
0   0   5     2       swap mid,high; high--    [0,0,2,1,1,2]
0   0   4     0       swap low,mid; low++,mid++ [0,0,2,1,1,2]
1   1   4     0       swap low,mid; low++,mid++ [0,0,2,1,1,2]
2   2   4     2       swap mid,high; high--    [0,0,1,1,2,2]
2   2   3     1       mid++                    [0,0,1,1,2,2]
2   3   3     1       mid++                    [0,0,1,1,2,2]
2   4   3     stop (mid > high)
```

```csharp
static void SortColors(int[] a)
{
    int low = 0, mid = 0, high = a.Length - 1;
    while (mid <= high)
    {
        switch (a[mid])
        {
            case 0: (a[low], a[mid]) = (a[mid], a[low]); low++; mid++; break;
            case 1: mid++; break;
            default: (a[mid], a[high]) = (a[high], a[mid]); high--; break;   // don't advance mid
        }
    }
}
```

**Why not advance `mid` after swapping with `high`?** The element swapped in from `high` has not been examined yet.

**Complexity:** O(n) time, single pass, O(1) space. Counting sort (count 0s, 1s, 2s then overwrite) is also O(n) but takes two passes.

**Claims flavour:** partition claims into "low" (< 50000), "medium", "high" (> 100000) risk bands in one pass with the same three pointers.

## 9. Practice Problems

### 1. Rotate array (Medium)

Rotate an array to the right by k steps in place, where k can exceed the length.

**Approach:** reversal trick from section 5 with `k %= n`.

```csharp
static void Rotate(int[] nums, int k)
{
    int n = nums.Length;
    if (n == 0) return;
    k %= n;
    Array.Reverse(nums);
    Array.Reverse(nums, 0, k);
    Array.Reverse(nums, k, n - k);
}
// [1001,1002,1003,1004,1005], k = 7 (=2) -> [1004,1005,1001,1002,1003]
```

**Complexity:** O(n) time, O(1) space.

### 2. Move zeros (Easy)

Move all zeros to the end while keeping the relative order of the other elements, in place.

**Approach:** write pointer; copy non-zeros forward, then fill the rest with zeros (fewer writes than swapping when zeros are rare).

```csharp
static void MoveZeroes(int[] nums)
{
    int w = 0;
    foreach (int x in nums)
        if (x != 0) nums[w++] = x;
    nums.AsSpan(w).Clear();
}
// [0,45000,0,30000,15000] -> [45000,30000,15000,0,0]
```

**Complexity:** O(n) time, O(1) space.

### 3. Maximum subarray sum (Medium)

Given daily net claim changes (positive and negative), find the largest total over any run of consecutive days.

**Approach:** Kadane's algorithm (section 7).

```csharp
static long MaxSubArray(int[] nums)
{
    long best = nums[0], cur = nums[0];
    for (int i = 1; i < nums.Length; i++)
    {
        cur = Math.Max(nums[i], cur + nums[i]);
        best = Math.Max(best, cur);
    }
    return best;
}
// [-2,1,-3,4,-1,2,1,-5,4] -> 6 ; [-3,-1,-2] -> -1
```

**Complexity:** O(n) time, O(1) space.

### 4. Spiral matrix (Medium)

Return all elements of an m × n matrix in clockwise spiral order.

**Approach:** four shrinking boundaries (section 6).

```text
[[1,2,3],[4,5,6],[7,8,9]] -> 1 2 3 6 9 8 7 4 5
```

```csharp
// Use SpiralOrder from section 6
var result = SpiralOrder([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);   // [1,2,3,6,9,8,7,4,5]
```

**Complexity:** O(m · n) time, O(1) extra space.

### 5. Product of array except self (Medium)

Return an array where each position holds the product of all other elements, without using division, in O(n).

**Approach:** answer[i] = (product of everything left of i) × (product of everything right of i). Fill left products in a first pass, then multiply by a running right product in a reverse pass.

```text
a      = [1, 2, 3, 4]
left   = [1, 1, 2, 6]        prefix products before i
right  =  24 12 4  1         suffix products after i (running variable)
answer = [24, 12, 8, 6]
```

```csharp
static int[] ProductExceptSelf(int[] a)
{
    int n = a.Length;
    var ans = new int[n];
    ans[0] = 1;
    for (int i = 1; i < n; i++) ans[i] = ans[i - 1] * a[i - 1];   // left products

    int right = 1;
    for (int i = n - 1; i >= 0; i--)
    {
        ans[i] *= right;
        right *= a[i];
    }
    return ans;
}
// [1,2,3,4] -> [24,12,8,6] ; [0,1,2] -> [2,0,0]
```

**Complexity:** O(n) time, O(1) extra space (the output array does not count). Handles zeros naturally; division-based solutions break on zeros. This is a prefix/suffix technique, covered more in Prefix Sums & Difference Arrays.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Arrays are contiguous: O(1) access by index, cache friendly, fixed size.
- Insert/delete in the middle is O(n) because elements shift.
- `List<T>` is a dynamic array: amortised O(1) append, O(n) insert at front.
- `Span<T>` slices without copying but lives only on the stack; `Memory<T>` can be stored and awaited.
- Ranges on arrays (`a[1..3]`) copy; ranges on spans (`a.AsSpan()[1..3]`) do not.
- Prefer jagged `int[][]` for DSA grids; iterate rows in the outer loop.
- Rotate by k: reverse all, reverse first k, reverse rest; remember `k %= n`.
- Read/write pointers solve move-zeros, remove-duplicates and in-place filtering.
- Rotate matrix clockwise = transpose + reverse each row.
- Kadane: `cur = max(x, cur + x)`; initialise with the first element so all-negative arrays work.
- Dutch national flag: three pointers; don't advance `mid` after swapping with `high`.

**Cheat sheet**

```csharp
// Swap / reverse / rotate
(a[i], a[j]) = (a[j], a[i]);
a.AsSpan().Reverse();
k %= n; Array.Reverse(a); Array.Reverse(a, 0, k); Array.Reverse(a, k, n - k);

// Read/write pointer filter
int w = 0; foreach (var x in a) if (Keep(x)) a[w++] = x;

// Kadane
int cur = a[0], best = a[0];
for (int i = 1; i < a.Length; i++) { cur = Math.Max(a[i], cur + a[i]); best = Math.Max(best, cur); }

// Dutch flag
int lo = 0, mid = 0, hi = a.Length - 1;
while (mid <= hi)
{
    if (a[mid] == 0) { (a[lo], a[mid]) = (a[mid], a[lo]); lo++; mid++; }
    else if (a[mid] == 1) mid++;
    else { (a[mid], a[hi]) = (a[hi], a[mid]); hi--; }   // don't use ++/-- inside tuple swaps
}

// Grid
int rows = g.Length, cols = g[0].Length;
ReadOnlySpan<(int, int)> dirs = [(-1, 0), (1, 0), (0, -1), (0, 1)];
bool InBounds(int r, int c) => r >= 0 && r < rows && c >= 0 && c < cols;

// Spans
Span<int> slice = a.AsSpan(start, length);
Span<int> buf = stackalloc int[26];
int pos = Array.BinarySearch(sorted, x); int insertAt = pos >= 0 ? pos : ~pos;
```

**Checklist**

- [ ] Explain why array indexing is O(1) and middle insertion is O(n)
- [ ] Compare `T[]`, `List<T>`, `Span<T>`, `Memory<T>` and `ArraySegment<T>`
- [ ] Know when an array range copies vs a span range does not
- [ ] Choose between `int[,]` and `int[][]`
- [ ] Rotate an array by k in O(1) space
- [ ] Move zeros with a read/write pointer
- [ ] Rotate a matrix 90° and print it in spiral order
- [ ] Write Kadane's algorithm and handle the all-negative case
- [ ] Write the Dutch national flag partition from memory

**Interview questions (short answers)**

1. **Why is array access O(1)?** The address is base + index × element size, computed directly.
2. **Why are arrays faster than linked lists in practice?** Contiguous memory gives good CPU cache locality; linked nodes are scattered.
3. **Array vs `List<T>`?** Array is fixed size; `List<T>` wraps an array and grows by doubling, giving amortised O(1) appends.
4. **What is `Span<T>`?** A stack-only `ref struct` view over contiguous memory that allows slicing without allocation.
5. **`Span<T>` vs `Memory<T>`?** `Memory<T>` can be stored in fields and used across `await`; `Span<T>` cannot but is faster.
6. **Rectangular vs jagged arrays?** `int[,]` is one block with equal rows; `int[][]` is an array of arrays with independent lengths, usually faster in .NET.
7. **How do you rotate an array by k in O(1) space?** Reverse the whole array, then the first k elements, then the remaining n - k.
8. **What does `Array.BinarySearch` return when the item is missing?** The bitwise complement of the insertion index (a negative number).
9. **Explain Kadane's algorithm.** Keep the best sum ending at the current index (extend or restart) and the best overall; O(n), O(1).
10. **Why initialise Kadane with `a[0]` instead of 0?** So an all-negative array returns its largest element rather than 0.
11. **What is the Dutch national flag problem?** Three-way partitioning of 0s, 1s and 2s in one pass using low, mid and high pointers.
12. **How do you rotate a matrix 90° clockwise in place?** Transpose, then reverse each row.
13. **How do you compute product except self without division?** Multiply prefix products by suffix products in two passes.
14. **Does `Array.Resize` resize in place?** No; it allocates a new array and copies, O(n).
15. **Is `Array.Sort` stable?** No, it is introsort; use LINQ `OrderBy` (stable) or add a tie-breaker index when stability matters.
