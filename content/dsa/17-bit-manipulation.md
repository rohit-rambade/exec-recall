# Bit Manipulation

Work directly on the binary representation of integers: two's complement, the bitwise operators, the classic one-line tricks, `System.Numerics.BitOperations`, XOR puzzles, bitmask subset enumeration, `[Flags]` enums and `BitArray`.

## 1. Binary Representation

An `int` is 32 bits; bit `i` has weight `2^i`, counting from 0 at the right (least significant bit, LSB).

```text
13 in 8 bits:   0 0 0 0 1 1 0 1
bit index:      7 6 5 4 3 2 1 0
                        8 4   1   -> 8 + 4 + 1 = 13
```

```csharp
Console.WriteLine(Convert.ToString(13, 2));                // "1101"
Console.WriteLine(Convert.ToString(13, 2).PadLeft(8, '0')); // "00001101"
Console.WriteLine($"{13:B8}");                             // "00001101"  (binary format specifier, .NET 8+)
int fromBinary = 0b0000_1101;                              // binary literal with digit separators (C# 7)
int fromString = Convert.ToInt32("1101", 2);               // 13
```

**C# integer types and widths**

| Type | Bits | Signed | Range |
| --- | --- | --- | --- |
| `byte` / `sbyte` | 8 | no / yes | 0..255 / -128..127 |
| `short` / `ushort` | 16 | yes / no | -32768..32767 / 0..65535 |
| `int` / `uint` | 32 | yes / no | -2^31..2^31-1 / 0..2^32-1 |
| `long` / `ulong` | 64 | yes / no | -2^63..2^63-1 / 0..2^64-1 |
| `nint` / `nuint` | 32 or 64 | yes / no | Platform pointer size |
| `Int128` / `UInt128` | 128 | yes / no | .NET 7+ |

## 2. Two's Complement

Signed integers use **two's complement**: the top bit has weight `-2^(n-1)`. To negate a number, flip all bits and add 1: `-x == ~x + 1`.

```text
 5 (8-bit) = 0000 0101
~5         = 1111 1010
~5 + 1     = 1111 1011   = -5      (-128 + 64 + 32 + 16 + 8 + 2 + 1 = -5)
-1         = 1111 1111   (all ones)
-128       = 1000 0000   (sbyte.MinValue)
```

**Consequences worth remembering**

- There is one zero, and the range is asymmetric: `int.MinValue = -2147483648` but `int.MaxValue = 2147483647`.
- `-int.MinValue` overflows back to `int.MinValue` (in an `unchecked` context); `Math.Abs(int.MinValue)` throws `OverflowException`.
- `x & 1` works for negative numbers too (odd check), but `x % 2` returns `-1` for negative odd numbers.
- Casting `(uint)-1` gives `4294967295` (`0xFFFFFFFF`): same bits, different interpretation.

## 3. Bitwise Operators

