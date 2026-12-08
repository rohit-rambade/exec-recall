# Events in Depth

How the browser delivers events and how to handle them well: `addEventListener` options, the event object, capture and bubble phases, delegation, keyboard/pointer/input events, custom events, cleanup and debouncing.

## 1. addEventListener and Its Options

`addEventListener(type, listener, options)` attaches a handler. Unlike `onclick = fn`, you can attach many listeners for the same event, and you control how they run.

```js
const btn = document.querySelector('#approve');

function onApprove(e) {
  console.log('Approve clicked', e.type);
}

btn.addEventListener('click', onApprove);          // basic form
btn.onclick = onApprove;                           // property form: only ONE handler, a new assignment replaces it
```

**The options object**

| Option | Default | Meaning |
| --- | --- | --- |
| `once` | `false` | Remove the listener automatically after it runs once |
| `passive` | `false`* | Promise not to call `preventDefault()`; lets the browser scroll without waiting |
| `capture` | `false` | Run during the capture phase (on the way down) instead of the bubble phase |
| `signal` | none | An `AbortSignal`; when aborted, the listener is removed |

*Browsers default `passive` to `true` for `touchstart`, `touchmove` and `wheel` listeners on `window`, `document` and `body`.

```js
// once: a "Submit claim" confirmation that should fire a single time
btn.addEventListener('click', () => console.log('first click only'), { once: true });

// passive: scroll/touch handlers that never block scrolling
window.addEventListener('scroll', () => updateHeaderShadow(), { passive: true });

// capture: run on the way down, before the target's own handlers
document.addEventListener('click', e => console.log('capture saw', e.target), { capture: true });
// shorthand: addEventListener('click', fn, true) means capture: true

// signal: remove one or many listeners in one call
const controller = new AbortController();
window.addEventListener('resize', onResize, { signal: controller.signal });
window.addEventListener('keydown', onKey, { signal: controller.signal });
controller.abort();                                 // both listeners removed
```

**Removing a listener manually** needs the *same function reference* and the *same `capture` value*:

```js
btn.addEventListener('click', onApprove, { capture: true });
btn.removeEventListener('click', onApprove);                     // does NOT remove it (capture differs)
btn.removeEventListener('click', onApprove, { capture: true });  // removes it

btn.addEventListener('click', () => save());
btn.removeEventListener('click', () => save());  // does nothing: a different arrow function object
```

Adding the exact same function with the same `capture` twice is ignored (no duplicates).

## 2. The Event Object

Every listener receives an `Event` (or subclass: `MouseEvent`, `KeyboardEvent`, `PointerEvent`, `InputEvent`, `SubmitEvent`, `CustomEvent`).

| Property / method | Meaning |
| --- | --- |
| `type` | `'click'`, `'keydown'`, ... |
| `target` | The element where the event **started** (deepest element clicked) |
| `currentTarget` | The element whose listener is **running now** (the one you attached to) |
| `eventPhase` | 1 = capture, 2 = at target, 3 = bubble |
| `bubbles`, `cancelable` | Whether it bubbles / can be cancelled |
| `defaultPrevented` | `true` if someone called `preventDefault()` |
| `isTrusted` | `true` if created by the browser (user action), `false` if dispatched by script |
| `timeStamp` | Milliseconds since page load |
| `preventDefault()`, `stopPropagation()`, `stopImmediatePropagation()` | See section 4 |

**`target` vs `currentTarget`**

```html
<table id="claims">
  <tr data-id="1002">
    <td>Ravi Kumar</td>
    <td><button class="approve"><span class="icon">✓</span> Approve</button></td>
  </tr>
</table>
```

```js
document.querySelector('#claims').addEventListener('click', e => {
  console.log(e.target.tagName);         // → SPAN    (if the icon was clicked)
  console.log(e.currentTarget.id);       // → claims  (the table: where the listener lives)
  console.log(this);                     // arrow function: NOT the element (outer this)
});

document.querySelector('#claims').addEventListener('click', function (e) {
  console.log(this === e.currentTarget); // → true  (regular function: this = currentTarget)
});
```

`currentTarget` is only set while the listener runs. If you `console.log(e)` and expand it later in DevTools, it shows `null`. Read it synchronously, not after an `await`.

