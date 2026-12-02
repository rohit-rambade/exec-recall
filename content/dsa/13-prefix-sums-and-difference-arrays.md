# Prefix Sums & Difference Arrays

Precompute running totals once so that every range-sum query becomes O(1), and flip the idea around (difference arrays) so that every range update becomes O(1). Covers 1D and 2D prefix sums, prefix sum + hash map, prefix XOR, prefix/suffix products and difference arrays.

## 1. The Idea: Pay Once, Query Forever

A **prefix sum** array stores, at each position, the sum of all elements before it. Any contiguous range sum is then the difference of two prefix values.

```text
nums   =    [45, 120, 30, 85, 250, 60, 15]        (claim amounts in thousands, IDs 1001..1007)
index        0    1    2   3    4   5   6

prefix = [0, 45, 165, 195, 280, 530, 590, 605]    (size n + 1)
index     0   1    2    3    4    5    6    7

prefix[i] = sum of nums[0 .. i-1]
sum(nums[l .. r]) = prefix[r + 1] - prefix[l]
```

**Why it works:** `prefix[r + 1]` is the sum of `nums[0..r]`, and `prefix[l]` is the sum of `nums[0..l-1]`. Subtracting removes everything before `l`.

| Approach | Build | One query | q queries |
| --- | --- | --- | --- |
| Loop over the range every time | none | O(n) | O(q * n) |
| Prefix sum array | O(n) | O(1) | O(n + q) |

**When to think "prefix sum"**

- Many range-sum queries on an array that does not change.
- "Count / find subarrays whose sum equals / is divisible by k" (prefix sum + hash map).
- "Balance point", "pivot", "equal left and right" problems.
- Range updates applied in bulk and read at the end (difference array).
- If the array changes between queries, use a Fenwick tree or segment tree instead (see Advanced Trees: Segment Trees & Fenwick Trees).

## 2. Building a Prefix Array (size n + 1 convention)

Use an array one longer than the input with `prefix[0] = 0`. This removes the special case for ranges that start at index 0.

```csharp
namespace Dsa.PrefixSums;

public static class Prefix
{
    public static long[] Build(ReadOnlySpan<int> nums)
    {
        var prefix = new long[nums.Length + 1];      // long: sums of ints can overflow int
        for (int i = 0; i < nums.Length; i++)
            prefix[i + 1] = prefix[i] + nums[i];
        return prefix;
    }

    // Inclusive range [l, r]
    public static long RangeSum(long[] prefix, int l, int r) => prefix[r + 1] - prefix[l];
}
```

**Dry run** on `[45, 120, 30, 85, 250, 60, 15]`

```text
i | nums[i] | prefix[i] | prefix[i+1] = prefix[i] + nums[i]
--+---------+-----------+----------------------------------
0 |   45    |     0     |   45
1 |  120    |    45     |  165
2 |   30    |   165     |  195
3 |   85    |   195     |  280
4 |  250    |   280     |  530
5 |   60    |   530     |  590
6 |   15    |   590     |  605

Query: total of claims 1003..1005 (indexes 2..4)
  prefix[5] - prefix[2] = 530 - 165 = 365      (30 + 85 + 250 = 365, correct)
Query: whole array (0..6) = prefix[7] - prefix[0] = 605
```

**Size n vs size n + 1**

| Convention | Formula for sum(l..r) | Edge case |
| --- | --- | --- |
| `prefix[i]` = sum of `nums[0..i]` (size n) | `prefix[r] - (l > 0 ? prefix[l - 1] : 0)` | Needs a branch for `l = 0` |
| `prefix[i]` = sum of `nums[0..i-1]` (size n + 1) | `prefix[r + 1] - prefix[l]` | None; preferred |

**In-place running total** (when you do not need the original array): `for (int i = 1; i < a.Length; i++) a[i] += a[i - 1];`

**LINQ one-liner (for scripts, not hot paths)**

