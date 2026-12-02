# Two Pointers

Two pointers means walking an array or string with two indices instead of one, so that a nested O(n^2) search becomes a single O(n) pass. This page covers the opposite-ends pattern, the same-direction (fast/slow) pattern, 3Sum with duplicate skipping, merging from the end, and a guide for recognising when the technique applies.

## 1. The Idea and When It Applies

A brute-force pair search checks every `(i, j)`: O(n^2). Two pointers use **structure in the data** (usually sortedness) to discard many pairs at once. Every step moves at least one pointer, and pointers never move backwards, so the total work is O(n).

**Signals that two pointers fit**

- The input is **sorted** (or sorting it first is acceptable: O(n log n)).
- You are looking for a **pair/triplet** with a target sum or difference.
- You must modify an array **in place** with O(1) extra space (remove, compact, partition).
- You compare from **both ends** (palindromes, reversing).
- You merge two sorted sequences.

| Pattern | Pointer start | Pointer movement | Examples |
| --- | --- | --- | --- |
| Opposite ends | `l = 0`, `r = n - 1` | Move towards each other | Pair sum in sorted array, container with most water, palindrome, reverse |
| Same direction (read/write) | Both at 0 (or 1) | `fast` scans every element, `slow` marks the write position | Remove duplicates, move zeros, partition |
| Two inputs | One pointer per array | Advance the one with the smaller (or larger) value | Merge sorted arrays, intersection |

Linked-list fast/slow pointers (middle node, cycle detection) are covered in Linked Lists. Windows whose size changes are covered in Sliding Window.

## 2. Opposite Ends: Pair with Target Sum (Sorted)

**Intuition:** with `l` at the smallest and `r` at the largest value:

- If `a[l] + a[r]` is **too small**, the only way to grow it is to move `l` right (`a[r]` is already the biggest available partner for `a[l]`, so `a[l]` can never be part of an answer).
- If it is **too big**, move `r` left by the same argument.
- If equal, found.

```csharp
namespace Dsa.TwoPointers;

public static class PairSum
{
    public static (int Left, int Right)? Find(int[] sorted, int target)
    {
        int l = 0, r = sorted.Length - 1;
        while (l < r)
        {
            int sum = sorted[l] + sorted[r];
            if (sum == target) return (l, r);
            if (sum < target) l++;
            else r--;
        }
        return null;
    }
}
```

**Dry run: claim amounts sorted ascending, target 105000**

```text
index:   0      1      2      3      4       5       6
amount:  15000  30000  45000  60000  85000   120000  250000

l  r  a[l]   a[r]    sum     action
0  6  15000  250000  265000  too big   -> r--
0  5  15000  120000  135000  too big   -> r--
0  4  15000  85000   100000  too small -> l++
1  4  30000  85000   115000  too big   -> r--
1  3  30000  60000   90000   too small -> l++
2  3  45000  60000   105000  found (claims 1001 and 1006)
```

Time O(n), space O(1). For an **unsorted** array, a hash set (see Hash Tables) is O(n) without sorting; sorting first then two pointers is O(n log n) but O(1) extra space.

**Edge cases:** fewer than 2 elements, no valid pair, duplicates (`[3, 3]` with target 6 works because `l < r`), integer overflow on large sums (use `long`).

## 3. Opposite Ends: Container with Most Water

Heights are vertical lines; pick two lines that, with the x-axis, hold the most water. Area = `min(h[l], h[r]) * (r - l)`.

**Intuition:** start with the widest container. Moving the **taller** line inward can never help (width shrinks and the height is still capped by the shorter line). So always move the **shorter** line, hoping to find a taller one.

```csharp
public static int MaxArea(int[] h)
{
    int l = 0, r = h.Length - 1, best = 0;
    while (l < r)
    {
        best = Math.Max(best, Math.Min(h[l], h[r]) * (r - l));
        if (h[l] < h[r]) l++; else r--;
    }
    return best;
}
```

```text
h = [1,8,6,2,5,4,8,3,7]
l  r  h[l] h[r] area          best  move
0  8  1    7    1*8 = 8       8     l (shorter)
1  8  8    7    7*7 = 49      49    r
1  7  8    3    3*6 = 18      49    r
1  6  8    8    8*5 = 40      49    r (tie: either)
1  5  8    4    4*4 = 16      49    r
...                           49
```

