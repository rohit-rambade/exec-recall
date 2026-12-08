# Strings & Template Literals

Everything you need for working with text in JavaScript: immutability, the everyday string methods, template literals and tagged templates, Unicode and emoji pitfalls, locale-aware formatting with `Intl` (INR, en-IN dates, relative time, plurals, lists) and regular expression basics.

## 1. Strings Are Immutable Primitives

A string is a primitive value: an ordered, **immutable** sequence of UTF-16 code units. Every "modifying" method returns a **new** string; the original never changes.

```js
let name = 'hello';
name[0] = 'J';                  // ignored in sloppy mode; TypeError in strict mode (modules, classes)
console.log(name);              // → hello

const upper = name.toUpperCase();
console.log(name, upper);       // → hello HELLO
```

**Three ways to write a string**

```js
const a = 'single quotes';
const b = "double quotes";
const c = `backticks: template literal, can interpolate ${1 + 1}`;
```

Pick one quote style (Prettier defaults to double; many codebases use single) and use backticks whenever you interpolate.

**Primitive vs wrapper:** `'abc'.length` works because the engine temporarily wraps the primitive in a `String` object. Never create wrappers yourself: `new String('a') === 'a'` is `false` and `typeof new String('a')` is `'object'`.

**Coming from C#:** JS strings are immutable like `System.String`, also UTF-16. There is no `char` type (a "character" is just a string of length 1) and no `StringBuilder`; building strings with `+=` in a loop or collecting parts in an array and calling `join` are both fine, because engines optimise concatenation with ropes.

## 2. Common String Methods

```js
const s = 'Ravi Kumar';
```

| Method | Example | Result | Notes |
| --- | --- | --- | --- |
| `length` | `s.length` | `10` | UTF-16 units, not characters |
| `at(i)` (ES2022) | `s.at(-1)` | `'r'` | Negative index from the end |
| `[i]` | `s[0]` | `'R'` | `s[-1]` is `undefined` |
| `slice(start, end)` | `s.slice(-5)` | `'Kumar'` | Negative indexes allowed |
| `substring(start, end)` | `s.substring(5, 0)` | `'Ravi '` | Swaps args if start > end; negatives become 0 |
| `indexOf(x)` | `s.indexOf('a')` | `1` | `-1` when not found |
| `lastIndexOf(x)` | `s.lastIndexOf('a')` | `8` | |
| `includes(x)` | `s.includes('Kum')` | `true` | Case-sensitive |
| `startsWith` / `endsWith` | `s.startsWith('Ravi')` | `true` | |
| `split(sep)` | `s.split(' ')` | `['Ravi', 'Kumar']` | `split('')` splits into UTF-16 units |
| `join(sep)` (array) | `['a','b'].join('-')` | `'a-b'` | Inverse of split |
| `replace(a, b)` | `'1-2-3'.replace('-', '/')` | `'1/2-3'` | Only the **first** match with a string pattern |
| `replaceAll(a, b)` (ES2021) | `'1-2-3'.replaceAll('-', '/')` | `'1/2/3'` | Or `replace(/-/g, '/')` |
| `trim` / `trimStart` / `trimEnd` | `'  hi  '.trim()` | `'hi'` | Whitespace and line terminators |
| `padStart` / `padEnd` | `String(7).padStart(4, '0')` | `'0007'` | Great for IDs and aligned output |
| `repeat(n)` | `'-'.repeat(10)` | `'----------'` | |
| `toUpperCase` / `toLowerCase` | `s.toUpperCase()` | `'RAVI KUMAR'` | `toLocaleUpperCase('tr')` for locale rules |
| `localeCompare` | `'a'.localeCompare('b')` | `-1` | Negative / 0 / positive; use for sorting text |
| `search(regex)` | `s.search(/K/)` | `5` | Index of first regex match |
| `normalize()` | `'é'.normalize('NFC')` | | Unify composed / decomposed forms |

**slice vs substring:** prefer `slice`. It handles negatives intuitively; `substring` silently swaps and clamps.

```js
s.slice(5, 0);       // → ''        (start after end gives empty)
s.substring(5, 0);   // → 'Ravi '   (swapped to substring(0, 5))
s.slice(-5, -1);     // → 'Kuma'
```

