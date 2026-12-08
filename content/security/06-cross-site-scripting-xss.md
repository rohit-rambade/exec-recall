# Cross-Site Scripting (XSS)

How attacker-controlled data ends up running as script in your users' browsers (stored, reflected and DOM-based XSS), why it is so damaging for the Claims Portals, and how to prevent it with context-aware encoding, safe framework defaults in Razor, Angular and React, sanitisation, CSP, Trusted Types and testing.

## 1. How XSS Works

XSS is injection into a **web page**: untrusted data is placed into HTML (or JavaScript, or a URL) in a way the browser interprets as **code**. The script then runs with the full privileges of your site's origin, as the logged-in user.

```text
Developer intends:   <td>{patient name}</td>
Data stored:         <img src=x onerror=alert(1)>
Browser builds:      <td><img src=x onerror=alert(1)></td>
                          ^ a real element; the onerror handler runs
```

The Claims example: a hospital clerk registers a patient whose "name" is `<img src=x onerror=alert(1)>`. If the Claims Portal renders names as raw HTML, the script runs in the browser of **every officer and admin** who opens that patient's claim.

In the OWASP Top 10 (2021) XSS is part of **A03 Injection**. Test payloads in this page are minimal (`alert(1)`) and should only be used against your own local build or systems you are authorised to test.

## 2. The Three Types

| Type | Where the payload lives | How it reaches the victim | Claims example |
| --- | --- | --- | --- |
| **Stored** (persistent) | In your database | Every user who views the data | Patient name `<img src=x onerror=alert(1)>` saved via `POST /api/claims`, shown in the claims list |
| **Reflected** | In the request (URL, form) | Victim clicks a crafted link; server echoes input into the response | `/claims/search?q=<script>alert(1)</script>` and a Razor page writes "No results for {q}" unencoded |
| **DOM-based** | In the browser only (URL fragment, `postMessage`, `localStorage`) | Client-side JS reads it and writes it to a dangerous sink | Plain JS reads `location.hash` and sets `element.innerHTML` to it |

```mermaid
sequenceDiagram
    participant A as Malicious clerk
    participant API as Claims API
    participant DB as TechNotesDb
    participant O as Officer's browser
    A->>API: POST /api/claims (patientName contains img onerror)
    API->>DB: INSERT (stored as data, no problem yet)
    O->>API: GET /api/claims
    API-->>O: JSON with the same name
    O->>O: Portal renders name with innerHTML: script runs as officer
```

Note in the diagram that the API and database did nothing "wrong" by storing the string; the vulnerability is at the **output** step. XSS is fixed where data is **rendered**.

**Sources and sinks (DOM XSS vocabulary)**

- **Source:** where attacker data enters JS: `location.search`, `location.hash`, `document.referrer`, `postMessage` data, API responses, `localStorage`.
- **Sink:** where data becomes code or markup: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `setTimeout("string")`, `element.src`/`href` with `javascript:`, jQuery `$(html)`/`.html()`.

## 3. Why XSS Is So Dangerous

Script injected into the Claims Portal runs **as the officer** in their browser. It can:

- **Read tokens** stored in `localStorage`/`sessionStorage` or JS-readable cookies and send them elsewhere (session hijacking).
- **Act as the user** even without stealing anything: call `POST /api/claims/1002/approve` with the officer's credentials, because the request comes from the real origin.
- **Read data on screen or via the API**: every patient name, DOB and claim amount the officer can see.
- **Change the page**: show a fake "session expired, enter your password" form (credential phishing on your own domain).
- **Spread**: write more payloads into other records (a stored XSS "worm").

`HttpOnly` cookies stop script from *reading* the session cookie, but **not** from making requests with it. XSS defeats CSRF protections too, because the script can read anti-forgery tokens from the page. That is why preventing XSS matters more than any single mitigation after the fact.

## 4. Output Encoding by Context

The core defence is **encode untrusted data for the exact context where it is placed**, so the browser treats it as text. The correct encoding differs by context:

