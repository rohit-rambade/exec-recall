# Queues & Deques

A queue is a first-in, first-out (FIFO) collection; a deque (double-ended queue) allows adding and removing at both ends. This page builds a circular array queue and a deque from scratch, covers `Queue<T>`, the two-stack queue, the monotonic deque for sliding window maximum, and the concurrent queues used for producer/consumer work.

## 1. The FIFO Concept

A queue models a line: claims arrive at the **back** (enqueue) and are processed from the **front** (dequeue). The first claim in is the first one out.

```mermaid
graph LR
    IN((enqueue)) --> D[1004]
    D --> C[1003]
    C --> B[1002]
    B --> A[1001]
    A --> OUT((dequeue))
```

| Operation | Meaning | Time |
| --- | --- | --- |
| `Enqueue(x)` | Add at the back | O(1) amortized |
| `Dequeue()` | Remove and return the front | O(1) |
| `Peek()` | Read the front | O(1) |
| `Count` | Size | O(1) |
| Search | Not part of the abstraction | O(n) |

Space O(n).

**Why not just use `List<T>`?** `list.RemoveAt(0)` shifts every remaining element: O(n) per dequeue, O(n^2) for n dequeues. A queue needs O(1) at both ends.

## 2. Circular Array Queue

Keep a fixed array plus `head` (index of the front), `tail` (index where the next item goes) and `count`. Both indices move forward and **wrap around** to 0 with modulo, so the space freed by dequeues is reused.

```text
capacity 4, after Enqueue A B C D, Dequeue, Dequeue, Enqueue E

index:   0    1    2    3
        [E]  [ ]  [C]  [D]
              ^    ^
            tail  head        tail wrapped past index 3 back to 0, then moved to 1
logical order: C D E
```

```csharp
namespace Dsa.Queues;

public sealed class CircularQueue<T>
{
    private T[] _items;
    private int _head;      // index of the front item
    private int _tail;      // index of the next free slot
    private int _count;

    public CircularQueue(int capacity = 4)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(capacity);   // .NET 8+
        _items = new T[capacity];
    }

    public int Count => _count;

    public void Enqueue(T item)
    {
        if (_count == _items.Length) Grow();
        _items[_tail] = item;
        _tail = (_tail + 1) % _items.Length;      // wrap around
        _count++;
    }

    public T Dequeue()
    {
        if (_count == 0) throw new InvalidOperationException("Queue is empty.");
        T item = _items[_head];
        _items[_head] = default!;                 // release reference
        _head = (_head + 1) % _items.Length;
        _count--;
        return item;
    }

    public T Peek() =>
        _count == 0 ? throw new InvalidOperationException("Queue is empty.") : _items[_head];

    private void Grow()
    {
        var bigger = new T[_items.Length * 2];
        for (int i = 0; i < _count; i++)          // unroll in logical order
            bigger[i] = _items[(_head + i) % _items.Length];
        _items = bigger;
        _head = 0;
        _tail = _count;
    }
}
```

**Dry run (capacity 4)**

```text
op          array [0 1 2 3]   head  tail  count
start       [_ _ _ _]         0     0     0
Enq 1001    [1001 _ _ _]      0     1     1
Enq 1002    [1001 1002 _ _]   0     2     2
Enq 1003    [1001 1002 1003 _] 0    3     3
Deq ->1001  [_ 1002 1003 _]   1     3     2
Enq 1004    [_ 1002 1003 1004] 1    0     3   tail wraps: (3+1)%4 = 0
Enq 1005    [1005 1002 1003 1004] 1 1     4   full: head == tail and count == 4
Enq 1006    grow: copy 1002 1003 1004 1005 into size 8, head 0, tail 4, then add 1006
```

**Why keep `count`?** With only head and tail, `head == tail` means both "empty" and "full". Alternatives: keep one slot always empty, or track count (simplest).

## 3. Queue<T> in .NET

`System.Collections.Generic.Queue<T>` is exactly a growable circular array.

```csharp
var queue = new Queue<int>([1001, 1002]);
queue.Enqueue(1003);

int front = queue.Peek();                      // 1001
while (queue.TryDequeue(out int claimId))      // .NET Core 2.0+
    Console.WriteLine($"Processing {claimId}");

Console.WriteLine(queue.TryPeek(out _));       // False: empty
```

| Member | Cost | Note |
| --- | --- | --- |
| `Enqueue` | O(1) amortized | Grows (doubles) when full |
| `Dequeue`, `Peek` | O(1) | Throw when empty |
| `TryDequeue`, `TryPeek` | O(1) | Return false when empty |
| `Contains` | O(n) | |
| `EnsureCapacity`, `TrimExcess` | O(n) | |

