# Strings & StringBuilder for DSA

How strings behave in .NET and how to manipulate them efficiently in algorithm problems: immutability and its costs, `StringBuilder`, `char[]`, `stackalloc` and `string.Create`, zero-allocation slicing with `ReadOnlySpan<char>`, character tricks, ordinal comparison, and the standard string patterns from palindromes to KMP.

## 1. Immutability and the Cost of `+=` in Loops

A .NET `string` is an **immutable** sequence of UTF-16 `char` values. Every "modification" (`+`, `Replace`, `Substring`, `ToUpper`, `Trim`) creates a **new** string and copies characters.

```text
s = "ab"      s += "c"         s += "d"
"ab"  -->  new "abc" (copy 3)  -->  new "abcd" (copy 4)
Old strings become garbage.
```

**Building a string of length n with `+=` in a loop costs 1 + 2 + ... + n = O(n²) character copies**, plus n allocations.

```csharp
// O(n^2): each += copies the whole string so far
string slow = "";
for (int i = 0; i < 10_000; i++)
    slow += i % 10;

// O(n): StringBuilder appends into a growable buffer
var sb = new StringBuilder(capacity: 10_000);
for (int i = 0; i < 10_000; i++)
    sb.Append(i % 10);
string fast = sb.ToString();
```

**Why immutable?** Strings can be safely shared across threads, used as dictionary keys (hash never changes), interned and passed around without defensive copies.

| Operation | Cost |
| --- | --- |
| `s[i]`, `s.Length` | O(1) |
| `s + t`, `string.Concat` | O(len(s) + len(t)) |
| `Substring(i, k)`, `s[i..j]` | O(k), allocates |
| `IndexOf(char)`, `Contains`, `Replace`, `Split` | O(n) (vectorised) |
| `s == t`, `Equals` | O(n) worst; O(1) if lengths differ |
| `GetHashCode` | O(n) |
| `ToCharArray()` | O(n), allocates |
| `string.Join`, `string.Concat(IEnumerable)` | O(total length), single final allocation |

`string.Concat(a, b, c)` with a few known parts is fine; the problem is concatenation **in a loop**.

## 2. StringBuilder

`StringBuilder` holds a mutable buffer (a linked list of `char[]` chunks internally). `Append` is amortised O(1) per character; `ToString()` copies once at the end, O(n).

```csharp
var sb = new StringBuilder();
sb.Append("Claim ").Append(1001).Append(": ").Append(45000);   // fluent
sb.AppendLine();
sb.Insert(0, '>');          // O(n): shifts
sb.Remove(0, 1);            // O(n)
sb[0] = 'c';                // indexer: O(1) for a single chunk, can be O(chunks) for large builders
sb.Length--;                // drop last char: O(1), handy for trailing separators
string result = sb.ToString();
sb.Clear();                 // reuse the buffer
```

**Tips**

- Pass an initial capacity if you know roughly the final length.
- Avoid heavy random-access indexing on large builders (chunk walk). For algorithms that read and write positions, use a `char[]`.
- `sb.Append($"{id}:{amount}")` uses an interpolated-string handler that writes straight into the builder (no intermediate string), since .NET 6.
- Reversing: there is no `sb.Reverse()`; build a `char[]` and use `Array.Reverse`.

## 3. `char[]`, `stackalloc` and `string.Create`

When an algorithm swaps or overwrites characters, work on a mutable `char[]` or `Span<char>` and create the string once.

```csharp
// char[]: mutable copy
char[] chars = "racecar".ToCharArray();
Array.Reverse(chars);
string reversed = new string(chars);

// stackalloc: small temporary buffer on the stack, no heap allocation
static string ReverseSmall(string s)
{
    Span<char> buf = s.Length <= 256 ? stackalloc char[s.Length] : new char[s.Length];
    s.AsSpan().CopyTo(buf);
    buf.Reverse();
    return new string(buf);
}

// string.Create: allocate the final string once and fill it in place
static string ReverseCreate(string s) =>
    string.Create(s.Length, s, static (span, src) =>
    {
        src.AsSpan().CopyTo(span);
        span.Reverse();
    });

// Formatting claim IDs without intermediate strings
string label = string.Create(8, 1001, static (span, id) =>
{
    "CLM-".CopyTo(span);
    id.TryFormat(span[4..], out _);   // writes "1001"
});   // "CLM-1001"
```