| Context | Example | Encode with | Dangerous characters handled |
| --- | --- | --- | --- |
| HTML body | `<td>NAME</td>` | HTML encoding | `<` `>` `&` `"` `'` become `&lt;` `&gt;` `&amp;` `&quot;` `&#x27;` |
| HTML attribute (quoted) | `<input value="NAME">` | HTML attribute encoding; **always quote attributes** | Quotes, `&`, `<` |
| JavaScript string | `<script>var n = 'NAME';</script>` | JavaScript string encoding (`'`, `\x3C`) | Quotes, backslash, `<` (to avoid `</script>`) |
| URL parameter | `<a href="/claims?patient=NAME">` | URL (percent) encoding of the parameter value | `&` `=` `?` `#` spaces, etc. |
| Whole URL | `<a href="URL">` | Validate scheme is `https:`/`http:` (or relative), **then** attribute-encode | `javascript:` and `data:` schemes |
| CSS | `style="color: VALUE"` | Avoid untrusted data in CSS; allow-list values | |

Some contexts can **never** be made safe with encoding: event handler attributes (`onclick="..."` with data inside), `<script>` blocks built from strings, `eval`. Don't put untrusted data there at all; pass data via `data-*` attributes or JSON and read it with safe APIs.

**.NET encoders (`System.Text.Encodings.Web`)**

```csharp
using System.Text.Encodings.Web;

string name = "<img src=x onerror=alert(1)>";
HtmlEncoder.Default.Encode(name);        // &lt;img src=x onerror=alert(1)&gt;
JavaScriptEncoder.Default.Encode(name);  // <img src=x onerror=alert(1)>
UrlEncoder.Default.Encode(name);         // %3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E
```

You rarely call these directly because the frameworks below do it for you, but they are useful when generating HTML emails or other markup by hand.

**Encode on output, not on input.** Storing `&lt;img...` in the database breaks APIs, search, exports and double-encodes in Angular/React. Store the raw value; encode where it is rendered.

## 5. Razor (ASP.NET Core MVC / Razor Pages / Blazor)

**Safe by default:** `@expression` HTML-encodes.

```html
@* SAFE: rendered as text *@
<td>@Model.PatientName</td>
<input value="@Model.PatientName" />           @* attribute is quoted and encoded *@
<a href="/claims?patient=@Uri.EscapeDataString(Model.PatientName)">Claims</a>
```

**Vulnerable: `Html.Raw` and `HtmlString` turn encoding off**

```html
@* VULNERABLE: patient name output as markup *@
<td>@Html.Raw(Model.PatientName)</td>

@* VULNERABLE: building HTML in C# and marking it safe *@
@{ var label = new HtmlString("<b>" + Model.PatientName + "</b>"); }
@label

@* VULNERABLE: data inside a script block via Raw *@
<script>var patient = '@Html.Raw(Model.PatientName)';</script>
```

**Fixed**

```html
<td><b>@Model.PatientName</b></td>              @* markup in the template, data encoded *@

@* Pass data to JS via a data attribute and read it with dataset/textContent *@
<div id="claim" data-patient="@Model.PatientName"></div>

@* Or serialise as JSON; ASP.NET Core's JSON helper escapes HTML-sensitive characters *@
<script>const claim = @Json.Serialize(Model.Summary);</script>
```

Only use `Html.Raw` for HTML **you** generated from trusted templates, or for user HTML that has gone through a sanitiser (section 9). Search for `Html.Raw` and `HtmlString` in code review.

**Blazor:** `@value` is encoded; `MarkupString` is the equivalent of `Html.Raw` and needs the same care.

## 6. Angular

**Safe by default**

- Interpolation `{{ claim.patientName }}` and property binding `[textContent]` render text.
- `[innerHTML]` is passed through Angular's **DomSanitizer**, which strips scripts, event handlers and dangerous URLs (it logs a warning in development when it removes something).
- URL bindings (`[href]`, `[src]`) are sanitised: `javascript:` URLs are replaced with `unsafe:...`.

```ts
@Component({
  selector: 'app-claim-row',
  template: `
    <td>{{ claim.patientName }}</td>                  <!-- SAFE: text -->
    <td [innerHTML]="claim.notesHtml"></td>           <!-- sanitised by Angular -->
    <a [href]="claim.documentUrl">Document</a>       <!-- javascript: blocked -->
  `,
})
export class ClaimRowComponent {
  @Input({ required: true }) claim!: ClaimDto;
}
```