```csharp
int[] amounts = [45, 120, 30, 85, 250, 60, 15];
long running = 0;
long[] runningTotals = [.. amounts.Select(a => running += a)];   // [45, 165, 195, 280, 530, 590, 605]
```

## 3. Range Sum Queries: Running Totals of Claims

A class that answers "total claim amount between position l and r" in O(1) after O(n) setup.

```csharp
public sealed class ClaimTotals
{
    private readonly long[] _prefix;

    public ClaimTotals(IReadOnlyList<int> amounts)
    {
        _prefix = new long[amounts.Count + 1];
        for (int i = 0; i < amounts.Count; i++)
            _prefix[i + 1] = _prefix[i] + amounts[i];
    }

    public long SumRange(int l, int r)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(l);
        ArgumentOutOfRangeException.ThrowIfGreaterThanOrEqual(r, _prefix.Length - 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(l, r);
        return _prefix[r + 1] - _prefix[l];
    }

    public double Average(int l, int r) => (double)SumRange(l, r) / (r - l + 1);
}

var totals = new ClaimTotals([45000, 120000, 30000, 85000, 250000, 60000, 15000]);
Console.WriteLine(totals.SumRange(0, 2));   // 195000  (claims 1001..1003)
Console.WriteLine(totals.Average(3, 6));    // 102500  (85000 + 250000 + 60000 + 15000) / 4
```

**Complexity:** O(n) time and O(n) space to build, O(1) per query.

**Edge cases:** empty array (prefix = `[0]`, no valid query), negative numbers (still works), overflow (use `long`), invalid ranges (validate).

## 4. Prefix Sum + Hash Map

For "how many subarrays sum to k", a sliding window fails when numbers can be negative. Instead:

```text
sum(nums[j+1 .. i]) = prefix(i) - prefix(j) = k
=> prefix(j) = prefix(i) - k
```

While scanning, keep a dictionary `prefix value -> how many times seen`. At each index, the number of subarrays ending here with sum `k` equals the count of `currentSum - k` seen so far. Seed the map with `{0: 1}` so subarrays starting at index 0 are counted.

### Count subarrays with sum k

```csharp
public static int SubarraySum(int[] nums, int k)
{
    var seen = new Dictionary<long, int> { [0] = 1 };
    long sum = 0;
    int count = 0;
    foreach (int x in nums)
    {
        sum += x;
        if (seen.TryGetValue(sum - k, out int c)) count += c;
        seen[sum] = seen.GetValueOrDefault(sum) + 1;    // add AFTER the lookup
    }
    return count;
}
```

**Dry run:** `nums = [1, 2, 1, 2, 1]`, `k = 3`

```text
i | x | sum | need = sum-k | seen[need] | count | seen after
--+---+-----+--------------+------------+-------+--------------------------
- | - |  0  |      -       |     -      |   0   | {0:1}
0 | 1 |  1  |     -2       |     0      |   0   | {0:1, 1:1}
1 | 2 |  3  |      0       |     1      |   1   | {0:1, 1:1, 3:1}
2 | 1 |  4  |      1       |     1      |   2   | {.., 4:1}
3 | 2 |  6  |      3       |     1      |   3   | {.., 6:1}
4 | 1 |  7  |      4       |     1      |   4   | {.., 7:1}
Answer: 4   ([1,2], [2,1], [1,2], [2,1])
```

**Why add after the lookup?** With `k = 0` you would otherwise count the empty subarray ending at the current index.

### Longest subarray with sum k

Store the **first** index each prefix sum appears (seed `{0: -1}`). Later occurrences would only give shorter subarrays, so never overwrite.

```csharp
public static int LongestSubarrayWithSum(int[] nums, int k)
{
    var firstIndex = new Dictionary<long, int> { [0] = -1 };
    long sum = 0;
    int best = 0;
    for (int i = 0; i < nums.Length; i++)
    {
        sum += nums[i];
        if (firstIndex.TryGetValue(sum - k, out int j)) best = Math.Max(best, i - j);
        firstIndex.TryAdd(sum, i);                      // keep the earliest index only
    }
    return best;
}

LongestSubarrayWithSum([1, -1, 5, -2, 3], 3);   // 4  ([1, -1, 5, -2])
```

