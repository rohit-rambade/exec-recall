# Tries

A trie (prefix tree) stores strings character by character so that every word sharing a prefix shares the same path. This page covers the trie node design (dictionary vs fixed array), insert, search, prefix search, delete, autocomplete for hospital and patient name lookup, memory trade-offs, compressed (radix) tries, and word search on a grid with trie pruning.

## 1. The Concept

Each edge is a character; each node represents the prefix spelled by the path from the root. A flag marks nodes where a complete word ends. Lookup cost depends on the **word length L**, not on how many words are stored.

Words: `car`, `cart`, `care`, `cat`, `dog`

```mermaid
graph TD
    R((root)) --> C[c]
    R --> D[d]
    C --> CA[a]
    CA --> CAR[r end]
    CA --> CAT[t end]
    CAR --> CART[t end]
    CAR --> CARE[e end]
    D --> DO[o]
    DO --> DOG[g end]
```

The node for `car` is both a word end and an internal node (it has children `t` and `e`), which is why a separate end-of-word flag is required.

**Where tries are used:** autocomplete and search suggestions, spell checkers, IP routing (longest prefix match on bits), T9 / phone keypads, word games (Boggle), and dictionary-based tokenisers.

## 2. Node Design: Dictionary vs Array of 26

```csharp
namespace Dsa.Tries;

// Option A: any characters, memory proportional to actual children
public class TrieNode
{
    public Dictionary<char, TrieNode> Children { get; } = [];
    public bool IsWord { get; set; }
    public int PrefixCount { get; set; }      // words passing through: handy for counts and delete
}

// Option B: lowercase a-z only, fastest
public class ArrayTrieNode
{
    public ArrayTrieNode?[] Children { get; } = new ArrayTrieNode?[26];
    public bool IsWord { get; set; }
}
```

| | `Dictionary<char, TrieNode>` | `TrieNode?[26]` |
| --- | --- | --- |
| Alphabet | Any Unicode, mixed case, spaces | Fixed (index `c - 'a'`) |
| Memory per node | Small when few children, but dictionary overhead (~100+ bytes even if empty) | 26 references = 208 bytes on 64-bit, mostly null |
| Child lookup | Hash lookup, O(1) average | Array index, O(1), very fast |
| Iteration order | Insertion order (not guaranteed) | Alphabetical for free |
| Use when | Names with spaces/capitals (hospital names), Unicode | Interview problems with lowercase letters |

Middle ground: `SortedList<char, TrieNode>` or a small array of `(char, node)` pairs for alphabetical iteration with low memory.

## 3. Insert, Search, StartsWith

```csharp
public class Trie
{
    private readonly TrieNode _root = new();
    public int Count { get; private set; }

    public void Insert(string word)
    {
        var node = _root;
        foreach (char c in word)
        {
            if (!node.Children.TryGetValue(c, out var next))
                node.Children[c] = next = new TrieNode();
            node = next;
            node.PrefixCount++;
        }
        if (!node.IsWord) { node.IsWord = true; Count++; }
    }

    private TrieNode? Find(ReadOnlySpan<char> prefix)
    {
        var node = _root;
        foreach (char c in prefix)
        {
            if (!node.Children.TryGetValue(c, out var next)) return null;
            node = next;
        }
        return node;
    }

    public bool Search(string word) => Find(word) is { IsWord: true };
    public bool StartsWith(string prefix) => Find(prefix) is not null;
    public int CountWithPrefix(string prefix) => Find(prefix)?.PrefixCount ?? 0;
}
```

Note: `PrefixCount` is incremented even when re-inserting an existing word. If duplicates are possible, check `Search(word)` first (the delete below assumes each word was inserted once).

**Dry run: insert `cart` after `car` exists, then search**

```text
char | child exists? | action
-----+---------------+------------------------------
c    | yes           | move
a    | yes           | move
r    | yes           | move (node already IsWord for "car")
t    | no            | create node, move, mark IsWord

Search("ca")   -> path exists, IsWord false -> false
StartsWith("ca") -> path exists            -> true
Search("care") -> 'e' missing under r       -> false (before inserting care)
```

| Operation | Time | Space |
| --- | --- | --- |
| Insert | O(L) | O(L) new nodes worst case |
| Search / StartsWith | O(L) | O(1) |
| Delete | O(L) | O(1) iterative / O(L) recursive |
| Autocomplete | O(P + output size) | O(depth) |
| All words sorted | O(total characters) | O(max length) |
| Total memory | O(total characters across all words) | shared prefixes stored once |

