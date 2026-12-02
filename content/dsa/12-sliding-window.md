# Sliding Window

A sliding window is a contiguous range `[left, right]` that moves across an array or string, updating its state incrementally instead of recomputing it for every subarray. This page covers fixed-size windows, the variable-size expand/shrink template, counting characters with `Dictionary` or `int[128]`, and the "exactly K = at most K − at most K−1" trick.

## 1. The Idea

Brute force over all subarrays is O(n^2) (or O(n^3) if each sum is recomputed). A window keeps a running summary (sum, counts, distinct count) and updates it in O(1) when an element **enters** on the right or **leaves** on the left. Each element enters once and leaves at most once, so the whole scan is **O(n)**.

```text
amounts: [45 120 30 85 250 60 15]   (thousands), window size 3

[45 120 30] 85 250 60 15            sum 195
 45 [120 30 85] 250 60 15           sum 195 - 45 + 85 = 235
 45 120 [30 85 250] 60 15           sum 235 - 120 + 250 = 365
```

**Signals that a sliding window fits**

- "Contiguous subarray" or "substring" (not subsequence).
- "Longest", "shortest", "maximum", "minimum", "count" of windows satisfying a condition.
- The condition is **monotonic**: growing the window only makes it "more invalid" (or more valid), so shrinking from the left can restore it. This usually requires non-negative numbers for sum conditions.

| Window type | Size | Pointer movement | Examples |
| --- | --- | --- | --- |
| Fixed | Always k | Add `a[i]`, remove `a[i - k]` | Max sum of k, averages, anagram/permutation search |
| Variable, longest valid | Grows/shrinks | Expand right; shrink left while invalid; record after shrinking | Longest substring without repeats, character replacement |
| Variable, shortest valid | Grows/shrinks | Expand right; while valid, record then shrink | Minimum size subarray sum, minimum window substring |
| Counting | Grows/shrinks | Add `right - left + 1` per right | Subarrays with at most K distinct, product less than K |

If numbers can be **negative**, a sum condition is not monotonic; use prefix sums with a hash map instead (see Prefix Sums & Difference Arrays and Hash Tables).

## 2. Fixed-Size Window

### Maximum sum of k consecutive claim amounts

Claims 1001–1007 have amounts 45000, 120000, 30000, 85000, 250000, 60000, 15000. Which 3 consecutive claims have the largest total?

```csharp
namespace Dsa.SlidingWindow;

public static class FixedWindow
{
    public static (long MaxSum, int Start) MaxSumOfK(int[] amounts, int k)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(k);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(k, amounts.Length);

        long sum = 0;
        for (int i = 0; i < k; i++) sum += amounts[i];       // first window
        long best = sum;
        int bestStart = 0;

        for (int i = k; i < amounts.Length; i++)
        {
            sum += amounts[i] - amounts[i - k];              // enter right, leave left
            if (sum > best) { best = sum; bestStart = i - k + 1; }
        }
        return (best, bestStart);
    }
}
```

```csharp
int[] amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
var (max, start) = FixedWindow.MaxSumOfK(amounts, 3);
Console.WriteLine($"{max} from claim {1001 + start}");   // 395000 from claim 1004
```

**Dry run (k = 3)**

```text
i  enters  leaves  window (claims)    sum      best
-  -       -       1001..1003         195000   195000
3  85000   45000   1002..1004         235000   235000
4  250000  120000  1003..1005         365000   365000
5  60000   30000   1004..1006         395000   395000  <- best
6  15000   85000   1005..1007         325000   395000
```

Time O(n), space O(1). Use `long` for sums of large amounts to avoid overflow.

### Moving averages

The same running sum gives the average of every window.

```csharp
public static double[] MovingAverages(int[] values, int k)
{
    var result = new double[values.Length - k + 1];
    long sum = 0;
    for (int i = 0; i < values.Length; i++)
    {
        sum += values[i];
        if (i >= k) sum -= values[i - k];
        if (i >= k - 1) result[i - k + 1] = (double)sum / k;
    }
    return result;
}
// amounts, k = 3 => [65000, 78333.3, 121666.7, 131666.7, 108333.3]
```

The single-loop form (`if (i >= k) remove; if (i >= k - 1) record`) is a handy fixed-window template.

