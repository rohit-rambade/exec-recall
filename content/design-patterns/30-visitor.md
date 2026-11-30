# Visitor

Add new operations to a stable class hierarchy without changing those classes. Covers double dispatch, a claim-line hierarchy with visitors for total cost, tax and CSV export, the acyclic visitor, the modern C# alternative of switch expressions over sealed hierarchies, `dynamic` dispatch, and .NET's `ExpressionVisitor` and Roslyn syntax visitors.

## 1. Intent

**Visitor** represents an operation to be performed on the elements of an object structure. It lets you define a new operation without changing the classes of the elements it operates on. Each element has one `Accept(visitor)` method; each visitor has one `Visit` method per element type. Adding an operation = adding one visitor class.

**Analogy:** an insurance surveyor visiting different properties. A house, a shop and a factory each let the surveyor in (`Accept`); the surveyor applies a different assessment to each. Tomorrow a fire-safety inspector visits the same buildings with different rules, and the buildings didn't have to change to allow it.

## 2. The Problem

A claim is made of different kinds of lines. Each new requirement (cost, tax, CSV export, fraud checks, PDF) adds a method to every class.

```csharp
public abstract class ClaimLine
{
    public abstract decimal Cost();
    public abstract decimal Tax();         // added for GST
    public abstract string ToCsv();        // added for exports
    public abstract bool LooksFraudulent(); // added for audit...
}

public class Consultation : ClaimLine
{
    public string Doctor = ""; public decimal Fee;
    public override decimal Cost() => Fee;
    public override decimal Tax() => 0;                       // exempt
    public override string ToCsv() => $"Consultation,{Doctor},{Fee}";
    public override bool LooksFraudulent() => Fee > 5_000m;
}
// Medicine, Surgery, RoomRent: each also grows every time a new operation appears.
```

Or the opposite approach, with type checks everywhere:

```csharp
decimal tax = 0;
foreach (var line in lines)
{
    if (line is Medicine m) tax += m.Price * m.Qty * 0.12m;
    else if (line is RoomRent r) tax += r.Days * r.RatePerDay > 5_000m ? r.Days * r.RatePerDay * 0.05m : 0;
    // forgot Surgery: no compiler warning
}
```

**Pain points**

- Domain classes collect unrelated concerns (pricing, tax, export formats, audits): they violate Single Responsibility.
- Every new operation edits every class (Open/Closed violation for operations).
- Type-check chains are easy to leave incomplete and the compiler can't help.

## 3. Structure

```mermaid
classDiagram
    class ClaimLine {
        <<abstract>>
        +Accept~T~(IClaimLineVisitor~T~) T
    }
    class Consultation
    class Medicine
    class Surgery
    class RoomRent
    class IClaimLineVisitor~T~ {
        <<interface>>
        +Visit(Consultation) T
        +Visit(Medicine) T
        +Visit(Surgery) T
        +Visit(RoomRent) T
    }
    class CostVisitor
    class TaxVisitor
    class CsvExportVisitor
    ClaimLine <|-- Consultation
    ClaimLine <|-- Medicine
    ClaimLine <|-- Surgery
    ClaimLine <|-- RoomRent
    IClaimLineVisitor~T~ <|.. CostVisitor
    IClaimLineVisitor~T~ <|.. TaxVisitor
    IClaimLineVisitor~T~ <|.. CsvExportVisitor
    ClaimLine ..> IClaimLineVisitor~T~ : accept calls visit
```

| Participant | Role | In our example |
| --- | --- | --- |
| Element | Declares `Accept(visitor)` | `ClaimLine` |
| Concrete elements | Implement `Accept` by calling `visitor.Visit(this)` | `Consultation`, `Medicine`, `Surgery`, `RoomRent` |
| Visitor interface | One `Visit` overload per concrete element | `IClaimLineVisitor<T>` |
| Concrete visitors | One operation across all element types | `CostVisitor`, `TaxVisitor`, `CsvExportVisitor` |
| Object structure | The collection being visited | `ClaimBill` (list of lines) |

### Double dispatch explained

C# method overloads are chosen at **compile time** from the *static* type; only virtual calls are resolved at **run time**, and only on the receiver (`this`). That is **single dispatch**.

