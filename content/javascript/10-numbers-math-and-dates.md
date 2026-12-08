# Numbers, Math & Dates

How JavaScript represents numbers (IEEE 754 doubles), why `0.1 + 0.2` is not `0.3` and how to handle money safely, BigInt, parsing and formatting, the `Math` object, the `Date` object and its many traps, date libraries, and the upcoming `Temporal` API.

## 1. One Number Type: IEEE 754 Doubles

JavaScript has a single `number` type: a 64-bit IEEE 754 double-precision float, the same as C# `double`. There is no separate `int`, `long`, `float` or `decimal`. Integers are just doubles with no fractional part.

```js
typeof 42;        // → 'number'
typeof 42.5;      // → 'number'
42 === 42.0;      // → true
10 / 3;           // → 3.3333333333333335   (no integer division)
Math.trunc(10 / 3);   // → 3              (integer division)
-5 % 3;           // → -2                 (remainder takes the sign of the dividend, like C#)
2 ** 10;          // → 1024
```

**Special values**

```js
1 / 0;            // → Infinity         (no DivideByZeroException)
-1 / 0;           // → -Infinity
0 / 0;            // → NaN              (Not a Number, but typeof NaN is 'number')
NaN === NaN;      // → false            (the only value not equal to itself)
Number.isNaN(NaN);       // → true
Number.isNaN('abc');     // → false     (no coercion)
isNaN('abc');            // → true      (global isNaN coerces first: avoid)
Number.isFinite('5');    // → false
isFinite('5');           // → true      (coerces: avoid)
Number.isInteger(5.0);   // → true
```

Other numeric literals: `1_000_000` (separators, ES2021), `0xff` (hex), `0b101` (binary), `0o17` (octal), `1e3` (1000).

**Coming from C#:** there is no `checked` overflow and no `decimal`. Integer arithmetic above 2^53 silently loses precision; dividing by zero gives `Infinity`, not an exception. The second numeric type, `bigint`, is covered in section 4.

## 2. 0.1 + 0.2 and Money

Binary floating point cannot represent most decimal fractions exactly, so tiny errors appear.

```js
0.1 + 0.2;            // → 0.30000000000000004
0.1 + 0.2 === 0.3;    // → false
0.1 * 3;              // → 0.30000000000000004
4.35 * 100;           // → 434.99999999999994
1.005 * 100;          // → 100.49999999999999
```

The same thing happens in C# with `double`. In C# you would use `decimal` for money; JavaScript has no decimal type, so you choose one of these strategies.

**Strategy 1: store integer paise (minor units).** The safest option. Integers are exact up to 2^53, which is about 90 trillion rupees in paise.

```js
const toPaise = rupees => Math.round(rupees * 100);
const toRupees = paise => paise / 100;

const lineItems = [45000.50, 19.99];               // rupees from a form
const totalPaise = lineItems.map(toPaise).reduce((a, b) => a + b, 0);
console.log(totalPaise);              // → 4502049
console.log(toRupees(totalPaise));    // → 45020.49
```

**Strategy 2: round at the end to 2 decimals.**

```js
const round2 = x => Math.round(x * 100) / 100;
round2(0.1 + 0.2);    // → 0.3
round2(4.35);         // → 4.35
round2(1.005);        // → 1       (!) because 1.005 * 100 is 100.4999...
Math.round((1.005 + Number.EPSILON) * 100) / 100;   // → 1.01   (common patch, not perfect)
```

**Strategy 3: never do arithmetic for display; let `Intl` round and format.**

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
inr.format(0.1 + 0.2);       // → ₹0.30
inr.format(605000);          // → ₹6,05,000.00
```

**Strategy 4: a decimal library** (`decimal.js`, `big.js`, `dinero.js`) for heavy financial calculations (interest, tax splits).

**Comparing floats:** compare with a tolerance, not `===`.

```js
Number.EPSILON;                                        // → 2.220446049250313e-16
const nearlyEqual = (a, b, eps = Number.EPSILON) => Math.abs(a - b) < eps;
nearlyEqual(0.1 + 0.2, 0.3);                           // → true
// For money-sized values use an absolute tolerance like 0.005 rather than EPSILON
```

**In the claims system:** the .NET API uses `decimal` for `amount`. JSON carries it as a number, and JS parses it to a double. Display it with `Intl`, send it back unchanged, and let the server do the authoritative arithmetic.

## 3. Safe Integers and BigInt

Doubles represent every integer exactly only up to `Number.MAX_SAFE_INTEGER` (2^53 - 1).

```js
Number.MAX_SAFE_INTEGER;            // → 9007199254740991
2 ** 53 + 1;                        // → 9007199254740992   (wrong by 1)
9007199254740993;                   // → 9007199254740992   (the literal itself is rounded)
Number.isSafeInteger(2 ** 53);      // → false
```

This matters for **64-bit IDs** coming from a database or Twitter-style snowflake IDs: send them as **strings** in JSON, or they get corrupted silently by `JSON.parse`.

## 4. BigInt (ES2020)

`bigint` is an arbitrary-precision integer type. Write it with an `n` suffix or `BigInt()`.

```js
const big = 9007199254740993n;
big + 1n;                                   // → 9007199254740994n
typeof big;                                 // → 'bigint'
7n / 2n;                                    // → 3n   (integer division, truncates)
BigInt(Number.MAX_SAFE_INTEGER) + 2n;       // → 9007199254740993n