**Vulnerable: bypassing the sanitiser with user data**

```ts
// VULNERABLE: tells Angular "trust this", then binds user-controlled HTML
this.notes = this.sanitizer.bypassSecurityTrustHtml(claim.notesHtml);

// VULNERABLE: direct DOM access skips Angular entirely
this.el.nativeElement.innerHTML = claim.patientName;
```

`bypassSecurityTrustHtml`, `bypassSecurityTrustUrl`, `bypassSecurityTrustResourceUrl`, `bypassSecurityTrustScript` and `bypassSecurityTrustStyle` are for values your code fully controls. Never pass API data through them unsanitised; sanitise with DOMPurify first if you must. Also avoid `ElementRef.nativeElement.innerHTML`, `Renderer2.setProperty(el, 'innerHTML', ...)` with user data, and server-side template injection (never build Angular templates from user input). The Angular section's "Security in Angular" page covers more.

## 7. React

**Safe by default:** JSX expressions are escaped.

```tsx
// SAFE: rendered as text, the <img> appears literally on screen
<td>{claim.patientName}</td>
```

**Vulnerable**

```tsx
// VULNERABLE: the name prop says it all
<td dangerouslySetInnerHTML={{ __html: claim.notesHtml }} />

// VULNERABLE: user-controlled URL can be javascript:alert(1)
<a href={claim.documentUrl}>Document</a>

// VULNERABLE: bypassing React with refs
ref.current!.innerHTML = claim.patientName;
```

**Fixed**

```tsx
import DOMPurify from 'dompurify';

// Rich HTML only after sanitising
<td dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(claim.notesHtml) }} />

// URLs: allow only http(s) or relative
function safeUrl(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
  } catch {
    return '#';
  }
}
<a href={safeUrl(claim.documentUrl)}>Document</a>
```

Recent React versions warn about or block `javascript:` URLs in `href`, but don't rely on that alone; validate URLs yourself. Use the ESLint rule `react/no-danger` to flag `dangerouslySetInnerHTML` in review. More in the React section's security pages and Front-End Security (Angular & React).

## 8. Vanilla JavaScript: `textContent` vs `innerHTML`

**Vulnerable: DOM XSS from the URL**

```js
// claims.html#Ravi Kumar  -> shows "Results for Ravi Kumar"
const term = decodeURIComponent(location.hash.slice(1));
document.getElementById('title').innerHTML = `Results for ${term}`;   // VULNERABLE sink

// Building table rows with string HTML
tbody.innerHTML += `<tr><td>${claim.patientName}</td><td>${claim.amount}</td></tr>`;  // VULNERABLE
```

**Fixed: use text APIs and create elements**

```js
document.getElementById('title').textContent = `Results for ${term}`;   // SAFE: text only

const row = document.createElement('tr');
const name = document.createElement('td');
name.textContent = claim.patientName;                                   // SAFE
const amount = document.createElement('td');
amount.textContent = claim.amount.toLocaleString('en-IN');
row.append(name, amount);
tbody.append(row);
```

| Prefer | Avoid with untrusted data |
| --- | --- |
| `textContent`, `innerText` | `innerHTML`, `outerHTML`, `insertAdjacentHTML` |
| `createElement` + `append` | `document.write`, `document.writeln` |
| `setAttribute` for safe attributes (`title`, `alt`, `data-*`) | `setAttribute('on...')`, `href`/`src` with unchecked URLs |
| `JSON.parse` | `eval`, `new Function`, `setTimeout('string')` |
| `URL` object to validate links | jQuery `$(userString)`, `.html()` |

`postMessage` handlers must check `event.origin` against an allow-list before using `event.data`. The "Security in JavaScript" page in the JavaScript section has more DOM examples.

## 9. Sanitising Rich HTML

Sometimes users legitimately need formatting, for example claim notes with bold text and lists. Encoding would show the tags literally, so you **sanitise**: parse the HTML and keep only an allow-list of safe elements and attributes.

**Browser: DOMPurify**

```ts
import DOMPurify from 'dompurify';

const clean = DOMPurify.sanitize(claim.notesHtml, {
  ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'ul', 'ol', 'li', 'p', 'br'],
  ALLOWED_ATTR: [],                    // no attributes at all for notes
});
notesEl.innerHTML = clean;
```