```csharp
ClaimLine line = new Medicine(...);
visitor.Visit(line);   // ERROR (or calls Visit(ClaimLine) if it exists): static type is ClaimLine
```

Visitor gets around this with two virtual calls:

1. `line.Accept(visitor)`: dispatches on the **element's** runtime type (virtual call), landing in `Medicine.Accept`.
2. Inside `Medicine.Accept`, `this` is statically `Medicine`, so `visitor.Visit(this)` picks the `Visit(Medicine)` overload, and the interface call dispatches on the **visitor's** runtime type.

The method that finally runs depends on two runtime types (element and visitor): **double dispatch**.

```text
line.Accept(taxVisitor)          -> Medicine.Accept        (dispatch #1: element type)
  visitor.Visit(this: Medicine)  -> TaxVisitor.Visit(Medicine)  (dispatch #2: visitor type)
```

## 4. Implementation

```csharp
namespace Patterns.Visitor;

public interface IClaimLineVisitor<out T>
{
    T Visit(Consultation line);
    T Visit(Medicine line);
    T Visit(Surgery line);
    T Visit(RoomRent line);
}

public abstract record ClaimLine(string Description)
{
    public abstract T Accept<T>(IClaimLineVisitor<T> visitor);
}

public sealed record Consultation(string Doctor, decimal Fee) : ClaimLine($"Consultation - {Doctor}")
{
    public override T Accept<T>(IClaimLineVisitor<T> v) => v.Visit(this);
}

public sealed record Medicine(string Name, int Qty, decimal UnitPrice) : ClaimLine($"Medicine - {Name}")
{
    public override T Accept<T>(IClaimLineVisitor<T> v) => v.Visit(this);
}

public sealed record Surgery(string Procedure, decimal SurgeonFee, decimal TheatreCharge) : ClaimLine($"Surgery - {Procedure}")
{
    public override T Accept<T>(IClaimLineVisitor<T> v) => v.Visit(this);
}

public sealed record RoomRent(string RoomType, int Days, decimal RatePerDay) : ClaimLine($"Room - {RoomType}")
{
    public override T Accept<T>(IClaimLineVisitor<T> v) => v.Visit(this);
}

// OPERATION 1: cost of each line
public sealed class CostVisitor : IClaimLineVisitor<decimal>
{
    public decimal Visit(Consultation c) => c.Fee;
    public decimal Visit(Medicine m)     => m.Qty * m.UnitPrice;
    public decimal Visit(Surgery s)      => s.SurgeonFee + s.TheatreCharge;
    public decimal Visit(RoomRent r)     => r.Days * r.RatePerDay;
}

// OPERATION 2: GST per line (illustrative rates, not tax advice)
public sealed class TaxVisitor(CostVisitor cost) : IClaimLineVisitor<decimal>
{
    public decimal Visit(Consultation c) => 0m;                                   // healthcare services exempt
    public decimal Visit(Medicine m)     => Math.Round(cost.Visit(m) * 0.12m, 2);
    public decimal Visit(Surgery s)      => 0m;
    public decimal Visit(RoomRent r)     => r.RatePerDay > 5_000m ? Math.Round(cost.Visit(r) * 0.05m, 2) : 0m;
}

// OPERATION 3: CSV export
public sealed class CsvExportVisitor(CostVisitor cost) : IClaimLineVisitor<string>
{
    public string Visit(Consultation c) => Row("Consultation", c.Doctor, 1, cost.Visit(c));
    public string Visit(Medicine m)     => Row("Medicine", m.Name, m.Qty, cost.Visit(m));
    public string Visit(Surgery s)      => Row("Surgery", s.Procedure, 1, cost.Visit(s));
    public string Visit(RoomRent r)     => Row("RoomRent", r.RoomType, r.Days, cost.Visit(r));

    private static string Row(string type, string item, int qty, decimal amount) => $"{type},{item},{qty},{amount}";
}

// OBJECT STRUCTURE
public sealed class ClaimBill(int claimId, IReadOnlyList<ClaimLine> lines)
{
    public int ClaimId { get; } = claimId;
    public IEnumerable<T> Visit<T>(IClaimLineVisitor<T> visitor) => lines.Select(l => l.Accept(visitor));
}

// Program.cs
var bill = new ClaimBill(1001,
[
    new Consultation("Dr. Rao", 1_500m),
    new Medicine("Atorvastatin 10mg", 30, 12.50m),
    new Surgery("Angioplasty", 25_000m, 8_000m),
    new RoomRent("Private", 3, 6_000m),
]);

var cost = new CostVisitor();
decimal total = bill.Visit(cost).Sum();
decimal tax   = bill.Visit(new TaxVisitor(cost)).Sum();

Console.WriteLine($"Total: {total:N2}  Tax: {tax:N2}  Grand total: {total + tax:N2}");
Console.WriteLine("Type,Item,Qty,Amount");
foreach (var row in bill.Visit(new CsvExportVisitor(cost))) Console.WriteLine(row);
```

