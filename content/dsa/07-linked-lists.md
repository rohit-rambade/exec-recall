# Linked Lists

A linked list stores items in separate nodes joined by pointers instead of in one contiguous block. This page builds a singly linked list from scratch, compares it with arrays and `LinkedList<T>`, and covers the pointer techniques interviews ask about: reversal, fast/slow pointers, merging and removing from the end.

## 1. Nodes and Pointers

Each **node** holds a value and a reference (`Next`) to the following node. The list itself only remembers the **head** (and often the **tail** and a **count**). The last node's `Next` is `null`.

```mermaid
graph LR
    H((head)) --> A[1001]
    A --> B[1002]
    B --> C[1003]
    C --> N[null]
    T((tail)) --> C
```

```csharp
public sealed class Node<T>(T value)
{
    public T Value { get; set; } = value;
    public Node<T>? Next { get; set; }
}
```

**Key consequences**

- No index arithmetic: to reach item `i` you must walk `i` nodes, so access is O(n).
- Inserting or removing at a known node is O(1): just rewire references, nothing shifts.
- Every node is a separate heap object (object header + value + reference), so memory overhead is higher than an array and nodes are scattered in memory.

## 2. Singly vs Doubly vs Circular

| Kind | Node fields | Can walk | Remove a given node | Typical use |
| --- | --- | --- | --- | --- |
| Singly | `Value`, `Next` | Forward only | O(n) (need the previous node) | Stacks, hash bucket chains, interview problems |
| Doubly | `Value`, `Next`, `Prev` | Both ways | O(1) | LRU cache, `LinkedList<T>`, deques |
| Circular | Last node points back to head | Forever in a loop | Depends on singly/doubly | Round-robin scheduling, ring buffers of nodes |

```mermaid
graph LR
    A[A] -->|Next| B[B]
    B -->|Next| C[C]
    C -->|Prev| B
    B -->|Prev| A
```

```text
Circular singly:   head -> [A] -> [B] -> [C] --+
                            ^------------------+
```

In a circular list you stop iterating when you return to the start node, not when you hit `null`.

## 3. Building SinglyLinkedList<T>

A from-scratch generic list with head, tail and count. `Remove` uses the previous pointer because a singly linked node cannot see its predecessor.

```csharp
using System.Collections;

namespace Dsa.LinkedLists;

public sealed class SinglyLinkedList<T> : IEnumerable<T>
{
    private sealed class Node(T value)
    {
        public T Value = value;
        public Node? Next;
    }

    private Node? _head;
    private Node? _tail;
    public int Count { get; private set; }

    public void AddFirst(T value)                 // O(1)
    {
        var node = new Node(value) { Next = _head };
        _head = node;
        _tail ??= node;                           // first node is also the tail
        Count++;
    }

    public void AddLast(T value)                  // O(1) thanks to tail
    {
        var node = new Node(value);
        if (_tail is null) _head = _tail = node;
        else { _tail.Next = node; _tail = node; }
        Count++;
    }

    public bool Remove(T value)                   // O(n): first match only
    {
        var cmp = EqualityComparer<T>.Default;
        Node? prev = null, cur = _head;
        while (cur is not null)
        {
            if (cmp.Equals(cur.Value, value))
            {
                if (prev is null) _head = cur.Next;   // removing head
                else prev.Next = cur.Next;
                if (cur == _tail) _tail = prev;       // removing tail
                Count--;
                return true;
            }
            prev = cur;
            cur = cur.Next;
        }
        return false;
    }

    public bool Find(T value)                     // O(n)
    {
        var cmp = EqualityComparer<T>.Default;
        for (var cur = _head; cur is not null; cur = cur.Next)
            if (cmp.Equals(cur.Value, value)) return true;
        return false;
    }

    public T RemoveFirst()                        // O(1)
    {
        if (_head is null) throw new InvalidOperationException("List is empty.");
        T value = _head.Value;
        _head = _head.Next;
        if (_head is null) _tail = null;
        Count--;
        return value;
    }

    public IEnumerator<T> GetEnumerator()
    {
        for (var cur = _head; cur is not null; cur = cur.Next)
            yield return cur.Value;
    }

    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
}
```