| Technique | Allocations | When |
| --- | --- | --- |
| `+=` in loop | n strings | Never for large n |
| `StringBuilder` | Buffer + final string | Unknown length, many appends |
| `char[]` + `new string` | Array + final string | Swap/overwrite algorithms |
| `stackalloc` + `new string` | Final string only | Small known length (keep under ~1 KB) |
| `string.Create` | Final string only | Known final length, hot paths |

**Do not `stackalloc` unbounded sizes:** a large input overflows the stack. Use the `? stackalloc : new` pattern above.

## 4. `ReadOnlySpan<char>`: Slicing Without Allocation

`Substring` copies; `AsSpan()` gives a view.

```csharp
string line = "1001,45000,City Hospital";

// Allocating
string idText = line.Substring(0, 4);           // new string
int id1 = int.Parse(idText);

// Zero-allocation
ReadOnlySpan<char> span = line;                 // implicit conversion
int comma = span.IndexOf(',');
int id2 = int.Parse(span[..comma]);             // parse from span, no substring
ReadOnlySpan<char> rest = span[(comma + 1)..];
int amount = int.Parse(rest[..rest.IndexOf(',')]);

// Split into ranges without allocating strings (.NET 9+)
foreach (Range r in span.Split(','))
    Console.WriteLine(span[r].Length);
```

**Useful span APIs:** `IndexOf`, `LastIndexOf`, `StartsWith`, `EndsWith`, `SequenceEqual`, `Equals(other, StringComparison)`, `Trim`, `Contains`, `IndexOfAny`, `ContainsAny` (.NET 8), `SearchValues<char>` (.NET 8) for fast repeated multi-character search.

**Recursion and two-pointer helpers on spans** avoid the O(n²) trap of repeated `Substring`:

```csharp
static bool IsPal(ReadOnlySpan<char> s) =>
    s.Length <= 1 || (s[0] == s[^1] && IsPal(s[1..^1]));   // slices are O(1)
```

## 5. Character Tricks

**Classification**

```csharp
char.IsLetter(c); char.IsDigit(c); char.IsLetterOrDigit(c);
char.IsWhiteSpace(c); char.IsUpper(c); char.IsLower(c);
char.ToLowerInvariant(c); char.ToUpperInvariant(c);
char.IsAsciiLetter(c); char.IsAsciiDigit(c);      // .NET 7+, faster ASCII-only checks
```

**Character arithmetic.** A `char` is a 16-bit number, so arithmetic works:

```csharp
int index = c - 'a';            // 'a' -> 0, 'z' -> 25
int digit = c - '0';            // '7' -> 7
char next = (char)(c + 1);      // 'a' -> 'b'
char lower = (char)(c | 0x20);  // ASCII letters only: 'A' -> 'a'
```

**Frequency array of size 26** (lowercase English letters) is faster and smaller than a `Dictionary<char,int>`:

```csharp
Span<int> freq = stackalloc int[26];
foreach (char c in "hospital")
    freq[c - 'a']++;
// freq['o' - 'a'] == 1, freq['s' - 'a'] == 1 ...
```

| Character set | Counter |
| --- | --- |
| Lowercase letters | `int[26]` |
| ASCII | `int[128]` |
| Extended ASCII / bytes | `int[256]` |
| Arbitrary Unicode | `Dictionary<char, int>` (or `Dictionary<Rune,int>` for surrogate pairs) |

Frequency arrays are O(1) space because their size is fixed, regardless of input length.

## 6. Comparison and Culture

Default string comparisons can be **culture-sensitive**, which is slower and sometimes surprising (Turkish "I", ignorable characters). For algorithms, identifiers, keys and protocols use **ordinal** comparison.

```csharp
string a = "claim", b = "CLAIM";

bool e1 = a == b;                                        // false, ordinal (== is always ordinal)
bool e2 = a.Equals(b, StringComparison.Ordinal);         // false
bool e3 = a.Equals(b, StringComparison.OrdinalIgnoreCase); // true
int cmp = string.Compare(a, b, StringComparison.Ordinal); // char-code order: positive ('c' > 'C')
bool st = a.StartsWith("cl", StringComparison.Ordinal);  // always specify
int at = a.IndexOf("aim", StringComparison.Ordinal);     // 2

var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);   // case-insensitive keys
Array.Sort(words, StringComparer.Ordinal);                         // deterministic sort
```

| Comparison | Use for |
| --- | --- |
| `Ordinal` | DSA, keys, file paths, IDs, protocol text: fastest, deterministic |
| `OrdinalIgnoreCase` | Case-insensitive identifiers, header names |
| `CurrentCulture` | Sorting or comparing text shown to users |
| `InvariantCulture` | Rarely; culture-aware but fixed |