Enumeration goes front to back. There is no indexer and no way to remove from the back: for that you need a deque. For priority-ordered processing use `PriorityQueue<TElement, TPriority>` (see Heaps & Priority Queues).

## 4. Queue Using Two Stacks

**Idea:** push into an `in` stack. To dequeue, if the `out` stack is empty, pour everything from `in` into `out` (which reverses the order, putting the oldest on top), then pop from `out`.

```csharp
public sealed class TwoStackQueue<T>
{
    private readonly Stack<T> _in = new();
    private readonly Stack<T> _out = new();

    public int Count => _in.Count + _out.Count;

    public void Enqueue(T item) => _in.Push(item);

    public T Dequeue() { Shift(); return _out.Pop(); }
    public T Peek()    { Shift(); return _out.Peek(); }

    private void Shift()
    {
        if (_out.Count > 0) return;                 // only pour when out is empty
        while (_in.TryPop(out var x)) _out.Push(x);
        if (_out.Count == 0) throw new InvalidOperationException("Queue is empty.");
    }
}
```

```text
op         in        out
Enq 1      [1]       []
Enq 2      [1 2]     []
Deq        []        [2 1] -> pop 1, out [2]
Enq 3      [3]       [2]
Deq        [3]       pop 2, out []
Deq        []        pour -> [3], pop 3
```

**Amortized O(1):** each element is pushed to `in` once, moved to `out` once and popped once, so n operations cost O(n) total even though a single dequeue can be O(n).

## 5. Deques (Double-Ended Queues)

A deque supports `AddFirst`, `AddLast`, `RemoveFirst`, `RemoveLast`, `PeekFirst`, `PeekLast`, all O(1). It can act as a stack or a queue.

**.NET has no built-in `Deque<T>`.** Options:

| Option | Pros | Cons |
| --- | --- | --- |
| `LinkedList<T>` | Built-in, O(1) at both ends (`AddFirst`, `AddLast`, `RemoveFirst`, `RemoveLast`, `First`, `Last`) | Allocation per node, poor cache locality |
| Own circular-array deque | Fast, compact | You write and test it |
| `List<T>` | Easy | `RemoveAt(0)` / `Insert(0, ...)` are O(n) |

### Circular array deque

Same ring buffer as the queue, but `head` can also move **backwards**. Moving back with wrap-around: `(head - 1 + capacity) % capacity`.

```csharp
public sealed class Deque<T>
{
    private T[] _items = new T[8];
    private int _head;          // index of the first item
    private int _count;

    public int Count => _count;
    private int Index(int offset) => (_head + offset) % _items.Length;

    public void AddFirst(T item)
    {
        if (_count == _items.Length) Grow();
        _head = (_head - 1 + _items.Length) % _items.Length;
        _items[_head] = item;
        _count++;
    }

    public void AddLast(T item)
    {
        if (_count == _items.Length) Grow();
        _items[Index(_count)] = item;
        _count++;
    }

    public T RemoveFirst()
    {
        if (_count == 0) throw new InvalidOperationException("Deque is empty.");
        T item = _items[_head];
        _items[_head] = default!;
        _head = Index(1);
        _count--;
        return item;
    }

    public T RemoveLast()
    {
        if (_count == 0) throw new InvalidOperationException("Deque is empty.");
        int last = Index(_count - 1);
        T item = _items[last];
        _items[last] = default!;
        _count--;
        return item;
    }

    public T PeekFirst() => _count > 0 ? _items[_head] : throw new InvalidOperationException();
    public T PeekLast()  => _count > 0 ? _items[Index(_count - 1)] : throw new InvalidOperationException();

    private void Grow()
    {
        var bigger = new T[_items.Length * 2];
        for (int i = 0; i < _count; i++) bigger[i] = _items[Index(i)];
        _items = bigger;
        _head = 0;
    }
}
```

| Operation | Circular deque | `LinkedList<T>` |
| --- | --- | --- |
| Add/remove first | O(1) amortized | O(1) |
| Add/remove last | O(1) amortized | O(1) |
| Peek either end | O(1) | O(1) |
| Index access | O(1) (easy to add) | O(n) |
| Memory | Array, compact | Node per item |

### LinkedList<T> as a deque

```csharp
var dq = new LinkedList<int>();
dq.AddLast(1); dq.AddLast(2); dq.AddFirst(0);   // 0 1 2
int first = dq.First!.Value;                     // 0
int last  = dq.Last!.Value;                      // 2
dq.RemoveFirst(); dq.RemoveLast();               // 1
```

## 6. Monotonic Deque: Sliding Window Maximum