```csharp
var claims = new SinglyLinkedList<int>();
claims.AddLast(1002);
claims.AddLast(1003);
claims.AddFirst(1001);
claims.Remove(1002);
Console.WriteLine(string.Join(" -> ", claims));   // 1001 -> 1003
```

**Dry run of `Remove(1003)` on 1001 -> 1002 -> 1003**

```text
step  prev   cur    action
1     null   1001   no match, move on
2     1001   1002   no match, move on
3     1002   1003   match: prev.Next = null; cur was tail -> tail = 1002; Count = 2
```

**Edge cases to test:** empty list, single node (head == tail), remove head, remove tail, value not present, duplicates (only first removed).

## 4. Dummy (Sentinel) Node Technique

Most linked list bugs come from special-casing the head. A **dummy node** placed before the head gives every real node a predecessor, so "remove head" becomes the same code as "remove middle". Return `dummy.Next` at the end.

```csharp
// Remove every node whose value equals target
public static ListNode? RemoveAll(ListNode? head, int target)
{
    var dummy = new ListNode(0, head);
    var cur = dummy;
    while (cur.Next is not null)
    {
        if (cur.Next.Val == target) cur.Next = cur.Next.Next;   // skip, stay put
        else cur = cur.Next;
    }
    return dummy.Next;
}
```

For the interview-style problems below we use the usual minimal node:

```csharp
public sealed class ListNode(int val = 0, ListNode? next = null)
{
    public int Val = val;
    public ListNode? Next = next;
}

static ListNode? Build(params int[] values)        // helper: [1,2,3] -> 1->2->3
{
    var dummy = new ListNode();
    var tail = dummy;
    foreach (int v in values) { tail.Next = new ListNode(v); tail = tail.Next; }
    return dummy.Next;
}
```

Use a dummy whenever the head might change: merge, remove, partition, insert in sorted position.

## 5. LinkedList<T> in .NET

`System.Collections.Generic.LinkedList<T>` is a **doubly linked, circular-internally** list of `LinkedListNode<T>` objects. You get O(1) insert/remove when you hold a node reference.

```csharp
var list = new LinkedList<int>([45000, 120000, 30000]);
LinkedListNode<int> node = list.Find(120000)!;   // O(n)
list.AddAfter(node, 85000);                       // O(1)
list.AddFirst(15000);                             // O(1)
list.Remove(node);                                // O(1): we have the node
list.RemoveLast();                                // O(1)
Console.WriteLine(string.Join(", ", list));       // 15000, 45000, 85000

for (var n = list.Last; n is not null; n = n.Previous)   // walk backwards
    Console.Write($"{n.Value} ");
```

| Member | Cost | Note |
| --- | --- | --- |
| `First`, `Last`, `Count` | O(1) | `First`/`Last` are null when empty |
| `AddFirst`, `AddLast`, `AddBefore`, `AddAfter` | O(1) | Return the new node |
| `Remove(node)`, `RemoveFirst`, `RemoveLast` | O(1) | |
| `Remove(value)`, `Find`, `FindLast`, `Contains` | O(n) | Linear search |
| Index access | Not supported | No indexer at all |

**How it differs from our list:** doubly linked (has `Previous`), exposes nodes publicly so you can keep references (the basis of an O(1) LRU cache with `Dictionary<TKey, LinkedListNode<T>>`), and a node belongs to exactly one list (adding it to another throws `InvalidOperationException`).

## 6. Arrays vs Linked Lists

| Operation | Array / `List<T>` | Singly linked | Doubly linked |
| --- | --- | --- | --- |
| Access by index | O(1) | O(n) | O(n) |
| Search | O(n) (O(log n) if sorted) | O(n) | O(n) |
| Insert/remove at front | O(n) (shift) | O(1) | O(1) |
| Insert/remove at end | O(1) amortized | O(1) insert with tail, O(n) remove | O(1) |
| Insert/remove at known node | O(n) (shift) | O(1) after, O(n) the node itself | O(1) |
| Extra memory per item | None (maybe spare capacity) | 1 reference + object header | 2 references + object header |
| Cache locality | Excellent (contiguous) | Poor (scattered nodes) | Poor |