1n + 1;          // TypeError: Cannot mix BigInt and other types, use explicit conversions
Number(10n) + 1; // → 11
10n === 10;      // → false (different types)
10n == 10;       // → true
JSON.stringify({ id: 1n });   // TypeError: Do not know how to serialize a BigInt
```

| | `number` | `bigint` |
| --- | --- | --- |
| Precision | 53-bit integers, floats | Unlimited integers |
| Fractions | Yes | No |
| `Math.*` | Yes | No |
| Mix in arithmetic | | Must convert explicitly |
| JSON | Yes | Throws (convert to string) |
| C# equivalent | `double` | `System.Numerics.BigInteger` |

Use BigInt for large IDs, cryptography and exact large-integer maths; not for money with paise (use integer paise as `number`).

## 5. Parsing Numbers

| Input | `Number(x)` | `parseInt(x, 10)` | `parseFloat(x)` | `+x` |
| --- | --- | --- | --- | --- |
| `'42'` | `42` | `42` | `42` | `42` |
| `' 42 '` | `42` | `42` | `42` | `42` |
| `'42px'` | `NaN` | `42` | `42` | `NaN` |
| `'12.50'` | `12.5` | `12` | `12.5` | `12.5` |
| `''` | `0` (!) | `NaN` | `NaN` | `0` (!) |
| `'1e3'` | `1000` | `1` | `1000` | `1000` |
| `'0x1F'` | `31` | `0` with radix 10 (`31` with no radix) | `0` | `31` |
| `'1,000'` | `NaN` | `1` | `1` | `NaN` |
| `null` | `0` (!) | `NaN` | `NaN` | `0` |
| `undefined` | `NaN` | `NaN` | `NaN` | `NaN` |

**Rules of thumb**

- `Number(x)` (or unary `+x`) is **strict**: the whole string must be numeric. Watch out: empty string and `null` become `0`.
- `parseInt` / `parseFloat` are **lenient**: they read leading digits and stop. Good for `'42px'`, dangerous for validation.
- Always pass the radix: `parseInt(value, 10)`. `parseInt('101', 2)` → `5`.
- Never `parseInt` a number: `parseInt(0.0000005)` → `5` because it is first converted to the string `'5e-7'`.
- `['1', '2', '3'].map(parseInt)` → `[1, NaN, NaN]` because map passes the index as the radix. Use `.map(Number)`.

**Validating form input (e.g. claim amount)**

```js
function parseAmount(input) {
  const text = String(input).trim().replaceAll(',', '');    // allow "1,20,000"
  if (text === '') return { ok: false, error: 'Amount is required' };
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: 'Enter a positive number' };
  return { ok: true, value: Math.round(value * 100) / 100 };
}
parseAmount('1,20,000');   // → { ok: true, value: 120000 }
parseAmount('12abc');      // → { ok: false, error: 'Enter a positive number' }
parseAmount('');           // → { ok: false, error: 'Amount is required' }
```

**Coming from C#:** there is no `int.TryParse`; you parse and then check `Number.isNaN` / `Number.isFinite`. `Number(x)` is like `double.Parse` with invariant culture but returns `NaN` instead of throwing.

## 6. toFixed and toPrecision Pitfalls

```js
(1234.5678).toFixed(2);       // → '1234.57'   (a STRING)
(1.005).toFixed(2);           // → '1.00'      (1.005 is really 1.00499999...)
(1.45).toFixed(1);            // → '1.4'
(2.5).toFixed(0);             // → '3'
(0.615).toFixed(2);           // → '0.61'
(1234.5678).toPrecision(6);   // → '1234.57'   (significant digits)
(1234.5678).toPrecision(2);   // → '1.2e+3'    (switches to exponent notation)
(0.1 + 0.2).toFixed(2) + 1;   // → '0.301'     (string concatenation!)
```

- Both return **strings**. Convert back with `Number(...)` if you need to calculate, and do not chain arithmetic on them.
- Rounding follows the exact binary value, so "half" cases are unpredictable.
- No thousands separators: use `Intl.NumberFormat` for display (`maximumFractionDigits`, `minimumFractionDigits`).

## 7. The Math Object

`Math` is a static object (like C# `System.Math`).

```js
Math.round(2.5);    // → 3
Math.round(-2.5);   // → -2    (rounds half towards +Infinity, NOT away from zero)
Math.round(-2.6);   // → -3
Math.floor(-2.5);   // → -3    (down)
Math.ceil(-2.5);    // → -2    (up)
Math.trunc(-2.5);   // → -2    (drop the fraction)
Math.sign(-3);      // → -1
Math.abs(-5);       // → 5
Math.sqrt(16);      // → 4
Math.pow(2, 10);    // → 1024  (same as 2 ** 10)
Math.hypot(3, 4);   // → 5
Math.PI;            // → 3.141592653589793
```

| Method | 2.5 | -2.5 | C# equivalent |
| --- | --- | --- | --- |
| `Math.round` | 3 | -2 | No exact match: halves go towards +Infinity. C# `Math.Round` defaults to banker's rounding (2.5 → 2) |
| `Math.floor` | 2 | -3 | `Math.Floor` |
| `Math.ceil` | 3 | -2 | `Math.Ceiling` |
| `Math.trunc` | 2 | -2 | `Math.Truncate` / cast to `int` |

**min / max with arrays:** they take arguments, not an array, so spread.

```js
const amounts = [45000, 120000, 30000, 85000, 250000, 60000, 15000];
Math.max(...amounts);     // → 250000
Math.min(...amounts);     // → 15000
Math.max();               // → -Infinity   (empty spread!)
Math.max(1, '5', NaN);    // → NaN         (any NaN poisons the result)
// For huge arrays (100k+ items) spreading can overflow the call stack: use reduce
amounts.reduce((m, x) => (x > m ? x : m), -Infinity);
```

**Random integers in a range**

```js
Math.random();                       // 0 <= x < 1
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;  // inclusive
randomInt(1001, 1007);               // e.g. 1004