**Compared with `HashSet<string>`:** a hash set does exact lookup in O(L) (hashing the string) with less memory, but cannot answer "which words start with `ap`?" without scanning everything. A sorted array with binary search can answer prefix queries in O(L log n). The trie wins when prefix queries are the main operation.

## 4. Delete

Unmark the end flag, then prune nodes that no longer lead to any word. With `PrefixCount`, decrement along the path and cut the branch at the first node whose count drops to 0.

```csharp
public bool Delete(string word)
{
    if (!Search(word)) return false;
    var node = _root;
    foreach (char c in word)
    {
        var next = node.Children[c];
        if (--next.PrefixCount == 0)
        {
            node.Children.Remove(c);       // whole remaining branch is unused: drop it
            Count--;
            return true;
        }
        node = next;
    }
    node.IsWord = false;                   // word was a prefix of other words
    Count--;
    return true;
}
```

```text
words: car, cart        PrefixCount: c=2 a=2 r=2 t=1
Delete("cart"): c->1, a->1, r->1, t->0 -> remove 't' under r. "car" survives.
Delete("car") : c->0 -> remove 'c' under root (nothing else under c).
```

The recursive alternative (without counts): delete in the child, and on the way back up remove a child if it is not a word end and has no children.

## 5. Autocomplete: Hospital and Patient Name Lookup

A claims screen lets a user type the start of a hospital or patient name and shows matches. Walk to the prefix node, then DFS below it collecting words. Using the dictionary node handles capitals and spaces. To make matching case-insensitive, normalise keys with `char.ToLowerInvariant` but store the original display text at the end node.

```csharp
public class NameIndex
{
    private sealed class Node
    {
        public Dictionary<char, Node> Children { get; } = [];
        public string? Display;                       // original name if a word ends here
    }

    private readonly Node _root = new();

    public void Add(string name)
    {
        var node = _root;
        foreach (char c in name)
        {
            char key = char.ToLowerInvariant(c);
            if (!node.Children.TryGetValue(key, out var next))
                node.Children[key] = next = new Node();
            node = next;
        }
        node.Display = name;
    }

    public List<string> Suggest(string prefix, int limit = 5)
    {
        List<string> results = [];
        var node = _root;
        foreach (char c in prefix)
        {
            if (!node.Children.TryGetValue(char.ToLowerInvariant(c), out var next)) return results;
            node = next;
        }
        Collect(node);
        return results;

        void Collect(Node n)
        {
            if (results.Count == limit) return;
            if (n.Display is not null) results.Add(n.Display);
            foreach (var key in n.Children.Keys.Order())      // alphabetical suggestions
            {
                Collect(n.Children[key]);
                if (results.Count == limit) return;
            }
        }
    }
}
```

```csharp
var index = new NameIndex();
foreach (var name in (string[])["City Care", "Lifeline", "Apollo Plus", "Sunrise",
                               "Anita Rao", "Anil Kumar", "Arjun Mehta", "Sunita Shah", "Ravi Iyer"])
    index.Add(name);

index.Suggest("a");     // ["Anil Kumar", "Anita Rao", "Apollo Plus", "Arjun Mehta"]
index.Suggest("Sun");   // ["Sunita Shah", "Sunrise"]
index.Suggest("ci");    // ["City Care"]
index.Suggest("x");     // []
```

```text
Suggest("Sun"):
walk s -> u -> n                  (3 steps)
DFS under 'n', children sorted: i, r
  i -> t -> a -> ' ' -> s -> h -> a -> h  => "Sunita Shah"
  r -> i -> s -> e                        => "Sunrise"
```

`Order()` is .NET 7+; it sorts each node's children on every visit, so for heavy use either keep children in a `SortedList` or pre-compute. **Ranking:** real systems rank by popularity, not alphabetically: store a score at each word end, and either DFS and keep a size-k heap, or cache the top-k list at every node (more memory, O(P) lookup).

## 6. Memory Trade-offs and Compressed (Radix) Tries

Tries can be memory-hungry: one object per character, and each node carries a dictionary or a 26-slot array. A million English words can need tens of millions of node references.

Ways to reduce memory:

- **Array of 26 vs dictionary:** pick by alphabet density near the root (dense) versus the leaves (sparse).
- **Compressed trie / radix tree (Patricia trie):** merge chains of single-child nodes into one edge labelled with a string. Node count drops to at most 2n for n words.
- **Ternary search tree:** each node has one char and three pointers (less, equal, greater); memory closer to a BST, lookups O(L + log n).
- **DAWG / FST:** share common suffixes too (used by Lucene for its term dictionary).
- **Double-array trie:** packs the trie into two integer arrays for cache-friendly lookups.

```mermaid
graph TD
    R((root)) --> CA[ca]
    R --> DOG[dog end]
    CA --> R1[r end]
    CA --> T1[t end]
    R1 --> T2[t end]
    R1 --> E1[e end]
```

The radix version of the Section 1 trie: `c -> a` became one edge `ca`, and `d -> o -> g` became `dog`. Insert must **split** an edge when a new word diverges in the middle of a label (inserting `do` would split `dog` into `do` + `g`). Radix trees are used in IP routing tables, HTTP routers (ASP.NET Core's routing uses a DFA-like tree of segments; many Go/Node routers use radix trees), and Ethereum's Merkle Patricia trie.

## 7. Word Search on a Board with Trie Pruning

**Problem shape:** given a grid of letters and a list of words, find all words that can be traced by moving up/down/left/right without reusing a cell.

Running a separate DFS for each word is O(words * cells * 4^L). With a trie of all words, **one** DFS from each cell walks the board and the trie together, and stops as soon as the current path is not a prefix of any word.

Pruning tricks:

1. Store the full word at its end node (no string building during DFS).
2. After finding a word, set that node's word to null so it is reported once.
3. Remove a child from its parent once it has no children and no word: dead branches disappear, making later searches faster.
4. Mark visited cells by temporarily overwriting the board cell with `'#'`.

Full solution is Practice Problem 5. Complexity: O(cells * 4 * 3^(L-1)) worst case, where L is the longest word, but pruning makes it far faster in practice.

## 8. Practice Problems

### 1. Implement a trie (Medium)

**Problem:** support `Insert(word)`, `Search(word)` (exact) and `StartsWith(prefix)` for lowercase words.

**Approach:** array-of-26 node; walk the path for each operation.

```csharp
public class Trie
{
    private sealed class Node { public Node?[] Next = new Node?[26]; public bool End; }
    private readonly Node _root = new();

    public void Insert(string word)
    {
        var n = _root;
        foreach (char c in word) n = n.Next[c - 'a'] ??= new Node();
        n.End = true;
    }

    public bool Search(string word) => Walk(word)?.End == true;
    public bool StartsWith(string prefix) => Walk(prefix) is not null;

    private Node? Walk(string s)
    {
        var n = _root;
        foreach (char c in s)
        {
            n = n.Next[c - 'a'];
            if (n is null) return null;
        }
        return n;
    }
}
// Insert("apple"); Search("apple") true; Search("app") false; StartsWith("app") true;
// Insert("app"); Search("app") true
```

**Complexity:** O(L) per operation; O(total chars * 26) space.

### 2. Add and search words with '.' wildcard (Medium)

**Problem:** design a dictionary where `Search` may contain `.` meaning "any single letter".

**Approach:** trie; on `.` try every non-null child recursively.

```csharp
public class WordDictionary
{
    private sealed class Node { public Node?[] Next = new Node?[26]; public bool End; }
    private readonly Node _root = new();

    public void AddWord(string word)
    {
        var n = _root;
        foreach (char c in word) n = n.Next[c - 'a'] ??= new Node();
        n.End = true;
    }

    public bool Search(string word) => Match(_root, word, 0);

    private static bool Match(Node n, string w, int i)
    {
        if (i == w.Length) return n.End;
        if (w[i] == '.')
        {
            foreach (var child in n.Next)
                if (child is not null && Match(child, w, i + 1)) return true;
            return false;
        }
        var next = n.Next[w[i] - 'a'];
        return next is not null && Match(next, w, i + 1);
    }
}
// add bad, dad, mad: Search("pad") false, "bad" true, ".ad" true, "b.." true, "b." false
```

**Complexity:** O(L) without dots; worst case O(26^d * L) with d dots. Space O(total chars).

### 3. Longest word built one letter at a time (Medium)

**Problem:** from a list of words, return the longest word where every prefix of it (length 1, 2, ...) is also in the list. Ties go to the lexicographically smallest.

**Approach:** insert all words; DFS from the root only into children that are word ends. Visiting children in a-z order and replacing only on strictly longer length handles ties.

```csharp
public string LongestWord(string[] words)
{
    var root = new Node();
    foreach (var w in words)
    {
        var n = root;
        foreach (char c in w) n = n.Next[c - 'a'] ??= new Node();
        n.Word = w;
    }

    string best = "";
    Dfs(root);
    return best;

    void Dfs(Node n)
    {
        foreach (var child in n.Next)
        {
            if (child?.Word is null) continue;      // prefix chain broken
            if (child.Word.Length > best.Length) best = child.Word;
            Dfs(child);
        }
    }
}

sealed class Node { public Node?[] Next = new Node?[26]; public string? Word; }
// ["w","wo","wor","worl","world"] -> "world"
// ["a","banana","app","appl","ap","apply","apple"] -> "apple" (apply ties, apple is smaller)
```

**Complexity:** O(total chars) time and space.

### 4. Replace words with their shortest root (Medium)

**Problem:** given a dictionary of roots and a sentence, replace each word by the shortest root that is its prefix (leave it unchanged if none).

**Approach:** trie of roots; for each word walk the trie and stop at the first end node.

```csharp
public string ReplaceWords(IList<string> roots, string sentence)
{
    var trie = new Node();
    foreach (var r in roots)
    {
        var n = trie;
        foreach (char c in r) n = n.Next[c - 'a'] ??= new Node();
        n.Word = r;
    }

    var words = sentence.Split(' ');
    for (int i = 0; i < words.Length; i++)
    {
        var n = trie;
        foreach (char c in words[i])
        {
            n = n.Next[c - 'a'];
            if (n is null || n.Word is not null) break;
        }
        if (n?.Word is not null) words[i] = n.Word;
    }
    return string.Join(' ', words);
}
// roots [cat, bat, rat], "the cattle was rattled by the battery" -> "the cat was rat by the bat"
```

**Complexity:** O(total chars of roots + sentence) time; O(total chars of roots) space.

### 5. Word search II: find all dictionary words in a grid (Hard)

**Problem:** given a letter grid and a word list, return every word that can be formed by adjacent (4-direction) cells without reusing a cell in one word.

**Approach:** trie of words + DFS from each cell, with the pruning from Section 7.

```csharp
public IList<string> FindWords(char[][] board, string[] words)
{
    var root = new Node();
    foreach (var w in words)
    {
        var n = root;
        foreach (char c in w) n = n.Next[c - 'a'] ??= new Node();
        n.Word = w;
    }

    List<string> found = [];
    int rows = board.Length, cols = board[0].Length;
    for (int r = 0; r < rows; r++)
        for (int c = 0; c < cols; c++)
            Dfs(r, c, root);
    return found;

    void Dfs(int r, int c, Node parent)
    {
        char ch = board[r][c];
        if (ch == '#') return;                            // visited in this path
        var node = parent.Next[ch - 'a'];
        if (node is null) return;                         // no word with this prefix

        if (node.Word is not null) { found.Add(node.Word); node.Word = null; }   // report once

        board[r][c] = '#';
        if (r > 0) Dfs(r - 1, c, node);
        if (r < rows - 1) Dfs(r + 1, c, node);
        if (c > 0) Dfs(r, c - 1, node);
        if (c < cols - 1) Dfs(r, c + 1, node);
        board[r][c] = ch;

        if (node.Word is null && node.Next.All(x => x is null))
            parent.Next[ch - 'a'] = null;                 // prune dead branch
    }
}
// board
//   o a a n
//   e t a e
//   i h k r
//   i f l v
// words [oath, pea, eat, rain] -> [oath, eat]
```

**Complexity:** O(R * C * 3^L) worst case for longest word length L; trie space O(total chars).

### 6. Search suggestions while typing (Medium)

**Problem:** given products and a search word, after each typed character return up to three products (alphabetically smallest) that start with the typed prefix.

**Approach A (trie):** insert sorted products; each node stores up to three suggestions as they pass through. Since insertion is in sorted order, the first three to pass are the smallest.

```csharp
public IList<IList<string>> SuggestedProducts(string[] products, string searchWord)
{
    Array.Sort(products, StringComparer.Ordinal);
    var root = new SNode();
    foreach (var p in products)
    {
        var n = root;
        foreach (char c in p)
        {
            n = n.Next[c - 'a'] ??= new SNode();
            if (n.Top.Count < 3) n.Top.Add(p);
        }
    }

    List<IList<string>> result = [];
    SNode? cur = root;
    foreach (char c in searchWord)
    {
        cur = cur?.Next[c - 'a'];
        result.Add(cur is null ? [] : cur.Top);
    }
    return result;
}

sealed class SNode { public SNode?[] Next = new SNode?[26]; public List<string> Top = []; }
// products [mobile, mouse, moneypot, monitor, mousepad], search "mouse"
// m     -> [mobile, moneypot, monitor]
// mo    -> [mobile, moneypot, monitor]
// mou   -> [mouse, mousepad]
// mous  -> [mouse, mousepad]
// mouse -> [mouse, mousepad]
```

**Approach B (no trie):** sort, then for each prefix binary search the first product >= prefix and take up to three that start with it. O(n log n + L log n), less memory.

**Complexity (trie):** O(n log n + total chars) build, O(L) queries; O(total chars) space.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A trie node represents a prefix; an end-of-word flag marks complete words.
- Insert, search and prefix check are O(L), independent of the number of words.
- `Dictionary<char, TrieNode>` handles any alphabet; `TrieNode[26]` is faster for lowercase letters.
- Store the whole word (or display text) at the end node to avoid rebuilding strings during DFS.
- Delete by unmarking the end flag and pruning nodes with no words below (prefix counts make this easy).
- Autocomplete = walk to the prefix node, then DFS (alphabetical if children are visited in order).
- Tries trade memory for prefix speed; radix trees compress single-child chains.
- For grid word search, one DFS against a trie of all words beats one search per word; prune found words and dead branches.

**Cheat sheet**

```csharp
sealed class Node { public Node?[] Next = new Node?[26]; public string? Word; }

void Insert(Node root, string w)
{
    var n = root;
    foreach (char c in w) n = n.Next[c - 'a'] ??= new Node();
    n.Word = w;
}

Node? Walk(Node root, string s)
{
    var n = root;
    foreach (char c in s) { n = n.Next[c - 'a']; if (n is null) return null; }
    return n;
}

bool Search(Node root, string w) => Walk(root, w)?.Word is not null;
bool StartsWith(Node root, string p) => Walk(root, p) is not null;

void CollectAll(Node n, List<string> output)       // alphabetical
{
    if (n.Word is not null) output.Add(n.Word);
    foreach (var child in n.Next) if (child is not null) CollectAll(child, output);
}

// Dictionary-based node for any characters
// if (!node.Children.TryGetValue(c, out var next)) node.Children[c] = next = new TrieNode();
```

**Checklist**

- [ ] Draw a trie for a small word list and mark end nodes
- [ ] Implement insert, search and startsWith with an array-of-26 node
- [ ] Explain when to use a dictionary node instead
- [ ] Implement delete with pruning
- [ ] Implement autocomplete returning up to k suggestions
- [ ] Handle `.` wildcard search
- [ ] Solve word search II with pruning
- [ ] Explain memory cost and how radix trees reduce it
- [ ] Compare a trie with `HashSet<string>` and a sorted array

**Interview questions (short answers)**

1. **What is a trie?** A tree where each edge is a character and each path from the root spells a prefix; end flags mark words.
2. **Time complexity of trie search?** O(L) where L is the length of the key.
3. **Why not just use a `HashSet<string>`?** A hash set cannot answer prefix queries without scanning all words.
4. **Why is an end-of-word flag needed?** A word can be a prefix of another (`car` and `cart`), so reaching a node does not mean a word ends there.
5. **Array of 26 vs dictionary children?** Array is faster and alphabetical but wastes memory on sparse nodes and only supports a fixed alphabet; dictionary is flexible and sparse-friendly.
6. **How do you delete from a trie?** Unmark the end flag and remove nodes that no longer have children or end flags (or whose prefix count drops to zero).
7. **How do you implement autocomplete?** Walk to the prefix node and DFS to collect words, optionally ranked by a stored score.
8. **What is a radix (compressed) trie?** A trie where single-child chains are merged into one edge labelled with a substring.
9. **Space complexity of a trie?** O(total characters * alphabet size) worst case for array nodes; shared prefixes are stored once.
10. **How does a trie speed up word search II?** It lets one DFS check all words at once and prunes paths that are not prefixes of any word.
11. **How do you handle a `.` wildcard?** At a `.`, recurse into every existing child.
12. **Where are tries used in real systems?** Autocomplete, spell check, IP routing (longest prefix match), routers, and search engine term dictionaries.
13. **How do you count words with a given prefix in O(L)?** Keep a prefix counter on each node, incremented during insert.