**Cache locality matters.** The CPU loads memory in 64-byte cache lines. Walking an `int[]` reads 16 values per cache line and the prefetcher predicts the next line. Walking a linked list chases a pointer to a random heap address each step, often a cache miss costing ~100 ns. In practice a `List<T>` with O(n) shifting often beats `LinkedList<T>` for small-to-medium sizes, and iteration is many times faster. Choose a linked list when you truly need O(1) splicing at held nodes (LRU, free lists), not by default.

**Space:** O(n) for both; linked lists pay a constant-factor overhead (on 64-bit, a node of `int` is ~32 bytes versus 4 bytes in an array).

## 7. Reversing a Linked List

**Iterative intuition:** walk the list once and flip each `Next` pointer to point backwards. Keep three references: `prev`, `cur`, and `next` (saved before you overwrite `cur.Next`).

```csharp
public static ListNode? Reverse(ListNode? head)
{
    ListNode? prev = null, cur = head;
    while (cur is not null)
    {
        var next = cur.Next;   // 1. save
        cur.Next = prev;       // 2. flip
        prev = cur;            // 3. advance prev
        cur = next;            // 4. advance cur
    }
    return prev;               // new head
}
```

**Dry run on 1 -> 2 -> 3**

```text
iter  prev  cur  next  after flip
0     null  1    -     start
1     1     2    2     1 -> null
2     2     3    3     2 -> 1 -> null
3     3     null null  3 -> 2 -> 1 -> null   return prev = 3
```

**Recursive intuition:** reverse the rest of the list, then hook the current node onto the end of that reversed rest. `head.Next` is still the node that is now the tail of the reversed part.

```csharp
public static ListNode? ReverseRecursive(ListNode? head)
{
    if (head?.Next is null) return head;        // 0 or 1 node
    var newHead = ReverseRecursive(head.Next);
    head.Next.Next = head;                      // node after me points back to me
    head.Next = null;                           // I become the tail
    return newHead;
}
```

| Version | Time | Space |
| --- | --- | --- |
| Iterative | O(n) | O(1) |
| Recursive | O(n) | O(n) call stack (risk of `StackOverflowException` on long lists) |

**Variations:** reverse between positions `left` and `right`, reverse in groups of k, check palindrome by reversing the second half.

## 8. Fast and Slow Pointers

Two pointers move at different speeds: `slow` one step, `fast` two steps.

### Middle node

When `fast` reaches the end, `slow` is in the middle. With this loop condition, for even length you get the **second** middle.

```csharp
public static ListNode? Middle(ListNode? head)
{
    ListNode? slow = head, fast = head;
    while (fast?.Next is not null)
    {
        slow = slow!.Next;
        fast = fast.Next.Next;
    }
    return slow;
}
```

```text
list 1 2 3 4 5        list 1 2 3 4
slow fast             slow fast
1    1                1    1
2    3                2    3
3    5 (stop)         3    null (stop)  -> second middle 3
```

For the **first** middle of an even list, use `while (fast.Next?.Next is not null)` starting both at head.

### Floyd cycle detection

If there is a cycle, `fast` eventually laps `slow` and they meet inside the cycle (the gap shrinks by 1 each step, so they cannot jump past each other). If `fast` hits `null`, there is no cycle.

```mermaid
graph LR
    A[3] --> B[2]
    B --> C[0]
    C --> D[-4]
    D --> B
```

```csharp
public static bool HasCycle(ListNode? head)
{
    ListNode? slow = head, fast = head;
    while (fast?.Next is not null)
    {
        slow = slow!.Next;
        fast = fast.Next.Next;
        if (ReferenceEquals(slow, fast)) return true;
    }
    return false;
}
```

### Finding the cycle start