**Gotchas:** `string.Compare(a, b)` and `a.CompareTo(b)` without a comparison argument are culture-sensitive. `List<string>.Sort()` uses the current culture by default. Use `ToLowerInvariant()` not `ToLower()` when normalising keys.

## 7. Common Patterns

### Palindrome check with two pointers

```text
s = "Race car"  (ignore case and non-alphanumerics)
l=0 'R'  r=7 'r'  equal (case-insensitive) -> l=1, r=6
l=1 'a'  r=6 'a'  equal -> l=2, r=5
l=2 'c'  r=5 'c'  equal -> l=3, r=4
l=3 'e'  r=4 ' '  skip space -> r=3, stop (l >= r) -> true
```

```csharp
static bool IsPalindrome(ReadOnlySpan<char> s)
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
```

O(n) time, O(1) space.

### Anagram check: frequency array vs sort

```csharp
// Frequency array: O(n) time, O(1) space (26 counters)
static bool IsAnagram(string s, string t)
{
    if (s.Length != t.Length) return false;
    Span<int> freq = stackalloc int[26];
    for (int i = 0; i < s.Length; i++)
    {
        freq[s[i] - 'a']++;
        freq[t[i] - 'a']--;
    }
    foreach (int f in freq) if (f != 0) return false;
    return true;
}

// Sort: O(n log n) time, O(n) space, works for any characters
static bool IsAnagramSort(string s, string t)
{
    if (s.Length != t.Length) return false;
    char[] a = s.ToCharArray(), b = t.ToCharArray();
    Array.Sort(a); Array.Sort(b);
    return a.AsSpan().SequenceEqual(b);
}
```

### Reverse words

```csharp
static string ReverseWords(string s)
{
    string[] words = s.Split(' ', StringSplitOptions.RemoveEmptyEntries);
    Array.Reverse(words);
    return string.Join(' ', words);
}
// "  city   general hospital " -> "hospital general city"
```

O(n) time and space. In-place variant on a `char[]`: reverse the whole array, then reverse each word (same trick as rotating an array, see Arrays in Depth).

### String compression (run-length encoding)

```text
"aaabccdddd" -> runs: a×3, b×1, c×2, d×4 -> "a3bc2d4"   (count omitted when 1)
```

```csharp
static string Compress(string s)
{
    var sb = new StringBuilder(s.Length);
    for (int i = 0; i < s.Length; )
    {
        int j = i;
        while (j < s.Length && s[j] == s[i]) j++;
        sb.Append(s[i]);
        if (j - i > 1) sb.Append(j - i);
        i = j;
    }
    return sb.Length < s.Length ? sb.ToString() : s;   // only if it is shorter
}
```

O(n) time, O(n) space.

### Longest common prefix

**Vertical scanning:** compare character `i` of every string until a mismatch or a string ends.

```csharp
static string LongestCommonPrefix(string[] strs)
{
    if (strs.Length == 0) return "";
    string first = strs[0];
    for (int i = 0; i < first.Length; i++)
        foreach (string s in strs)
            if (i >= s.Length || s[i] != first[i])
                return first[..i];
    return first;
}
// ["hospital", "host", "hose"] -> "hos"
```

O(total characters) time = O(n · m), O(1) extra space. Alternative: sort and compare only the first and last strings, O(n · m log n). A trie also works (see Tries).

### Pattern search: KMP in brief

Naive search tries every start index and compares up to m characters: O(n · m). **Knuth-Morris-Pratt** avoids re-comparing by precomputing, for each prefix of the pattern, the length of the longest proper prefix that is also a suffix (the **prefix function**, `lps`). On a mismatch it jumps back using `lps` instead of restarting.

```text
pattern = "ABABC"
i     0  1  2  3  4
char  A  B  A  B  C
lps   0  0  1  2  0     "ABAB": prefix "AB" == suffix "AB" -> 2
```

```csharp
static int[] PrefixFunction(string p)
{
    var lps = new int[p.Length];
    for (int i = 1, len = 0; i < p.Length; )
    {
        if (p[i] == p[len]) lps[i++] = ++len;
        else if (len > 0) len = lps[len - 1];      // fall back, don't advance i
        else lps[i++] = 0;
    }
    return lps;
}

static int KmpSearch(string text, string p)
{
    if (p.Length == 0) return 0;
    int[] lps = PrefixFunction(p);
    for (int i = 0, j = 0; i < text.Length; )
    {
        if (text[i] == p[j])
        {
            i++; j++;
            if (j == p.Length) return i - j;       // first match index
        }
        else if (j > 0) j = lps[j - 1];
        else i++;
    }
    return -1;
}
// KmpSearch("ABABDABABCAB", "ABABC") -> 5
```