// Pick a random element
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// Clamp
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
clamp(130, 0, 100);                  // → 100
```

`Math.random` is **not** cryptographically secure. For tokens, IDs and passwords use `crypto.randomUUID()` or `crypto.getRandomValues(new Uint32Array(1))`.

## 8. Date Basics

A `Date` wraps a single number: **milliseconds since 1 January 1970 UTC** (the epoch). It has no time-zone field; methods either read it in the **local** time zone of the machine or in **UTC**.

```js
// Assume the machine is in India (UTC+05:30) for the outputs below
const d = new Date(2025, 8, 2);        // year, monthIndex (0-11!), day  → 2 Sep 2025 local midnight
d.getMonth();        // → 8      (September)
d.getDay();          // → 2      (Tuesday; 0 = Sunday)
d.getDate();         // → 2      (day of month)
d.getFullYear();     // → 2025   (never getYear)
d.toISOString();     // → '2025-09-01T18:30:00.000Z'  (UTC: local midnight IST is 18:30 the day before)
d.getTime();         // ms since epoch
Date.now();          // current ms since epoch (no object)
```

**Month index 0-11** is the single most common bug: `new Date(2025, 9, 2)` is **October** 2. Days are 1-based, months are 0-based.

| Getter | Local | UTC |
| --- | --- | --- |
| Year | `getFullYear()` | `getUTCFullYear()` |
| Month (0-11) | `getMonth()` | `getUTCMonth()` |
| Day of month | `getDate()` | `getUTCDate()` |
| Day of week (0 = Sun) | `getDay()` | `getUTCDay()` |
| Hours | `getHours()` | `getUTCHours()` |
| Offset from UTC in minutes | `getTimezoneOffset()` → `-330` for IST (note the sign) | |

**Coming from C#:** `Date` is closest to `DateTimeOffset` stored as UTC ticks but always viewed in the machine's local zone. There is no `DateOnly`, `TimeOnly` or `TimeSpan`; differences are plain milliseconds.

## 9. Parsing Pitfalls and ISO Strings

Only the **ISO 8601** format is reliably parsed by every engine. Everything else is implementation-defined.

```js
new Date('2025-09-02');              // date-only ISO → treated as UTC midnight
// → 2025-09-02T00:00:00.000Z  (shows as 2 Sep 05:30 in India, 1 Sep 20:00 in New York!)