**Sorting text correctly**

```js
const names = ['Sunita', 'arjun', 'Ravi', 'Kavya'];
names.toSorted();                                   // → ['Kavya', 'Ravi', 'Sunita', 'arjun']  (UTF-16 order: uppercase first)
names.toSorted((a, b) => a.localeCompare(b));       // → ['arjun', 'Kavya', 'Ravi', 'Sunita']

['item10', 'item2', 'item1'].toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }));
// → ['item1', 'item2', 'item10']

// Many comparisons? Create the collator once (faster)
const collator = new Intl.Collator('en-IN', { sensitivity: 'base' });
names.toSorted(collator.compare);
collator.compare('ravi', 'Ravi');   // → 0  (case-insensitive with sensitivity 'base')
```

**Case-insensitive equality:** `a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0`, or for simple ASCII, `a.toLowerCase() === b.toLowerCase()`.

| C# | JavaScript |
| --- | --- |
| `s.Substring(start, length)` | `s.slice(start, start + length)` (note: end index, not length) |
| `s.Contains(x)` | `s.includes(x)` |
| `string.IsNullOrWhiteSpace(s)` | `!s?.trim()` |
| `string.Join(", ", list)` | `list.join(', ')` |
| `s.Split(',')` | `s.split(',')` |
| `s.PadLeft(4, '0')` | `s.padStart(4, '0')` |
| `string.Compare(a, b, culture)` | `a.localeCompare(b, locale)` |
| `$"Total {x}"` | `` `Total ${x}` `` |
| `@"C:\temp"` | `` String.raw`C:\temp` `` |

## 3. Template Literals

Backtick strings support **interpolation** (any expression inside `${}`) and **real line breaks**.

```js
const claim = { id: 1002, patient: 'Ravi Kumar', amount: 120000, status: 'Pending' };
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

const line = `Claim ${claim.id} for ${claim.patient}: ${inr.format(claim.amount)} (${claim.status})`;
console.log(line);   // → Claim 1002 for Ravi Kumar: ₹1,20,000.00 (Pending)

// Any expression works: ternaries, calls, arithmetic
const label = `${claim.status === 'Pending' ? 'Awaiting review' : 'Closed'}`;

// Multi-line strings keep newlines and indentation exactly
const email = `Dear ${claim.patient},
Your claim ${claim.id} is ${claim.status.toLowerCase()}.
Regards, Claims Team`;
```

**Gotchas**

- Indentation inside the backticks becomes part of the string. Build multi-line text with an array and `join('\n')` if indentation matters.
- Objects interpolate via `String(obj)`: `` `${{a: 1}}` `` gives `'[object Object]'`. Use `JSON.stringify`.
- `${}` calls `toString` and **does not** escape anything. Never build HTML or SQL by interpolation with user input (see tagged templates below and **Security in JavaScript**).

```js
const rows = [1001, 1002].map(id => `  <li>${id}</li>`);
const html = ['<ul>', ...rows, '</ul>'].join('\n');
```

## 4. Tagged Templates

A **tag** is a function placed before a template literal. It receives the literal pieces and the interpolated values separately, so it can transform or escape the values.

```js
function tag(strings, ...values) {
  console.log(strings);   // → ['Claim ', ' is ', '']
  console.log(values);    // → [1002, 'Pending']
  return 'whatever the tag returns';
}
tag`Claim ${1002} is ${'Pending'}`;
```

`strings` always has one more element than `values`. Rebuild by interleaving them.

**An HTML-escaping tag**

```js
const escapeHtml = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function html(strings, ...values) {
  return strings.reduce(
    (out, str, i) => out + str + (i < values.length ? escapeHtml(values[i]) : ''),
    ''
  );
}

const patient = '<img src=x onerror=alert(1)>';
const safe = html`<td>${patient}</td>`;
console.log(safe);   // → <td>&lt;img src=x onerror=alert(1)&gt;</td>
```

**A `sql` tag that produces a parameterised query**