Let `a` = distance from head to cycle start, `b` = distance from cycle start to the meeting point, `c` = cycle length. At the meeting point slow walked `a + b` and fast walked `2(a + b)`; the difference `a + b` is a multiple of `c`. So walking `a` more steps from the meeting point lands on the cycle start. Reset one pointer to head and move both one step at a time: they meet at the start.

```csharp
public static ListNode? CycleStart(ListNode? head)
{
    ListNode? slow = head, fast = head;
    while (fast?.Next is not null)
    {
        slow = slow!.Next;
        fast = fast.Next.Next;
        if (ReferenceEquals(slow, fast))
        {
            slow = head;
            while (!ReferenceEquals(slow, fast)) { slow = slow!.Next; fast = fast!.Next; }
            return slow;
        }
    }
    return null;
}
```

Time O(n), space O(1). The alternative `HashSet<ListNode>` of visited nodes is O(n) space.

## 9. Merge Two Sorted Lists

Use a dummy head and a `tail` pointer; repeatedly attach the smaller front node. When one list runs out, attach the rest of the other in one step.

```csharp
public static ListNode? Merge(ListNode? a, ListNode? b)
{
    var dummy = new ListNode();
    var tail = dummy;
    while (a is not null && b is not null)
    {
        if (a.Val <= b.Val) { tail.Next = a; a = a.Next; }   // <= keeps it stable
        else                { tail.Next = b; b = b.Next; }
        tail = tail.Next;
    }
    tail.Next = a ?? b;
    return dummy.Next;
}
```

```text
a = 1 3 5    b = 2 4
pick 1 (a)   -> 1
pick 2 (b)   -> 1 2
pick 3 (a)   -> 1 2 3
pick 4 (b)   -> 1 2 3 4
b empty      -> attach 5  -> 1 2 3 4 5
```

Time O(m + n), space O(1) (nodes are reused, not copied). This is the merge step of merge sort on linked lists (see Sorting Algorithms II: Efficient Sorts).

## 10. Remove Nth Node from End

Move `fast` n steps ahead, then move `fast` and `slow` together until `fast` is on the last node. `slow` is then just before the node to delete. Starting both at a dummy handles "remove the head".

```csharp
public static ListNode? RemoveNthFromEnd(ListNode? head, int n)
{
    var dummy = new ListNode(0, head);
    ListNode fast = dummy, slow = dummy;
    for (int i = 0; i < n; i++) fast = fast.Next!;     // n assumed valid (1..length)
    while (fast.Next is not null) { fast = fast.Next; slow = slow.Next!; }
    slow.Next = slow.Next!.Next;
    return dummy.Next;
}
```

```text
list 1 2 3 4 5, n = 2  (remove 4)
after n steps: slow=dummy, fast=2
move together: (1,3) (2,4) (3,5)  fast.Next null -> stop
slow = 3, skip 4  -> 1 2 3 5
```

One pass, O(n) time, O(1) space.

## 11. Practice Problems

### 1. Reverse a Linked List (Easy)

Given the head of a singly linked list, return the head of the list with all links reversed. Similar to the LeetCode-style "reverse linked list".

**Approach:** iterative three-pointer flip (section 7).

```csharp
public static ListNode? ReverseList(ListNode? head)
{
    ListNode? prev = null;
    while (head is not null)
    {
        var next = head.Next;
        head.Next = prev;
        prev = head;
        head = next;
    }
    return prev;
}
// 1->2->3->4->5  =>  5->4->3->2->1
```

Time O(n), space O(1).

### 2. Detect a Cycle (Easy)

Return true if following `Next` pointers ever revisits a node.

**Approach:** Floyd's tortoise and hare (section 8). `fast` moves two steps; if it meets `slow`, there is a cycle.

```csharp
public static bool HasCycle(ListNode? head)
{
    ListNode? slow = head, fast = head;
    while (fast?.Next is not null)
    {
        slow = slow!.Next;
        fast = fast.Next.Next;
        if (slow == fast) return true;
    }
    return false;
}
// 3->2->0->-4->(back to 2) => true;  1->2 => false
```

Time O(n), space O(1).