**Problem:** for every window of size k, report the maximum. Brute force is O(n·k).

**Intuition:** keep a deque of **indices** whose values are **decreasing** from front to back.

- Before adding `i`, pop from the **back** every index whose value is `<= nums[i]`: they can never be a maximum again while `i` is in the window.
- Pop from the **front** if that index has slid out of the window (`front <= i - k`).
- The front is always the current window's maximum.

```csharp
public static int[] MaxSlidingWindow(int[] nums, int k)
{
    var result = new int[nums.Length - k + 1];
    var dq = new LinkedList<int>();                          // indices, values decreasing
    for (int i = 0; i < nums.Length; i++)
    {
        if (dq.Count > 0 && dq.First!.Value <= i - k) dq.RemoveFirst();     // expired
        while (dq.Count > 0 && nums[dq.Last!.Value] <= nums[i]) dq.RemoveLast();
        dq.AddLast(i);
        if (i >= k - 1) result[i - k + 1] = nums[dq.First!.Value];
    }
    return result;
}
```

**Dry run: claim amounts (thousands) `[45, 120, 30, 85, 250, 60, 15]`, k = 3**

```text
i  val  expire  pop back       deque (values)   window max
0  45   -       -              45               -
1  120  -       45             120              -
2  30   -       -              120 30           120  (45,120,30)
3  85   -       30             120 85           120  (120,30,85)
4  250  -       85, 120        250              250  (30,85,250)
5  60   -       -              250 60           250  (85,250,60)
6  15   -       -              250 60 15        250  (250,60,15)
result [120, 120, 250, 250, 250]
```

Each index enters and leaves the deque once: O(n) time, O(k) space. Sliding window minimum is the same with an increasing deque. More window techniques are in Sliding Window.

## 7. BFS Preview

Breadth-first search explores a graph or tree level by level. A queue guarantees nodes are processed in the order they were discovered, so nearer nodes come first.

```csharp
public static List<int> Bfs(Dictionary<int, List<int>> graph, int start)
{
    var order = new List<int>();
    var visited = new HashSet<int> { start };
    var queue = new Queue<int>([start]);
    while (queue.TryDequeue(out int node))
    {
        order.Add(node);
        foreach (int next in graph.GetValueOrDefault(node, []))
            if (visited.Add(next)) queue.Enqueue(next);   // mark when enqueued
    }
    return order;
}
```

```mermaid
graph TD
    A[1] --> B[2]
    A --> C[3]
    B --> D[4]
    C --> E[5]
```

Order: 1, 2, 3, 4, 5. Full coverage (shortest path in unweighted graphs, level order, multi-source BFS) is in BFS & DFS.

## 8. Producer/Consumer: ConcurrentQueue<T> and Channel<T>

`Queue<T>` is **not thread-safe**. For concurrent use:

| Type | Namespace | Use when |
| --- | --- | --- |
| `ConcurrentQueue<T>` | `System.Collections.Concurrent` | Lock-free FIFO; many threads `Enqueue` / `TryDequeue`; no waiting built in |
| `BlockingCollection<T>` | `System.Collections.Concurrent` | Older blocking wrapper (synchronous `Take`) |
| `Channel<T>` | `System.Threading.Channels` | Modern async producer/consumer with backpressure (`await WriteAsync` / `ReadAllAsync`) |

```csharp
// ConcurrentQueue: non-blocking
var cq = new ConcurrentQueue<int>();
Parallel.For(1001, 1008, id => cq.Enqueue(id));
while (cq.TryDequeue(out int id)) Console.Write($"{id} ");
```

```csharp
using System.Threading.Channels;

// Channel: bounded queue, producer waits when full
var channel = Channel.CreateBounded<int>(capacity: 100);

var producer = Task.Run(async () =>
{
    int[] ids = [1001, 1002, 1003];
    foreach (int id in ids)
        await channel.Writer.WriteAsync(id);
    channel.Writer.Complete();                 // no more items
});

var consumer = Task.Run(async () =>
{
    await foreach (int id in channel.Reader.ReadAllAsync())
        Console.WriteLine($"Processed claim {id}");
});

await Task.WhenAll(producer, consumer);
```

Use `Channel<T>` for background work queues in ASP.NET Core (a hosted service reads, controllers write).

## 9. Practice Problems

### 1. Implement a Queue Using Stacks (Easy)

Build a FIFO queue with push, pop, peek and empty using only stack operations. Similar to the LeetCode-style "implement queue using stacks".

**Approach:** in-stack and out-stack; pour only when out is empty (section 4).