**Variations**

| Problem | Map key | Map value |
| --- | --- | --- |
| Count subarrays with sum k | prefix sum | count |
| Longest subarray with sum k | prefix sum | first index |
| Subarray sum divisible by k | `((sum % k) + k) % k` | count |
| Equal 0s and 1s | prefix sum with 0 mapped to -1 | first index |
| Continuous subarray (length >= 2) with sum multiple of k | `sum % k` | first index |

**Complexity:** O(n) time, O(n) space for the dictionary.

## 5. Prefix XOR

XOR is its own inverse (`a ^ a = 0`), so it behaves like subtraction for prefix arrays.

```text
px[i] = nums[0] ^ nums[1] ^ ... ^ nums[i-1],   px[0] = 0
xor(nums[l .. r]) = px[r + 1] ^ px[l]
```

```csharp
public static int[] BuildPrefixXor(int[] nums)
{
    var px = new int[nums.Length + 1];
    for (int i = 0; i < nums.Length; i++) px[i + 1] = px[i] ^ nums[i];
    return px;
}

int[] a = [1, 3, 4, 8];
var px = BuildPrefixXor(a);            // [0, 1, 2, 6, 14]
int q = px[3] ^ px[1];                 // xor of a[1..2]: 6 ^ 1 = 7  (and 3 ^ 4 = 7)
```

**Use cases:** XOR range queries, "count subarrays with XOR equal to k" (same hash-map trick with `px ^ k` instead of `sum - k`), and finding a subarray whose XOR is zero (two equal prefix XORs). See Bit Manipulation for XOR properties.

Prefix products also work, but division breaks on zeros, so for products use the prefix/suffix approach in section 8.

## 6. 2D Prefix Sums (Matrix Region Sum)

`P[r][c]` = sum of the rectangle from `(0, 0)` to `(r-1, c-1)`, with an extra row and column of zeros.

**Build (inclusion-exclusion):**

```text
P[r+1][c+1] = M[r][c] + P[r][c+1] + P[r+1][c] - P[r][c]
                         (above)     (left)      (counted twice)
```

**Query rectangle (r1, c1) to (r2, c2):**

```text
         c1        c2
      +--------+--------+
      |   D    |   B    |          sum = Total - B_strip - C_strip + D
 r1   +--------+--------+
      |   C    | TARGET |          Total = P[r2+1][c2+1]
 r2   +--------+--------+          above = P[r1][c2+1]   (D + B)
                                   left  = P[r2+1][c1]   (D + C)
sum = P[r2+1][c2+1] - P[r1][c2+1] - P[r2+1][c1] + P[r1][c1]
                                   D was subtracted twice, so add it back once
```

```csharp
public sealed class Matrix2DSum
{
    private readonly long[,] _p;

    public Matrix2DSum(int[,] m)
    {
        int rows = m.GetLength(0), cols = m.GetLength(1);
        _p = new long[rows + 1, cols + 1];
        for (int r = 0; r < rows; r++)
            for (int c = 0; c < cols; c++)
                _p[r + 1, c + 1] = m[r, c] + _p[r, c + 1] + _p[r + 1, c] - _p[r, c];
    }

    public long Region(int r1, int c1, int r2, int c2) =>
        _p[r2 + 1, c2 + 1] - _p[r1, c2 + 1] - _p[r2 + 1, c1] + _p[r1, c1];
}
```

**Dry run**

```text
M =  1 2 3          P (4 x 4) =  0  0  0  0
     4 5 6                       0  1  3  6
     7 8 9                       0  5 12 21
                                 0 12 27 45

P[2][2] = M[1][1] + P[1][2] + P[2][1] - P[1][1] = 5 + 3 + 5 - 1 = 12   (1+2+4+5)

Region (1,1) to (2,2) = 5 + 6 + 8 + 9 = 28
  = P[3][3] - P[1][3] - P[3][1] + P[1][1]
  = 45      - 6       - 12      + 1        = 28
```