new Date('2025-09-02T00:00');        // date-time without Z → treated as LOCAL time
// → 2025-09-01T18:30:00.000Z in India

new Date('2025-09-02T10:00:00Z');    // explicit UTC → unambiguous
new Date('2025-09-02T10:00:00+05:30');   // explicit offset → unambiguous

new Date('02/09/2025');              // non-ISO: parsed as US MM/DD → 9 February 2025 (not 2 Sep!)
new Date('2025-13-01').getTime();    // → NaN  (Invalid Date, no exception)
```

**Rules**

- Send and store instants as ISO strings in **UTC with `Z`** (`toISOString()`), exactly what .NET `DateTimeOffset` / `DateTime.UtcNow` serialise to.
- For pure dates (date of admission, date of birth) keep them as `'YYYY-MM-DD'` strings, and avoid `new Date('YYYY-MM-DD')` because of the UTC shift. Build with `new Date(y, m - 1, d)` or use `Temporal.PlainDate` / a library.
- Check validity: `Number.isNaN(date.getTime())`.
- Never parse locale strings like `'02/09/2025'`; split them yourself.

```js
function parseIndianDate(ddmmyyyy) {              // '02/09/2025'
  const [d, m, y] = ddmmyyyy.split('/').map(Number);
  const date = new Date(y, m - 1, d);
  const valid = date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  return valid ? date : null;                     // rejects 31/02/2025 (rolls over to March)
}
```

## 10. Date Arithmetic and Comparison

Setters **mutate** the date and **roll over** automatically.

```js
const due = new Date(2025, 8, 2);
due.setDate(due.getDate() + 30);
due.toDateString();                  // → 'Thu Oct 02 2025'

const jan31 = new Date(2025, 0, 31);
jan31.setMonth(1);                   // "31 Feb" rolls over
jan31.toDateString();                // → 'Mon Mar 03 2025'  (surprise!)

new Date(2025, 1, 0).getDate();      // → 28  (day 0 = last day of previous month: days in Feb 2025)
new Date(2024, 2, 0).getDate();      // → 29  (leap year)

// Immutable style: copy first
const addDays = (date, n) => { const copy = new Date(date); copy.setDate(copy.getDate() + n); return copy; };
```

**Differences** are milliseconds:

```js
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const admitted = new Date(2025, 8, 2);
const discharged = new Date(2025, 11, 25);
(discharged - admitted) / MS_PER_DAY;         // → 114 (subtraction converts to numbers)
// Across a DST change local days are 23 or 25 hours: Math.round the result, or compute in UTC
```

**Comparing**: `Date` objects are compared by reference with `===`.

```js
const a = new Date(2025, 8, 2);
const b = new Date(2025, 8, 2);
a === b;                       // → false  (different objects)
a.getTime() === b.getTime();   // → true
+a === +b;                     // → true   (unary + gives the timestamp)
a < b;                         // → false  (< and > coerce to numbers, so they work)
a <= b;                        // → true

// Sort claims by date (newest first)
claims.toSorted((x, y) => new Date(y.claimDate) - new Date(x.claimDate));
// ISO strings of the same format sort correctly as strings too:
claims.toSorted((x, y) => y.claimDate.localeCompare(x.claimDate));
```

**Formatting** for display: always `Intl.DateTimeFormat` (see **Strings & Template Literals**).

```js
const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
fmt.format(new Date('2025-09-02T10:00:00Z'));   // → '2 Sept 2025' (format varies slightly by CLDR version)
```

## 11. Date Libraries

The built-in `Date` is enough for timestamps and formatting with `Intl`. For heavy date logic (adding months, business days, parsing custom formats, time zones), use a library.

| Library | Style | Notes |
| --- | --- | --- |
| **date-fns** | Pure functions, tree-shakeable, works on native `Date` | `addDays`, `differenceInDays`, `format`, `parseISO`; `date-fns-tz` / v4 `TZDate` for zones |
| **Day.js** | Small (~2 KB), Moment-like chainable API, immutable | Plugins for UTC, time zones, relative time |
| **Luxon** | Immutable, strong time-zone support via `Intl` | From a Moment maintainer |
| **Moment.js** | Mutable, large | In maintenance mode: do not start new projects with it |

```js
// date-fns
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
const admitted = parseISO('2025-09-02');                  // local date, no UTC shift
format(addDays(admitted, 30), 'dd MMM yyyy');             // → '02 Oct 2025'
differenceInCalendarDays(parseISO('2025-12-25'), admitted);   // → 114