```text
Total: 52,875.00  Tax: 945.00  Grand total: 53,820.00
Type,Item,Qty,Amount
Consultation,Dr. Rao,1,1500
Medicine,Atorvastatin 10mg,30,375.00
Surgery,Angioplasty,1,33000
RoomRent,Private,3,18000
```

**Notes**

- A **generic return type** (`IClaimLineVisitor<T>`) avoids visitors accumulating results in mutable fields. Classic GoF visitors return `void` and collect state internally, which also works.
- Adding a fourth operation (fraud check) = one new class; no element changes.
- Adding a new element type (`Diagnostic`) = change the interface and **every** visitor. The compiler lists them all, which is a feature: nothing is forgotten.

## 5. Real-World Example

**Claim adjudication rules as visitors in ASP.NET Core.** Each insurer plan has different coverage rules per line type. Visitors are registered in DI and the API computes the payable amount.

```csharp
public record LineDecision(string Description, decimal Billed, decimal Payable, string? Note);

public sealed class CoverageVisitor(PlanRules rules, CostVisitor cost) : IClaimLineVisitor<LineDecision>
{
    public LineDecision Visit(Consultation c) =>
        Decide(c, Math.Min(cost.Visit(c), rules.ConsultationCap), "capped per visit");

    public LineDecision Visit(Medicine m) =>
        rules.ExcludedMedicines.Contains(m.Name)
            ? new(m.Description, cost.Visit(m), 0m, "excluded medicine")
            : Decide(m, cost.Visit(m), null);

    public LineDecision Visit(Surgery s) =>
        Decide(s, cost.Visit(s) * (1 - rules.SurgeryCoPay), $"{rules.SurgeryCoPay:P0} co-pay");

    public LineDecision Visit(RoomRent r) =>
        Decide(r, r.Days * Math.Min(r.RatePerDay, rules.RoomRentPerDayCap), $"room cap {rules.RoomRentPerDayCap:N0}/day");

    private LineDecision Decide(ClaimLine line, decimal payable, string? note) =>
        new(line.Description, line.Accept(cost), Math.Round(payable, 2), payable < line.Accept(cost) ? note : null);
}

public sealed record PlanRules(decimal ConsultationCap, decimal SurgeryCoPay, decimal RoomRentPerDayCap,
                               IReadOnlySet<string> ExcludedMedicines);

// Program.cs
builder.Services.AddSingleton<CostVisitor>();
builder.Services.AddSingleton(new PlanRules(1_000m, 0.10m, 4_000m, new HashSet<string> { "Vitamin D3" }));
builder.Services.AddSingleton<CoverageVisitor>();

app.MapPost("/claims/{id:int}/adjudicate", (int id, ClaimLineDto[] lines, CoverageVisitor coverage) =>
{
    var decisions = lines.Select(ClaimLineDto.ToDomain).Select(l => l.Accept(coverage)).ToList();
    return Results.Ok(new { ClaimId = id, Payable = decisions.Sum(d => d.Payable), Lines = decisions });
});
```

```json
{
  "claimId": 1001,
  "payable": 43075.00,
  "lines": [
    { "description": "Consultation - Dr. Rao", "billed": 1500, "payable": 1000, "note": "capped per visit" },
    { "description": "Medicine - Atorvastatin 10mg", "billed": 375.00, "payable": 375.00, "note": null },
    { "description": "Surgery - Angioplasty", "billed": 33000, "payable": 29700.00, "note": "10% co-pay" },
    { "description": "Room - Private", "billed": 18000, "payable": 12000, "note": "room cap 4,000/day" }
  ]
}
```