## 3. Propagation: Capture, Target, Bubble

Most events travel in three phases:

1. **Capture**: from `window` down through ancestors to the target's parent.
2. **Target**: at the element itself.
3. **Bubble**: back up from the target to `window`.

```mermaid
flowchart TB
  W["window"] -->|"1 capture"| D["document"]
  D -->|"capture"| T["table#claims"]
  T -->|"capture"| R["tr"]
  R -->|"2 target"| B["button.approve"]
  B -->|"3 bubble"| R2["tr"]
  R2 -->|"bubble"| T2["table#claims"]
  T2 -->|"bubble"| D2["document"]
  D2 -->|"bubble"| W2["window"]
```

```js
const table = document.querySelector('#claims');
const row = table.querySelector('tr');
const button = table.querySelector('button');

table.addEventListener('click', () => console.log('table capture'), true);
table.addEventListener('click', () => console.log('table bubble'));
row.addEventListener('click', () => console.log('row bubble'));
button.addEventListener('click', () => console.log('button'));
```

```text
table capture
button
row bubble
table bubble
```

**Events that do not bubble:** `focus`, `blur`, `mouseenter`, `mouseleave`, `load` (on elements), `scroll` on elements (it does bubble to `window` only when fired on `document`). Use the bubbling twins `focusin`/`focusout` and `mouseover`/`mouseout` when you need delegation. Capture still sees non-bubbling events, so `addEventListener('focus', fn, true)` on a container works.

## 4. stopPropagation vs preventDefault

They do completely different things.

| Method | What it stops | Example |
| --- | --- | --- |
| `preventDefault()` | The browser's **default action** | Link navigation, form submit, checkbox toggle, text input on `keydown` |
| `stopPropagation()` | Further **travel** of the event to other elements | Click inside a modal should not reach the overlay's "close" handler |
| `stopImmediatePropagation()` | Travel **and** other listeners on the same element | Rare; a guard listener that cancels the rest |

```js
// Stop a link from navigating, but the click still bubbles
document.querySelector('a.details').addEventListener('click', e => {
  e.preventDefault();
  openClaimDrawer(e.currentTarget.dataset.id);
});

// Click inside the dialog should not close it
overlay.addEventListener('click', closeDialog);
dialogBox.addEventListener('click', e => e.stopPropagation());
```

**Gotchas**

- `preventDefault()` in a `passive: true` listener is ignored (and logs a console warning).
- `preventDefault()` only works when `e.cancelable` is `true`.
- Avoid `stopPropagation()` by default. It breaks delegated handlers, analytics and "click outside to close" code higher up. Prefer checking `e.target` in the outer handler instead.
- `return false` in an `addEventListener` handler does **nothing**. It only cancels the default in `onclick="..."`-style property handlers.

## 5. Event Delegation

Attach **one** listener to a stable parent and work out which child was hit. Benefits: fewer listeners, and rows added later (after a fetch or re-render) work automatically.

```html
<table id="claims-table">
  <thead><tr><th>ID</th><th>Patient</th><th>Amount</th><th>Status</th><th></th></tr></thead>
  <tbody>
    <tr data-id="1002"><td>1002</td><td>Ravi Kumar</td><td>₹1,20,000.00</td><td>Pending</td>
      <td><button type="button" data-action="approve">Approve</button>
          <button type="button" data-action="reject">Reject</button></td></tr>
    <tr data-id="1007"><td>1007</td><td>Kavya Nair</td><td>₹15,000.00</td><td>Pending</td>
      <td><button type="button" data-action="approve">Approve</button>
          <button type="button" data-action="reject">Reject</button></td></tr>
  </tbody>
</table>
```