**Server: HtmlSanitizer for .NET (`HtmlSanitizer` NuGet package, namespace `Ganss.Xss`)**

```csharp
using Ganss.Xss;

var sanitizer = new HtmlSanitizer();
sanitizer.AllowedTags.Clear();
foreach (var t in new[] { "b", "i", "em", "strong", "ul", "ol", "li", "p", "br" })
    sanitizer.AllowedTags.Add(t);
sanitizer.AllowedAttributes.Clear();

string safeNotes = sanitizer.Sanitize(request.NotesHtml);
// "<p>Follow-up <b>required</b><img src=x onerror=alert(1)></p>" -> "<p>Follow-up <b>required</b></p>"
```

**Rules**

- Use a maintained library. Never write your own regex-based "strip `<script>`" filter; HTML parsing has too many edge cases.
- Allow-list tags and attributes; do not block-list.
- Sanitise **close to output** (or at both input and output). If you sanitise on input, remember other consumers of the API (mobile apps, exports) may still need to encode.
- Keep sanitiser libraries updated; bypasses are found and fixed.
- Consider whether you need HTML at all: Markdown rendered by a safe renderer with HTML disabled is often simpler.

## 10. `javascript:` URLs and Other URL Pitfalls

Any place you put a user-supplied URL (`href`, `src`, `action`, `formaction`, `window.location`) can run script if the scheme is `javascript:`.

```js
// VULNERABLE: "Return to" link from the query string
const returnUrl = new URLSearchParams(location.search).get('returnUrl');
link.href = returnUrl;                  // returnUrl=javascript:alert(1)

// FIXED: allow only same-origin relative paths
function safeReturnUrl(value) {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/claims';
  return value;
}
link.href = safeReturnUrl(returnUrl);
```

In ASP.NET Core use `Url.IsLocalUrl(returnUrl)` or `LocalRedirect(returnUrl)` for redirects (this also prevents open redirects). Also be careful with `data:` URLs and with `target="_blank"` links to untrusted sites (modern browsers default to `noopener`, but adding `rel="noopener noreferrer"` is harmless).

## 11. Defence in Depth: CSP, Trusted Types and Cookie Flags

These reduce the impact or likelihood of XSS but **do not replace** encoding and safe APIs.

**Content Security Policy (CSP)**

A response header that tells the browser which scripts may run. A strict policy blocks inline scripts and event handlers, so an injected `<img onerror=...>` doesn't execute.

```http
Content-Security-Policy: script-src 'self' 'nonce-r4nd0m'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

Details (nonces, hashes, `strict-dynamic`, report-only mode, rolling it out in Angular and React apps) are on the Content Security Policy & Security Headers page.

**Trusted Types**

A browser feature, enabled through CSP, that makes dangerous DOM sinks like `innerHTML` reject plain strings. Code must pass a `TrustedHTML` object created by a named policy, so all HTML insertion goes through a few reviewed places.

```http
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types dompurify angular
```

```js
const policy = trustedTypes.createPolicy('dompurify', {
  createHTML: (input) => DOMPurify.sanitize(input),
});
notesEl.innerHTML = policy.createHTML(claim.notesHtml);   // allowed
notesEl.innerHTML = claim.notesHtml;                      // throws when enforced
```

Angular has built-in Trusted Types support. Support started in Chromium-based browsers and has been spreading; check current browser compatibility before relying on it, and use report-only mode first.

**Cookie flags and token storage**

- Session cookies: `HttpOnly` (script can't read), `Secure`, `SameSite=Lax` or `Strict`.
- Tokens in `localStorage` can be read by any injected script. Many teams use a Backend-for-Frontend (BFF) with `HttpOnly` cookies instead; see JWT Security and Front-End Security (Angular & React).
- Remember: `HttpOnly` limits token theft, but XSS can still act as the user while the page is open.

## 12. How to Test Your App for XSS

Only against your own local build or systems you are authorised to test.

**Manual check with test data**

1. In a local environment with synthetic data, create a patient or claim note with a harmless marker payload such as `<img src=x onerror=alert(1)>` or `"><b>xss-test</b>`.
2. Visit every screen that shows that field: claims list, claim detail, search results, exports, emails, admin pages, both the Angular and React portals.
3. Expected: the text appears literally. Bold text or an alert box means a vulnerable sink.