// Day.js
import dayjs from 'dayjs';
dayjs('2025-09-02').add(1, 'month').format('DD/MM/YYYY'); // → '02/10/2025'
dayjs('2025-09-02').isBefore('2025-12-25');               // → true
```

## 12. Temporal (Overview)

`Temporal` is the modern replacement for `Date`: immutable objects, separate types for dates, times and zoned instants, month numbers starting at 1, and real time-zone and calendar support. It reached TC39 stage 3 and is shipping in recent engines (for example Firefox 139+, and Node.js versions with a recent V8 expose it), but support is **not yet universal**: check browser support (caniuse / MDN), and use the `@js-temporal/polyfill` or `temporal-polyfill` package in production until it is.

| Type | Represents | C# equivalent |
| --- | --- | --- |
| `Temporal.PlainDate` | A calendar date, no time or zone | `DateOnly` |
| `Temporal.PlainTime` | Wall-clock time | `TimeOnly` |
| `Temporal.PlainDateTime` | Date + time, no zone | `DateTime` (Kind Unspecified) |
| `Temporal.ZonedDateTime` | Instant + IANA time zone | `DateTimeOffset` + `TimeZoneInfo` (NodaTime `ZonedDateTime`) |
| `Temporal.Instant` | Exact point on the UTC timeline | `DateTimeOffset` in UTC |
| `Temporal.Duration` | Length of time | `TimeSpan` (plus months/years) |

```js
const admitted = Temporal.PlainDate.from('2025-09-02');
admitted.month;                                    // → 9  (1-based!)
admitted.add({ days: 30 }).toString();             // → '2025-10-02'
Temporal.PlainDate.from('2025-01-31').add({ months: 1 }).toString();   // → '2025-02-28' (clamps, no rollover)
admitted.until('2025-12-25').days;                 // → 114
Temporal.PlainDate.compare(admitted, Temporal.PlainDate.from('2025-12-25'));   // → -1

const meeting = Temporal.ZonedDateTime.from('2025-09-02T10:00[Asia/Kolkata]');
meeting.toString();                                // → '2025-09-02T10:00:00+05:30[Asia/Kolkata]'
meeting.withTimeZone('America/New_York').toString();   // → '2025-09-02T00:30:00-04:00[America/New_York]'

Temporal.Now.plainDateISO();                       // today's date in the system zone
```

All Temporal objects are immutable: `add` returns a new object.

## 13. Practice

**1. Sum claim amounts entered as rupee strings with paise, exactly.**

```js
const entered = ['45000.10', '120000.20', '0.30'];
const totalPaise = entered.reduce((sum, s) => sum + Math.round(Number(s) * 100), 0);
totalPaise / 100;   // → 165000.6  (not 165000.60000000002)
```

**2. Write `randomClaimId()` returning an integer from 1001 to 1007 inclusive.**

```js
const randomClaimId = () => Math.floor(Math.random() * 7) + 1001;
```

**3. Return the number of days between two `'YYYY-MM-DD'` strings, safe from DST.**

```js
function daysBetween(from, to) {
  const toUtc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return (toUtc(to) - toUtc(from)) / 86_400_000;
}
daysBetween('2025-09-02', '2025-12-25');   // → 114
```

**4. Predict the output.**

```js
console.log(['10', '10', '10'].map(parseInt));   // → [10, NaN, 2]
console.log(Number('') + Number(null));          // → 0
console.log((0.1 + 0.2).toFixed(2) === '0.30');  // → true
console.log(Math.round(-0.5));                   // → -0
```

**5. Get the last day of a given month (1-based) with `Date`.**

```js
const lastDay = (year, month) => new Date(year, month, 0).getDate();
lastDay(2025, 2);   // → 28
lastDay(2024, 2);   // → 29
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- All numbers are IEEE 754 doubles; `0.1 + 0.2 !== 0.3`.
- For money: integer paise, round at the end, format with `Intl`, or use a decimal library. The server stays authoritative.
- Integers are exact only up to `Number.MAX_SAFE_INTEGER` (2^53 - 1); send big IDs as strings or use BigInt.
- BigInt cannot mix with number and cannot be JSON-serialised by default.
- `Number()` is strict but turns `''` and `null` into `0`; `parseInt` is lenient and needs a radix.
- `toFixed` returns a string and rounds unpredictably at .5.
- `Math.round(-2.5)` is `-2`; spread arrays into `Math.max`.
- `Date` months are 0-11; `getDay` is day of week, `getDate` day of month.
- `new Date('YYYY-MM-DD')` is UTC; `'YYYY-MM-DDTHH:mm'` is local; only ISO strings parse reliably.
- Date setters mutate and roll over; compare dates with `getTime()`, never `===`.
- `Temporal` is the future (immutable, 1-based months, time zones); check browser support and polyfill.