```js
function sql(strings, ...values) {
  const text = strings.reduce((q, str, i) => q + '$' + i + str);   // $1, $2 placeholders
  return { text, values };
}

const status = "Pending'; DROP TABLE claims; --";
const query = sql`SELECT * FROM claims WHERE status = ${status} AND amount > ${50000}`;
console.log(query.text);    // → SELECT * FROM claims WHERE status = $1 AND amount > $2
console.log(query.values);  // → ["Pending'; DROP TABLE claims; --", 50000]
// Pass { text, values } to the database driver: the values are never spliced into SQL.
```

Real libraries use this pattern: `lit-html` and `htm` (HTML), `postgres` / `@vercel/postgres` and Prisma's `$queryRaw` (SQL), `styled-components` (CSS), GraphQL `gql`.

**Coming from C#:** tagged templates are like C# interpolated string handlers (`FormattableString`, `$"..."` passed to `FromSqlInterpolated`), which also keep the format and arguments separate so EF Core can parameterise them.

## 5. String.raw

`String.raw` is a built-in tag that returns the string **without processing escape sequences**. Handy for Windows paths and regex sources.

```js
console.log('C:\new\table');                 // → C:  (newline) ew  (tab) able
console.log(String.raw`C:\new\table`);       // → C:\new\table
console.log(String.raw`Sum: ${1 + 1}\n`);    // → Sum: 2\n   (interpolation still works)

const pattern = new RegExp(String.raw`^POL-\d{4}$`);   // no need to double the backslash
```

Inside any tag, `strings.raw` gives the raw (unescaped) pieces too.

## 6. Unicode, Emoji and Length Gotchas

JavaScript strings are sequences of **UTF-16 code units**. Characters outside the Basic Multilingual Plane (most emoji, some CJK) take **two** units (a surrogate pair). Some visible "characters" (graphemes) are made of several code points joined together.

| Level | What it counts | `'😀'` | `'👨‍👩‍👧'` (family) |
| --- | --- | --- | --- |
| UTF-16 code units | `str.length`, `str[i]`, `slice` | 2 | 8 |
| Code points | `[...str]`, `for...of`, `codePointAt` | 1 | 5 (3 people + 2 zero-width joiners) |
| Graphemes (what users see) | `Intl.Segmenter` | 1 | 1 |

```js
const s = 'Ravi😀';
s.length;               // → 6
s.at(-1);               // → '\uDE00' (half a surrogate pair, prints as �)
[...s].at(-1);          // → '😀'
[...s].length;          // → 5

'😀'.charCodeAt(0);     // → 55357   (first UTF-16 unit)
'😀'.codePointAt(0);    // → 128512  (the real code point U+1F600)
String.fromCodePoint(128512);   // → '😀'

// Counting what the user sees (ES2022 Intl.Segmenter)
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = str => [...seg.segment(str)].length;
graphemes('👨‍👩‍👧');      // → 1
```

**Practical rules**

- For character limits on user input (e.g. "remarks max 200 characters"), count graphemes or at least code points; the backend may count differently, so agree on a rule.
- Never `slice` user text that may contain emoji at arbitrary positions; you can split a surrogate pair.
- `split('')` breaks emoji; use `[...str]` or `Array.from(str)`.
- Reversing: `[...str].reverse().join('')` handles emoji but not combined graphemes; use `Intl.Segmenter` for full correctness.
- Accented characters can be composed (`é`, one code point) or decomposed (`e` + combining accent, two). Compare with `a.normalize() === b.normalize()`.
- `Intl.Segmenter` also splits by `'word'` and `'sentence'`, which is the correct way to count words in any language.

## 7. Intl Formatting

`Intl` is the built-in internationalisation API. Create a formatter once and reuse it; construction is the expensive part.

### Intl.NumberFormat

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
inr.format(45000);        // → ₹45,000.00
inr.format(120000);       // → ₹1,20,000.00   (Indian lakh grouping)
inr.format(605000);       // → ₹6,05,000.00
inr.format(12345678.9);   // → ₹1,23,45,678.90 (crore)

new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
  .format(120000);        // → ₹1,20,000