**Automated component tests**

```ts
// Angular (TestBed)
it('renders patient names as text', () => {
  const fixture = TestBed.createComponent(ClaimRowComponent);
  fixture.componentRef.setInput('claim', { patientName: '<img src=x onerror=alert(1)>' } as ClaimDto);
  fixture.detectChanges();
  const cell: HTMLElement = fixture.nativeElement.querySelector('td');
  expect(cell.textContent).toContain('<img src=x onerror=alert(1)>');
  expect(cell.querySelector('img')).toBeNull();
});
```

```tsx
// React Testing Library
it('renders patient names as text', () => {
  render(<ClaimRow claim={{ patientName: '<img src=x onerror=alert(1)>' } as ClaimDto} />);
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  expect(document.querySelector('img')).toBeNull();
});
```

```csharp
// Server-side sanitiser test
[Fact]
public void Sanitizer_removes_event_handlers()
{
    var result = NotesSanitizer.Sanitize("<p>ok<img src=x onerror=alert(1)></p>");
    Assert.DoesNotContain("onerror", result);
    Assert.Contains("<p>ok", result);
}
```

**Static checks**

```bash
# Dangerous sinks and bypasses
grep -rnE "Html\.Raw|new HtmlString|MarkupString" --include=*.cshtml --include=*.razor --include=*.cs src/
grep -rnE "bypassSecurityTrust|nativeElement\.innerHTML|dangerouslySetInnerHTML|\.innerHTML *=|insertAdjacentHTML|document\.write|eval\(" src/
```

ESLint plugins (`react/no-danger`, `eslint-plugin-no-unsanitized`) and SAST tools (Semgrep, CodeQL) automate this; see Security Testing: SAST, DAST & Code Review.

**DAST:** an ZAP active scan against `https://localhost:5001` (or your local portal URL) finds many reflected XSS issues. Stored and DOM-based XSS are harder for scanners; ZAP's DOM XSS add-on and manual testing help. Browser dev tools' console will also report CSP and Trusted Types violations during testing.

## 13. Practice

1. **Spot the vulnerability (Razor).**
   ```html
   <p>No results for @Html.Raw(Context.Request.Query["q"])</p>
   ```
   *Answer:* Reflected XSS: query string rendered without encoding. Use `@Context.Request.Query["q"]` (encoded).
2. **Spot the vulnerability (Angular).**
   ```ts
   this.preview = this.sanitizer.bypassSecurityTrustHtml(this.form.value.notes);
   ```
   *Answer:* User input marked as trusted, so Angular's sanitiser is skipped. Bind `[innerHTML]="form.value.notes"` (Angular sanitises) or sanitise with DOMPurify first.
3. **Spot the vulnerability (vanilla JS).**
   ```js
   window.addEventListener('message', e => { banner.innerHTML = e.data.text; });
   ```
   *Answer:* DOM XSS: no `event.origin` check and an `innerHTML` sink. Check origin against an allow-list and use `textContent`.
4. **Which type?** A patient name with `<script>` is saved and later runs in an admin's browser on the reports page.
   *Answer:* Stored XSS. Fix at the reports page's output (encoding), not by trusting the API to reject it.
5. **True or false:** "Our JWT is in an `HttpOnly` cookie, so XSS can't hurt us."
   *Answer:* False. Injected script can't read the cookie, but it can send requests (approve claims, read data) as the user while the page is open.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- XSS = untrusted data interpreted as HTML/JS in the browser; the script runs as the logged-in user.
- Types: stored (database), reflected (request echoed), DOM-based (client-side source to sink).
- Fix at output: context-aware encoding (HTML, attribute, JS, URL); store raw data.
- Razor `@`, Angular interpolation and React JSX encode by default. `Html.Raw`, `HtmlString`, `MarkupString`, `bypassSecurityTrust*`, `dangerouslySetInnerHTML` and `innerHTML` turn the protection off.
- Use `textContent` and `createElement` in vanilla JS.
- Need rich HTML? Sanitise with an allow-list library (DOMPurify, HtmlSanitizer), never regex.
- Validate URL schemes; block `javascript:`; use `Url.IsLocalUrl`/`LocalRedirect` for return URLs.
- CSP, Trusted Types and `HttpOnly` cookies are defence in depth, not the fix.
- Test with harmless marker payloads in your own local environment, component tests, grep/SAST for sinks, and ZAP.