**Fixed window with counts:** finding anagrams or permutations of a pattern is a fixed window of `pattern.Length` with a character count array (see Practice 5).

**Fixed window max/min:** the maximum inside each window needs a monotonic deque (see Queues & Deques).

## 3. Variable-Size Window Template

```csharp
int left = 0, best = 0;
// state: sum, counts, distinct...
for (int right = 0; right < n; right++)
{
    // 1. EXPAND: add a[right] to state

    // 2. SHRINK: while the window is invalid, remove a[left] from state and left++
    while (/* invalid */ false)
    {
        // remove a[left]
        left++;
    }

    // 3. RECORD: window [left, right] is valid
    best = Math.Max(best, right - left + 1);
}
```

For **shortest** valid windows, flip the inner loop: `while (valid) { record; remove a[left]; left++; }`.

| Goal | Inner loop condition | Record where |
| --- | --- | --- |
| Longest valid window | `while (invalid)` shrink | After the loop |
| Shortest valid window | `while (valid)` | Inside the loop, before shrinking |
| Count valid windows (at most) | `while (invalid)` shrink | After the loop: `count += right - left + 1` |

**Why `right - left + 1` counts subarrays:** when `[left, right]` is valid and the condition is monotonic, every subarray ending at `right` and starting in `[left, right]` is valid too; there are `right - left + 1` of them.

### Example: longest substring without repeating characters

Keep the last index of each character. When `s[right]` was last seen inside the window, jump `left` past it.

```csharp
public static int LongestUnique(string s)
{
    var last = new Dictionary<char, int>();
    int left = 0, best = 0;
    for (int right = 0; right < s.Length; right++)
    {
        if (last.TryGetValue(s[right], out int prev) && prev >= left)
            left = prev + 1;                       // shrink in one jump
        last[s[right]] = right;
        best = Math.Max(best, right - left + 1);
    }
    return best;
}
```

```text
s = "abcabcbb"
right char  last seen  left  window  len  best
0     a     -          0     a       1    1
1     b     -          0     ab      2    2
2     c     -          0     abc     3    3
3     a     0          1     bca     3    3
4     b     1          2     cab     3    3
5     c     2          3     abc     3    3
6     b     4          5     cb      2    3
7     b     6          7     b       1    3
answer 3
```

The `prev >= left` check matters: a character seen **before** the window (for example `"abba"` at the final `a`) must not move `left` backwards.

## 4. Counting with Dictionary vs int[128]

| Counter | When | Notes |
| --- | --- | --- |
| `int[26]` | Lowercase letters only | `counts[c - 'a']++`; fastest |
| `int[128]` | ASCII | `counts[c]++` directly, no offset |
| `Dictionary<char,int>` | Unicode or unknown alphabet | Remove keys at zero if you track distinct count via `Count` |
| `Dictionary<int,int>` | Integer values (distinct elements in array) | Same pattern |

```csharp
// Distinct count with a Dictionary: remove a key when its count reaches 0
var counts = new Dictionary<int, int>();
void Add(int x) => counts[x] = counts.GetValueOrDefault(x) + 1;
void Remove(int x) { if (--counts[x] == 0) counts.Remove(x); }
// counts.Count == number of distinct values in the window
```

```csharp
// Distinct count with an array: maintain the number separately
int[] freq = new int[128];
int distinct = 0;
void AddC(char c)    { if (freq[c]++ == 0) distinct++; }
void RemoveC(char c) { if (--freq[c] == 0) distinct--; }
```

Arrays avoid hashing and allocation and are the default choice for string problems with a known alphabet.

## 5. The At-Most-K Trick

Counting windows with **exactly** K of something is awkward because the condition is not monotonic (adding an element can make "exactly K" become false and then true again). But "**at most** K" is monotonic and easy to count with the counting template. Then:

```text
exactly(K) = atMost(K) - atMost(K - 1)
```

**Example: subarrays with exactly K distinct integers**