new Intl.NumberFormat('en-IN').format(605000);                         // → 6,05,000
new Intl.NumberFormat('en-IN', { notation: 'compact' }).format(120000);  // → 1.2L
new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 }).format(0.6667);  // → 66.7%
new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(120000);         // → $120,000.00
```

`'en-IN'` groups as lakh/crore (`1,20,000`); `'en-US'` groups by thousands (`120,000`). `toLocaleString('en-IN', {...})` on a number does the same thing but builds a new formatter each call.

### Intl.DateTimeFormat

```js
const d = new Date(2025, 8, 2, 14, 30);     // 2 Sep 2025 14:30 local (month is 0-based)

new Intl.DateTimeFormat('en-IN').format(d);                                // → 2/9/2025
new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(d);       // → 2 Sept 2025
new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' }).format(d);         // → 2 September 2025
new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);  // → 02 Sept 2025
new Intl.DateTimeFormat('en-IN', { timeStyle: 'short' }).format(d);        // → 2:30 pm
new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(d);
```

Exact output depends on the CLDR data shipped with the browser / Node version (older versions printed `02-Sep-2025` for `medium`). Never parse formatted output or assert it byte-for-byte in tests across environments. Dates in depth: **Numbers, Math & Dates**.

### Intl.RelativeTimeFormat

```js
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
rtf.format(-1, 'day');    // → yesterday
rtf.format(3, 'day');     // → in 3 days
rtf.format(-2, 'week');   // → 2 weeks ago

new Intl.RelativeTimeFormat('en').format(-1, 'day');   // → 1 day ago  (numeric: 'always' default)
```

You compute the difference and choose the unit yourself:

```js
function timeAgo(date, now = Date.now()) {
  const seconds = Math.round((date - now) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, secs] of units) {
    if (Math.abs(seconds) >= secs) return rtf.format(Math.round(seconds / secs), unit);
  }
  return rtf.format(seconds, 'second');
}
```

### Intl.PluralRules

```js
const pr = new Intl.PluralRules('en-US');
pr.select(0);   // → 'other'
pr.select(1);   // → 'one'
pr.select(2);   // → 'other'

const claimWord = { one: 'claim', other: 'claims' };
const label = n => `${n} ${claimWord[pr.select(n)]}`;
label(1);   // → '1 claim'
label(7);   // → '7 claims'

// Ordinals: 1st, 2nd, 3rd, 4th, 11th, 21st
const ord = new Intl.PluralRules('en-US', { type: 'ordinal' });
const suffix = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
const nth = n => `${n}${suffix[ord.select(n)]}`;
[1, 2, 3, 4, 11, 21, 22].map(nth);   // → ['1st', '2nd', '3rd', '4th', '11th', '21st', '22nd']
```

### Intl.ListFormat

```js
new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })
  .format(['City Care', 'Lifeline', 'Apollo Plus']);   // → City Care, Lifeline, and Apollo Plus

new Intl.ListFormat('en', { type: 'disjunction' }).format(['Pending', 'Approved']);   // → Pending or Approved
```

**Coming from C#:** `Intl.NumberFormat('en-IN', ...)` is `amount.ToString("C", new CultureInfo("en-IN"))`; `DateTimeFormat` is `ToString("d", culture)`. JS has no ambient "current culture" for formatting: pass the locale explicitly (or `undefined` for the browser's locale).

## 8. Regular Expressions Basics

A regex literal is written `/pattern/flags`. Common flags: `g` (global, all matches), `i` (case-insensitive), `m` (multi-line `^`/`$`), `u` (Unicode), `v` (ES2024, improved Unicode sets), `s` (dot matches newline), `d` (match indices).

| Token | Meaning | Token | Meaning |
| --- | --- | --- | --- |
| `\d` | Digit | `^` / `$` | Start / end of string (or line with `m`) |
| `\w` | Word char `[A-Za-z0-9_]` | `{4}` / `{2,5}` | Exactly 4 / between 2 and 5 |
| `\s` | Whitespace | `+` / `*` / `?` | 1+ / 0+ / 0 or 1 |
| `.` | Any char except newline | `(...)` | Capturing group |
| `[A-Z]` | Character class | `(?<name>...)` | Named group (ES2018) |
| `\b` | Word boundary | `(?:...)` | Non-capturing group |

### test: does it match?

```js
const policyRe = /^POL-\d{4}$/;
policyRe.test('POL-1001');    // → true
policyRe.test('pol-1001');    // → false  (case-sensitive; add the i flag to allow)
policyRe.test('POL-101');     // → false  (only 3 digits)
policyRe.test('POL-10011');   // → false  (anchored with $)
```

Always anchor validation patterns with `^...$`, otherwise `'xxPOL-1001yy'` would pass.

**`g` flag trap with `test`:** a global regex is stateful (`lastIndex`), so calling `test` repeatedly on the same regex can alternate `true`/`false`. Do not use `g` for validation.

### match: get the match details

```js
const text = 'Policy POL-1001 for claim CLM-1002';