**Cheat sheet**

```text
Razor     @value (safe)            Html.Raw / HtmlString / MarkupString (danger)
Angular   {{ value }} (safe)       [innerHTML] (sanitised)   bypassSecurityTrust* (danger)
React     {value} (safe)           dangerouslySetInnerHTML (danger, sanitise first)
Vanilla   textContent, createElement (safe)    innerHTML, insertAdjacentHTML, document.write, eval (danger)
.NET      HtmlEncoder / JavaScriptEncoder / UrlEncoder .Default.Encode(x)
Sanitise  DOMPurify.sanitize(html, { ALLOWED_TAGS: [...] })  |  new Ganss.Xss.HtmlSanitizer().Sanitize(html)
URLs      allow https:/http:/relative only; Url.IsLocalUrl(returnUrl); LocalRedirect(returnUrl)
Depth     CSP script-src 'self' 'nonce-...'; object-src 'none'; base-uri 'none'
          require-trusted-types-for 'script'
Cookies   HttpOnly; Secure; SameSite=Lax/Strict
Test      <img src=x onerror=alert(1)> in local test data -> must render as text
```

**Checklist**

- [ ] All user data is rendered through framework encoding (`@`, `{{ }}`, JSX)
- [ ] No `Html.Raw`, `bypassSecurityTrust*`, `dangerouslySetInnerHTML` or `innerHTML` with unsanitised user data
- [ ] Rich HTML is sanitised with an allow-list library
- [ ] Data passed to scripts via `data-*` attributes or encoded JSON, not string-built `<script>` blocks
- [ ] User-supplied URLs restricted to safe schemes; redirects use `LocalRedirect`
- [ ] `postMessage` handlers check `event.origin`
- [ ] CSP deployed (report-only first), Trusted Types considered
- [ ] Session cookies are `HttpOnly`, `Secure`, `SameSite`
- [ ] Component tests render a marker payload as text; lint rules flag dangerous sinks

**Interview questions (short answers)**

1. **What is XSS?** An injection flaw where untrusted data is rendered into a page as code, so attacker script runs in other users' browsers on your origin.
2. **Stored vs reflected vs DOM XSS?** Stored: payload saved on the server and shown to others. Reflected: payload in a request echoed back immediately. DOM: client-side JS moves data from a source to a dangerous sink without the server involved.
3. **What is the main defence?** Context-aware output encoding, plus using framework defaults and safe DOM APIs.
4. **Why encode on output rather than input?** The correct encoding depends on the output context, and encoding on input corrupts data for other uses and causes double-encoding.
5. **Is Razor safe from XSS?** `@` expressions are HTML-encoded by default; `Html.Raw` and `HtmlString` bypass it.
6. **How does Angular protect against XSS?** Interpolation renders text; `[innerHTML]` and URL bindings are sanitised by DomSanitizer; `bypassSecurityTrust*` disables that.
7. **What is `dangerouslySetInnerHTML`?** React's way to insert raw HTML; it bypasses JSX escaping, so content must be sanitised.
8. **`textContent` vs `innerHTML`?** `textContent` sets text only; `innerHTML` parses markup and can run injected handlers.
9. **When do you sanitise instead of encode?** When users must be allowed some HTML formatting; use an allow-list sanitiser like DOMPurify or HtmlSanitizer.
10. **Does CSP prevent XSS?** It reduces impact by blocking unauthorised scripts, but it's defence in depth; you still must encode output.
11. **What are Trusted Types?** A CSP-enabled browser feature that makes DOM sinks reject plain strings unless they come from an approved policy.
12. **Does `HttpOnly` stop XSS?** No. It stops script reading the cookie, but injected script can still make requests as the user.
13. **What is a `javascript:` URL risk?** A user-controlled link or redirect with the `javascript:` scheme runs script when clicked; allow only safe schemes.
14. **How do you test for XSS in your app?** Put harmless marker payloads in local test data, check every screen, write component tests asserting text rendering, grep/SAST for sinks, and run ZAP against your own build.