Time O(n), space O(1).

## 4. Opposite Ends: Valid Palindrome

Ignore non-alphanumeric characters and case; compare from both ends.

```csharp
public static bool IsPalindrome(string s)
{
    int l = 0, r = s.Length - 1;
    while (l < r)
    {
        if (!char.IsLetterOrDigit(s[l])) { l++; continue; }
        if (!char.IsLetterOrDigit(s[r])) { r--; continue; }
        if (char.ToLowerInvariant(s[l]) != char.ToLowerInvariant(s[r])) return false;
        l++; r--;
    }
    return true;
}
// "A man, a plan, a canal: Panama" => true;  "race a car" => false;  " " => true
```

Time O(n), space O(1). Variation: "valid palindrome II" (allow deleting one character): on the first mismatch, check whether `s[l+1..r]` or `s[l..r-1]` is a palindrome.

Reversing an array in place is the same skeleton: `(a[l], a[r]) = (a[r], a[l]); l++; r--;`.

## 5. Same Direction: Read/Write Pointers

`fast` (read) visits every element; `slow` (write) points at the next position to keep. Elements before `slow` are the finished result.

### Remove duplicates from a sorted array in place

```csharp
public static int RemoveDuplicates(int[] a)
{
    if (a.Length == 0) return 0;
    int slow = 1;                                  // a[0] is always kept
    for (int fast = 1; fast < a.Length; fast++)
        if (a[fast] != a[slow - 1]) a[slow++] = a[fast];
    return slow;                                   // new logical length
}
```

```text
a = [1,1,2,3,3]
fast  a[fast]  a[slow-1]  action             array        slow
1     1        1          skip               1 1 2 3 3    1
2     2        1          write at 1         1 2 2 3 3    2
3     3        2          write at 2         1 2 3 3 3    3
4     3        3          skip               1 2 3 3 3    3
return 3 -> [1,2,3]
```

**Variation (allow at most 2 copies):** compare with `a[slow - 2]` and start `slow` at 2.

### Move zeros to the end (keep order)

```csharp
public static void MoveZeroes(int[] a)
{
    int slow = 0;
    for (int fast = 0; fast < a.Length; fast++)
        if (a[fast] != 0)
        {
            (a[slow], a[fast]) = (a[fast], a[slow]);   // swap keeps zeros flowing right
            slow++;
        }
}
// [0,1,0,3,12] => [1,3,12,0,0]
```

### Partition (Dutch national flag)

Sort an array of 0s, 1s and 2s in one pass with three pointers: `low` (next 0 position), `mid` (scanner), `high` (next 2 position from the right).

```csharp
public static void SortColors(int[] a)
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
// [2,0,2,1,1,0] => [0,0,1,1,2,2]
```

The same idea partitions claims into "below threshold" / "above threshold" (the Lomuto/Hoare partition step of quicksort, see Sorting Algorithms II: Efficient Sorts).

Time O(n), space O(1) for all three.

## 6. 3Sum: Sorting + Two Pointers + Duplicate Skipping

**Problem:** find all **unique** triplets that sum to 0.

**Intuition:** sort. Fix the first element `a[i]`, then run the opposite-ends pair search on `a[i+1..]` for target `-a[i]`. That is O(n) per `i`, O(n^2) overall, instead of O(n^3).

**Avoiding duplicate triplets:**

1. Skip `i` if `a[i] == a[i-1]` (same first element already handled).
2. After finding a triplet, move `l` past all equal values (and `r` likewise).

```csharp
public static List<int[]> ThreeSum(int[] nums)
{
    var a = nums.ToArray();
    Array.Sort(a);
    var result = new List<int[]>();
    for (int i = 0; i < a.Length - 2; i++)
    {
        if (a[i] > 0) break;                          // smallest is positive: no more zeros
        if (i > 0 && a[i] == a[i - 1]) continue;      // skip duplicate anchor
        int l = i + 1, r = a.Length - 1;
        while (l < r)
        {
            int sum = a[i] + a[l] + a[r];
            if (sum < 0) l++;
            else if (sum > 0) r--;
            else
            {
                result.Add([a[i], a[l], a[r]]);
                l++; r--;
                while (l < r && a[l] == a[l - 1]) l++;   // skip duplicate second
                while (l < r && a[r] == a[r + 1]) r--;   // skip duplicate third
            }
        }
    }
    return result;
}
```