```csharp
public static int SubarraysWithKDistinct(int[] nums, int k) =>
    AtMostKDistinct(nums, k) - AtMostKDistinct(nums, k - 1);

private static int AtMostKDistinct(int[] nums, int k)
{
    var counts = new Dictionary<int, int>();
    int left = 0, total = 0;
    for (int right = 0; right < nums.Length; right++)
    {
        counts[nums[right]] = counts.GetValueOrDefault(nums[right]) + 1;
        while (counts.Count > k)
        {
            if (--counts[nums[left]] == 0) counts.Remove(nums[left]);
            left++;
        }
        total += right - left + 1;                 // all valid subarrays ending at right
    }
    return total;
}
```

**Dry run: `nums = [1,2,1,2,3]`, K = 2**

```text
atMost(2):
right  val  window after shrink  left  add  total
0      1    [1]                  0     1    1
1      2    [1,2]                0     2    3
2      1    [1,2,1]              0     3    6
3      2    [1,2,1,2]            0     4    10
4      3    [2,3]                3     2    12

atMost(1):
right  window  left  add  total
0      [1]     0     1    1
1      [2]     1     1    2
2      [1]     2     1    3
3      [2]     3     1    4
4      [3]     4     1    5

exactly(2) = 12 - 5 = 7
([1,2] [2,1] [1,2] [2,3] [1,2,1] [2,1,2] [1,2,1,2])
```

The same trick counts subarrays with exactly K odd numbers, or binary subarrays with sum exactly S (non-negative values). Time O(n) per call, so O(n) overall.

## 6. Complexity and Pitfalls

| Approach | Time | Space |
| --- | --- | --- |
| All subarrays, recompute | O(n^3) | O(1) |
| All subarrays, running sum | O(n^2) | O(1) |
| Sliding window | O(n) | O(1) or O(alphabet / distinct) |

**Pitfalls**

- Using a window when values can be negative (sum is not monotonic).
- Recording a "longest" answer before shrinking to validity.
- Forgetting to remove zero-count keys when using `Dictionary.Count` as a distinct counter.
- Moving `left` backwards with last-seen indices (use `Math.Max` or the `prev >= left` check).
- Off-by-one in window length: it is `right - left + 1`.
- Overflow on large sums: use `long`.

## 7. Practice Problems

### 1. Maximum Sum Subarray of Size K (Easy)

Return the largest sum of any k consecutive elements (for example, the best run of k consecutive claims).

**Approach:** fixed window with a running sum (section 2).

```csharp
public static long MaxSumK(int[] a, int k)
{
    long sum = 0, best = long.MinValue;
    for (int i = 0; i < a.Length; i++)
    {
        sum += a[i];
        if (i >= k) sum -= a[i - k];
        if (i >= k - 1) best = Math.Max(best, sum);
    }
    return best;
}
// [2,1,5,1,3,2], k=3 => 9 (5+1+3)
// claim amounts, k=3 => 395000
```

Time O(n), space O(1).

### 2. Longest Substring Without Repeating Characters (Medium)

Return the length of the longest substring in which no character repeats. Similar to the LeetCode-style problem of the same name.

**Approach:** variable window with last-seen indices; jump `left` past a repeat (section 3). Using `int[128]` for ASCII:

```csharp
public static int LengthOfLongestSubstring(string s)
{
    var last = new int[128];
    Array.Fill(last, -1);
    int left = 0, best = 0;
    for (int right = 0; right < s.Length; right++)
    {
        left = Math.Max(left, last[s[right]] + 1);   // never move left backwards
        last[s[right]] = right;
        best = Math.Max(best, right - left + 1);
    }
    return best;
}
// "abcabcbb" => 3;  "bbbbb" => 1;  "pwwkew" => 3 ("wke");  "" => 0;  "abba" => 2
```

Time O(n), space O(1) (fixed alphabet).

### 3. Minimum Size Subarray Sum (Medium)

Given positive integers and a target, return the length of the shortest contiguous subarray whose sum is at least the target, or 0 if none.

**Approach:** shortest-valid template: expand; while the sum meets the target, record and shrink.

```csharp
public static int MinSubArrayLen(int target, int[] nums)
{
    int left = 0, sum = 0, best = int.MaxValue;
    for (int right = 0; right < nums.Length; right++)
    {
        sum += nums[right];
        while (sum >= target)
        {
            best = Math.Min(best, right - left + 1);
            sum -= nums[left++];
        }
    }
    return best == int.MaxValue ? 0 : best;
}
```