```csharp
public sealed class MyQueue
{
    private readonly Stack<int> _in = new(), _out = new();
    public void Push(int x) => _in.Push(x);
    public int Pop()  { Move(); return _out.Pop(); }
    public int Peek() { Move(); return _out.Peek(); }
    public bool Empty() => _in.Count == 0 && _out.Count == 0;
    private void Move() { if (_out.Count == 0) while (_in.Count > 0) _out.Push(_in.Pop()); }
}
// Push 1, Push 2, Peek -> 1, Pop -> 1, Empty -> false
```

Amortized O(1) per operation; O(n) space.

### 2. Design a Circular Queue (Medium)

Implement a fixed-capacity ring buffer with `EnQueue`, `DeQueue` (returning success flags), `Front`, `Rear`, `IsEmpty` and `IsFull`. `Front`/`Rear` return -1 when empty.

**Approach:** array + head + count; rear index is `(head + count - 1) % capacity`.

```csharp
public sealed class MyCircularQueue(int k)
{
    private readonly int[] _a = new int[k];
    private int _head, _count;

    public bool EnQueue(int value)
    {
        if (IsFull()) return false;
        _a[(_head + _count) % _a.Length] = value;
        _count++;
        return true;
    }
    public bool DeQueue()
    {
        if (IsEmpty()) return false;
        _head = (_head + 1) % _a.Length;
        _count--;
        return true;
    }
    public int Front() => IsEmpty() ? -1 : _a[_head];
    public int Rear()  => IsEmpty() ? -1 : _a[(_head + _count - 1) % _a.Length];
    public bool IsEmpty() => _count == 0;
    public bool IsFull()  => _count == _a.Length;
}
```

```text
k=3: EnQueue 1,2,3 -> true x3; EnQueue 4 -> false; Rear -> 3; IsFull -> true
DeQueue -> true (head=1); EnQueue 4 -> true (slot 0); Rear -> 4; Front -> 2
```

All operations O(1); O(k) space.

### 3. Sliding Window Maximum (Hard)

Return the maximum of every contiguous window of size k.

**Approach:** decreasing monotonic deque of indices (section 6). Here with the hand-written `Deque<T>`:

```csharp
public static int[] MaxSlidingWindow(int[] nums, int k)
{
    var res = new int[nums.Length - k + 1];
    var dq = new Deque<int>();
    for (int i = 0; i < nums.Length; i++)
    {
        if (dq.Count > 0 && dq.PeekFirst() <= i - k) dq.RemoveFirst();
        while (dq.Count > 0 && nums[dq.PeekLast()] <= nums[i]) dq.RemoveLast();
        dq.AddLast(i);
        if (i >= k - 1) res[i - k + 1] = nums[dq.PeekFirst()];
    }
    return res;
}
// [1,3,-1,-3,5,3,6,7], k=3 => [3,3,5,5,6,7]
```

Time O(n), space O(k).

### 4. First Non-Repeating Character in a Stream (Medium)

Characters arrive one at a time. After each one, report the first character so far that has appeared exactly once, or `'#'` if none.

**Approach:** count characters in an `int[26]`; keep a queue of candidates in arrival order; after each character, drop from the front any candidate whose count is now above 1. Each character is enqueued and dequeued at most once.

```csharp
public static string FirstNonRepeating(string stream)
{
    var counts = new int[26];
    var queue = new Queue<char>();
    var sb = new System.Text.StringBuilder(stream.Length);
    foreach (char c in stream)
    {
        if (++counts[c - 'a'] == 1) queue.Enqueue(c);
        while (queue.TryPeek(out char f) && counts[f - 'a'] > 1) queue.Dequeue();
        sb.Append(queue.TryPeek(out char first) ? first : '#');
    }
    return sb.ToString();
}
```

```text
stream "aabc"
char  counts      queue   answer
a     a1          a       a
a     a2          (a out) #
b     a2 b1       b       b
c     a2 b1 c1    b c     b
result "a#bb"
```

Time O(n), space O(1) (alphabet-bounded).

### 5. Number of Recent Calls (Easy)

A counter receives `Ping(t)` calls with strictly increasing times in milliseconds. Each call returns how many pings happened in the inclusive window `[t - 3000, t]`.

**Approach:** queue of timestamps; on each ping, enqueue t and dequeue from the front while the front is older than `t - 3000`.

```csharp
public sealed class RecentCounter
{
    private readonly Queue<int> _pings = new();
    public int Ping(int t)
    {
        _pings.Enqueue(t);
        while (_pings.Peek() < t - 3000) _pings.Dequeue();
        return _pings.Count;
    }
}
// Ping 1 -> 1; Ping 100 -> 2; Ping 3001 -> 3; Ping 3002 -> 3 (1 dropped)
```