| Operator | Name | Rule | Example (8-bit) |
| --- | --- | --- | --- |
| `&` | AND | 1 if both bits are 1 | `1100 & 1010 = 1000` |
| `\|` | OR | 1 if either bit is 1 | `1100 \| 1010 = 1110` |
| `^` | XOR | 1 if the bits differ | `1100 ^ 1010 = 0110` |
| `~` | NOT | Flip every bit | `~0000 1100 = 1111 0011` |
| `<<` | Left shift | Shift left, fill with 0; `x << k` = `x * 2^k` (if no overflow) | `0011 << 2 = 1100` |
| `>>` | Right shift | Signed types: arithmetic (copies sign bit). Unsigned: logical | `-8 >> 1 = -4` |
| `>>>` | Unsigned right shift | Always fills with 0 (**C# 11+**) | `-8 >>> 28 = 15` |

```csharp
int a = 0b1100, b = 0b1010;
Console.WriteLine(a & b);         // 8   (1000)
Console.WriteLine(a | b);         // 14  (1110)
Console.WriteLine(a ^ b);         // 6   (0110)
Console.WriteLine(~a);            // -13 (two's complement: ~x = -x - 1)
Console.WriteLine(1 << 10);       // 1024
Console.WriteLine(-16 >> 2);      // -4  (arithmetic, sign kept)
Console.WriteLine(-16 >>> 28);    // 15  (logical: 0xFFFFFFF0 >>> 28 = 0xF)
```

**Gotchas**

- **Shift counts are masked:** for `int`/`uint` only the low 5 bits of the count are used, so `1 << 32 == 1` and `1 << 33 == 2`. For `long`, the low 6 bits. Use `1L << 40` for long masks.
- `1 << 31` is `int.MinValue` (negative). Use `1u << 31` for an unsigned mask.
- Operator precedence: `&`, `^`, `|` bind **lower** than `==`. Write `(x & mask) == 0`, not `x & mask == 0` (the latter does not compile for `int` in C#, but in other languages it silently misbehaves).
- `byte` and `short` operands are promoted to `int`: `(byte)(b1 & b2)` needs a cast back.
- `&&` / `||` are logical (short-circuit) operators on `bool`, not bitwise.

## 4. Common Tricks

| Goal | Expression | Example (x = 0b1011_0100 = 180) |
| --- | --- | --- |
| Check bit i | `(x >> i & 1) == 1` or `(x & (1 << i)) != 0` | bit 2 -> 1 |
| Set bit i | `x \| (1 << i)` | set bit 0 -> 181 |
| Clear bit i | `x & ~(1 << i)` | clear bit 2 -> 176 |
| Toggle bit i | `x ^ (1 << i)` | toggle bit 3 -> 188 |
| Clear lowest set bit | `x & (x - 1)` | 1011_0100 -> 1011_0000 (176) |
| Isolate lowest set bit | `x & -x` | -> 0000_0100 (4) |
| Is power of two | `x > 0 && (x & (x - 1)) == 0` | 64 -> true, 180 -> false |
| Is odd | `(x & 1) == 1` | false |
| Multiply / divide by 2^k | `x << k`, `x >> k` | `180 >> 2 = 45` |
| Mask of lowest k bits | `(1 << k) - 1` | k = 4 -> 1111 (15) |
| Extract bits i..i+k-1 | `(x >> i) & ((1 << k) - 1)` | i = 4, k = 4 -> 1011 (11) |
| Turn on all bits up to highest | repeated `x \|= x >> 1, 2, 4, 8, 16` | -> 1111_1111 |
| Same sign? | `(a ^ b) >= 0` | |
| Swap without temp | `a ^= b; b ^= a; a ^= b;` | Party trick; use tuple swap in real code |

**Why `x & (x - 1)` clears the lowest set bit:** subtracting 1 flips the lowest 1 to 0 and all zeros below it to 1. ANDing with the original wipes those positions.

```text
x       = 1011 0100
x - 1   = 1011 0011
x&(x-1) = 1011 0000
```

**Why `x & -x` isolates the lowest set bit:** `-x = ~x + 1`. Inverting flips everything; adding 1 carries through the trailing ones (former trailing zeros) up to the lowest set bit, which becomes 1 again. Only that bit is common to `x` and `-x`. Fenwick trees use this (see Advanced Trees: Segment Trees & Fenwick Trees).

```text
x   = 1011 0100
~x  = 0100 1011
-x  = 0100 1100
x&-x= 0000 0100
```

## 5. System.Numerics.BitOperations and Generic Math

Hand-rolled loops are fine in interviews, but production code should use the intrinsics: they compile to single CPU instructions (`POPCNT`, `LZCNT`, `TZCNT`) where available.

| API | Since | Overloads | Returns |
| --- | --- | --- | --- |
| `BitOperations.PopCount(x)` | .NET Core 3.0 | `uint`, `ulong`, `nuint` | Number of 1 bits |
| `BitOperations.LeadingZeroCount(x)` | .NET Core 3.0 | `uint`, `ulong`, `nuint` | Zeros above the highest 1 (32 for 0u) |
| `BitOperations.TrailingZeroCount(x)` | .NET Core 3.0 | `int`, `uint`, `long`, `ulong`, `nint`, `nuint` | Zeros below the lowest 1 |
| `BitOperations.Log2(x)` | .NET Core 3.0 | `uint`, `ulong`, `nuint` | floor(log2 x); `Log2(0) == 0` |
| `BitOperations.RotateLeft/RotateRight(x, k)` | .NET Core 3.0 | `uint`, `ulong`, `nuint` | Circular shift |
| `BitOperations.IsPow2(x)` | .NET 6 | `int`, `uint`, `long`, `ulong`, `nint`, `nuint` | True for exact powers of 2 (false for 0 and negatives) |
| `BitOperations.RoundUpToPowerOf2(x)` | .NET 6 | `uint`, `ulong`, `nuint` | Smallest power of 2 >= x |
| `int.PopCount(x)`, `int.LeadingZeroCount(x)`, `int.TrailingZeroCount(x)`, `int.Log2(x)`, `int.IsPow2(x)`, `int.RotateLeft(x, k)` | .NET 7 (generic math, `IBinaryInteger<T>`) | Every integer type | Same ideas, typed as `T` |

```csharp
using System.Numerics;

int x = 180;                                           // 1011_0100
Console.WriteLine(BitOperations.PopCount((uint)x));    // 4  (PopCount has no int overload: cast)
Console.WriteLine(int.PopCount(x));                    // 4  (.NET 7+)
Console.WriteLine(BitOperations.TrailingZeroCount(x)); // 2
Console.WriteLine(BitOperations.LeadingZeroCount((uint)x)); // 24
Console.WriteLine(BitOperations.Log2((uint)x));        // 7  (highest set bit index)
Console.WriteLine(BitOperations.IsPow2(64));           // True (.NET 6+)
Console.WriteLine(BitOperations.RoundUpToPowerOf2(100u)); // 128 (.NET 6+)

// Generic helper over any integer type (.NET 7+)
static int CountOnes<T>(T value) where T : IBinaryInteger<T> => int.CreateTruncating(T.PopCount(value));
```

Use cases: sizing hash tables to powers of two, bit-length of a number (`32 - LeadingZeroCount`), iterating set bits with `TrailingZeroCount` + `x &= x - 1`.

## 6. XOR Properties

| Property | Formula | Use |
| --- | --- | --- |
| Identity | `x ^ 0 = x` | Start accumulators at 0 |
| Self-inverse | `x ^ x = 0` | Pairs cancel |
| Commutative, associative | order does not matter | XOR a whole array in any order |
| Undo | `(a ^ b) ^ b = a` | Simple encryption, prefix XOR ranges |
| Difference marker | `a ^ b` has 1s where they differ | Hamming distance = `PopCount(a ^ b)` |

**Classic consequences**

- XOR all elements where every value appears twice except one: the result is the lone value.
- XOR of `0..n` with the array `0..n` missing one value: the result is the missing value.
- Two lone values `a` and `b`: XOR all to get `a ^ b`, pick any set bit (`d & -d`) to split numbers into two groups, XOR each group.
- XOR of `1..n` has a closed form by `n % 4`: `n, 1, n + 1, 0` for remainders `0, 1, 2, 3`.

## 7. Bitmasks: Representing Sets and Enumerating Subsets

An `int` of n bits can represent any subset of n items (n <= 31; use `long` up to 63). Bit i set means item i is in the set.

| Set operation | Bitmask |
| --- | --- |
| Empty set / full set | `0` / `(1 << n) - 1` |
| Add item i | `mask \| (1 << i)` |
| Remove item i | `mask & ~(1 << i)` |
| Contains i | `(mask >> i & 1) == 1` |
| Union / intersection / difference | `a \| b` / `a & b` / `a & ~b` |
| Size | `int.PopCount(mask)` |
| Is a subset of b | `(a & b) == a` |

**Enumerate all subsets of n items:** count `mask` from 0 to `2^n - 1`.

```text
items = [A, B, C]
mask  binary  subset
 0     000    {}
 1     001    {A}
 2     010    {B}
 3     011    {A, B}
 4     100    {C}
 5     101    {A, C}
 6     110    {B, C}
 7     111    {A, B, C}
```

**Enumerate all submasks of a given mask** (used in bitmask DP):

```csharp
for (int sub = mask; sub > 0; sub = (sub - 1) & mask)
{
    // process sub; the empty submask 0 is handled separately
}
```

**Iterate only the set bits** of a mask:

```csharp
for (uint m = (uint)mask; m != 0; m &= m - 1)
{
    int i = BitOperations.TrailingZeroCount(m);   // index of the lowest set bit
    // use item i
}
```

Bitmasks also power DP over subsets (travelling salesman in O(2^n * n^2), assignment problems), visited-state encoding in BFS (keys collected), and compact boolean grids. See Backtracking for the recursive alternative to subset generation.

## 8. Flags Enums: Claim Permissions

`[Flags]` marks an enum whose values are bit positions that can be combined.

```csharp
[Flags]
public enum ClaimPermission
{
    None    = 0,
    View    = 1 << 0,   // 1
    Create  = 1 << 1,   // 2
    Approve = 1 << 2,   // 4
    Settle  = 1 << 3,   // 8
    Delete  = 1 << 4,   // 16

    Clerk   = View | Create,                     // 3
    Manager = View | Create | Approve | Settle,  // 15
    Admin   = Manager | Delete,                  // 31
}

var p = ClaimPermission.Clerk;
p |= ClaimPermission.Approve;                    // grant: View, Create, Approve
p &= ~ClaimPermission.Create;                    // revoke: View, Approve
p ^= ClaimPermission.Settle;                     // toggle on: View, Approve, Settle

bool canApprove = (p & ClaimPermission.Approve) != 0;          // fastest check
bool canBoth    = p.HasFlag(ClaimPermission.Approve | ClaimPermission.Settle);   // all bits present
bool canAny     = (p & (ClaimPermission.Delete | ClaimPermission.Settle)) != 0;  // any bit present

Console.WriteLine(p);                            // "View, Approve, Settle"   ([Flags] formats names)
Console.WriteLine((int)p);                       // 13
var parsed = Enum.Parse<ClaimPermission>("View, Delete");   // View | Delete = 17
```

**Rules**

- Use powers of two (`1 << n`) for single flags and `None = 0`.
- `HasFlag(None)` is always true; check `None` with `== ClaimPermission.None`.
- `HasFlag` used to box; since .NET Core 2.1 the JIT optimises it, so it is fine to use.
- Store as `int` in the database; many flags fit in one column. For more than 64 flags, use `BitArray` or a set.
- Without `[Flags]`, combined values print as numbers (`13`) instead of names.

## 9. BitArray

`System.Collections.BitArray` is a resizable, compact array of booleans: 1 bit each instead of 1 byte for `bool[]`.

```csharp
using System.Collections;

// Sieve of Eratosthenes: primes up to n with n bits of memory
static List<int> Primes(int n)
{
    var composite = new BitArray(n + 1);       // all false
    var primes = new List<int>();
    for (int i = 2; i <= n; i++)
    {
        if (composite[i]) continue;
        primes.Add(i);
        for (long j = (long)i * i; j <= n; j += i) composite[(int)j] = true;
    }
    return primes;
}

Primes(30);   // [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]

var a = new BitArray([true, false, true, true]);
var b = new BitArray([true, true, false, true]);
a.And(b);                                       // MUTATES a: [true, false, false, true]
```

| | `bool[]` | `BitArray` | `int`/`long` mask | `HashSet<int>` |
| --- | --- | --- | --- | --- |
| Memory per item | 1 byte | 1 bit | 1 bit | ~20+ bytes |
| Max size | Large | Large | 32 / 64 | Large |
| Set ops | Loops | `And`, `Or`, `Xor`, `Not` (in place) | Single instruction | `UnionWith` etc. |
| Speed of single access | Fastest | Slight overhead (shift + mask) | Fastest | Hashing |

**Note:** `And`, `Or`, `Xor` and `Not` modify the instance and return it; clone first if you need the original.

## 10. Practice Problems

### 1. Single Number (Easy)

Every value appears exactly twice except one. Find the single one in O(n) time and O(1) space.

**Approach:** XOR everything; pairs cancel.

```csharp
public static int SingleNumber(int[] nums)
{
    int result = 0;
    foreach (int x in nums) result ^= x;
    return result;
}

SingleNumber([4, 1, 2, 1, 2]);   // 4   (4^1^2^1^2 = 4^(1^1)^(2^2) = 4)
SingleNumber([2, 2, 1]);         // 1
```

**Complexity:** O(n) time, O(1) space. Variant where others appear three times: count each bit position modulo 3.

### 2. Number of 1 Bits (Easy)

Return the number of set bits (Hamming weight) of an unsigned 32-bit integer.

**Approach:** Brian Kernighan's trick: `n &= n - 1` removes one set bit per iteration, so the loop runs once per 1 bit.

```csharp
public static int HammingWeight(uint n)
{
    int count = 0;
    while (n != 0)
    {
        n &= n - 1;
        count++;
    }
    return count;
}
// Production: BitOperations.PopCount(n)
```

```text
n = 11 = 1011
1011 & 1010 = 1010   count 1
1010 & 1001 = 1000   count 2
1000 & 0111 = 0000   count 3
Answer: 3
```

**Complexity:** O(number of set bits) <= O(32), O(1) space.

### 3. Counting Bits (Easy)

For every `i` from 0 to `n`, return the number of 1 bits in `i`.

**Approach:** DP on bits. `i >> 1` has the same bits as `i` except the last one, so `bits[i] = bits[i >> 1] + (i & 1)`. (Alternative: `bits[i] = bits[i & (i - 1)] + 1`.)

```csharp
public static int[] CountBits(int n)
{
    var bits = new int[n + 1];
    for (int i = 1; i <= n; i++) bits[i] = bits[i >> 1] + (i & 1);
    return bits;
}

CountBits(5);   // [0, 1, 1, 2, 1, 2]
```

```text
i | binary | i >> 1 | bits[i>>1] | i & 1 | bits[i]
1 |   001  |   0    |     0      |   1   |   1
2 |   010  |   1    |     1      |   0   |   1
3 |   011  |   1    |     1      |   1   |   2
4 |   100  |   2    |     1      |   0   |   1
5 |   101  |   2    |     1      |   1   |   2
```

**Complexity:** O(n) time, O(n) output.

### 4. Missing Number (Easy)

An array holds `n` distinct numbers from `0..n`; exactly one is missing. Find it.

**Approach:** XOR all indexes `0..n` and all values; every present number cancels with its index, leaving the missing one. (Sum formula `n(n+1)/2 - sum` also works but can overflow for big n.)

```csharp
public static int MissingNumber(int[] nums)
{
    int x = nums.Length;                       // include n itself
    for (int i = 0; i < nums.Length; i++) x ^= i ^ nums[i];
    return x;
}

MissingNumber([3, 0, 1]);                     // 2
MissingNumber([9, 6, 4, 2, 3, 5, 7, 0, 1]);   // 8
```

**Complexity:** O(n) time, O(1) space.

### 5. Power of Two (Easy)

Return true if `n` is a power of two.

**Approach:** a power of two has exactly one set bit, so clearing the lowest set bit gives zero. Must also reject 0 and negatives.

```csharp
public static bool IsPowerOfTwo(int n) => n > 0 && (n & (n - 1)) == 0;
// .NET 6+: BitOperations.IsPow2(n)

IsPowerOfTwo(1);    // true  (2^0)
IsPowerOfTwo(16);   // true
IsPowerOfTwo(3);    // false
IsPowerOfTwo(0);    // false
IsPowerOfTwo(int.MinValue);   // false (negative, though it has one set bit)
```

**Complexity:** O(1). Variants: power of four adds `(n & 0x55555555) != 0` (the single bit is in an even position).

### 6. Subsets via Bitmask (Medium)

Return all subsets of an array of distinct integers.

**Approach:** each mask from 0 to `2^n - 1` selects one subset; bit `i` set means include `nums[i]`.

```csharp
public static IList<IList<int>> Subsets(int[] nums)
{
    int n = nums.Length;
    var result = new List<IList<int>>(1 << n);
    for (int mask = 0; mask < 1 << n; mask++)
    {
        var subset = new List<int>();
        for (int i = 0; i < n; i++)
            if ((mask >> i & 1) == 1) subset.Add(nums[i]);
        result.Add(subset);
    }
    return result;
}

Subsets([1, 2, 3]);
// [], [1], [2], [1,2], [3], [1,3], [2,3], [1,2,3]
```

**Complexity:** O(n * 2^n) time and output space. Works for n up to about 20 in practice.

### 7. Reverse Bits (Easy)

Reverse the bit order of a 32-bit unsigned integer.

**Approach:** 32 times, shift the result left and append the lowest bit of `n`, then shift `n` right.

```csharp
public static uint ReverseBits(uint n)
{
    uint result = 0;
    for (int i = 0; i < 32; i++)
    {
        result = (result << 1) | (n & 1);
        n >>= 1;
    }
    return result;
}

ReverseBits(43261596u);    // 964176192
// 00000010100101000001111010011100 -> 00111001011110000010100101000000
ReverseBits(1u);           // 2147483648 (only the top bit set)
```

**Complexity:** O(32) = O(1). Faster variant for repeated calls: swap halves, then bytes, nibbles, pairs and single bits with masks (`0xFFFF0000`, `0xFF00FF00`, `0xF0F0F0F0`, `0xCCCCCCCC`, `0xAAAAAAAA`), or a 256-entry byte lookup table.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Two's complement: `-x == ~x + 1`; `~x == -x - 1`; the top bit is the sign.
- `>>` on signed types is arithmetic (keeps the sign); `>>>` (C# 11+) always shifts in zeros.
- Shift counts are masked (`& 31` for `int`, `& 63` for `long`); `1 << 32 == 1`.
- `x & (x - 1)` clears the lowest set bit; `x & -x` isolates it.
- Power of two: `x > 0 && (x & (x - 1)) == 0`, or `BitOperations.IsPow2` (.NET 6+).
- XOR: `x ^ x = 0`, `x ^ 0 = x`, order-independent; great for "find the odd one out".
- Prefer `BitOperations.PopCount` / `int.PopCount` over loops in real code.
- A bitmask is a compact set of up to 64 items; enumerate subsets with `for mask in 0..2^n-1`.
- `[Flags]` enums need power-of-two values and a `None = 0`.
- `BitArray` set operations mutate the instance.
- Parenthesise bitwise expressions in comparisons: `(x & m) != 0`.

**Cheat sheet**

```csharp
bool IsSet(int x, int i)  => (x >> i & 1) == 1;
int  Set(int x, int i)    => x | (1 << i);
int  Clear(int x, int i)  => x & ~(1 << i);
int  Toggle(int x, int i) => x ^ (1 << i);
int  DropLowest(int x)    => x & (x - 1);
int  LowestBit(int x)     => x & -x;
bool IsPow2(int x)        => x > 0 && (x & (x - 1)) == 0;
int  LowMask(int k)       => (1 << k) - 1;

int ones   = BitOperations.PopCount((uint)x);        // or int.PopCount(x) (.NET 7+)
int tz     = BitOperations.TrailingZeroCount(x);
int high   = BitOperations.Log2((uint)x);            // index of highest set bit
uint up    = BitOperations.RoundUpToPowerOf2(100u);  // 128
int logical = x >>> 1;                               // C# 11+

int single = nums.Aggregate(0, (acc, v) => acc ^ v); // lone element

for (int mask = 0; mask < 1 << n; mask++) { /* subset */ }
for (int sub = mask; sub > 0; sub = (sub - 1) & mask) { /* submask */ }
for (uint m = (uint)mask; m != 0; m &= m - 1) { int i = BitOperations.TrailingZeroCount(m); }

[Flags] enum Perm { None = 0, Read = 1, Write = 2, Exec = 4 }
```

**Checklist**

- [ ] Convert between decimal and binary by hand and with `Convert.ToString(x, 2)`
- [ ] Explain two's complement and why `Math.Abs(int.MinValue)` throws
- [ ] Know the difference between `>>` and `>>>`
- [ ] Recite check / set / clear / toggle bit expressions
- [ ] Explain why `x & (x - 1)` and `x & -x` work
- [ ] Use `BitOperations` for popcount, leading/trailing zeros and log2
- [ ] Solve single number and missing number with XOR
- [ ] Enumerate all subsets with a bitmask
- [ ] Design a `[Flags]` enum and grant, revoke and check permissions

**Interview questions (short answers)**

1. **What is two's complement?** The signed-integer encoding where `-x = ~x + 1` and the highest bit carries negative weight; it gives one zero and simple addition hardware.
2. **Difference between `>>` and `>>>` in C#?** `>>` sign-extends for signed types; `>>>` (C# 11) always fills with zeros.
3. **How do you check if a number is a power of two?** `n > 0 && (n & (n - 1)) == 0`.
4. **What does `x & (x - 1)` do?** Clears the lowest set bit; looping it counts set bits.
5. **What does `x & -x` return?** Only the lowest set bit of x (used in Fenwick trees).
6. **How do you count set bits?** Kernighan's loop, or `BitOperations.PopCount` which maps to the POPCNT instruction.
7. **Why does XOR find the single non-duplicated number?** `a ^ a = 0` and XOR is commutative, so pairs cancel and only the single value remains.
8. **What is `1 << 32` for an int?** 1, because the shift count is masked to 5 bits.
9. **How many subsets does a set of n elements have and how do you list them with bits?** 2^n; loop masks 0..2^n - 1 and include element i when bit i is set.
10. **What does `[Flags]` change?** It documents the enum as a bit field and makes `ToString` / `Parse` handle combinations like "View, Approve".
11. **Why must flag values be powers of two?** So each flag owns a distinct bit and combinations do not collide.
12. **`BitArray` vs `bool[]`?** `BitArray` uses 1 bit per value (8x less memory) with slightly slower access; `bool[]` uses a byte each.
13. **How do you swap two ints without a temp variable?** `a ^= b; b ^= a; a ^= b;` (breaks if both refer to the same location; prefer tuple swap).
14. **How do you find the Hamming distance between two numbers?** `PopCount(a ^ b)`.
15. **Why is `x % 2 == 1` a bad odd check?** It is false for negative odd numbers (result is -1); use `(x & 1) == 1` or `x % 2 != 0`.