```text
target 7, nums [2,3,1,2,4,3]
right  sum after add  shrink steps (len recorded)            best
0      2              -                                      inf
1      5              -                                      inf
2      6              -                                      inf
3      8              len 4, drop 2 -> 6                     4
4      10             len 4, drop 3 -> 7; len 3, drop 1 -> 6 3
5      9              len 3, drop 2 -> 7; len 2, drop 4 -> 3 2
answer 2 ([4,3])
```

Time O(n), space O(1).

### 4. Longest Repeating Character Replacement (Medium)

Given an uppercase string and k, you may change at most k characters. Return the length of the longest substring that can be made of one repeated letter.

**Approach:** a window is valid if `length - maxFreq <= k` (replace everything except the most common letter). Expand; if invalid, slide `left` by one. `maxFreq` never needs to decrease: a smaller `maxFreq` can never produce a longer answer than one already recorded.

```csharp
public static int CharacterReplacement(string s, int k)
{
    var count = new int[26];
    int left = 0, maxFreq = 0, best = 0;
    for (int right = 0; right < s.Length; right++)
    {
        maxFreq = Math.Max(maxFreq, ++count[s[right] - 'A']);
        if (right - left + 1 - maxFreq > k)
            count[s[left++] - 'A']--;              // window slides, never grows here
        best = Math.Max(best, right - left + 1);
    }
    return best;
}
// "ABAB", k=2 => 4;  "AABABBA", k=1 => 4 ("AABA" -> "AAAA" or "ABBB" -> "BBBB")
```

Time O(n), space O(1).

### 5. Permutation in String (Medium)

Return true if some substring of `s2` is a permutation (rearrangement) of `s1`.

**Approach:** fixed window of length `s1.Length` over `s2`, comparing 26-letter counts. Span comparison of two `int[26]` arrays is O(26).

```csharp
public static bool CheckInclusion(string s1, string s2)
{
    if (s1.Length > s2.Length) return false;
    Span<int> need = stackalloc int[26];
    Span<int> have = stackalloc int[26];
    foreach (char c in s1) need[c - 'a']++;

    for (int i = 0; i < s2.Length; i++)
    {
        have[s2[i] - 'a']++;
        if (i >= s1.Length) have[s2[i - s1.Length] - 'a']--;
        if (i >= s1.Length - 1 && have.SequenceEqual(need)) return true;
    }
    return false;
}
// "ab", "eidbaooo" => true ("ba");  "ab", "eidboaoo" => false
```

Time O(26 · n) = O(n), space O(1). Optimisation: track a `matches` count of letters whose counts agree, updating it in O(1) per step. Variation: return all start indices of anagrams (record `i - s1.Length + 1`).

### 6. Minimum Window Substring (Hard)

Given strings `s` and `t`, return the shortest substring of `s` that contains every character of `t` (with multiplicity), or `""` if none.

**Approach:** `need[c]` holds how many of `c` are still required; `missing` counts the total still required. Expand: decrement `need[s[right]]`, and if it was positive, one requirement is met. While `missing == 0` the window is valid: record, then remove `s[left]` and if its `need` becomes positive again, the window is short one character.

```csharp
public static string MinWindow(string s, string t)
{
    if (t.Length == 0 || t.Length > s.Length) return "";
    var need = new int[128];
    foreach (char c in t) need[c]++;

    int missing = t.Length, left = 0, bestStart = 0, bestLen = int.MaxValue;
    for (int right = 0; right < s.Length; right++)
    {
        if (need[s[right]]-- > 0) missing--;        // a needed char arrived
        while (missing == 0)                        // valid: try to shrink
        {
            if (right - left + 1 < bestLen) { bestLen = right - left + 1; bestStart = left; }
            if (++need[s[left]] > 0) missing++;     // removed a needed char
            left++;
        }
    }
    return bestLen == int.MaxValue ? "" : s.Substring(bestStart, bestLen);
}
// "ADOBECODEBANC", "ABC" => "BANC";  "a", "a" => "a";  "a", "aa" => ""
```

```text
s = "ADOBECODEBANC", t = "ABC"
right=5 ('C'): window "ADOBEC" valid -> record len 6; drop 'A' -> missing 1, left 1
right=10 ('A'): window "DOBECODEBA" valid -> shrink: record len 10 (no, 6 is better),
                drop D,O,B... 'B' at 3 needed -> missing 1, left 4 (window "ECODEBA")
right=12 ('C'): window "ECODEBANC" valid -> shrink until "BANC" (len 4) recorded,
                drop 'B' -> missing 1
answer "BANC"
```