`ClaimLineDto` is a flat JSON shape with a `type` discriminator (use `[JsonPolymorphic]`/`[JsonDerivedType]` to deserialise straight into the record hierarchy).

## 6. Variations

### Modern C#: switch expressions over a sealed hierarchy

With records and pattern matching, an "operation" can simply be a function with a switch expression. No `Accept`, no visitor interface.

```csharp
public static class ClaimLineOps
{
    public static decimal Cost(this ClaimLine line) => line switch
    {
        Consultation c => c.Fee,
        Medicine m     => m.Qty * m.UnitPrice,
        Surgery s      => s.SurgeonFee + s.TheatreCharge,
        RoomRent r     => r.Days * r.RatePerDay,
        _ => throw new UnreachableException($"Unknown line {line.GetType().Name}")
    };

    public static decimal Tax(this ClaimLine line) => line switch
    {
        Medicine m                          => Math.Round(m.Cost() * 0.12m, 2),
        RoomRent { RatePerDay: > 5_000m } r => Math.Round(r.Cost() * 0.05m, 2),
        _                                   => 0m
    };
}

decimal total = bill.Lines.Sum(l => l.Cost());
```

The weakness is exhaustiveness: C# does not yet know a hierarchy is closed, so it needs the `_` arm and won't warn when a new subtype is added (unlike a visitor interface). Closed hierarchies / discriminated unions have been proposed for future C# versions; until then, analyzers or the visitor give the compile-time check.

| | Classic Visitor | Switch expression / pattern matching |
| --- | --- | --- |
| Boilerplate | `Accept` on every element + visitor interface | None |
| Adding an operation | New visitor class | New method with a switch |
| Adding an element type | Compile errors in every visitor (safe) | Silent fall-through to `_` (unsafe) unless an analyzer helps |
| Property patterns / guards | Written by hand inside `Visit` | Built in (`RoomRent { RatePerDay: > 5000 }`) |
| Elements must cooperate | Yes (`Accept`) | No: works on types you don't own |
| Operation can hold dependencies (DI) | Natural: a visitor is a class | Need a class anyway, or pass parameters |
| Performance | Two virtual calls | Type checks in order (fast for small hierarchies) |
| Best for | Library/framework hierarchies, many operations, safety | Application code, small sealed hierarchies |

### `dynamic` dispatch

`dynamic` resolves overloads at run time using the runtime type, giving double dispatch without `Accept`.

```csharp
public sealed class DynamicCost
{
    public decimal Of(ClaimLine line) => Visit((dynamic)line);   // runtime overload resolution

    private decimal Visit(Consultation c) => c.Fee;
    private decimal Visit(Medicine m)     => m.Qty * m.UnitPrice;
    private decimal Visit(Surgery s)      => s.SurgeonFee + s.TheatreCharge;
    private decimal Visit(RoomRent r)     => r.Days * r.RatePerDay;
}
```

Short, but: no compile-time checking (a missing overload is a `RuntimeBinderException`), slower first call (the DLR binder caches afterwards), not trimming/AOT friendly. Use for prototypes or tooling, not hot paths.

### Acyclic visitor

The classic visitor has a dependency cycle: elements know the visitor interface, which knows every element. The **acyclic visitor** breaks this with one small interface per element; a visitor implements only the ones it cares about.

```csharp
public interface IVisitor;                                      // marker
public interface IVisitor<in TElement> : IVisitor { void Visit(TElement e); }

public abstract record Line
{
    public void Accept(IVisitor v)
    {
        // Ask the visitor, at run time, whether it handles this concrete type.
        var handler = typeof(IVisitor<>).MakeGenericType(GetType());
        if (handler.IsInstanceOfType(v))
            handler.GetMethod("Visit")!.Invoke(v, [this]);
    }
}

public sealed class MedicineAuditor : IVisitor<Medicine>        // only cares about medicines
{
    public void Visit(Medicine m) => Console.WriteLine($"Audit {m.Name}");
}
```