**Complexity:** O(R * C) build, O(1) per query, O(R * C) extra space.

**Uses:** image processing (box blur), heat maps of claims by region and month, "count 1s in a sub-grid", maximal square/rectangle variants.

## 7. Difference Arrays: O(1) Range Updates

The inverse of a prefix sum. To add `v` to every element in `[l, r]`:

```text
diff[l]     += v      // start adding v from l
diff[r + 1] -= v      // stop adding it after r
```

After all updates, take the prefix sum of `diff` to get the final array. Each update is O(1); the final rebuild is O(n).

**Flight / room booking example:** flights numbered 1..5; each booking `(first, last, seats)` reserves seats on every flight in the range. How many seats are booked per flight?

```csharp
public static int[] CorpFlightBookings(int[][] bookings, int n)
{
    var diff = new int[n + 1];                    // extra slot absorbs r + 1 = n
    foreach (var b in bookings)
    {
        int l = b[0] - 1, r = b[1] - 1, seats = b[2];   // convert to 0-based
        diff[l] += seats;
        diff[r + 1] -= seats;
    }
    var result = new int[n];
    int running = 0;
    for (int i = 0; i < n; i++)
    {
        running += diff[i];
        result[i] = running;
    }
    return result;
}
```

**Dry run:** bookings `[[1,2,10], [2,3,20], [2,5,25]]`, `n = 5`

```text
booking (1,2,10): diff[0] += 10, diff[2] -= 10  -> [10,  0, -10,   0, 0,   0]
booking (2,3,20): diff[1] += 20, diff[3] -= 20  -> [10, 20, -10, -20, 0,   0]
booking (2,5,25): diff[1] += 25, diff[5] -= 25  -> [10, 45, -10, -20, 0, -25]

prefix of diff[0..4]: 10, 55, 45, 25, 25
Answer: [10, 55, 45, 25, 25]
```

**Applying updates on top of an existing array:** build `diff[0] = a[0]`, `diff[i] = a[i] - a[i-1]`, apply updates, then prefix-sum back.

**2D difference array:** to add `v` to rectangle `(r1,c1)-(r2,c2)`: `d[r1][c1] += v; d[r1][c2+1] -= v; d[r2+1][c1] -= v; d[r2+1][c2+1] += v;` then take a 2D prefix sum.

| Operation mix | Best tool |
| --- | --- |
| Many range queries, no updates | Prefix sum |
| Many range updates, one read at the end | Difference array |
| Point updates mixed with range queries | Fenwick tree |
| Range updates mixed with range queries | Segment tree with lazy propagation |

**Uses:** car pooling capacity check, meeting rooms in use per minute, "how many claims are open on each day" (add 1 at the open date, subtract 1 the day after closing), sweep-line problems.

## 8. Product of Array Except Self (Prefix and Suffix Products)

For each index, return the product of all other elements without using division (division fails with zeros).

**Idea:** `answer[i] = (product of everything left of i) * (product of everything right of i)`. Fill left products into the output, then sweep right-to-left with a running suffix product.

```csharp
public static int[] ProductExceptSelf(int[] nums)
{
    int n = nums.Length;
    var answer = new int[n];
    answer[0] = 1;
    for (int i = 1; i < n; i++) answer[i] = answer[i - 1] * nums[i - 1];   // prefix products

    int suffix = 1;
    for (int i = n - 1; i >= 0; i--)
    {
        answer[i] *= suffix;
        suffix *= nums[i];
    }
    return answer;
}
```

**Dry run:** `nums = [1, 2, 3, 4]`

```text
Left pass  (answer = prefix products):   [1, 1, 2, 6]
Right pass:
  i=3: answer[3] = 6 * 1  = 6,   suffix = 4
  i=2: answer[2] = 2 * 4  = 8,   suffix = 12
  i=1: answer[1] = 1 * 12 = 12,  suffix = 24
  i=0: answer[0] = 1 * 24 = 24,  suffix = 24
Answer: [24, 12, 8, 6]
```