const m = text.match(/(?<prefix>[A-Z]{3})-(?<num>\d{4})/);   // no g: first match with groups
m[0];              // → 'POL-1001'
m.groups.prefix;   // → 'POL'
m.groups.num;      // → '1001'  (always a string)
m.index;           // → 7

'POL-1001, POL-1002, XYZ-9'.match(/POL-\d{4}/g);   // → ['POL-1001', 'POL-1002']  (with g: just strings)
'abc'.match(/z/);                                  // → null  (not an empty array!)
```

### matchAll: every match with groups (ES2020)

```js
for (const match of text.matchAll(/(?<prefix>[A-Z]{3})-(?<num>\d{4})/g)) {
  console.log(match.groups.prefix, Number(match.groups.num), match.index);
}
// → POL 1001 7
// → CLM 1002 26
```

`matchAll` requires the `g` flag (it throws a `TypeError` otherwise).

### replace with groups

```js
'2025-09-02'.replace(/(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})/, '$<d>/$<m>/$<y>');   // → '02/09/2025'

// Function replacer
'claim 1002 and 1007'.replace(/\d+/g, id => `#${id}`);   // → 'claim #1002 and #1007'
```

**Validating a policy number in a form**

```js
function validatePolicyNumber(input) {
  const value = input.trim().toUpperCase();
  const match = value.match(/^(?<prefix>POL)-(?<num>\d{4})$/);
  if (!match) return { ok: false, error: 'Policy number must look like POL-1001' };
  return { ok: true, value, number: Number(match.groups.num) };
}