### 3. Merge Two Sorted Lists (Easy)

Splice two ascending lists into one ascending list, reusing their nodes.

**Approach:** dummy head + tail pointer (section 9).

```csharp
public static ListNode? MergeTwoLists(ListNode? a, ListNode? b)
{
    var dummy = new ListNode();
    var tail = dummy;
    while (a is not null && b is not null)
    {
        if (a.Val <= b.Val) { tail.Next = a; a = a.Next; }
        else { tail.Next = b; b = b.Next; }
        tail = tail.Next;
    }
    tail.Next = a ?? b;
    return dummy.Next;
}
// [1,2,4] + [1,3,4] => [1,1,2,3,4,4]
```

Time O(m + n), space O(1).

### 4. Remove Nth Node from End (Medium)

Delete the node that is n positions from the end and return the head.

**Approach:** gap of n between two pointers, starting at a dummy (section 10).

```csharp
public static ListNode? RemoveNthFromEnd(ListNode? head, int n)
{
    var dummy = new ListNode(0, head);
    ListNode fast = dummy, slow = dummy;
    for (int i = 0; i < n; i++) fast = fast.Next!;
    while (fast.Next is not null) { fast = fast.Next; slow = slow.Next!; }
    slow.Next = slow.Next!.Next;
    return dummy.Next;
}
// [1,2,3,4,5], n=2 => [1,2,3,5];  [1], n=1 => []
```

Time O(n), space O(1).

### 5. Palindrome Linked List (Easy)

Return true if the values read the same forwards and backwards.

**Approach:** find the middle with fast/slow, reverse the second half, compare the two halves, then (politely) restore the list.

```csharp
public static bool IsPalindrome(ListNode? head)
{
    if (head?.Next is null) return true;

    // 1. end of first half (first middle)
    ListNode slow = head, fast = head;
    while (fast.Next?.Next is not null) { slow = slow.Next!; fast = fast.Next.Next; }

    // 2. reverse second half
    ListNode? second = ReverseList(slow.Next);

    // 3. compare
    bool ok = true;
    for (ListNode? p1 = head, p2 = second; p2 is not null; p1 = p1!.Next, p2 = p2.Next)
        if (p1!.Val != p2.Val) { ok = false; break; }

    // 4. restore
    slow.Next = ReverseList(second);
    return ok;
}
```

```text
1 2 2 1: first half ends at 2 (index 1); second half 2 1 -> reversed 1 2
compare 1=1, 2=2  -> true
1 2 3:  first half ends at 2; second half 3 -> compare 1 vs 3 -> false
```

Time O(n), space O(1). (Simpler alternative: copy values to a `List<int>` and two-pointer check, O(n) space.)

### 6. Add Two Numbers Stored as Lists (Medium)

Two non-negative integers are stored digit by digit in reverse order (ones digit first). Return their sum in the same format.

**Approach:** walk both lists together like column addition, carrying 1 when a column sum is 10 or more. Continue while either list has nodes or a carry remains.

```csharp
public static ListNode? AddTwoNumbers(ListNode? a, ListNode? b)
{
    var dummy = new ListNode();
    var tail = dummy;
    int carry = 0;
    while (a is not null || b is not null || carry != 0)
    {
        int sum = carry + (a?.Val ?? 0) + (b?.Val ?? 0);
        carry = sum / 10;
        tail.Next = new ListNode(sum % 10);
        tail = tail.Next;
        a = a?.Next;
        b = b?.Next;
    }
    return dummy.Next;
}
```

```text
342 + 465: a = 2 4 3, b = 5 6 4
col1 2+5   = 7  carry 0 -> 7
col2 4+6   = 10 carry 1 -> 0
col3 3+4+1 = 8  carry 0 -> 8
result 7 0 8  (807)
9 9 + 1: a = 9 9, b = 1 -> 0 0 1  (100)
```