```js
const tbody = document.querySelector('#claims-table tbody');

tbody.addEventListener('click', async e => {
  const button = e.target.closest('button[data-action]');
  if (!button || !tbody.contains(button)) return;     // click was not on an action button

  const row = button.closest('[data-id]');
  const id = Number(row.dataset.id);                  // "1002" -> 1002
  const action = button.dataset.action;               // "approve" | "reject"

  if (action === 'approve') {
    button.disabled = true;
    try {
      const res = await fetch(`https://localhost:7080/api/claims/${id}/approve`, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      row.querySelector('td:nth-child(4)').textContent = 'Approved';
    } catch (err) {
      console.error('Approve failed', err);
      button.disabled = false;
    }
  }
});
```

**Why `closest()`**: the user may click a child of the button (an icon `<span>`), so `e.target` is not always the button. `closest()` walks up from the target, including the target itself, and returns the first match or `null`. The `tbody.contains(button)` check guards against matching an ancestor *outside* the container.

| Direct listeners | Delegation |
| --- | --- |
| One listener per row/button | One listener total |
| New rows need wiring | New rows work automatically |
| Simple `e.currentTarget` | Must find the element with `closest()` |
| Works for non-bubbling events | Needs bubbling events (or capture) |

## 6. Keyboard and Pointer Events

**Keyboard**

| Event | When |
| --- | --- |
| `keydown` | Key pressed (repeats while held; `e.repeat` is `true`) |
| `keyup` | Key released |
| `keypress` | Deprecated; do not use |

```js
document.addEventListener('keydown', e => {
  // e.key  = the character/meaning: "a", "A", "Enter", "Escape", "ArrowDown"
  // e.code = the physical key: "KeyA", "Enter", "Escape" (layout-independent)
  if (e.key === 'Escape') closeDialog();

  // Ctrl+K (Cmd+K on Mac) opens search
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();                       // stop the browser's own shortcut
    document.querySelector('#search').focus();
  }
});
```

Use `e.key` for meaning (shortcuts, Enter/Escape), `e.code` for position (games, WASD). `e.keyCode` and `e.which` are deprecated.

**Mouse vs pointer**

Pointer events unify mouse, touch and pen. Prefer them for new code.

| Mouse | Pointer | Notes |
| --- | --- | --- |
| `mousedown` / `mouseup` | `pointerdown` / `pointerup` | `e.pointerType`: `'mouse'`, `'touch'`, `'pen'` |
| `mousemove` | `pointermove` | |
| `mouseenter` / `mouseleave` | `pointerenter` / `pointerleave` | Do not bubble |
| `mouseover` / `mouseout` | `pointerover` / `pointerout` | Bubble |
| — | `pointercancel` | Touch turned into a scroll, etc. |

```js
// Drag a resizable column divider
divider.addEventListener('pointerdown', e => {
  divider.setPointerCapture(e.pointerId);     // keep receiving moves even outside the element
  const startX = e.clientX;
  const startWidth = column.offsetWidth;

  const onMove = ev => { column.style.width = `${startWidth + ev.clientX - startX}px`; };
  divider.addEventListener('pointermove', onMove);
  divider.addEventListener('pointerup', () => divider.removeEventListener('pointermove', onMove), { once: true });
});
```

`click` still fires for keyboard activation (Enter/Space on a `<button>`), so a `click` listener on a real button is accessible. A `pointerdown` listener alone is not.

## 7. input vs change Events

| Event | Fires when | Use for |
| --- | --- | --- |
| `input` | Every change to the value (each keystroke, paste, cut) | Live search, character counters, instant validation |
| `change` | Value is **committed**: text field loses focus after a change; checkbox/radio/select changes immediately | Saving a setting, filters from a `<select>` |
| `beforeinput` | Before the value changes (cancelable) | Blocking certain characters |

```js
const search = document.querySelector('#patient-search');
search.addEventListener('input', e => console.log('input:', e.target.value));
search.addEventListener('change', e => console.log('change:', e.target.value));
```

Typing `Ravi` then pressing Tab:

```text
input: R
input: Ra
input: Rav
input: Ravi
change: Ravi
```

```js
document.querySelector('#status-filter').addEventListener('change', e => {
  applyFilter({ status: e.target.value });      // <select>: change fires on selection
});
```

Setting `input.value = 'x'` from code fires **neither** event. Dispatch one yourself if other code depends on it: `input.dispatchEvent(new Event('input', { bubbles: true }))`.

## 8. Custom Events

Create your own events to decouple components: the table does not need to know who cares that a claim was approved.

```js
// Dispatch
function markApproved(row, claim) {
  row.dataset.status = 'Approved';
  row.dispatchEvent(new CustomEvent('claim:approved', {
    detail: { id: claim.id, amount: claim.amount },  // any payload
    bubbles: true,          // default false: needed for delegation
    cancelable: true,       // allow listeners to call preventDefault()
    composed: false,        // true to cross shadow DOM boundaries
  }));
}