**Cheat sheet**

```js
0.1 + 0.2;                                     // 0.30000000000000004
Math.abs(a - b) < Number.EPSILON;              // float compare
Math.round(rupees * 100);                      // to paise
Math.round(x * 100) / 100;                     // round to 2 dp
Number.MAX_SAFE_INTEGER;  123n;  BigInt(x);    // big integers
Number('42'); parseInt('42px', 10); parseFloat('12.5kg'); +'42';
Number.isNaN(x); Number.isFinite(x); Number.isInteger(x);
(12.345).toFixed(2);                           // '12.35' (string)
Math.max(...arr); Math.floor(Math.random() * (max - min + 1)) + min;
new Date(2025, 8, 2);                          // 2 Sep 2025 local (month 0-based)
new Date('2025-09-02T10:00:00Z').toISOString();
date.getTime() === other.getTime();            // compare
(d2 - d1) / 86_400_000;                        // days
new Date(y, m, 0).getDate();                   // days in month m (1-based)
new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(date);
Temporal.PlainDate.from('2025-09-02').add({ days: 30 });   // check support
```

**Checklist**

- [ ] Explain why `0.1 + 0.2 !== 0.3` and three ways to handle money
- [ ] Know `MAX_SAFE_INTEGER` and when to use BigInt or string IDs
- [ ] Fill in the `Number` / `parseInt` / `parseFloat` / `+` table from memory
- [ ] Explain why `toFixed` is a poor rounding tool
- [ ] Use `Math.max(...arr)` and write a random-int-in-range function
- [ ] Remember month index 0-11 and the UTC shift of date-only ISO strings
- [ ] Add days, compute differences and compare dates correctly
- [ ] Know when to reach for date-fns / Day.js and what Temporal changes

**Interview questions (short answers)**

1. **How many number types does JavaScript have?** Two numeric primitives: `number` (64-bit float) and `bigint` (arbitrary-precision integer).
2. **Why is `0.1 + 0.2` not `0.3`?** Binary floating point cannot represent those decimals exactly; the rounding errors add up.
3. **How do you handle currency?** Store integer minor units (paise), round at the end, format with `Intl.NumberFormat`, or use a decimal library.
4. **What is `Number.MAX_SAFE_INTEGER`?** 2^53 - 1; above it not every integer can be represented exactly.
5. **What is `Number.EPSILON`?** The gap between 1 and the next representable double; used as a tolerance for float comparison.
6. **`Number('')` vs `parseInt('')`?** `0` vs `NaN`.
7. **Why always pass a radix to `parseInt`?** To avoid hex/legacy interpretation and make intent explicit; and because callers like `map` pass unexpected second arguments.
8. **`isNaN` vs `Number.isNaN`?** Global `isNaN` coerces its argument first (`isNaN('abc')` is true); `Number.isNaN` only returns true for the actual `NaN` value.
9. **What does `toFixed` return?** A string, rounded by the binary value, which can surprise at .5.
10. **What is `Math.round(-2.5)`?** `-2`: it rounds half towards positive infinity.
11. **Why is `new Date(2025, 1, 30)` 2 March?** Months are 0-based (1 = February) and overflowing days roll into the next month.
12. **How do you compare two dates?** Compare `getTime()` values (or use `<`, `>`); `===` compares object references.
13. **Why does `new Date('2025-09-02')` show 1 September in the US?** Date-only ISO strings are parsed as UTC midnight, which is the previous evening in western time zones.
14. **What is Temporal?** A new immutable date/time API with separate types (`PlainDate`, `ZonedDateTime`, `Instant`, `Duration`), 1-based months and time-zone support; still rolling out across browsers.