**Complexity:** O(n) time, O(1) extra space (the output array does not count).

**Same pattern elsewhere:** trapping rain water (prefix max + suffix max), "max of left part vs min of right part" partition checks, candy distribution (left pass + right pass).

## 9. Practice Problems

### 1. Range Sum Query, Immutable (Easy)

Given an integer array that never changes, answer many queries "sum of elements from index `l` to `r` inclusive".

**Approach:** size n + 1 prefix array; each query is `prefix[r + 1] - prefix[l]`.

```csharp
public sealed class NumArray
{
    private readonly int[] _prefix;
    public NumArray(int[] nums)
    {
        _prefix = new int[nums.Length + 1];
        for (int i = 0; i < nums.Length; i++) _prefix[i + 1] = _prefix[i] + nums[i];
    }
    public int SumRange(int left, int right) => _prefix[right + 1] - _prefix[left];
}

var na = new NumArray([-2, 0, 3, -5, 2, -1]);
na.SumRange(0, 2);   // 1
na.SumRange(2, 5);   // -1
na.SumRange(0, 5);   // -3
```

**Complexity:** O(n) build, O(1) per query, O(n) space.

### 2. Subarray Sum Equals K (Medium)

Count the contiguous subarrays whose elements add up to `k`. Values may be negative, so a sliding window does not work.

**Approach:** prefix sum + dictionary of counts seeded with `{0: 1}` (section 4).

```csharp
public static int SubarraySumEqualsK(int[] nums, int k)
{
    var seen = new Dictionary<int, int> { [0] = 1 };
    int sum = 0, count = 0;
    foreach (int x in nums)
    {
        sum += x;
        count += seen.GetValueOrDefault(sum - k);
        seen[sum] = seen.GetValueOrDefault(sum) + 1;
    }
    return count;
}

SubarraySumEqualsK([1, 1, 1], 2);    // 2
SubarraySumEqualsK([1, 2, 3], 3);    // 2   ([1,2] and [3])
```

**Complexity:** O(n) time, O(n) space.

### 3. Contiguous Array: Equal 0s and 1s (Medium)

Given a binary array, find the length of the longest contiguous subarray with the same number of 0s and 1s.

**Approach:** treat 0 as -1. Equal counts means the subarray sums to 0, which means two equal prefix sums. Store the first index of each prefix sum, seeded with `{0: -1}`.

```csharp
public static int FindMaxLength(int[] nums)
{
    var first = new Dictionary<int, int> { [0] = -1 };
    int sum = 0, best = 0;
    for (int i = 0; i < nums.Length; i++)
    {
        sum += nums[i] == 0 ? -1 : 1;
        if (first.TryGetValue(sum, out int j)) best = Math.Max(best, i - j);
        else first[sum] = i;
    }
    return best;
}
```

```text
nums   = [0, 1, 1, 0, 1, 1, 1, 0]
as +-1 = [-1, 1, 1, -1, 1, 1, 1, -1]
sum    = [-1, 0, 1, 0, 1, 2, 3, 2]
i=1: sum 0 seen at -1 -> length 2
i=3: sum 0 seen at -1 -> length 4   (best)
i=4: sum 1 seen at 2  -> length 2
i=7: sum 2 seen at 5  -> length 2
Answer: 4
```

**Complexity:** O(n) time, O(n) space (an `int[2n + 1]` array indexed by `sum + n` avoids hashing).

### 4. Range Addition with a Difference Array (Medium)

Start with an array of `length` zeros. Apply updates `(start, end, inc)` that add `inc` to every index in `[start, end]`. Return the final array.

**Approach:** difference array (section 7), then one prefix pass.