validatePolicyNumber(' pol-1001 ');   // → { ok: true, value: 'POL-1001', number: 1001 }
validatePolicyNumber('POL-12');       // → { ok: false, error: 'Policy number must look like POL-1001' }
```

**Escaping user input in a regex:** `RegExp.escape(str)` (ES2025) escapes special characters; it is new, so check browser support (caniuse / MDN). Fallback: `str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`.

**Coming from C#:** syntax is close to .NET `Regex`, including named groups, but JS uses `(?<name>)` and `$<name>` (not `${name}`) in replacements. There is no `RegexOptions.Compiled`; literal regexes are compiled once by the engine.

## 9. Practice

**1. Mask a mobile number so only the last 4 digits show: `9876543210` → `******3210`.**

```js
const mask = phone => phone.slice(-4).padStart(phone.length, '*');
mask('9876543210');   // → '******3210'
```

**2. Build a claim summary line using template literals and INR formatting.**

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const summary = c => `#${c.id} ${c.patient.padEnd(12)} ${inr.format(c.amount).padStart(14)} ${c.status}`;
summary({ id: 1005, patient: 'Arjun Mehta', amount: 250000, status: 'Settled' });
// → '#1005 Arjun Mehta    ₹2,50,000.00 Settled'
```

**3. Convert `'ravi kumar'` to title case.**

```js
const titleCase = s => s.split(' ').map(w => w.at(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
titleCase('ravi kumar');   // → 'Ravi Kumar'
```

**4. Extract all claim IDs (4 digits after `CLM-`) from a text as numbers.**

```js
const ids = [...'CLM-1002 then CLM-1007, not POL-1001'.matchAll(/CLM-(\d{4})/g)].map(m => Number(m[1]));
// → [1002, 1007]
```

**5. Write a `currency` tag that formats every interpolated number as INR.**

```js
const currency = (strings, ...values) =>
  strings.reduce((out, s, i) => out + s + (i < values.length ? inr.format(values[i]) : ''), '');
currency`Pending total: ${135000}`;   // → 'Pending total: ₹1,35,000.00'
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Strings are immutable primitives; every method returns a new string.
- `length`, indexing and `slice` work on UTF-16 code units; emoji can count as 2 or more.
- Prefer `slice` over `substring`; use `at(-1)` for the last character.
- `replace` with a string pattern replaces only the first match; use `replaceAll` or a `/g` regex.
- Sort text with `localeCompare` or an `Intl.Collator`, never the default `sort`.
- Template literals interpolate and keep newlines, but do **not** escape anything.
- Tagged templates receive strings and values separately: the basis of safe `html` and `sql` helpers.
- `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` gives lakh/crore grouping: `₹1,20,000.00`.
- Create `Intl` formatters once and reuse them.
- `match` without `g` gives groups; with `g` gives strings; no match gives `null`. Use `matchAll` for groups on every match.

**Cheat sheet**

```js
s.at(-1); s.slice(-5); s.includes('x'); s.startsWith('POL');
s.split(','); arr.join(', '); s.replaceAll('-', '/'); s.trim();
String(7).padStart(4, '0');                      // '0007'
a.localeCompare(b, 'en', { numeric: true });     // sorting
`Claim ${id}: ${inr.format(amount)}`;            // template literal
String.raw`C:\temp\new`;                         // no escapes
[...str].length;                                 // code points
[...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(str)].length;  // graphemes

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
inr.format(120000);                              // '₹1,20,000.00'
new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(date);
new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-1, 'day');   // 'yesterday'
new Intl.PluralRules('en').select(n);            // 'one' | 'other'
new Intl.ListFormat('en').format(['a', 'b', 'c']);   // 'a, b, and c'

/^POL-\d{4}$/.test(v);
const { groups } = v.match(/(?<prefix>[A-Z]{3})-(?<num>\d{4})/) ?? {};
for (const m of text.matchAll(/CLM-(\d+)/g)) m[1];
```

**Checklist**

- [ ] Explain string immutability and why `s[0] = 'x'` does nothing
- [ ] Use `slice`, `at`, `includes`, `split`/`join`, `replaceAll`, `padStart` without looking them up
- [ ] Sort names correctly with `localeCompare` / `Intl.Collator`
- [ ] Write an `html` escaping tagged template
- [ ] Explain why `'😀'.length` is 2 and how to count graphemes
- [ ] Format INR with lakh grouping and an en-IN date
- [ ] Use `RelativeTimeFormat`, `PluralRules` and `ListFormat`
- [ ] Validate `POL-1001` with an anchored regex and read named groups

**Interview questions (short answers)**

1. **Are JavaScript strings mutable?** No. They are immutable primitives; methods return new strings.
2. **`slice` vs `substring`?** `slice` supports negative indexes and returns `''` if start > end; `substring` treats negatives as 0 and swaps the arguments.
3. **How do you replace all occurrences?** `replaceAll('a', 'b')` (ES2021) or `replace(/a/g, 'b')`.
4. **What is a template literal?** A backtick string with `${}` interpolation and multi-line support.
5. **What is a tagged template?** A function called with the literal string parts and the interpolated values, used for escaping, i18n, SQL parameterisation, CSS-in-JS.
6. **What does `String.raw` do?** Returns the template without processing escape sequences like `\n`.
7. **Why is `'😀'.length` 2?** Strings are UTF-16; code points above U+FFFF need two code units (a surrogate pair).
8. **How do you count user-visible characters?** `Intl.Segmenter` with `granularity: 'grapheme'`; `[...str].length` counts code points.
9. **How do you format a number as Indian Rupees?** `new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(120000)` → `₹1,20,000.00`.
10. **How should you sort strings?** With `localeCompare` or `Intl.Collator`; the default sort uses UTF-16 order (uppercase before lowercase).
11. **`match` vs `matchAll`?** `match` without `g` returns the first match with groups, with `g` returns only the matched strings; `matchAll` returns an iterator of full match objects for every match.
12. **Why anchor validation regexes?** Without `^` and `$` the pattern can match a substring of invalid input.
13. **Why avoid the `g` flag with `test`?** Global regexes keep `lastIndex`, so repeated `test` calls can give alternating results.
14. **Is interpolating user input into HTML safe?** No; it enables XSS. Escape it, use `textContent`, or use a tag/library that escapes.
