# Greedy Algorithms

A greedy algorithm builds a solution by taking the locally best choice at each step and never reconsidering it. This page covers when that works (greedy choice property, optimal substructure), how to argue correctness with an exchange argument, when greedy fails, and the classic greedy problems: interval scheduling, meeting rooms, jump game, gas station, Huffman coding and fractional knapsack.

## 1. What Makes a Problem Greedy

A greedy algorithm repeats: **pick the best-looking option now, commit to it, shrink the problem**. It is usually a sort followed by one linear pass, or a heap processed in order, so it is fast: O(n log n) or O(n).

Greedy is correct only when the problem has both properties:

| Property | Meaning | Example |
| --- | --- | --- |
| **Greedy choice property** | Some optimal solution starts with the greedy choice, so committing to it never loses | In interval scheduling, some optimal schedule includes the interval that ends first |
| **Optimal substructure** | After the greedy choice, the rest of an optimal solution is an optimal solution to the remaining subproblem | After taking the first-ending interval, pick optimally among intervals starting after it |

Dynamic programming needs optimal substructure too, but it tries **all** choices and keeps the best (Dynamic Programming I: Foundations). Greedy tries **one**. When you cannot prove the greedy choice is safe, fall back to DP.

| | Greedy | Dynamic programming | Backtracking |
| --- | --- | --- | --- |
| Choices explored per step | One | All, with memoisation | All, with pruning |
| Revisits decisions | Never | Implicitly (compares options) | Yes (undo) |
| Typical time | O(n log n) | O(n · states) | Exponential |
| Correctness | Needs a proof | Follows from the recurrence | Exhaustive |

## 2. Arguing Correctness: the Exchange Argument

The standard proof shape, which interviewers like to hear in one or two sentences:

1. Take any optimal solution `OPT` that differs from the greedy solution `G`.
2. Find the first place they differ. Show you can **swap** OPT's choice there for G's choice without making OPT worse (still valid, same or better value).
3. Repeating the swap turns OPT into G, so G is optimal too.

**Example: interval scheduling (maximise non-overlapping intervals).** Greedy picks the interval with the earliest end, `g`. Let OPT's first interval be `o`. Since `g` ends no later than `o`, replacing `o` with `g` cannot overlap anything else in OPT (everything else in OPT starts after `o` ends, which is at or after `g` ends). Same count, so an optimal solution starts with `g`. Apply the same argument to the remaining intervals.

Other proof tools: **"greedy stays ahead"** (after each step, greedy's partial solution is at least as good as any other's), and **counter-examples** for disproving a greedy idea quickly. Always try 2–3 small adversarial inputs before trusting a greedy rule.

## 3. When Greedy Fails

### 3.1 Coin change with coins {1, 3, 4}, amount 6

Greedy "take the largest coin that fits":

```text
amount 6: take 4 -> remaining 2: take 1 -> remaining 1: take 1 -> 0
Greedy: 4 + 1 + 1 = 3 coins
Optimal: 3 + 3   = 2 coins
```

```csharp
static int GreedyCoins(int[] coins, int amount)      // coins sorted descending
{
    int count = 0;
    foreach (int c in coins)
    {
        count += amount / c;
        amount %= c;
    }
    return amount == 0 ? count : -1;
}
// GreedyCoins([4, 3, 1], 6) -> 3   (wrong: optimal is 2)
```

The greedy choice "4 first" is not safe: the optimal answer uses no 4 at all. The correct solution is DP over amounts (Dynamic Programming II: Classic Problems). Greedy happens to be optimal for **canonical** coin systems such as the Indian rupee denominations {1, 2, 5, 10, 20, 50, 100, 200, 500} or US coins, which is why it feels natural.

### 3.2 Other classic traps

| Problem | Tempting greedy | Why it fails | Correct approach |
| --- | --- | --- | --- |
| Coin change (arbitrary coins) | Largest coin first | {1,3,4}, 6 above | DP |
| 0/1 knapsack | Best value/weight ratio first | Section 9 | DP |
| Interval scheduling | Earliest **start** first | `[1,10] [2,3] [4,5]`: picks 1, optimal 2 | Earliest **end** first |
| Interval scheduling | Shortest interval first | `[1,5] [4,7] [6,10]`: picks `[4,7]` only, optimal 2 | Earliest end first |
| Longest path in a graph | Heaviest edge next | Local choice blocks better routes | DP on DAG / NP-hard in general |
| Travelling salesman | Nearest unvisited city | Can be far from optimal | Exponential exact / approximations |