Amortized O(1) per ping; space O(w) where w is the number of pings in a window. The same pattern implements a rate limiter ("at most N claims per minute").

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A queue is FIFO: enqueue at the back, dequeue from the front, both O(1).
- `Queue<T>` is a growable circular array; it is not thread-safe.
- Wrap indices with `(i + 1) % capacity`; going backwards use `(i - 1 + capacity) % capacity`.
- Track `count` to tell full from empty in a ring buffer.
- Two stacks make a queue with amortized O(1) operations.
- .NET has no `Deque<T>`; use `LinkedList<T>` or write a circular array deque.
- Monotonic deque: pop smaller values from the back, expired indices from the front; front is the window max.
- BFS uses a queue so nodes are processed in discovery order (nearest first).
- `ConcurrentQueue<T>` for lock-free sharing; `Channel<T>` for async producer/consumer with backpressure.
- Never use `List<T>.RemoveAt(0)` as a queue: O(n) per dequeue.

**Cheat sheet**

```csharp
// Queue
var q = new Queue<int>(); q.Enqueue(1); if (q.TryDequeue(out var x)) { } if (q.TryPeek(out var f)) { }

// Ring buffer indices
tail = (tail + 1) % cap; head = (head + 1) % cap; prev = (head - 1 + cap) % cap;
rear = (head + count - 1) % cap;

// Deque with LinkedList<T>
var dq = new LinkedList<int>(); dq.AddLast(1); dq.AddFirst(0); dq.RemoveFirst(); dq.RemoveLast();
int front = dq.First!.Value, back = dq.Last!.Value;

// Sliding window max (monotonic deque of indices)
if (dq.Count > 0 && dq.First!.Value <= i - k) dq.RemoveFirst();
while (dq.Count > 0 && a[dq.Last!.Value] <= a[i]) dq.RemoveLast();
dq.AddLast(i); if (i >= k - 1) res[i - k + 1] = a[dq.First!.Value];

// Time window counter
q.Enqueue(t); while (q.Peek() < t - window) q.Dequeue(); return q.Count;

// Channel
var ch = Channel.CreateBounded<int>(100);
await ch.Writer.WriteAsync(1); ch.Writer.Complete();
await foreach (var item in ch.Reader.ReadAllAsync()) { }
```

**Checklist**

- [ ] Explain why `List<T>.RemoveAt(0)` is a bad queue
- [ ] Implement a circular queue with growth and dry run the wrap-around
- [ ] Explain how a ring buffer distinguishes full from empty
- [ ] Implement a queue with two stacks and justify amortized O(1)
- [ ] Implement a circular array deque or use `LinkedList<T>` as one
- [ ] Solve sliding window maximum with a monotonic deque
- [ ] Write a BFS with `Queue<T>` and a visited set
- [ ] Choose between `ConcurrentQueue<T>` and `Channel<T>`

**Interview questions (short answers)**

1. **Queue vs stack?** Queue is FIFO (oldest out first); stack is LIFO (newest out first).
2. **How is `Queue<T>` implemented?** A circular array with head and tail indices that doubles when full.
3. **Why a circular array?** Dequeue just moves the head index, and freed slots at the front are reused without shifting.
4. **How do you tell full from empty in a ring buffer?** Keep a count, or leave one slot unused so `head == tail` means empty only.
5. **How do you implement a queue with two stacks?** Push into an in-stack; when the out-stack is empty, pour the in-stack into it; pop from the out-stack.
6. **Why is the two-stack queue amortized O(1)?** Each element is moved between stacks at most once.
7. **Does .NET have a deque?** No built-in `Deque<T>`; `LinkedList<T>` gives O(1) at both ends, or write a ring-buffer deque.
8. **What is a monotonic deque?** A deque of indices kept in decreasing (or increasing) value order, used for O(n) sliding window max/min.
9. **Why does BFS use a queue?** FIFO order processes nodes level by level, giving shortest paths in unweighted graphs.
10. **Is `Queue<T>` thread-safe?** No; use `ConcurrentQueue<T>` or `Channel<T>`.
11. **`ConcurrentQueue<T>` vs `Channel<T>`?** ConcurrentQueue is a non-blocking collection; Channel adds async waiting, completion and bounded backpressure.
12. **What is backpressure?** A bounded channel makes producers wait when consumers fall behind, capping memory use.
13. **Queue vs priority queue?** A queue orders by arrival; `PriorityQueue<TElement, TPriority>` dequeues the smallest priority first.
14. **How would you count requests in the last N seconds?** Queue of timestamps; drop from the front while older than now − N; the count is the queue size.