O(n + m) time, O(m) space. In production, `text.IndexOf(p, StringComparison.Ordinal)` is highly optimised (vectorised) and is what you should use; KMP is for interviews and for streaming text. **Rabin-Karp** is the alternative: a rolling hash of each window compared with the pattern's hash, O(n + m) average, good for multiple patterns.

## 8. Practice Problems

### 1. Valid palindrome (Easy)

Decide if a string reads the same forwards and backwards when you ignore case and keep only letters and digits.

**Approach:** two pointers skipping non-alphanumerics (section 7).

```csharp
IsPalindrome("A man, a plan, a canal: Panama");   // true
IsPalindrome("race a car");                       // false
```

**Complexity:** O(n) time, O(1) space.

### 2. Valid anagram (Easy)

Given two lowercase strings, return whether one is a rearrangement of the other.

**Approach:** 26-counter frequency array; increment for s, decrement for t, all counters must end at zero (section 7). For Unicode input, use `Dictionary<char,int>`.

```csharp
IsAnagram("listen", "silent");   // true
IsAnagram("claim", "clams");     // false
```

**Complexity:** O(n) time, O(1) space.

### 3. Reverse words in a sentence (Medium)

Reverse the order of words; collapse multiple spaces into one and trim the ends.

**Approach (no `Split`):** walk from the end, find each word's boundaries, append to a builder.

```text
"  the sky  is blue "
scan from right: "blue", "is", "sky", "the"
-> "blue is sky the"
```

```csharp
static string ReverseWordsManual(string s)
{
    var sb = new StringBuilder(s.Length);
    int i = s.Length - 1;
    while (i >= 0)
    {
        while (i >= 0 && s[i] == ' ') i--;          // skip spaces
        if (i < 0) break;
        int end = i;
        while (i >= 0 && s[i] != ' ') i--;          // find word start
        if (sb.Length > 0) sb.Append(' ');
        sb.Append(s.AsSpan(i + 1, end - i));
    }
    return sb.ToString();
}
```

**Complexity:** O(n) time, O(n) space for the output.

### 4. String compression in place (Medium)

Given a `char[]`, compress runs in place: each run becomes the character followed by its count (if the count is more than 1, written digit by digit). Return the new length.

**Approach:** read pointer finds each run; write pointer writes the char and the count digits.

```text
['a','a','b','b','c','c','c'] -> ['a','2','b','2','c','3'], length 6
['a','b','b','b','b','b','b','b','b','b','b','b','b'] -> ['a','b','1','2'], length 4
```

```csharp
static int CompressInPlace(char[] chars)
{
    int w = 0, r = 0;
    while (r < chars.Length)
    {
        char c = chars[r];
        int start = r;
        while (r < chars.Length && chars[r] == c) r++;
        chars[w++] = c;
        int count = r - start;
        if (count > 1)
        {
            count.TryFormat(chars.AsSpan(w), out int written);   // writes digits in place
            w += written;
        }
    }
    return w;
}
```

The write pointer never overtakes the read pointer because a run of length k ≥ 2 needs at most 1 + digits(k) ≤ k slots.

**Complexity:** O(n) time, O(1) extra space.

### 5. Longest common prefix (Easy)

Return the longest prefix shared by all strings in an array, or `""`.

**Approach:** vertical scan (section 7).

```csharp
LongestCommonPrefix(["claim1001", "claim1002", "claim1007"]);   // "claim100"
LongestCommonPrefix(["dog", "racecar", "car"]);                 // ""
```

**Complexity:** O(S) time where S is the total number of characters, O(1) extra space.

### 6. First unique character (Easy)

Return the index of the first character that appears exactly once, or -1.

**Approach:** two passes: count frequencies, then find the first index with count 1.

```text
"hospitalh"
counts: h=2 o=1 s=1 p=1 i=1 t=1 a=1 l=1
first index with count 1: 'o' at index 1
```

```csharp
static int FirstUniqChar(string s)
{
    Span<int> freq = stackalloc int[26];
    foreach (char c in s) freq[c - 'a']++;
    for (int i = 0; i < s.Length; i++)
        if (freq[s[i] - 'a'] == 1) return i;
    return -1;
}
// "hospitalh" -> 1 ; "aabb" -> -1
```