```csharp
public static int[] GetModifiedArray(int length, int[][] updates)
{
    var diff = new int[length + 1];
    foreach (var u in updates)
    {
        diff[u[0]] += u[2];
        diff[u[1] + 1] -= u[2];
    }
    var result = new int[length];
    int running = 0;
    for (int i = 0; i < length; i++) result[i] = running += diff[i];
    return result;
}

GetModifiedArray(5, [[1, 3, 2], [2, 4, 3], [0, 2, -2]]);   // [-2, 0, 3, 5, 3]
```

```text
after [1,3,+2]:  diff = [ 0, 2, 0, 0, -2, 0]
after [2,4,+3]:  diff = [ 0, 2, 3, 0, -2, -3]
after [0,2,-2]:  diff = [-2, 2, 3, 2, -2, -3]
prefix:          [-2, 0, 3, 5, 3]
```

**Complexity:** O(n + u) time, O(n) space, versus O(n * u) for naive updates.

### 5. 2D Range Sum Query, Immutable (Medium)

Given a matrix that never changes, answer many queries for the sum of a sub-rectangle `(row1, col1)` to `(row2, col2)`.

**Approach:** 2D prefix sum with a padding row and column (section 6).

```csharp
public sealed class NumMatrix
{
    private readonly int[,] _p;
    public NumMatrix(int[][] matrix)
    {
        int rows = matrix.Length, cols = rows == 0 ? 0 : matrix[0].Length;
        _p = new int[rows + 1, cols + 1];
        for (int r = 0; r < rows; r++)
            for (int c = 0; c < cols; c++)
                _p[r + 1, c + 1] = matrix[r][c] + _p[r, c + 1] + _p[r + 1, c] - _p[r, c];
    }
    public int SumRegion(int r1, int c1, int r2, int c2) =>
        _p[r2 + 1, c2 + 1] - _p[r1, c2 + 1] - _p[r2 + 1, c1] + _p[r1, c1];
}

var nm = new NumMatrix([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
nm.SumRegion(1, 1, 2, 2);   // 28
nm.SumRegion(0, 0, 0, 2);   // 6
```

**Complexity:** O(R * C) build, O(1) per query.

### 6. Find Pivot Index (Easy)

Return the leftmost index where the sum of elements strictly to the left equals the sum strictly to the right; return -1 if none.

**Approach:** compute the total once. Walking left to right, `right = total - left - nums[i]`. No prefix array is needed, just a running left sum.

```csharp
public static int PivotIndex(int[] nums)
{
    int total = nums.Sum(), left = 0;
    for (int i = 0; i < nums.Length; i++)
    {
        if (left == total - left - nums[i]) return i;
        left += nums[i];
    }
    return -1;
}

PivotIndex([1, 7, 3, 6, 5, 6]);   // 3   (1+7+3 = 11 = 5+6)
PivotIndex([1, 2, 3]);            // -1
PivotIndex([2, 1, -1]);           // 0   (left = 0, right = 1 + -1 = 0)
```

**Complexity:** O(n) time, O(1) space.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `prefix[i]` = sum of the first `i` elements; `sum(l..r) = prefix[r + 1] - prefix[l]`.
- Use the size n + 1 convention to avoid the `l == 0` special case.
- Use `long` for prefix sums of `int` data; claim amounts and large inputs overflow quickly.
- Prefix sums only help when the array is static. Mixed updates and queries need a Fenwick or segment tree.
- Prefix sum + hash map handles negative numbers; sliding window only works for non-negative values.
- Seed the map with `{0: 1}` for counting and `{0: -1}` for longest-length problems; look up before inserting.
- For longest problems keep the first index (`TryAdd`), never overwrite.
- XOR has an inverse (itself), so prefix XOR works the same way as prefix sums.
- 2D query: total minus top strip minus left strip plus the double-subtracted corner.
- Difference array: `diff[l] += v; diff[r + 1] -= v;` then prefix-sum once at the end.
- Product except self: prefix products times suffix products, no division.

**Cheat sheet**