## 4. Interval Scheduling (Sort by End Time)

**Problem:** a claims adjuster can attend only one appointment at a time. Given `[start, end)` appointments, attend the maximum number. Touching intervals (`end == nextStart`) do not overlap.

**Greedy rule:** sort by end time; take an interval whenever it starts at or after the end of the last one taken.

```csharp
public static int MaxNonOverlapping(int[][] intervals)
{
    if (intervals.Length == 0) return 0;
    Array.Sort(intervals, (a, b) => a[1].CompareTo(b[1]));   // by end
    int count = 0, lastEnd = int.MinValue;
    foreach (var iv in intervals)
    {
        if (iv[0] < lastEnd) continue;           // overlaps the last chosen one
        count++;
        lastEnd = iv[1];
    }
    return count;
}
```

**Dry run**

```text
Input:  [2,5] [1,3] [5,9] [4,6] [8,10] [6,8]
Sorted by end: [1,3] [2,5] [4,6] [6,8] [5,9] [8,10]

Interval | start >= lastEnd? | Action | lastEnd | count
---------+-------------------+--------+---------+------
[1,3]    | 1 >= -inf  yes    | take   | 3       | 1
[2,5]    | 2 >= 3     no     | skip   | 3       | 1
[4,6]    | 4 >= 3     yes    | take   | 6       | 2
[6,8]    | 6 >= 6     yes    | take   | 8       | 3
[5,9]    | 5 >= 8     no     | skip   | 8       | 3
[8,10]   | 8 >= 8     yes    | take   | 10      | 4

Answer 4: [1,3] [4,6] [6,8] [8,10]
```