Trade-off: new element types no longer break existing visitors, but you lose the compile-time guarantee that every type is handled. (Real code would cache the reflection or use `if (v is IVisitor<Medicine> mv)` in each element.)

### Other variations

- **Hierarchical visitors** for trees (`VisitEnter`/`VisitLeave`) that also control traversal, as in Roslyn and `ExpressionVisitor`.
- **Rewriting visitors** that return a new, transformed tree instead of a value (`ExpressionVisitor`, `CSharpSyntaxRewriter`).
- **Visitor with a default**: a base class implementing every `Visit` with a default so subclasses override only a few (`CSharpSyntaxVisitor` does this).

## 7. Where .NET Uses It

**`System.Linq.Expressions.ExpressionVisitor`**: walks and rewrites expression trees. EF Core's query pipeline is built from many expression visitors that translate LINQ to SQL. Writing one is common for query helpers:

```csharp
// Replace a parameter so two lambdas can be combined with AndAlso
public sealed class ReplaceParameter(ParameterExpression from, Expression to) : ExpressionVisitor
{
    protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : node;
}

Expression<Func<Claim, bool>> approved = c => c.Status == ClaimStatus.Approved;
Expression<Func<Claim, bool>> large    = x => x.Amount > 40_000m;

var body = Expression.AndAlso(approved.Body,
             new ReplaceParameter(large.Parameters[0], approved.Parameters[0]).Visit(large.Body));
var both = Expression.Lambda<Func<Claim, bool>>(body, approved.Parameters);
// c => ((c.Status == Approved) AndAlso (c.Amount > 40000))  -> usable in db.Claims.Where(both)
```

**Roslyn `CSharpSyntaxVisitor`, `CSharpSyntaxWalker`, `CSharpSyntaxRewriter`**: analyzers and source generators visit syntax trees.

```csharp
public sealed class AsyncVoidFinder : CSharpSyntaxWalker
{
    public List<string> Found { get; } = [];
    public override void VisitMethodDeclaration(MethodDeclarationSyntax node)
    {
        if (node.Modifiers.Any(SyntaxKind.AsyncKeyword) && node.ReturnType.ToString() == "void")
            Found.Add(node.Identifier.Text);
        base.VisitMethodDeclaration(node);   // keep walking children
    }
}
```

Also: `System.Text.Json` and Razor compilers use visitor-like walkers internally, `DynamicMetaObject`/`DynamicMetaObjectBinder` in the DLR, and OData's `QueryNodeVisitor<T>`.

## 8. When to Use and When Not To

**Use when**

- The class hierarchy is **stable** but you keep adding **operations** (exports, reports, validations, pricing rules).
- Operations need many types handled and must not forget one (compile-time completeness).
- You want to keep domain classes free of unrelated concerns (CSV, PDF, tax rules).
- Walking composite structures: syntax trees, expression trees, document object models, org charts.

**Avoid when**

- The hierarchy changes often: every new element type touches every visitor.
- There are only one or two operations: put them on the classes (polymorphism) or use a switch.
- Operations need private state of the elements: visitors force elements to expose data publicly.
- Application code with small record hierarchies: switch expressions are simpler.

**Pitfalls**

- Breaking encapsulation: elements must expose what visitors need.
- Forgetting to call `base.VisitX(node)` in walkers, so children are skipped.
- Stateful visitors (accumulating totals in fields) reused across threads or requests; prefer return values or create a new visitor per use.
- Overload resolution confusion: calling `visitor.Visit(line)` with a base-typed variable doesn't double dispatch; always go through `Accept`.
- Over-engineering: "expression problem" trade-offs mean you pick which axis (types or operations) is easy to extend.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Composite | Visitor is the usual way to run operations over a composite tree (see the Composite page). |
| Iterator | Iterator decides traversal order; Visitor decides what to do at each element. |
| Interpreter | Interpreters over syntax trees are often written as visitors (`Evaluate`, `Print`, `Optimise`). |
| Strategy | Strategy swaps one algorithm for one type; Visitor supplies an algorithm per element type. |
| Double dispatch / multimethods | Visitor is the manual implementation of double dispatch in single-dispatch languages like C#. |