**Dry run on `[-1, 0, 1, 2, -1, -4]` (sorted: `[-4, -1, -1, 0, 1, 2]`)**

```text
i  a[i]  l  r  a[l] a[r] sum  action
0  -4    1  5  -1   2    -3   l++
0  -4    2  5  -1   2    -3   l++
0  -4    3  5   0   2    -2   l++
0  -4    4  5   1   2    -1   l++  -> l == r, next i
1  -1    2  5  -1   2     0   record [-1,-1,2]; l=3, r=4
1  -1    3  4   0   1     0   record [-1,0,1];  l=4, r=3 stop
2  -1    duplicate of a[1] -> skip
3   0    4  5   1   2     3   r-- -> stop
result [[-1,-1,2], [-1,0,1]]
```

Time O(n^2), space O(1) extra besides the output (O(n) for the sorted copy, or sort in place). **Variations:** 3Sum closest (track the best `|sum - target|`), 4Sum (two nested anchors + two pointers, O(n^3)), count triplets with sum < target (when `sum < target`, all `r - l` pairs with this `l` count).

## 7. Merging Two Sorted Arrays from the End

**Problem:** `nums1` has length `m + n` with its first `m` items sorted and `n` empty slots at the end; `nums2` has `n` sorted items. Merge into `nums1` in place.

**Intuition:** merging from the front would overwrite unread `nums1` values. Merge from the **back**: the largest remaining value goes into the last free slot, and the write pointer is always at or behind the free space.

```csharp
public static void Merge(int[] nums1, int m, int[] nums2, int n)
{
    int i = m - 1, j = n - 1, write = m + n - 1;
    while (j >= 0)                                   // once nums2 is done, nums1 is in place
    {
        if (i >= 0 && nums1[i] > nums2[j]) nums1[write--] = nums1[i--];
        else nums1[write--] = nums2[j--];
    }
}
```

```text
nums1 = [1,2,3,0,0,0], m=3; nums2 = [2,5,6], n=3
i  j  write  compare     nums1
2  2  5      3 vs 6 -> 6 [1,2,3,0,0,6]
2  1  4      3 vs 5 -> 5 [1,2,3,0,5,6]
2  0  3      3 vs 2 -> 3 [1,2,3,3,5,6]
1  0  2      2 vs 2 -> 2 (nums2, tie) [1,2,2,3,5,6]
j < 0 stop -> [1,2,2,3,5,6]
```

Time O(m + n), space O(1).

## 8. Decision Guide

| Situation | Use |
| --- | --- |
| Sorted array, find a pair with sum/difference | Opposite ends |
| Unsorted array, find a pair, indices needed | Hash map (Hash Tables), not two pointers |
| Unsorted, values only, O(1) space required | Sort + opposite ends |
| Triplets/quadruplets with a target | Sort + fixed anchor(s) + opposite ends |
| Remove/compact/filter in place, keep order | Same direction read/write |
| Group into 2 or 3 categories in place | Partition (Dutch flag) |
| Palindrome or symmetric check | Opposite ends |
| Two sorted inputs | One pointer per input (merge) |
| Contiguous subarray with a constraint | Sliding Window |
| Linked list middle / cycle | Fast/slow pointers (Linked Lists) |

**Pitfalls**

- Forgetting `l < r` (pairing an element with itself).
- Moving the wrong pointer: always justify why the discarded element cannot be in any answer.
- Skipping duplicates before recording instead of after, which loses valid answers.
- Overflow in `a[l] + a[r]` for large values.

## 9. Practice Problems

### 1. Two Sum II: Sorted Input (Medium)

Given an ascending array, return the 1-based positions of two numbers that add up to the target, using O(1) extra space. Similar to the LeetCode-style "two sum II".

**Approach:** opposite ends (section 2).

```csharp
public static int[] TwoSumSorted(int[] numbers, int target)
{
    int l = 0, r = numbers.Length - 1;
    while (l < r)
    {
        int sum = numbers[l] + numbers[r];
        if (sum == target) return [l + 1, r + 1];
        if (sum < target) l++; else r--;
    }
    return [];
}
// [2,7,11,15], 9 => [1,2];  [2,3,4], 6 => [1,3];  [-1,0], -1 => [1,2]
```

Time O(n), space O(1).