// Listen anywhere above the row
document.addEventListener('claim:approved', e => {
  console.log(`Claim ${e.detail.id} approved`, e.detail.amount);
  refreshSummaryCards();
});
```

**Cancelable custom events**: `dispatchEvent()` returns `false` if any listener called `preventDefault()`.

```js
const ok = form.dispatchEvent(new CustomEvent('claim:before-submit', { cancelable: true, detail: draft }));
if (!ok) return;            // a listener vetoed the submit
```

**`EventTarget` without the DOM**: you can extend `EventTarget` to make any object an event emitter (works in Node.js too).

```js
class ClaimStore extends EventTarget {
  #claims = [];
  add(claim) {
    this.#claims.push(claim);
    this.dispatchEvent(new CustomEvent('change', { detail: { count: this.#claims.length } }));
  }
}

const store = new ClaimStore();
store.addEventListener('change', e => console.log('claims:', e.detail.count));
store.add({ id: 1007, patient: 'Kavya Nair', amount: 15000 });   // → claims: 1
```

`dispatchEvent` is **synchronous**: all listeners run before it returns, unlike a user click whose handlers run as a task from the event loop (see *The Event Loop*).

## 9. Removing Listeners and Memory Leaks

A listener keeps its closure alive. If the target lives longer than the component that added the listener (`window`, `document`, a shared store), the closure and everything it references stay in memory.

```js
// LEAK: every time a dialog opens, another keydown listener is added to document
function openDialog(claim) {
  const dialog = renderDialog(claim);                // big DOM + data
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') dialog.remove();         // closure holds dialog and claim forever
  });
}
```

**Fix with `AbortController`** (one call cleans up everything the component registered):

```js
function openDialog(claim) {
  const dialog = renderDialog(claim);
  const controller = new AbortController();
  const { signal } = controller;

  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); }, { signal });
  window.addEventListener('resize', () => position(dialog), { signal });
  dialog.querySelector('.close').addEventListener('click', close, { signal });

  function close() {
    dialog.remove();
    controller.abort();                              // removes all three listeners
  }
}
```

**Rules**

- Listeners on an element are freed when the element itself is garbage collected. You do not need to remove listeners from elements you remove and drop all references to.
- Listeners on long-lived targets (`window`, `document`, global stores, `setInterval`) must be removed explicitly.
- Keep a reference to the handler (named function or variable) if you will call `removeEventListener`.
- `{ once: true }` for one-shot handlers; `signal` for component lifetimes.

See *Memory Management & Performance* for finding leaks with heap snapshots.

## 10. Debouncing a Search Input

A search box fires `input` on every keystroke. Debouncing waits until the user stops typing for N ms, then runs once.

```js
function debounce(fn, delay = 300) {
  let timerId;
  return function (...args) {
    clearTimeout(timerId);
    timerId = setTimeout(() => fn.apply(this, args), delay);
  };
}

const claims = [
  { id: 1001, patient: 'Ravi Kumar', amount: 45000, status: 'Settled' },
  { id: 1002, patient: 'Ravi Kumar', amount: 120000, status: 'Pending' },
  { id: 1003, patient: 'Sunita Shah', amount: 30000, status: 'Approved' },
  { id: 1007, patient: 'Kavya Nair', amount: 15000, status: 'Pending' },
];

const input = document.querySelector('#patient-search');
const preview = document.querySelector('#search-preview');

function showPreview(term) {
  const q = term.trim().toLowerCase();
  const hits = q ? claims.filter(c => c.patient.toLowerCase().includes(q)) : [];
  preview.textContent = hits.length
    ? `${hits.length} match(es): ${hits.map(c => c.id).join(', ')}`
    : 'No matches';
}