**The expression problem in one line:** OOP (virtual methods) makes adding *types* easy and operations hard; Visitor and pattern matching make adding *operations* easy and types hard.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Visitor adds operations to a stable hierarchy without modifying it.
- Elements implement `Accept(visitor) => visitor.Visit(this)`; visitors have one `Visit` overload per element type.
- Double dispatch: the method chosen depends on both the element's and the visitor's runtime types.
- Generic `IVisitor<T>` lets visitors return values instead of collecting state.
- Adding an element type breaks every visitor (good for safety, bad for churn).
- Modern C#: switch expressions on sealed records are a lighter alternative, at the cost of exhaustiveness checks.
- .NET: `ExpressionVisitor` (LINQ/EF Core), Roslyn `CSharpSyntaxVisitor`/`Walker`/`Rewriter`.

**Cheat sheet**

```csharp
public interface IShapeVisitor<out T> { T Visit(Circle c); T Visit(Square s); }

public abstract record Shape { public abstract T Accept<T>(IShapeVisitor<T> v); }
public sealed record Circle(double R) : Shape { public override T Accept<T>(IShapeVisitor<T> v) => v.Visit(this); }
public sealed record Square(double S) : Shape { public override T Accept<T>(IShapeVisitor<T> v) => v.Visit(this); }

public sealed class AreaVisitor : IShapeVisitor<double>
{
    public double Visit(Circle c) => Math.PI * c.R * c.R;
    public double Visit(Square s) => s.S * s.S;
}

Shape[] shapes = [new Circle(1), new Square(2)];
var total = shapes.Sum(s => s.Accept(new AreaVisitor()));   // 7.14...

// Pattern-matching alternative
static double Area(Shape s) => s switch { Circle c => Math.PI * c.R * c.R, Square q => q.S * q.S, _ => 0 };
```

**Checklist**

- [ ] Explain Visitor and when it beats adding methods to the classes
- [ ] Explain single vs double dispatch with a code trace
- [ ] Implement the claim-line hierarchy with `Accept<T>`
- [ ] Write cost, tax and CSV visitors
- [ ] Explain what happens when a new element type is added
- [ ] Rewrite an operation with a switch expression and compare trade-offs
- [ ] Show `dynamic` dispatch and its risks
- [ ] Describe the acyclic visitor
- [ ] Write an `ExpressionVisitor` that replaces a parameter
- [ ] Write a Roslyn `CSharpSyntaxWalker` override

**Interview questions (short answers)**

1. **What is the Visitor pattern?** A way to add operations to a class hierarchy by putting each operation in a visitor class with one method per element type.
2. **What is double dispatch?** Choosing the method based on two runtime types; Visitor achieves it via `element.Accept(visitor)` then `visitor.Visit(this)`.
3. **Why can't you just call `visitor.Visit(line)`?** Overloads are picked at compile time from the static type (`ClaimLine`), not the runtime type.
4. **When is Visitor a good fit?** Stable hierarchy, frequently added operations, need for compile-time completeness.
5. **What is its main drawback?** Adding a new element type requires changing every visitor; elements may need to expose internals.
6. **What is the expression problem?** The trade-off between easily adding new types (OOP) and easily adding new operations (Visitor/functional).
7. **What is an acyclic visitor?** A variant with one visitor interface per element type, removing the cyclic dependency; visitors implement only what they handle.
8. **How do switch expressions compare?** Less boilerplate and work on types you don't own, but C# can't check exhaustiveness over class hierarchies yet.
9. **What about `dynamic`?** It gives runtime overload resolution (double dispatch) without `Accept`, but loses compile-time safety and performance.
10. **Where does .NET use Visitor?** `ExpressionVisitor` (LINQ providers, EF Core), Roslyn `CSharpSyntaxVisitor`/`Walker`/`Rewriter`, OData query nodes.
11. **What is a rewriting visitor?** One that returns a new transformed tree, like `ExpressionVisitor` or `CSharpSyntaxRewriter`.
12. **Why use a generic visitor `IVisitor<T>`?** To return results directly instead of accumulating mutable state, making visitors reusable and thread-safe.
13. **Visitor vs Strategy?** Strategy swaps one algorithm; a visitor supplies a per-type algorithm across a hierarchy.
14. **Visitor vs Iterator?** Iterator controls traversal; Visitor defines the operation at each element. They combine well.
