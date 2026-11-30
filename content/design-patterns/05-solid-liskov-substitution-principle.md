# SOLID: Liskov Substitution Principle

The "L" in SOLID: a subtype must be usable anywhere its base type is expected, without surprising the caller. This page covers the definition, the classic Rectangle/Square trap, domain examples from claims and payments, the formal rules, the `NotSupportedException` smell, LSP in the .NET BCL, and fixing violations with smaller interfaces.

## 1. Definition

> If S is a subtype of T, then objects of type T may be replaced with objects of type S without altering any of the desirable properties of the program. (Barbara Liskov, 1987; formalised with Jeannette Wing, 1994)

In plain words: **code written against a base class or interface must keep working, correctly, with every implementation of it.** The caller should never need to know which concrete type it got.

Robert C. Martin's short form:

> Subtypes must be substitutable for their base types.

**Analogy:** a hire-car company promises "a car with automatic transmission". Any car they hand over must start with the key, drive forward in D and stop with the brake pedal. If one model needs a hand crank to start, it isn't a valid substitute, even though it "is a car".

**"Is-a" is not enough.** LSP is about **behaviour**, not taxonomy. A square *is a* rectangle in geometry, a penguin *is a* bird in biology, but in code they may not honour the contracts their base types promise.

**Why it matters**

- Polymorphism only works if every implementation behaves as the contract says.
- Without LSP, callers fill up with `if (x is SpecialCase)` checks, which breaks the Open/Closed Principle.
- Every pattern built on interfaces (Strategy, Decorator, Proxy, Repository) assumes substitutability.

## 2. The Classic Example: Rectangle and Square

```csharp
public class Rectangle
{
    public virtual int Width { get; set; }
    public virtual int Height { get; set; }
    public int Area => Width * Height;
}

public class Square : Rectangle
{
    public override int Width
    {
        get => base.Width;
        set { base.Width = value; base.Height = value; }   // keep sides equal
    }
    public override int Height
    {
        get => base.Height;
        set { base.Width = value; base.Height = value; }
    }
}
```

A caller written against `Rectangle` relies on a reasonable expectation: setting `Width` does not change `Height`.

```csharp
static void Resize(Rectangle r)
{
    r.Width = 5;
    r.Height = 4;
    Console.WriteLine($"Expected 20, got {r.Area}");
}

Resize(new Rectangle());   // Expected 20, got 20
Resize(new Square());      // Expected 20, got 16   <- broken substitution
```

**What went wrong:** `Square` strengthened the base class's invariant (width must equal height) and changed the postcondition of the `Width` setter (it now also changes `Height`). Callers of `Rectangle` can't safely use a `Square`.

**Fixes**

```csharp
// 1) Immutable shapes: no setters, so no broken expectations
public abstract record Shape { public abstract int Area { get; } }
public sealed record Rectangle(int Width, int Height) : Shape { public override int Area => Width * Height; }
public sealed record Square(int Side) : Shape { public override int Area => Side * Side; }

// 2) "Resizing" returns a new object, never mutates in a surprising way
var r = new Rectangle(5, 4);
var bigger = r with { Width = 10 };   // Rectangle(10, 4)
```

The lesson: model what callers **do** with the type, not what the real-world nouns are.

## 3. Domain Examples

### A read-only repository that throws on Save

```csharp
namespace Policies;

public sealed record Policy(string PolicyNo, string Holder, decimal SumInsured);

public interface IPolicyRepository
{
    Task<Policy?> GetAsync(string policyNo);
    Task<IReadOnlyList<Policy>> ListAsync();
    Task SaveAsync(Policy policy);
    Task DeleteAsync(string policyNo);
}

public sealed class SqlPolicyRepository : IPolicyRepository { /* full implementation */ }

// Reads from a reporting replica: writing is not allowed
public sealed class ReadOnlyPolicyRepository(IReplicaDb replica) : IPolicyRepository
{
    public Task<Policy?> GetAsync(string no) => replica.FindAsync(no);
    public Task<IReadOnlyList<Policy>> ListAsync() => replica.AllAsync();

    public Task SaveAsync(Policy p) => throw new NotSupportedException("Replica is read-only");
    public Task DeleteAsync(string no) => throw new NotSupportedException("Replica is read-only");
}
```

Somewhere far away, a perfectly reasonable service:

```csharp
public sealed class PolicyRenewalService(IPolicyRepository repo)
{
    public async Task RenewAsync(string policyNo, decimal newSumInsured)
    {
        var p = await repo.GetAsync(policyNo) ?? throw new KeyNotFoundException();
        await repo.SaveAsync(p with { SumInsured = newSumInsured });   // crashes if the read-only one is injected
    }
}
```

It compiles. DI registration accidentally points at the replica in one environment and renewals fail at run time. The interface promised `SaveAsync` works; the implementation broke that promise. The fix is in section 7.

### A FreeConsultation payment that breaks Refund

```csharp
namespace Payments;

public interface IPayment
{
    string PaymentId { get; }
    decimal AmountInr { get; }
    Task<bool> ChargeAsync();
    Task<decimal> RefundAsync(decimal amountInr);   // returns amount refunded
}

public sealed class CardPayment(string id, decimal amount) : IPayment
{
    public string PaymentId => id;
    public decimal AmountInr => amount;
    public Task<bool> ChargeAsync() => Task.FromResult(true);
    public Task<decimal> RefundAsync(decimal amt) =>
        Task.FromResult(Math.Min(amt, amount));
}

// Hospital offers free first consultations: no money moves
public sealed class FreeConsultationPayment(string id) : IPayment
{
    public string PaymentId => id;
    public decimal AmountInr => 0;
    public Task<bool> ChargeAsync() => Task.FromResult(true);
    public Task<decimal> RefundAsync(decimal amt) =>
        throw new InvalidOperationException("Nothing to refund");   // violation
}
```

The appointment cancellation flow refunds every payment of a cancelled appointment:

```csharp
foreach (var p in appointment.Payments)
    await p.RefundAsync(p.AmountInr);    // throws for free consultations
```

The tempting "fix" makes things worse:

```csharp
foreach (var p in appointment.Payments)
{
    if (p is FreeConsultationPayment) continue;   // caller now knows subtypes: breaks OCP
    await p.RefundAsync(p.AmountInr);
}
```

**Better fixes:** make the behaviour honour the contract (`RefundAsync(0)` on a zero-value payment legitimately returns `0`; refunding nothing is not an error), or don't model a free consultation as a payment at all, or split the interface so only refundable payments expose `RefundAsync` (section 7).

## 4. The Rules of Substitutability