### 2. 3Sum (Medium)

Return all unique triplets that sum to zero.

**Approach:** sort, fix an anchor, opposite-ends search for the remaining pair, skip duplicates (section 6).

```csharp
public static IList<IList<int>> ThreeSum(int[] nums)
{
    Array.Sort(nums);
    var res = new List<IList<int>>();
    for (int i = 0; i < nums.Length - 2 && nums[i] <= 0; i++)
    {
        if (i > 0 && nums[i] == nums[i - 1]) continue;
        int l = i + 1, r = nums.Length - 1;
        while (l < r)
        {
            int s = nums[i] + nums[l] + nums[r];
            if (s < 0) l++;
            else if (s > 0) r--;
            else
            {
                res.Add([nums[i], nums[l], nums[r]]);
                while (l < r && nums[l] == nums[l + 1]) l++;
                while (l < r && nums[r] == nums[r - 1]) r--;
                l++; r--;
            }
        }
    }
    return res;
}
// [-1,0,1,2,-1,-4] => [[-1,-1,2],[-1,0,1]];  [0,0,0,0] => [[0,0,0]];  [0,1,1] => []
```

Time O(n^2), space O(1) extra (sorting in place).

### 3. Container with Most Water (Medium)

Choose two vertical lines that hold the most water together with the x-axis.

**Approach:** start wide, always move the shorter line (section 3).

```csharp
public static int MaxArea(int[] height)
{
    int l = 0, r = height.Length - 1, best = 0;
    while (l < r)
    {
        int area = Math.Min(height[l], height[r]) * (r - l);
        best = Math.Max(best, area);
        if (height[l] < height[r]) l++; else r--;
    }
    return best;
}
// [1,8,6,2,5,4,8,3,7] => 49;  [1,1] => 1
```

Time O(n), space O(1).

### 4. Remove Duplicates from Sorted Array (Easy)

Remove repeated values in place so each appears once; return the new length. Contents beyond that length do not matter.

**Approach:** read/write pointers (section 5).

```csharp
public static int RemoveDuplicates(int[] nums)
{
    if (nums.Length == 0) return 0;
    int write = 1;
    for (int read = 1; read < nums.Length; read++)
        if (nums[read] != nums[write - 1]) nums[write++] = nums[read];
    return write;
}
// [1,1,2] => 2 ([1,2]);  [0,0,1,1,1,2,2,3,3,4] => 5 ([0,1,2,3,4])
```

Time O(n), space O(1).

### 5. Trapping Rain Water (Hard)

Bars of width 1 have given heights; compute how much rain water is trapped between them.

**Approach:** water above bar i is `min(maxLeft, maxRight) - h[i]`. With two pointers, keep `leftMax` and `rightMax`. Whichever side has the smaller max is the bottleneck: process that side, because its water level is fully determined (the other side is guaranteed to be at least as tall).

```csharp
public static int Trap(int[] h)
{
    int l = 0, r = h.Length - 1, leftMax = 0, rightMax = 0, water = 0;
    while (l < r)
    {
        if (h[l] < h[r])
        {
            leftMax = Math.Max(leftMax, h[l]);
            water += leftMax - h[l];
            l++;
        }
        else
        {
            rightMax = Math.Max(rightMax, h[r]);
            water += rightMax - h[r];
            r--;
        }
    }
    return water;
}
```

```text
h = [4,2,0,3,2,5]
l  r  h[l] h[r] side  max     water added  total
0  5  4    5    left  lM=4    0            0
1  5  2    5    left  lM=4    2            2
2  5  0    5    left  lM=4    4            6
3  5  3    5    left  lM=4    1            7
4  5  2    5    left  lM=4    2            9
l == r stop -> 9
```

`[0,1,0,2,1,0,1,3,2,1,2,1]` => 6. Time O(n), space O(1) (the prefix-max arrays version is O(n) space; a monotonic stack version also works, see Stacks).

### 6. Squares of a Sorted Array (Easy)

Given an ascending array that may contain negatives, return the squares in ascending order.

**Approach:** the largest square is at one of the two ends. Compare `|a[l]|` and `|a[r]|`, write the larger square at the back of the result, and move that pointer.