Time O(max(m, n)), space O(max(m, n)) for the output.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Linked lists trade O(1) index access for O(1) insert/remove at a held node.
- Singly linked lists cannot remove a node in O(1) without its predecessor; doubly linked lists can.
- Keep a `tail` reference to make `AddLast` O(1).
- A dummy node removes head special-cases; return `dummy.Next`.
- Always save `cur.Next` before you overwrite it.
- Fast/slow pointers: middle node, cycle detection, cycle start, k-th from end.
- Compare nodes by reference (`ReferenceEquals` or `==` on classes without overloads), not by value, in cycle problems.
- Recursive list algorithms use O(n) stack; prefer iterative for long lists.
- `LinkedList<T>` is doubly linked, has no indexer, and exposes nodes for O(1) splicing.
- Poor cache locality makes linked lists slower in practice than `List<T>` for most workloads.

**Cheat sheet**

```csharp
// Node
public sealed class ListNode(int val = 0, ListNode? next = null) { public int Val = val; public ListNode? Next = next; }

// Dummy head
var dummy = new ListNode(0, head); var tail = dummy; /* ... */ return dummy.Next;

// Reverse
ListNode? prev = null, cur = head;
while (cur is not null) { var nx = cur.Next; cur.Next = prev; prev = cur; cur = nx; }

// Middle (second middle for even length)
ListNode? s = head, f = head;
while (f?.Next is not null) { s = s!.Next; f = f.Next.Next; }

// Cycle + start
// meet with slow/fast, then slow = head; move both 1 step until equal

// Gap of n (nth from end)
for (int i = 0; i < n; i++) fast = fast.Next!;
while (fast.Next is not null) { fast = fast.Next; slow = slow.Next!; }

// .NET doubly linked list
var ll = new LinkedList<int>(); var node = ll.AddLast(5); ll.AddBefore(node, 4); ll.Remove(node);
```

**Checklist**

- [ ] Draw head, tail and null for a 3-node list and update them on AddFirst/AddLast/Remove
- [ ] Implement `SinglyLinkedList<T>` with an enumerator from memory
- [ ] Use a dummy node to remove all occurrences of a value
- [ ] Reverse a list iteratively and recursively; state the space difference
- [ ] Find the middle node for odd and even lengths
- [ ] Explain why Floyd's algorithm finds the cycle start
- [ ] Merge two sorted lists in O(1) extra space
- [ ] Explain cache locality and when `List<T>` beats `LinkedList<T>`

**Interview questions (short answers)**

1. **Array vs linked list access cost?** Array O(1) by index; linked list O(n) because you walk from the head.
2. **When is a linked list the better choice?** Frequent insert/remove at known positions (held node references), e.g. LRU cache, free lists, splicing.
3. **Singly vs doubly linked?** Doubly adds a `Prev` pointer: walk both ways and remove a node in O(1), at the cost of more memory.
4. **Why use a dummy node?** It gives the head a predecessor, so head changes need no special case.
5. **How do you reverse a list in O(1) space?** Iteratively with prev/cur/next, flipping each `Next`.
6. **How do you detect a cycle?** Floyd's: slow moves 1, fast moves 2; they meet iff there is a cycle.
7. **How do you find where the cycle starts?** After they meet, reset one pointer to head and move both by 1; they meet at the start.
8. **How do you find the middle in one pass?** Fast/slow pointers; when fast ends, slow is at the middle.
9. **How do you remove the nth node from the end in one pass?** Put fast n nodes ahead of slow, move both until fast is last, then unlink slow.Next.
10. **What is `LinkedList<T>` in .NET?** A doubly linked list of `LinkedListNode<T>` with O(1) add/remove at nodes and no indexer.
11. **Why can `LinkedList<T>` be slower than `List<T>` even for inserts?** Node allocation, GC pressure and cache misses on traversal outweigh the cost of shifting a contiguous array for typical sizes.
12. **Time to merge two sorted lists?** O(m + n) time, O(1) extra space by relinking nodes.
13. **Can you delete a node given only that node (not the head)?** Copy the next node's value into it and unlink the next node; impossible for the tail.
14. **How do you check a linked list palindrome in O(1) space?** Find the middle, reverse the second half, compare, then restore.