input.addEventListener('input', debounce(e => showPreview(e.target.value), 250));
// typing "ravi" quickly → one call after 250 ms: "2 match(es): 1001, 1002"
```

Note `fn.apply(this, args)`: the event object is passed through. Reading `e.target` later is fine (it stays set); reading `e.currentTarget` inside the delayed call is **not** (it is `null` by then).

For server search, combine the debounce with an `AbortController` so a slow older request cannot overwrite newer results (see *Fetch API & Working with REST APIs*). Throttling (run at most once every N ms) suits `scroll` and `pointermove`; both are implemented in *Memory Management & Performance*.

## 11. Coming from C#

| C# events | DOM events |
| --- | --- |
| `public event EventHandler<ClaimEventArgs> Approved;` | Any event name string: `'claim:approved'` |
| `claim.Approved += OnApproved;` | `el.addEventListener('claim:approved', onApproved)` |
| `claim.Approved -= OnApproved;` | `el.removeEventListener(...)` or `controller.abort()` |
| `Approved?.Invoke(this, args)` | `el.dispatchEvent(new CustomEvent(..., { detail }))` |
| `sender`, `EventArgs` | `e.currentTarget`, `e.detail` / event properties |
| Only the declaring class can raise | Any code can dispatch on any target |
| No propagation | Capture and bubble through the DOM tree |
| `e.Cancel = true` (CancelEventArgs) | `e.preventDefault()` + `cancelable: true` |
| Leak: forgetting `-=` on a long-lived publisher | Same leak: forgetting to remove on `window`/`document` |

Both are synchronous at dispatch time. The memory-leak rule is identical: the **publisher** holds references to **subscribers**, so a long-lived publisher keeps short-lived subscribers alive.

## 12. Practice

**1. Log which phase each listener runs in.** Attach capture and bubble listeners on a `div` containing a `button`, and log `e.eventPhase`.

```js
const div = document.querySelector('div');
const btn = div.querySelector('button');
div.addEventListener('click', e => console.log('div', e.eventPhase), true);
div.addEventListener('click', e => console.log('div', e.eventPhase));
btn.addEventListener('click', e => console.log('btn', e.eventPhase));
// click button → div 1, btn 2, div 3
```

**2. Delegated "copy claim id" handler.** One listener on the table; clicking any `.copy` button inside a row copies that row's `data-id`.

```js
document.querySelector('#claims-table').addEventListener('click', async e => {
  const btn = e.target.closest('.copy');
  if (!btn) return;
  const id = btn.closest('[data-id]').dataset.id;
  await navigator.clipboard.writeText(id);
  btn.textContent = 'Copied';
});
```

**3. Escape-to-close with automatic cleanup.** Write `onEscape(fn)` that returns a function to stop listening.

```js
function onEscape(fn) {
  const controller = new AbortController();
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fn(e); }, { signal: controller.signal });
  return () => controller.abort();
}
const stop = onEscape(() => console.log('closed'));
stop();     // listener removed
```

**4. Custom event with veto.** Dispatch `claim:delete` (cancelable); if a listener prevents it, do not delete.

```js
function requestDelete(row) {
  const allowed = row.dispatchEvent(new CustomEvent('claim:delete', {
    bubbles: true, cancelable: true, detail: { id: row.dataset.id },
  }));
  if (allowed) row.remove();
}
document.addEventListener('claim:delete', e => {
  if (!confirm(`Delete claim ${e.detail.id}?`)) e.preventDefault();
});
```

**5. Count characters live, save on change.** Update a counter on `input`; save to `localStorage` on `change`.

```js
const notes = document.querySelector('#notes');
const counter = document.querySelector('#count');
notes.addEventListener('input', () => { counter.textContent = `${notes.value.length}/500`; });
notes.addEventListener('change', () => localStorage.setItem('claim-notes', notes.value));
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `addEventListener` allows multiple listeners; `onclick =` allows only one.
- Options: `once` (auto-remove), `passive` (no `preventDefault`, smoother scroll), `capture` (run on the way down), `signal` (remove via `AbortController`).
- `removeEventListener` needs the same function reference and same `capture` flag.
- `e.target` = where the event started; `e.currentTarget` = where the running listener is attached.
- Phases: capture (window → target) → target → bubble (target → window). `focus`, `blur`, `mouseenter`, `mouseleave` do not bubble.
- `preventDefault()` cancels the browser's default action; `stopPropagation()` stops travel. They are independent.
- Delegation: one listener on a parent + `e.target.closest(selector)`; handles dynamically added children.
- Use `e.key` for meaning, `e.code` for physical position. Prefer pointer events over mouse/touch.
- `input` fires on every change; `change` fires on commit (blur for text, immediately for select/checkbox).
- `CustomEvent` carries data in `detail`; set `bubbles: true` for delegation; `dispatchEvent` is synchronous and returns `false` if cancelled.
- Remove listeners on long-lived targets (`window`, `document`) to avoid leaks.
- Debounce `input` for search; throttle `scroll`/`pointermove`.