```csharp
public static int[] SortedSquares(int[] a)
{
    var res = new int[a.Length];
    int l = 0, r = a.Length - 1;
    for (int w = a.Length - 1; w >= 0; w--)
    {
        if (Math.Abs(a[l]) > Math.Abs(a[r])) { res[w] = a[l] * a[l]; l++; }
        else { res[w] = a[r] * a[r]; r--; }
    }
    return res;
}
// [-4,-1,0,3,10] => [0,1,9,16,100];  [-7,-3,2,3,11] => [4,9,9,49,121]
```

Time O(n) (versus O(n log n) for square-then-sort), space O(n) for the output.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Two pointers turn O(n^2) pair searches into O(n) by never moving a pointer backwards.
- Opposite ends need a reason to discard an element: sortedness or a bottleneck argument.
- Same-direction read/write pointers give O(1)-space in-place filtering that keeps order.
- 3Sum = sort + anchor + two pointers; skip duplicates for the anchor and after recording.
- Merge into a buffer from the back to avoid overwriting unread data.
- Unsorted pair search with indices: use a hash map, not two pointers.
- Watch for `l < r` versus `l <= r` and overflow on sums.
- Trapping rain water: process the side with the smaller running max.

**Cheat sheet**

```csharp
// Opposite ends
int l = 0, r = a.Length - 1;
while (l < r) { int s = a[l] + a[r]; if (s == t) break; if (s < t) l++; else r--; }

// Read/write (filter in place)
int w = 0;
for (int rd = 0; rd < a.Length; rd++) if (Keep(a[rd])) a[w++] = a[rd];

// Remove duplicates (sorted)
int k = 1; for (int i = 1; i < a.Length; i++) if (a[i] != a[k - 1]) a[k++] = a[i];

// 3Sum skeleton
Array.Sort(a);
for (int i = 0; i < a.Length - 2; i++) { if (i > 0 && a[i] == a[i - 1]) continue; /* l, r search */ }

// Dutch flag
while (mid <= high) { if (a[mid] == 0) Swap(low++, mid++); else if (a[mid] == 1) mid++; else Swap(mid, high--); }

// Merge from end
int i = m - 1, j = n - 1, p = m + n - 1;
while (j >= 0) nums1[p--] = (i >= 0 && nums1[i] > nums2[j]) ? nums1[i--] : nums2[j--];

// Swap with tuple
(a[l], a[r]) = (a[r], a[l]);
```

**Checklist**

- [ ] List the signals that suggest two pointers
- [ ] Prove why moving the smaller-sum pointer is safe in sorted pair sum
- [ ] Solve container with most water and justify moving the shorter line
- [ ] Remove duplicates and move zeros in place with read/write pointers
- [ ] Implement Dutch national flag partition
- [ ] Write 3Sum with correct duplicate skipping and dry run it
- [ ] Merge two sorted arrays in place from the end
- [ ] Solve trapping rain water in O(1) space

**Interview questions (short answers)**

1. **What is the two-pointer technique?** Using two indices that move through the data (towards each other or in the same direction) to avoid nested loops.
2. **Why does it need a sorted array for pair sums?** Sortedness tells you which pointer to move: too small means move left up, too big means move right down.
3. **Complexity of opposite-ends pair search?** O(n) time, O(1) space; O(n log n) if you must sort first.
4. **Two pointers or hash map for two sum?** Unsorted and indices needed: hash map O(n). Sorted, or O(1) space required: two pointers.
5. **How do you avoid duplicate triplets in 3Sum?** Sort, skip equal anchors, and after recording a triplet skip equal values at both pointers.
6. **Complexity of 3Sum?** O(n^2) time, O(1) extra space besides sorting and output.
7. **Why move the shorter line in container with most water?** The area is capped by the shorter line; moving the taller one can only shrink width without raising the cap.
8. **How do you remove elements in place while keeping order?** Read pointer scans; write pointer copies kept elements forward.
9. **What is the Dutch national flag algorithm?** One-pass three-way partition using low, mid and high pointers.
10. **Why merge from the end when merging into nums1?** The free space is at the end, so writing there never overwrites unread values.
11. **How do two pointers relate to sliding window?** A sliding window is a same-direction two-pointer pattern where the region between the pointers is the subject.
12. **How does the two-pointer trapping rain water work?** The side with the smaller max determines its water level, so process that side and move inward.
13. **How do you square a sorted array in O(n)?** The largest square is at an end; fill the result from the back by comparing absolute values.