**Complexity:** O(n log n) for the sort, O(1) extra (O(log n) for the sort's stack).

**Edge cases:** empty input; identical intervals; decide whether touching endpoints overlap (`<` vs `<=`); `int.MinValue` start values (use a `bool hasLast` flag if inputs can be that small).

**Variations:** minimum removals to make intervals non-overlapping = `n - MaxNonOverlapping` (practice 3); minimum arrows to burst balloons = same greedy with closed intervals (`<=`); weighted interval scheduling (each interval has a value) is **not** greedy, it needs DP + binary search.

## 5. Meeting Rooms (Minimum Rooms)

**Problem:** given meeting intervals, find the minimum number of rooms so no two meetings in the same room overlap. This equals the maximum number of meetings running at the same moment.

### 5.1 Sort by start + min-heap of end times

Process meetings by start time. The heap holds end times of meetings currently using a room; its top is the room that frees up soonest. If that room is free by the time the next meeting starts, reuse it.

```csharp
public static int MinMeetingRooms(int[][] meetings)
{
    Array.Sort(meetings, (a, b) => a[0].CompareTo(b[0]));      // by start
    var ends = new PriorityQueue<int, int>();                   // min-heap of end times
    foreach (var m in meetings)
    {
        if (ends.Count > 0 && ends.Peek() <= m[0]) ends.Dequeue();   // reuse that room
        ends.Enqueue(m[1], m[1]);
    }
    return ends.Count;                                          // rooms ever needed at once
}
```

```text
Claim review meetings: [1,4] [2,5] [7,9] [3,6] [5,8]
Sorted by start: [1,4] [2,5] [3,6] [5,8] [7,9]

Meeting | heap top <= start? | heap (end times)  | rooms
--------+--------------------+-------------------+------
[1,4]   | empty              | {4}               | 1
[2,5]   | 4 <= 2 no          | {4, 5}            | 2
[3,6]   | 4 <= 3 no          | {4, 5, 6}         | 3
[5,8]   | 4 <= 5 yes, pop 4  | {5, 6, 8}         | 3
[7,9]   | 5 <= 7 yes, pop 5  | {6, 8, 9}         | 3
Answer: 3 rooms
```

The heap never shrinks below its peak, because each meeting removes at most one entry and always adds one, so the final `Count` is the peak.

### 5.2 Sweep over sorted starts and ends

Separate start times and end times, sort both, and walk them like a merge. A start before the next end needs a new room; otherwise a room was freed.

```csharp
public static int MinMeetingRoomsSweep(int[][] meetings)
{
    int n = meetings.Length;
    var starts = new int[n]; var ends = new int[n];
    for (int i = 0; i < n; i++) { starts[i] = meetings[i][0]; ends[i] = meetings[i][1]; }
    Array.Sort(starts); Array.Sort(ends);
    int rooms = 0, j = 0;
    foreach (int s in starts)
    {
        if (s < ends[j]) rooms++;      // nothing has ended yet: need another room
        else j++;                      // a meeting ended: take its room
    }
    return rooms;
}
// starts [1,2,3,5,7], ends [4,5,6,8,9]: 1,2,3 each < 4 -> 3 rooms; 5 >= 4 -> j=1; 7 >= 5 -> j=2. Answer 3
```

Both are O(n log n) time, O(n) space. The same sweep (or a difference array, see Prefix Sums & Difference Arrays) answers "maximum concurrent claims being processed".

## 6. Jump Game

**Problem:** `nums[i]` is the maximum jump length from index `i`. Starting at index 0, can you reach the last index?

**Greedy rule:** keep `farthest`, the furthest index reachable so far. Walk left to right; if you ever stand at an index beyond `farthest`, you are stuck.

```csharp
public static bool CanJump(int[] nums)
{
    int farthest = 0;
    for (int i = 0; i < nums.Length; i++)
    {
        if (i > farthest) return false;            // cannot even reach i
        farthest = Math.Max(farthest, i + nums[i]);
        if (farthest >= nums.Length - 1) return true;
    }
    return true;
}
```

```text
[2,3,1,1,4]                       [3,2,1,0,4]
i  nums  farthest                 i  nums  farthest
0  2     2                        0  3     3
1  3     4 >= 4 -> true           1  2     3
                                  2  1     3
                                  3  0     3
                                  4        i=4 > 3 -> false
```

**Why greedy works:** every index up to `farthest` is reachable (you can always jump shorter), so the reachable set is always a prefix; `farthest` summarises it exactly.

**Complexity:** O(n) time, O(1) space. Minimum number of jumps (Jump Game II) is in practice problem 2: it is BFS by levels compressed into one pass.

## 7. Gas Station

**Problem:** `n` stations on a circular road. Station `i` gives `gas[i]`, and driving to station `i + 1` costs `cost[i]`. Starting with an empty tank, find the start index from which you can complete the loop, or -1. The answer is unique if it exists.

**Two greedy facts:**

1. If `sum(gas) < sum(cost)`, no start works. Otherwise a start exists.
2. If you start at `s` and first run dry going from `i` to `i + 1`, then **no station between `s` and `i` can be the start either** (each of them would arrive at `i` with no more fuel than you had). So restart at `i + 1` with an empty tank.

```csharp
public static int CanCompleteCircuit(int[] gas, int[] cost)
{
    int total = 0, tank = 0, start = 0;
    for (int i = 0; i < gas.Length; i++)
    {
        int diff = gas[i] - cost[i];
        total += diff;
        tank += diff;
        if (tank < 0)            // cannot reach i + 1 from start
        {
            start = i + 1;
            tank = 0;
        }
    }
    return total >= 0 ? start : -1;
}
```

```text
gas  [1, 2, 3, 4, 5]
cost [3, 4, 5, 1, 2]
diff [-2,-2,-2, 3, 3]   total = 0 >= 0, so a start exists

i | diff | tank      | action
--+------+-----------+-------------------
0 | -2   | -2 < 0    | start = 1, tank = 0
1 | -2   | -2 < 0    | start = 2, tank = 0
2 | -2   | -2 < 0    | start = 3, tank = 0
3 |  3   | 3         |
4 |  3   | 6         |
Answer: 3

gas [2,3,4], cost [3,4,3] -> total = -1 -> -1
```

**Complexity:** O(n) time, O(1) space (versus O(n²) for trying every start).

## 8. Huffman Coding (briefly)

**Problem:** build a prefix-free binary code (no code is a prefix of another) that minimises total encoded length, given character frequencies.

**Greedy rule:** repeatedly merge the **two least frequent** nodes into a new node whose frequency is their sum, until one tree remains. Frequent characters end up near the root with short codes. The total encoded bits equals the sum of all merge costs.

```csharp
public static long HuffmanCost(int[] freq)
{
    var pq = new PriorityQueue<long, long>();
    foreach (int f in freq) pq.Enqueue(f, f);
    long cost = 0;
    while (pq.Count > 1)
    {
        long a = pq.Dequeue(), b = pq.Dequeue();
        cost += a + b;
        pq.Enqueue(a + b, a + b);
    }
    return cost;
}
```

```text
Frequencies: a 5, b 9, c 12, d 13, e 16, f 45
merge 5 + 9   = 14     heap: 12 13 14 16 45
merge 12 + 13 = 25     heap: 14 16 25 45
merge 14 + 16 = 30     heap: 25 30 45
merge 25 + 30 = 55     heap: 45 55
merge 45 + 55 = 100    heap: 100
Total bits = 14 + 25 + 30 + 55 + 100 = 224   (fixed 3-bit codes would need 100 x 3 = 300)
Codes (one valid assignment): f 0, c 100, d 101, a 1100, b 1101, e 111
```

**Complexity:** O(n log n). The same "merge two smallest" greedy solves **minimum cost to connect ropes** and optimal merge of sorted files. Minimum spanning trees (Union-Find & Minimum Spanning Trees) are another greedy family.

## 9. Fractional Knapsack vs 0/1 Knapsack

Capacity 50; items as (value, weight): A (60, 10), B (100, 20), C (120, 30). Value per kg: A 6, B 5, C 4.

| Variant | Rule | Result | Optimal? |
| --- | --- | --- | --- |
| **Fractional** (can take part of an item) | Take items by highest value/weight, split the last | A + B + 20/30 of C = 60 + 100 + 80 = **240** | Yes, greedy is optimal |
| **0/1** (whole items only), greedy by ratio | A, B, then C does not fit | 60 + 100 = 160 | **No** |
| **0/1**, optimal | B + C (weight 50) | **220** | Needs DP |

```csharp
public static double FractionalKnapsack((double Value, double Weight)[] items, double capacity)
{
    var sorted = items.OrderByDescending(i => i.Value / i.Weight);
    double total = 0;
    foreach (var (value, weight) in sorted)
    {
        if (capacity <= 0) break;
        double take = Math.Min(weight, capacity);
        total += value * (take / weight);
        capacity -= take;
    }
    return total;
}
// [(60,10), (100,20), (120,30)], 50 -> 240
```

**Why the difference:** in the fractional version, any leftover capacity can always be filled at the next best rate, so the exchange argument works. In 0/1, taking the best-ratio item can waste capacity that a combination of other items would have used fully. 0/1 knapsack is solved with DP in O(n · W) (Dynamic Programming II: Classic Problems).

**Claims flavour:** with a fixed review budget measured in hours, "review the claims with the highest expected recovery per hour first" is the fractional rule; it is optimal only if partial reviews still yield proportional value.

## 10. Practice Problems

### 1. Assign cookies (Easy)

Child `i` is content with a cookie of size at least `g[i]`; cookie `j` has size `s[j]`. Each child gets at most one cookie. Maximise content children.

**Approach:** sort both; give each cookie, smallest first, to the least greedy unsatisfied child it can satisfy. Using the smallest adequate cookie never hurts (exchange argument).

```csharp
public static int FindContentChildren(int[] g, int[] s)
{
    Array.Sort(g); Array.Sort(s);
    int child = 0;
    for (int cookie = 0; cookie < s.Length && child < g.Length; cookie++)
        if (s[cookie] >= g[child]) child++;      // cookie satisfies this child
    return child;
}
// g [1,2,3], s [1,1]   -> 1
// g [1,2],   s [1,2,3] -> 2
```

**Complexity:** O(n log n + m log m) time, O(1) extra.

### 2. Jump game I and II (Medium)

I: can you reach the last index? (Section 6.) II: assuming you can, return the **minimum number of jumps**.

**Approach for II:** implicit BFS. The indices reachable with `jumps` jumps form a window ending at `currentEnd`. While scanning that window, track the `farthest` index reachable with one more jump. When `i` reaches `currentEnd`, you must jump: `jumps++`, `currentEnd = farthest`.

```csharp
public static int Jump(int[] nums)
{
    int jumps = 0, currentEnd = 0, farthest = 0;
    for (int i = 0; i < nums.Length - 1; i++)      // no jump needed from the last index
    {
        farthest = Math.Max(farthest, i + nums[i]);
        if (i == currentEnd)
        {
            jumps++;
            currentEnd = farthest;
        }
    }
    return jumps;
}
```

```text
[2,3,1,1,4]
i=0: farthest 2; i == end 0 -> jumps 1, end 2
i=1: farthest 4
i=2: farthest 4; i == end 2 -> jumps 2, end 4
i=3: farthest 4    (loop stops before last index)
Answer 2 (0 -> 1 -> 4)

[2,3,0,1,4] -> 2      [0] -> 0
```

**Complexity:** O(n) time, O(1) space for both I and II.

### 3. Non-overlapping intervals (Medium)

Return the minimum number of intervals to remove so the rest do not overlap (touching endpoints are fine).

**Approach:** keep the maximum number of non-overlapping intervals (section 4: sort by end) and remove the rest.

```csharp
public static int EraseOverlapIntervals(int[][] intervals)
{
    Array.Sort(intervals, (a, b) => a[1].CompareTo(b[1]));
    int kept = 0;
    long lastEnd = long.MinValue;
    foreach (var iv in intervals)
    {
        if (iv[0] < lastEnd) continue;
        kept++;
        lastEnd = iv[1];
    }
    return intervals.Length - kept;
}
// [[1,2],[2,3],[3,4],[1,3]] -> 1   (remove [1,3])
// [[1,2],[1,2],[1,2]]       -> 2
// [[1,2],[2,3]]             -> 0
```

**Complexity:** O(n log n) time, O(1) extra.

### 4. Meeting rooms II (Medium)

Given meeting time intervals, return the minimum number of conference rooms required.

**Approach:** section 5 (heap or sweep). Here is a third, compact form: turn each meeting into events `(time, +1)` and `(time, -1)`, sort with ends before starts at equal times, and track the running maximum.

```csharp
public static int MinMeetingRoomsEvents(int[][] meetings)
{
    var events = new List<(int Time, int Delta)>(meetings.Length * 2);
    foreach (var m in meetings) { events.Add((m[0], +1)); events.Add((m[1], -1)); }
    events.Sort((a, b) => a.Time != b.Time ? a.Time.CompareTo(b.Time) : a.Delta.CompareTo(b.Delta));
    int current = 0, best = 0;
    foreach (var (_, delta) in events)
    {
        current += delta;
        best = Math.Max(best, current);
    }
    return best;
}
// [[0,30],[5,10],[15,20]] -> 2
// [[7,10],[2,4]]          -> 1
```

Sorting `-1` before `+1` at the same time means a meeting ending at 10 frees its room for one starting at 10.

**Complexity:** O(n log n) time, O(n) space.

### 5. Gas station (Medium)

Find the unique starting station that lets you drive the full circle, or -1. Solution and dry run in section 7.

```csharp
int start = CanCompleteCircuit([1, 2, 3, 4, 5], [3, 4, 5, 1, 2]);   // 3
int none  = CanCompleteCircuit([2, 3, 4], [3, 4, 3]);               // -1
```

**Key argument to say out loud:** if the total is non-negative a start exists, and any start that runs dry at `i` rules out every station up to `i`, so one pass finds it. O(n) time, O(1) space.

### 6. Partition labels (Medium)

Split a string into as many parts as possible so each letter appears in at most one part. Return the part sizes.

**Approach:** record the last index of each letter. Scan, extending the current part's `end` to the last occurrence of every letter seen; when `i == end`, the part is closed.

```csharp
public static List<int> PartitionLabels(string s)
{
    Span<int> last = stackalloc int[26];
    for (int i = 0; i < s.Length; i++) last[s[i] - 'a'] = i;

    var sizes = new List<int>();
    int start = 0, end = 0;
    for (int i = 0; i < s.Length; i++)
    {
        end = Math.Max(end, last[s[i] - 'a']);
        if (i == end)
        {
            sizes.Add(end - start + 1);
            start = i + 1;
        }
    }
    return sizes;
}
// "ababcbacadefegdehijhklij" -> [9, 7, 8]   ("ababcbaca", "defegde", "hijhklij")
// "eccbbbbdec"               -> [10]
```

**Complexity:** O(n) time, O(1) extra space (26 counters on the stack via `Span<int>`).

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Greedy commits to the locally best choice and never revisits it; it is correct only with the greedy choice property and optimal substructure.
- Prove it with an exchange argument, or disprove it with a small counter-example; test 2–3 adversarial inputs before trusting a rule.
- Coin change with {1, 3, 4} for 6: greedy gives 3 coins, optimal is 2; use DP for arbitrary coin systems.
- Interval scheduling: sort by **end** time, take compatible intervals. Not by start, not by length.
- Minimum rooms = maximum overlap: heap of end times, two sorted arrays, or +1/-1 events.
- Jump game: track the farthest reachable index; Jump Game II counts BFS levels in one pass.
- Gas station: total ≥ 0 means a start exists; reset the start whenever the tank goes negative.
- Huffman: repeatedly merge the two smallest frequencies with a min-heap.
- Fractional knapsack is greedy by value/weight; 0/1 knapsack needs DP.
- Most greedy solutions are "sort + one pass" (O(n log n)) or "heap + one pass".

**Cheat sheet**

```csharp
// Max non-overlapping intervals (sort by end)
Array.Sort(iv, (a, b) => a[1].CompareTo(b[1]));
int count = 0; long lastEnd = long.MinValue;
foreach (var x in iv) if (x[0] >= lastEnd) { count++; lastEnd = x[1]; }

// Min rooms (heap of end times)
Array.Sort(m, (a, b) => a[0].CompareTo(b[0]));
var ends = new PriorityQueue<int, int>();
foreach (var x in m) { if (ends.Count > 0 && ends.Peek() <= x[0]) ends.Dequeue(); ends.Enqueue(x[1], x[1]); }
int rooms = ends.Count;

// Jump game
int far = 0;
for (int i = 0; i < a.Length && i <= far; i++) far = Math.Max(far, i + a[i]);
bool canReach = far >= a.Length - 1;

// Jump game II
int jumps = 0, end = 0, reach = 0;
for (int i = 0; i < a.Length - 1; i++) { reach = Math.Max(reach, i + a[i]); if (i == end) { jumps++; end = reach; } }

// Gas station
int total = 0, tank = 0, start = 0;
for (int i = 0; i < gas.Length; i++)
{ int d = gas[i] - cost[i]; total += d; tank += d; if (tank < 0) { start = i + 1; tank = 0; } }
int answer = total >= 0 ? start : -1;

// Merge two smallest (Huffman, connect ropes)
var pq = new PriorityQueue<long, long>();
// enqueue all; while (pq.Count > 1) { var s = pq.Dequeue() + pq.Dequeue(); cost += s; pq.Enqueue(s, s); }
```

**Checklist**

- [ ] State the greedy choice property and optimal substructure
- [ ] Give an exchange-argument proof for interval scheduling in two sentences
- [ ] Show the {1, 3, 4} coin counter-example
- [ ] Explain why sorting by start or by length fails for interval scheduling
- [ ] Solve meeting rooms II with a heap and with a sweep
- [ ] Solve jump game I and II in O(n)
- [ ] Explain the gas station reset argument
- [ ] Compute a Huffman cost by hand
- [ ] Contrast fractional and 0/1 knapsack with numbers

**Interview questions (short answers)**

1. **What is a greedy algorithm?** One that builds a solution step by step, always taking the locally best option and never undoing it.
2. **When does greedy give an optimal answer?** When the problem has the greedy choice property (a locally best choice is part of some optimal solution) and optimal substructure.
3. **Greedy vs dynamic programming?** Greedy commits to one choice per step; DP evaluates all choices for each subproblem and reuses results. DP is safer, greedy is faster when provably correct.
4. **What is an exchange argument?** A proof that swaps an optimal solution's choice for the greedy one without making it worse, showing greedy is optimal.
5. **Give an example where greedy fails.** Coin change with coins {1, 3, 4} and amount 6: greedy uses 4 + 1 + 1, optimal is 3 + 3.
6. **Why sort by end time for interval scheduling?** Finishing earliest leaves the most room for the remaining intervals; sorting by start or length has counter-examples.
7. **How do you find the minimum number of meeting rooms?** Sort by start and keep a min-heap of end times, or sweep sorted start and end arrays; the answer is the maximum overlap.
8. **How does the jump game greedy work?** Track the farthest reachable index; if the current index exceeds it, the end is unreachable.
9. **Why is the gas station solution O(n)?** If you run dry at i starting from s, no station between s and i can work, so the start only moves forward.
10. **Is 0/1 knapsack solvable greedily?** No; greedy by value/weight can waste capacity. Fractional knapsack is greedy; 0/1 needs DP.
11. **What does Huffman coding minimise?** The total number of bits to encode the text, by giving frequent symbols shorter prefix-free codes.
12. **Which graph algorithms are greedy?** Dijkstra, Prim and Kruskal.
13. **How do you quickly test a greedy idea in an interview?** Try small adversarial cases (ties, one long item vs several short ones, extreme values) and look for a counter-example before coding.