**Cheat sheet**

```js
el.addEventListener('click', fn);                         // bubble phase
el.addEventListener('click', fn, { capture: true });      // capture phase
el.addEventListener('click', fn, { once: true });         // auto-remove
el.addEventListener('scroll', fn, { passive: true });     // cannot preventDefault
const ac = new AbortController();
el.addEventListener('click', fn, { signal: ac.signal }); ac.abort();   // remove
el.removeEventListener('click', fn);                      // same fn + capture

e.target; e.currentTarget; e.eventPhase; e.isTrusted;
e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();

parent.addEventListener('click', e => {                   // delegation
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.closest('[data-id]').dataset.id;
});

el.dispatchEvent(new CustomEvent('claim:approved', { detail: { id: 1002 }, bubbles: true }));

const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
```

**Checklist**

- [ ] Explain all four `addEventListener` options and when to use each
- [ ] Draw the capture → target → bubble path for a click in a table
- [ ] Explain `target` vs `currentTarget` with a nested element
- [ ] Explain the difference between `preventDefault` and `stopPropagation`
- [ ] Write a delegated handler using `closest('[data-id]')`
- [ ] Choose between `input` and `change` for a given UI
- [ ] Dispatch and listen for a `CustomEvent` with `detail`
- [ ] Remove a group of listeners with one `AbortController`
- [ ] Write a `debounce` function from memory

**Interview questions (short answers)**

1. **What is event bubbling?** After reaching the target, the event travels back up through each ancestor, triggering their listeners for that event type.
2. **What is event capturing?** The first phase, where the event travels from `window` down to the target; listeners registered with `capture: true` run here.
3. **`target` vs `currentTarget`?** `target` is the element that originated the event; `currentTarget` is the element whose listener is currently running.
4. **`preventDefault` vs `stopPropagation`?** The first cancels the browser's default action; the second stops the event reaching other elements. Neither implies the other.
5. **What is event delegation and why use it?** One listener on a common ancestor handles events from many children by inspecting `e.target`; fewer listeners and it covers dynamically added elements.
6. **Why use `closest()` in delegation?** The click may land on a child of the element you care about; `closest()` walks up to the matching ancestor (or the target itself).
7. **What does `passive: true` do?** Tells the browser the listener won't call `preventDefault()`, so scrolling can start immediately.
8. **How do you remove an anonymous listener?** You can't with `removeEventListener`; use `{ signal }` with an `AbortController` or `{ once: true }`, or keep a named reference.
9. **Which common events don't bubble?** `focus`, `blur`, `mouseenter`, `mouseleave`, `load`; use `focusin`/`focusout` or capture for delegation.
10. **`input` vs `change`?** `input` fires on every edit; `change` fires when the value is committed (blur for text fields, immediately for selects/checkboxes).
11. **How do you pass data with a custom event?** `new CustomEvent(name, { detail: data })` and read `e.detail` in the listener.
12. **Is `dispatchEvent` synchronous?** Yes, all listeners run before it returns; it returns `false` if a cancelable event was prevented.
13. **What does `return false` do in an `addEventListener` handler?** Nothing; it only works for inline/property handlers.
14. **`e.key` vs `e.code`?** `key` is the produced value (layout-aware, e.g. "a"); `code` is the physical key ("KeyA").
15. **How can event listeners cause memory leaks?** A listener on a long-lived target keeps its closure (and the DOM/data it references) alive until removed.