```csharp
// 1D prefix sum (size n + 1)
var p = new long[n + 1];
for (int i = 0; i < n; i++) p[i + 1] = p[i] + a[i];
long Range(int l, int r) => p[r + 1] - p[l];

// Count subarrays with sum k
var seen = new Dictionary<long, int> { [0] = 1 };
long s = 0; int cnt = 0;
foreach (var x in a) { s += x; cnt += seen.GetValueOrDefault(s - k); seen[s] = seen.GetValueOrDefault(s) + 1; }

// Longest subarray with sum k
var first = new Dictionary<long, int> { [0] = -1 };
// ... if (first.TryGetValue(s - k, out var j)) best = Math.Max(best, i - j); first.TryAdd(s, i);

// 2D prefix sum
P[r + 1, c + 1] = M[r, c] + P[r, c + 1] + P[r + 1, c] - P[r, c];
long Region(int r1, int c1, int r2, int c2) => P[r2 + 1, c2 + 1] - P[r1, c2 + 1] - P[r2 + 1, c1] + P[r1, c1];

// Difference array
var d = new int[n + 1];
d[l] += v; d[r + 1] -= v;                       // per update
for (int i = 0, run = 0; i < n; i++) res[i] = run += d[i];

// Prefix XOR
px[i + 1] = px[i] ^ a[i];   int xr = px[r + 1] ^ px[l];
```

**Checklist**

- [ ] Build a size n + 1 prefix array and answer a range query without off-by-one errors
- [ ] Explain why prefix + hash map works with negative numbers and sliding window does not
- [ ] Know which seed (`{0:1}` or `{0:-1}`) each variant needs
- [ ] Derive the 2D build and query formulas from the inclusion-exclusion picture
- [ ] Apply range updates with a difference array and rebuild the result
- [ ] Solve product-except-self in O(n) without division
- [ ] Map "equal 0s and 1s" to "subarray sum 0"
- [ ] Know when to switch to a Fenwick or segment tree

**Interview questions (short answers)**

1. **What is a prefix sum?** An array where each entry holds the sum of all elements before that position, so any range sum is the difference of two entries.
2. **Time to build and query?** O(n) to build, O(1) per range query, O(n) extra space.
3. **Why use size n + 1?** `prefix[0] = 0` makes `prefix[r + 1] - prefix[l]` work for ranges that start at 0 with no branch.
4. **Why `long` for prefix sums?** The sum of many `int` values can exceed `int.MaxValue` even when each value fits.
5. **How do you count subarrays with sum k?** Scan with a running sum and a map of prefix-sum counts; add `map[sum - k]` at each step; seed `{0: 1}`.
6. **Why not a sliding window for subarray sum k?** With negative numbers, growing the window can decrease the sum, so the shrink/grow decision is not monotonic.
7. **Why insert into the map after the lookup?** Otherwise the current prefix matches itself and counts an empty subarray (wrong when k = 0).
8. **How do you find the longest subarray with sum k?** Store the first index of each prefix sum (seed `{0: -1}`) and maximise `i - first[sum - k]`.
9. **What is a difference array?** An array where `diff[i] = a[i] - a[i-1]`; adding `v` to a range touches only two cells, and a prefix sum restores the values.
10. **When do you prefer a difference array over a segment tree?** When all updates come first and you read the result once at the end.
11. **How does a 2D prefix query work?** `P[r2+1][c2+1] - P[r1][c2+1] - P[r2+1][c1] + P[r1][c1]`; the last term adds back the corner subtracted twice.
12. **Can prefix XOR answer range XOR queries?** Yes, `px[r+1] ^ px[l]`, because XOR is its own inverse.
13. **Why avoid division in product-except-self?** Zeros break it, and the problem often forbids it; prefix and suffix products work in O(n).
14. **What if the array changes between queries?** Rebuilding is O(n) per change; use a Fenwick tree (O(log n) update and query) instead.
15. **How does "subarray sum divisible by k" differ?** The map key is the normalised remainder `((sum % k) + k) % k`, since two equal remainders bound a divisible range.