Formal LSP (from Liskov and Wing, and Meyer's Design by Contract) gives concrete rules. A subtype must:

| Rule | Meaning | Violation example |
| --- | --- | --- |
| **Preconditions cannot be strengthened** | Subtype must accept every input the base accepts | Base accepts any amount > 0; subtype throws for amounts > 50,000 |
| **Postconditions cannot be weakened** | Subtype must guarantee at least what the base guarantees | Base `Save` guarantees persistence; subtype silently does nothing |
| **Invariants must be preserved** | Rules that are always true for the base stay true | `Square` forces Width == Height, breaking Rectangle's independent sides |
| **No new exceptions** | Don't throw exception types callers of the base don't expect | `NotSupportedException` from `Save`; `InvalidOperationException` from `Refund` |
| **History constraint** | Subtype mustn't allow state changes the base forbids | Base `ImmutableClaim` never changes; subtype adds a setter |

Plus the type-system rules C# already enforces for you: **contravariant parameters** and **covariant return types** (C# 9 supports covariant returns on overrides; generic `in`/`out` on interfaces and delegates).

### Preconditions

```csharp
public interface IClaimPayoutService
{
    /// <summary>Pays any approved amount greater than zero.</summary>
    Task PayAsync(int claimId, decimal amount);
}

// Violation: strengthens the precondition
public sealed class UpiPayoutService : IClaimPayoutService
{
    public Task PayAsync(int claimId, decimal amount)
    {
        if (amount > 100_000) throw new ArgumentException("UPI limit exceeded");   // base never said this
        return Task.CompletedTask;
    }
}
```

**Fix:** either the contract states the limit (and every implementation and caller respects it), or the UPI implementation handles large amounts itself (split into several transfers, fall back to NEFT), or callers ask first via a capability (`MaxAmount`, `CanPay(amount)`) that's **part of the contract**.

### Postconditions

```csharp
public interface IAuditLog { Task WriteAsync(string entry); }   // promise: entry is recorded

// Violation: weakens the postcondition by silently dropping entries
public sealed class SampledAuditLog : IAuditLog
{
    private int _n;
    public Task WriteAsync(string entry) => ++_n % 10 == 0 ? Persist(entry) : Task.CompletedTask;
    private Task Persist(string e) => Task.CompletedTask;
}
```

A sampled *logger* may be fine; a sampled *audit log* is not, because the contract (compliance) says every entry is recorded. The contract, not the name, decides.

### Invariants and history

```csharp
public class Claim
{
    public decimal Amount { get; }
    public decimal ApprovedAmount { get; protected set; }
    // Invariant: ApprovedAmount <= Amount
}

// Violation: a "goodwill" subtype that approves more than claimed
public class GoodwillClaim : Claim
{
    public void ApproveWithBonus(decimal bonus) => ApprovedAmount = Amount + bonus;   // breaks the invariant
}
```

Reports that compute `Amount - ApprovedAmount` as "savings" now show negative numbers. Model the bonus separately (a `GoodwillPayment`) instead of breaking the claim's invariant.

### Exceptions

Callers write `catch` blocks for the exceptions the contract documents. A subtype that throws something new (or throws where the base never throws) escapes those handlers. Document exceptions on the interface (XML `<exception>` tags), and keep implementations within them.

## 5. The NotSupportedException Smell

```csharp
public void Save(Policy p) => throw new NotSupportedException();
```

This line is the most common visible LSP violation. It almost always means **the interface is too wide** for this implementation (an Interface Segregation problem) or **inheritance was used just to reuse code**.

**How to react when you see it**

1. Ask: does any caller of the base type call this member? If yes, those callers can crash with this implementation. Real violation.
2. Is there a capability flag in the contract (`CanWrite`, `IsReadOnly`, `CanSeek`) that callers check first? If yes, it's a documented, if clumsy, part of the contract (see section 6).
3. Otherwise split the interface or stop inheriting.

**Other disguises of the same smell**

```csharp
public override void Validate() { }                        // empty override that skips a required step
public override decimal Calculate() => 0;                  // dummy result to satisfy the compiler
public void Send(string msg) { /* not applicable */ }      // silently doing nothing
if (service is LegacyService) { ... }                      // callers checking concrete types
```

Silent no-ops are often worse than exceptions: nothing crashes, the data is just wrong.

## 6. LSP in .NET

The BCL contains famous examples, some deliberate trade-offs.

### `ReadOnlyCollection<T>` and arrays implementing `IList<T>`

```csharp
IList<string> hospitals = new ReadOnlyCollection<string>(["City Care", "Sunrise"]);
Console.WriteLine(hospitals.IsReadOnly);   // True
hospitals.Add("Apollo");                    // NotSupportedException

IList<int> arr = new int[3];
arr[0] = 5;                                 // fine
arr.Add(4);                                 // NotSupportedException: arrays are fixed size
```

`IList<T>` (through `ICollection<T>`) includes `Add`, `Remove` and `Clear`, but also an `IsReadOnly` property. Microsoft documented that writes may throw when `IsReadOnly` is true, so technically the contract allows it. In practice it's a known design weakness: any method taking `IList<T>` and calling `Add` can blow up. That's why .NET 4.5 added **`IReadOnlyList<T>`** and **`IReadOnlyCollection<T>`**, which simply don't have write members.

```csharp
// Ask only for what you need
public decimal TotalClaimed(IReadOnlyList<Claim> claims) => claims.Sum(c => c.Amount);
```

### `Stream.CanSeek`, `CanRead`, `CanWrite`

```csharp
Stream s = httpResponse.Content.ReadAsStream();
if (s.CanSeek) s.Position = 0;       // network streams usually can't seek
else { /* buffer into a MemoryStream first */ }
```

`Stream` is one big abstract class; `NetworkStream` throws `NotSupportedException` from `Seek` and `Length`. The `Can*` properties are the "capability query" workaround: the contract says "check before calling". It works, but every caller must remember to check, which is exactly what a better-segregated design would avoid. Modern APIs prefer narrow types such as `PipeReader`/`PipeWriter`.

### Others to know

| Type | LSP note |
| --- | --- |
| `ICollection<T>.IsReadOnly` | Capability flag; writes throw when true |
| `Array` as `IList` | Fixed size: `Add`/`Remove` throw |
| `ImmutableList<T>` as `IList<T>` | Mutators throw; use its own `Add` that returns a new list |
| `IEnumerable<T>` | Some sequences can only be enumerated once (e.g. from a `DataReader`); callers enumerating twice break |
| `Equals`/`GetHashCode` overrides | Must keep the contract (equal objects, equal hashes), or `Dictionary` misbehaves |
| `IDisposable.Dispose` | Contract says it's safe to call more than once; implementations that throw on the second call violate it |

## 7. Fixing Violations with Smaller Interfaces

Most LSP violations are fixed by **making the abstraction match the real capabilities**. Split the wide interface into role interfaces (this is the Interface Segregation Principle) so no class promises something it can't do.

### The policy repository

```csharp
public interface IPolicyReader
{
    Task<Policy?> GetAsync(string policyNo);
    Task<IReadOnlyList<Policy>> ListAsync();
}

public interface IPolicyWriter
{
    Task SaveAsync(Policy policy);
    Task DeleteAsync(string policyNo);
}

public sealed class SqlPolicyRepository : IPolicyReader, IPolicyWriter { /* both */ }
public sealed class ReplicaPolicyRepository(IReplicaDb replica) : IPolicyReader { /* read only, honestly */ }

// Consumers ask for exactly what they use
public sealed class PolicyReportService(IPolicyReader reader) { /* can use primary or replica */ }
public sealed class PolicyRenewalService(IPolicyReader reader, IPolicyWriter writer) { /* needs both */ }
```

```csharp
builder.Services.AddScoped<SqlPolicyRepository>();
builder.Services.AddScoped<IPolicyWriter>(sp => sp.GetRequiredService<SqlPolicyRepository>());
builder.Services.AddScoped<IPolicyReader, ReplicaPolicyRepository>();   // reports hit the replica
```

Now injecting the replica where writing is needed is a **compile-time** (well, startup) problem, not a production crash: no class implements `IPolicyWriter` dishonestly.

### The payments

```csharp
public interface IPayment
{
    string PaymentId { get; }
    decimal AmountInr { get; }
    Task<bool> ChargeAsync();
}

public interface IRefundablePayment : IPayment
{
    Task<decimal> RefundAsync(decimal amountInr);
}

public sealed class CardPayment(string id, decimal amount) : IRefundablePayment
{
    public string PaymentId => id;
    public decimal AmountInr => amount;
    public Task<bool> ChargeAsync() => Task.FromResult(true);
    public Task<decimal> RefundAsync(decimal amt) => Task.FromResult(Math.Min(amt, amount));
}

public sealed class FreeConsultationPayment(string id) : IPayment
{
    public string PaymentId => id;
    public decimal AmountInr => 0;
    public Task<bool> ChargeAsync() => Task.FromResult(true);
}

// Cancellation refunds only what can be refunded, without knowing concrete types
List<IPayment> payments = [new CardPayment("P1", 1_500), new FreeConsultationPayment("P2")];
decimal refunded = 0;
foreach (var p in payments.OfType<IRefundablePayment>())
    refunded += await p.RefundAsync(p.AmountInr);
Console.WriteLine($"Refunded {refunded:N0} INR");   // Refunded 1,500 INR
```

`OfType<IRefundablePayment>()` asks about a **capability** (an interface), not a concrete class, so new refundable payment types work automatically.

### Other fixes

| Situation | Fix |
| --- | --- |
| Subclass exists only to reuse code | Composition: hold the other class instead of inheriting |
| Subtype needs stricter input | Make the stricter rule part of the base contract, or handle the input inside the subtype |
| Mutable base + constrained subtype (Square) | Immutable types; separate types without inheritance |
| A variant behaves totally differently | It's not a subtype; give it its own abstraction |
| Unavoidable optional capability | Explicit capability query in the contract (`CanRefund`), documented and tested |

### Test for LSP: contract tests

Write one abstract test class against the interface and run it for every implementation. If an implementation fails a base test, it violates LSP.

```csharp
public abstract class PolicyReaderContractTests
{
    protected abstract IPolicyReader CreateReader(params Policy[] seed);

    [Fact]
    public async Task Get_returns_seeded_policy()
    {
        var reader = CreateReader(new Policy("POL-778", "Ravi Kumar", 500_000));
        var p = await reader.GetAsync("POL-778");
        Assert.Equal("Ravi Kumar", p!.Holder);
    }

    [Fact]
    public async Task Get_unknown_returns_null_not_exception()
    {
        var reader = CreateReader();
        Assert.Null(await reader.GetAsync("POL-404"));
    }
}

public sealed class InMemoryPolicyReaderTests : PolicyReaderContractTests
{
    protected override IPolicyReader CreateReader(params Policy[] seed) => new InMemoryPolicyRepository(seed);
}
```

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- LSP: any implementation must be usable wherever its base type is expected, without changing correctness.
- It's about behaviour and contracts, not "is-a" in the real world.
- Rules: don't strengthen preconditions, don't weaken postconditions, keep invariants, no unexpected exceptions, no forbidden state changes.
- `throw new NotSupportedException()`, empty overrides and `if (x is ConcreteType)` in callers are the classic smells.
- Rectangle/Square: a mutable `Square` breaks callers of `Rectangle`; prefer immutability or separate types.
- .NET examples: `ReadOnlyCollection<T>`/arrays as `IList<T>`, `Stream.CanSeek`; prefer `IReadOnlyList<T>` and narrow types.
- Fix most violations by splitting the interface into role interfaces (ISP) or replacing inheritance with composition.
- Contract tests run the same tests against every implementation.

**Cheat sheet**

```csharp
// Violation
public interface IPolicyRepository { Task<Policy?> GetAsync(string no); Task SaveAsync(Policy p); }
public sealed class ReplicaRepo : IPolicyRepository
{
    public Task<Policy?> GetAsync(string no) => Task.FromResult<Policy?>(null);
    public Task SaveAsync(Policy p) => throw new NotSupportedException();   // LSP smell
}

// Fix: honest, smaller contracts
public interface IPolicyReader { Task<Policy?> GetAsync(string no); }
public interface IPolicyWriter { Task SaveAsync(Policy p); }
public sealed class SqlRepo : IPolicyReader, IPolicyWriter { /* both */ }
public sealed class ReplicaRepo2 : IPolicyReader { /* read only */ }

// Capability via interface, not concrete type
foreach (var p in payments.OfType<IRefundablePayment>()) await p.RefundAsync(p.AmountInr);

// Accept the narrowest collection type
decimal Total(IReadOnlyList<Claim> claims) => claims.Sum(c => c.Amount);
```

**Checklist**

- [ ] State LSP in one sentence and name Barbara Liskov
- [ ] Show the Rectangle/Square bug with output and two fixes
- [ ] Explain the read-only repository and free-consultation violations
- [ ] List the five behavioural rules with an example each
- [ ] Recognise `NotSupportedException`, empty overrides and type checks as smells
- [ ] Explain why `ReadOnlyCollection<T>` implementing `IList<T>` is debated
- [ ] Explain `Stream.CanSeek` as a capability query
- [ ] Fix a violation by splitting into role interfaces
- [ ] Write a contract test base class

**Interview questions (short answers)**

1. **What is the Liskov Substitution Principle?** Objects of a subtype must be replaceable for objects of the base type without breaking the program's correctness.
2. **Why is Square-extends-Rectangle a violation?** Setting a square's width also changes its height, so code that sets width and height independently gets wrong results.
3. **Is "is-a" enough to justify inheritance?** No; the subtype must also honour the base type's behavioural contract.
4. **What are the precondition and postcondition rules?** A subtype can't demand more from inputs (stronger preconditions) or promise less about results (weaker postconditions).
5. **What is an invariant in this context?** A condition always true for the base type, e.g. `ApprovedAmount <= Amount`; subtypes must keep it.
6. **Why is `throw new NotSupportedException()` a smell?** It means the class can't fulfil part of the contract it claims, so callers of the base type may crash.
7. **Does .NET violate LSP anywhere?** Arguably: `ReadOnlyCollection<T>` and arrays implement `IList<T>` but throw on `Add`; `Stream` subclasses throw on `Seek` unless `CanSeek` is true.
8. **Why were `IReadOnlyList<T>` and `IReadOnlyCollection<T>` added?** To give read-only collections an honest contract with no write members.
9. **How do you fix an LSP violation?** Split the interface into role interfaces, use composition instead of inheritance, make types immutable, or move the rule into the base contract.
10. **How does LSP relate to OCP?** OCP relies on new implementations plugging in unchanged; an LSP violation forces callers to add special cases, which reopens them for modification.
11. **How does LSP relate to ISP?** Many LSP violations come from fat interfaces; ISP's smaller interfaces let each class implement only what it truly supports.
12. **How can you test for LSP?** Contract tests: an abstract test class written against the interface, inherited once per implementation.
13. **Is a silent no-op better than throwing?** Usually worse: nothing crashes but results are wrong; both violate the contract if the base promises the action happens.
14. **What are covariance and contravariance in relation to LSP?** Return types may be more specific (covariant) and parameters more general (contravariant) in a subtype; C# supports this via covariant returns and `out`/`in` generics.