**Complexity:** O(n) time, O(1) space.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Strings are immutable; every change allocates a new string.
- `+=` in a loop is O(n²); use `StringBuilder` (amortised O(1) append) or `string.Join`.
- Use `char[]` or `Span<char>` for swap/overwrite algorithms; create the final string once.
- `string.Create` and `stackalloc` (bounded size) avoid intermediate allocations.
- `Substring` and `s[i..j]` copy; `AsSpan()[i..j]` does not. Parse numbers directly from spans.
- `c - 'a'` with an `int[26]` is the fastest counter for lowercase letters and is O(1) space.
- Use `StringComparison.Ordinal`/`OrdinalIgnoreCase` for algorithms and keys; `==` is already ordinal.
- Two pointers for palindromes and reversal; frequency counts for anagrams and uniqueness.
- KMP uses the prefix function to search in O(n + m); in real code use `IndexOf(..., Ordinal)`.

**Cheat sheet**

```csharp
var sb = new StringBuilder(n); sb.Append(x); sb.Length--; string s2 = sb.ToString();
char[] cs = s.ToCharArray(); Array.Reverse(cs); string r = new string(cs);
Span<int> freq = stackalloc int[26]; foreach (var c in s) freq[c - 'a']++;
ReadOnlySpan<char> sp = s; int v = int.Parse(sp[..sp.IndexOf(',')]);
string made = string.Create(len, state, static (span, st) => { /* fill span */ });
bool eq = a.Equals(b, StringComparison.OrdinalIgnoreCase);
var keys = new HashSet<string>(StringComparer.Ordinal);
string[] words = s.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
string joined = string.Join(' ', words);

// Two-pointer palindrome
int l = 0, rr = s.Length - 1;
while (l < rr) { if (s[l] != s[rr]) return false; l++; rr--; }

// Run-length scan
for (int i = 0; i < s.Length; ) { int j = i; while (j < s.Length && s[j] == s[i]) j++; /* run s[i] x (j - i) */ i = j; }
```

**Checklist**

- [ ] Explain why `+=` in a loop is O(n²) and fix it
- [ ] Choose between `StringBuilder`, `char[]`, `stackalloc` and `string.Create`
- [ ] Slice and parse with `ReadOnlySpan<char>` without allocating
- [ ] Build a 26-element frequency array with `c - 'a'`
- [ ] Use ordinal comparison and comparers for keys and sorting
- [ ] Write a two-pointer palindrome check that skips non-alphanumerics
- [ ] Solve anagram check both with counting and sorting, and compare
- [ ] Compress a string with run-length encoding
- [ ] Explain the KMP prefix function on a small pattern

**Interview questions (short answers)**

1. **Why are .NET strings immutable?** Thread safety, safe use as hash keys, interning and sharing without copies.
2. **What is wrong with `s += x` in a loop?** Each concatenation copies the whole string, giving O(n²) time and many allocations.
3. **How does `StringBuilder` help?** It appends into a growable buffer (amortised O(1)) and creates the string once with `ToString()`.
4. **When is plain concatenation fine?** For a fixed small number of parts; the compiler turns it into a single `string.Concat`.
5. **What does `string.Create` do?** Allocates a string of known length and lets you fill its characters through a span callback, avoiding intermediate buffers.
6. **Why use `ReadOnlySpan<char>` instead of `Substring`?** Slicing a span is O(1) with no allocation; `Substring` copies.
7. **How do you count lowercase letter frequencies efficiently?** An `int[26]` indexed by `c - 'a'`.
8. **Is a 26-element counter O(n) or O(1) space?** O(1), because its size doesn't depend on input length.
9. **Ordinal vs culture comparison?** Ordinal compares char codes (fast, deterministic); culture comparison follows linguistic rules and varies by locale.
10. **Which comparison should dictionary keys use?** Ordinal or OrdinalIgnoreCase via `StringComparer`.
11. **Two ways to check anagrams?** Count characters (O(n)) or sort both strings and compare (O(n log n)).
12. **How do you reverse words in place?** Reverse the whole char array, then reverse each word.
13. **What is the KMP prefix function?** For each prefix of the pattern, the length of the longest proper prefix that is also a suffix; it tells the search where to resume after a mismatch.
14. **Complexity of KMP?** O(n + m) time, O(m) space.
15. **What is Rabin-Karp?** Pattern matching with a rolling hash over text windows; O(n + m) average, verify on hash match.