Characters not in `t` go negative in `need` and never affect `missing`. Time O(|s| + |t|), space O(1) (fixed alphabet).

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Sliding window = contiguous range updated incrementally; each element enters and leaves once, so O(n).
- Fixed window: add `a[i]`, remove `a[i - k]`, record when `i >= k - 1`.
- Variable window: expand right, shrink left while invalid (longest) or while valid (shortest).
- The condition must be monotonic; with negative numbers use prefix sums + hash map.
- `right - left + 1` is both the window length and the number of valid subarrays ending at `right` (for at-most conditions).
- Exactly K = atMost(K) − atMost(K − 1).
- Prefer `int[26]`/`int[128]` over `Dictionary` for character counts.
- With `Dictionary.Count` as a distinct counter, remove keys at zero.
- Window maximum/minimum needs a monotonic deque.
- Use `long` for running sums of large values.

**Cheat sheet**

```csharp
// Fixed window
long sum = 0;
for (int i = 0; i < a.Length; i++)
{
    sum += a[i];
    if (i >= k) sum -= a[i - k];
    if (i >= k - 1) best = Math.Max(best, sum);
}

// Longest valid
for (int r = 0, l = 0; r < n; r++)
{
    Add(a[r]);
    while (Invalid()) Remove(a[l++]);
    best = Math.Max(best, r - l + 1);
}

// Shortest valid
for (int r = 0, l = 0; r < n; r++)
{
    Add(a[r]);
    while (Valid()) { best = Math.Min(best, r - l + 1); Remove(a[l++]); }
}

// Count at most K
total += r - l + 1;
// Exactly K
int Exactly(int k) => AtMost(k) - AtMost(k - 1);

// Char counts
var cnt = new int[128]; cnt[c]++;
Span<int> c26 = stackalloc int[26]; c26[ch - 'a']++;

// Last seen index jump
left = Math.Max(left, last[s[r]] + 1); last[s[r]] = r;
```

**Checklist**

- [ ] Recognise sliding window signals: contiguous, longest/shortest/count, monotonic condition
- [ ] Write a fixed window max sum and moving average with one loop
- [ ] Write the longest-valid and shortest-valid templates from memory
- [ ] Explain why sliding window fails with negative numbers and what to use instead
- [ ] Count subarrays with `right - left + 1`
- [ ] Apply exactly(K) = atMost(K) − atMost(K − 1) and dry run it
- [ ] Choose between `int[128]` and `Dictionary` for counts
- [ ] Solve minimum window substring with a `missing` counter

**Interview questions (short answers)**

1. **What is a sliding window?** A contiguous range maintained with two pointers whose state is updated incrementally as it moves.
2. **Why is it O(n)?** Each element is added once and removed at most once.
3. **Fixed vs variable window?** Fixed keeps size k; variable grows on the right and shrinks on the left based on a condition.
4. **When does a sliding window not work?** When the condition is not monotonic, e.g. sums with negative numbers; use prefix sums with a hash map.
5. **Longest vs shortest valid window template?** Longest: shrink while invalid, record after. Shortest: while valid, record then shrink.
6. **How do you count subarrays satisfying an at-most condition?** For each right end, add `right - left + 1`.
7. **How do you count subarrays with exactly K distinct values?** atMost(K) − atMost(K − 1).
8. **How do you track distinct values in a window?** A count map, removing keys at zero, or an array with a separate distinct counter.
9. **Why use int[128] instead of Dictionary<char,int>?** No hashing or allocation; direct indexing is faster for a known ASCII alphabet.
10. **How do you find the max of every window of size k?** A monotonic deque of indices, O(n).
11. **Why doesn't maxFreq need to decrease in character replacement?** Only a larger maxFreq can produce a longer valid window than the best already recorded.
12. **What is the `missing` counter in minimum window substring?** The number of required characters not yet covered; the window is valid when it reaches 0.
13. **Sliding window vs two pointers?** A sliding window is a same-direction two-pointer technique where the elements between the pointers are the subject.
