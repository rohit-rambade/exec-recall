# Composite

Compose objects into tree structures and treat single objects and groups the same way: a hospital org chart with recursive salary and headcount, product bundles with recursive pricing, safe vs transparent composite, recursion, pairing with Visitor, and composites in .NET.

## 1. Intent

**Composite** is a structural pattern: *compose objects into tree structures to represent part-whole hierarchies; Composite lets clients treat individual objects and compositions of objects uniformly*. A **leaf** (a doctor, a product) and a **composite** (a department, a bundle) implement the same interface, so client code calls `GetTotalSalary()` or `GetPrice()` without checking which one it has. Composites forward the call to their children and combine the results.

**Analogy:** a company budget. Ask the CEO for the total salary cost; she asks each division head, who asks each department head, who adds up their staff. Each person answers the same question the same way, whether they manage nobody or a thousand people.

## 2. The Problem

A hospital has departments; departments contain sub-departments and doctors. Finance wants total salary and headcount for any node.

```csharp
public class Doctor
{
    public string Name { get; set; } = "";
    public decimal Salary { get; set; }
}

public class Department
{
    public string Name { get; set; } = "";
    public List<Doctor> Doctors { get; } = [];
    public List<Department> SubDepartments { get; } = [];
}

// Client must know the structure and handle each type separately
decimal TotalSalary(Department d)
{
    decimal total = 0;
    foreach (var doc in d.Doctors) total += doc.Salary;
    foreach (var sub in d.SubDepartments) total += TotalSalary(sub);
    return total;
}

int Headcount(Department d) { /* the same two loops again */ return 0; }
string Print(Department d)   { /* the same two loops again */ return ""; }

// Want to add Nurse, or a Unit that contains doctors AND nurses? Every function changes.
object node = GetNode();
if (node is Doctor doc) { /* ... */ }
else if (node is Department dep) { /* ... */ }    // type checks spread through the code
```

**The pain**

- Every operation repeats the "loop over leaves, recurse into groups" logic.
- Separate lists for each child type; adding a new member type (nurse, technician) changes every operation.
- Clients do `is`/`switch` type checks instead of just calling a method.

## 3. Structure

```mermaid
classDiagram
    class OrgUnit {
        <<abstract>>
        +Name
        +GetTotalSalary() decimal
        +GetHeadcount() int
        +Print(indent)
    }
    class Doctor {
        +Salary
        +GetTotalSalary() decimal
    }
    class Nurse {
        +Salary
        +GetTotalSalary() decimal
    }
    class Department {
        -List~OrgUnit~ children
        +Add(OrgUnit)
        +Remove(OrgUnit)
        +GetTotalSalary() decimal
    }
    OrgUnit <|-- Doctor
    OrgUnit <|-- Nurse
    OrgUnit <|-- Department
    Department o--> "*" OrgUnit : children
```

| Participant | Role | In our example |
| --- | --- | --- |
| Component | Common interface for leaves and composites | `OrgUnit`, `IPricedItem` |
| Leaf | Has no children; does the real work | `Doctor`, `Nurse`, `Product` |
| Composite | Stores children; implements operations by delegating to them and combining results | `Department`, `Bundle` |
| Client | Works with any node through the component interface | Finance report, cart total |

```text
City Care Hospital (Department)
├── Dr. Rao (Doctor)            <- leaf directly under the root
├── Cardiology (Department)
│   ├── Dr. Mehta (Doctor)
│   ├── Nurse Priya (Nurse)
│   └── Cath Lab (Department)
│       └── Dr. Iyer (Doctor)
└── Orthopaedics (Department)
    └── Dr. Khan (Doctor)
```

## 4. Implementation

This is the **safe** composite: `Add`/`Remove` exist only on `Department`, so you can't add a child to a doctor.

```csharp
namespace Hospital.OrgChart;

public abstract class OrgUnit(string name)
{
    public string Name { get; } = name;

    public abstract decimal GetTotalSalary();
    public abstract int GetHeadcount();
    public abstract void Print(int indent = 0);
}

// ---- Leaves ----
public sealed class Doctor(string name, string speciality, decimal salary) : OrgUnit(name)
{
    public override decimal GetTotalSalary() => salary;
    public override int GetHeadcount() => 1;
    public override void Print(int indent = 0) =>
        Console.WriteLine($"{new string(' ', indent)}- Dr. {Name} ({speciality}) {salary:N0}");
}

public sealed class Nurse(string name, decimal salary) : OrgUnit(name)
{
    public override decimal GetTotalSalary() => salary;
    public override int GetHeadcount() => 1;
    public override void Print(int indent = 0) =>
        Console.WriteLine($"{new string(' ', indent)}- Nurse {Name} {salary:N0}");
}

// ---- Composite ----
public sealed class Department(string name) : OrgUnit(name)
{
    private readonly List<OrgUnit> _children = [];
    public IReadOnlyList<OrgUnit> Children => _children;

    public Department Add(params OrgUnit[] units)          // fluent, accepts several
    {
        foreach (var u in units)
        {
            if (ReferenceEquals(u, this)) throw new InvalidOperationException("A department can't contain itself");
            _children.Add(u);
        }
        return this;
    }

    public bool Remove(OrgUnit unit) => _children.Remove(unit);

    // Operations: delegate to children and combine
    public override decimal GetTotalSalary() => _children.Sum(c => c.GetTotalSalary());
    public override int GetHeadcount() => _children.Sum(c => c.GetHeadcount());

    public override void Print(int indent = 0)
    {
        Console.WriteLine($"{new string(' ', indent)}+ {Name} [staff {GetHeadcount()}, salary {GetTotalSalary():N0}]");
        foreach (var c in _children) c.Print(indent + 2);
    }
}
```

**Building and using the tree**

```csharp
using Hospital.OrgChart;

var cathLab = new Department("Cath Lab")
    .Add(new Doctor("Iyer", "Interventional Cardiology", 320_000));

var cardiology = new Department("Cardiology")
    .Add(new Doctor("Mehta", "Cardiology", 280_000),
         new Nurse("Priya", 65_000),
         cathLab);

var ortho = new Department("Orthopaedics")
    .Add(new Doctor("Khan", "Orthopaedics", 240_000));

var hospital = new Department("City Care Hospital")
    .Add(new Doctor("Rao", "General Medicine", 180_000), cardiology, ortho);

hospital.Print();

// Client treats any node the same way
OrgUnit[] nodes = [hospital, cardiology, new Nurse("Asha", 60_000)];
foreach (var n in nodes)
    Console.WriteLine($"{n.Name,-20} headcount={n.GetHeadcount(),2} salary={n.GetTotalSalary(),10:N0}");
```

```text
+ City Care Hospital [staff 5, salary 1,085,000]
  - Dr. Rao (General Medicine) 180,000
  + Cardiology [staff 3, salary 665,000]
    - Dr. Mehta (Cardiology) 280,000
    - Nurse Priya 65,000
    + Cath Lab [staff 1, salary 320,000]
      - Dr. Iyer (Interventional Cardiology) 320,000
  + Orthopaedics [staff 1, salary 240,000]
    - Dr. Khan (Orthopaedics) 240,000
City Care Hospital   headcount= 5 salary= 1,085,000
Cardiology           headcount= 3 salary=   665,000
Asha                 headcount= 1 salary=    60,000
```

### Safe vs transparent composite

| | Safe composite | Transparent composite |
| --- | --- | --- |
| Where `Add`/`Remove`/`Children` live | Only on the composite | On the component (leaves too) |
| Uniformity | Less: client must know it has a composite to add children | Full: every node looks the same |
| Type safety | Compile-time: can't add to a leaf | Run-time: leaf throws `NotSupportedException` or ignores |
| Typical in C# | **Preferred** | Used by UI trees and generic tree libraries |

```csharp
// Transparent version (for comparison)
public abstract class OrgNode(string name)
{
    public string Name { get; } = name;
    public virtual IReadOnlyList<OrgNode> Children => [];
    public virtual void Add(OrgNode child) => throw new NotSupportedException($"{Name} is a leaf");
    public abstract decimal GetTotalSalary();
}
```

Transparent trades type safety for uniformity (e.g. a tree view that renders any node and its `Children` without casting). Pick safe by default.

## 5. Real-World Example

**Product bundles in e-commerce.** A shop sells single products and bundles ("Home Health Kit" = thermometer + BP monitor + a "First-aid pack" bundle). Bundles have their own discount, and bundles can contain bundles. The cart only sees `ICartItem`.

```csharp
namespace Shop.Catalog;

public interface ICartItem
{
    string Sku { get; }
    string Name { get; }
    decimal GetPrice();
    int GetItemCount();
    IEnumerable<Product> Flatten();                     // for stock reservation and shipping weight
}

public sealed record Product(string Sku, string Name, decimal UnitPrice, decimal WeightKg) : ICartItem
{
    public decimal GetPrice() => UnitPrice;
    public int GetItemCount() => 1;
    public IEnumerable<Product> Flatten() { yield return this; }
}

public sealed class Bundle(string sku, string name, decimal discountPercent = 0) : ICartItem
{
    private readonly List<ICartItem> _items = [];

    public string Sku => sku;
    public string Name => name;
    public IReadOnlyList<ICartItem> Items => _items;

    public Bundle Add(ICartItem item) { _items.Add(item); return this; }

    public decimal GetPrice()
    {
        var subtotal = _items.Sum(i => i.GetPrice());                       // recursive
        return decimal.Round(subtotal * (1 - discountPercent / 100m), 2);
    }

    public int GetItemCount() => _items.Sum(i => i.GetItemCount());
    public IEnumerable<Product> Flatten() => _items.SelectMany(i => i.Flatten());
}

public sealed class Cart
{
    private readonly List<(ICartItem Item, int Qty)> _lines = [];
    public void Add(ICartItem item, int qty = 1) => _lines.Add((item, qty));

    public decimal Total => _lines.Sum(l => l.Item.GetPrice() * l.Qty);
    public decimal ShippingWeight => _lines.Sum(l => l.Item.Flatten().Sum(p => p.WeightKg) * l.Qty);
}
```

```csharp
var firstAid = new Bundle("B-FA", "First-aid pack", discountPercent: 10)
    .Add(new Product("P-BND", "Bandage roll", 120, 0.1m))
    .Add(new Product("P-ANT", "Antiseptic 100ml", 180, 0.15m));

var homeKit = new Bundle("B-HK", "Home Health Kit", discountPercent: 15)
    .Add(new Product("P-THR", "Digital thermometer", 450, 0.1m))
    .Add(new Product("P-BPM", "BP monitor", 2_200, 0.6m))
    .Add(firstAid);                                             // bundle inside a bundle

var cart = new Cart();
cart.Add(homeKit);
cart.Add(new Product("P-MSK", "N95 mask", 90, 0.02m), qty: 5);

Console.WriteLine($"First-aid pack: {firstAid.GetPrice():N2}");
Console.WriteLine($"Home kit: {homeKit.GetPrice():N2} ({homeKit.GetItemCount()} items)");
Console.WriteLine($"Cart total: {cart.Total:N2}, weight {cart.ShippingWeight} kg");
```

```text
First-aid pack: 270.00
Home kit: 2,482.00 (4 items)
Cart total: 2,932.00, weight 1.05 kg
```

(First-aid: 300 − 10% = 270. Home kit: (450 + 2,200 + 270) − 15% = 2,482. Cart: 2,482 + 5 × 90 = 2,932.)

**In an API.** Load the tree from the database (a `CatalogItems` table with `ParentId`), build composites in a repository, and expose a `CatalogService` via DI. EF Core can map a self-referencing hierarchy (`Bundle.Items` as a navigation to `CatalogItem`) with TPH inheritance for `Product`/`Bundle`.

```csharp
builder.Services.AddScoped<ICatalogRepository, EfCatalogRepository>();   // builds ICartItem trees
app.MapGet("/bundles/{sku}/price", async (string sku, ICatalogRepository repo) =>
    await repo.FindAsync(sku) is { } item
        ? Results.Ok(new { item.Sku, Price = item.GetPrice(), Items = item.GetItemCount() })
        : Results.NotFound());
```

## 6. Variations

**Menu / permission tree.** A menu item is a leaf with a required permission; a menu group is a composite that is visible only if at least one child is visible.

```csharp
public interface IMenuNode { string Title { get; } bool IsVisibleTo(ISet<string> perms); }

public sealed record MenuItem(string Title, string Url, string Permission) : IMenuNode
{
    public bool IsVisibleTo(ISet<string> perms) => perms.Contains(Permission);
}

public sealed record MenuGroup(string Title, IReadOnlyList<IMenuNode> Children) : IMenuNode
{
    public bool IsVisibleTo(ISet<string> perms) => Children.Any(c => c.IsVisibleTo(perms));
}

var claimsMenu = new MenuGroup("Claims",
[
    new MenuItem("New claim", "/claims/new", "claims.create"),
    new MenuItem("Approve", "/claims/approve", "claims.approve")
]);
claimsMenu.IsVisibleTo(new HashSet<string> { "claims.create" });   // true
```

**Immutable composite with records.** As above, records with `IReadOnlyList<T>` children make trees thread-safe and easy to cache.

**Parent references.** Add `Parent` to support "path to root" (breadcrumbs, "which division is this doctor in?"). Keep it in sync in `Add`/`Remove`, and remember it creates cycles for serializers (use DTOs or `[JsonIgnore]`).

**Caching aggregates.** For large trees, cache `GetTotalSalary()` in each composite and invalidate up the parent chain on change.

**Recursion and deep trees.** Recursion depth equals tree depth. Org charts and menus are shallow, but trees from user data (folders, comment threads) can be deep. For those, use an explicit stack:

```csharp
public static IEnumerable<OrgUnit> DepthFirst(OrgUnit root)
{
    var stack = new Stack<OrgUnit>([root]);
    while (stack.Count > 0)
    {
        var node = stack.Pop();
        yield return node;
        if (node is Department d)
            for (var i = d.Children.Count - 1; i >= 0; i--) stack.Push(d.Children[i]);
    }
}

var doctors = DepthFirst(hospital).OfType<Doctor>().Count();   // 4
```

**Pairing with Visitor.** Adding a new operation (export to JSON, salary-band audit) to every node class violates Open/Closed. Visitor moves operations out of the tree: nodes only implement `Accept`, and each operation is a visitor.

```csharp
public interface IOrgVisitor<out T> { T VisitDoctor(Doctor d); T VisitNurse(Nurse n); T VisitDepartment(Department d); }

// Each node: public override T Accept<T>(IOrgVisitor<T> v) => v.VisitDoctor(this);
// A modern alternative is a switch expression over a closed hierarchy:
static int CountDoctors(OrgUnit u) => u switch
{
    Doctor => 1,
    Department d => d.Children.Sum(CountDoctors),
    _ => 0
};
```

## 7. Where .NET Uses It

| API | Leaf / Composite |
| --- | --- |
| WinForms `Control` / `Control.Controls` | Every control can contain controls; `Form` → `Panel` → `Button`. Layout and painting recurse |
| WPF / MAUI visual and logical trees (`Panel.Children`, `ContentControl`) | Measure/arrange passes recurse through the tree |
| `IConfiguration` / `IConfigurationSection.GetChildren()` | Sections contain sections or values; `config["Claims:Limits:Max"]` walks the tree |
| `System.Linq.Expressions` (`BinaryExpression`, `MethodCallExpression`) | Expression nodes contain expressions; `ExpressionVisitor` walks them (Composite + Visitor) |
| Roslyn `SyntaxNode` | Syntax trees with child nodes and tokens; `CSharpSyntaxWalker` visitor |
| `CompositeFileProvider` (ASP.NET Core) | Combines several `IFileProvider`s and is itself an `IFileProvider` |
| `CompositeChangeToken` | Many change tokens treated as one `IChangeToken` |
| `XElement` / `XmlNode` | Elements contain elements and text |
| `System.Text.Json.Nodes.JsonNode` (`JsonObject`, `JsonArray`, `JsonValue`) | JSON tree with uniform `JsonNode` base |
| `CancellationTokenSource.CreateLinkedTokenSource` | Several tokens combined into one |
| `DirectoryInfo` / `FileSystemInfo` | Folders and files share a base class |

```csharp
// CompositeFileProvider: several providers behave as one
var provider = new CompositeFileProvider(
    new PhysicalFileProvider(Path.Combine(env.ContentRootPath, "wwwroot")),
    new ManifestEmbeddedFileProvider(typeof(Program).Assembly, "Assets"));
app.UseStaticFiles(new StaticFileOptions { FileProvider = provider });
```

## 8. When to Use and When Not To

**Use it when**

- Your data is naturally a tree: org charts, menus, folders, bills of materials, bundles, UI controls, rule groups (`AND`/`OR` of conditions).
- Clients should treat single items and groups the same way.
- Operations are recursive aggregates: totals, counts, search, rendering, validation.

**Avoid it when**

- The structure is flat or fixed (one level of children): a simple list is clearer.
- Leaves and composites have very different operations; forcing a common interface leads to many "not supported" methods.
- You need graph relationships (shared children, multiple parents, cycles), not a strict tree.

**Pitfalls**

- **Cycles**: adding an ancestor as a child causes infinite recursion. Validate in `Add` (walk up parents) or build trees from data with a visited set.
- **Shared children**: the same node in two parents is counted twice in totals.
- Deep recursion on user-generated trees can overflow the stack; use an explicit stack/queue.
- Performance: recomputing aggregates on every call is O(n); cache when trees are big and read often.
- Ordering: if child order matters (menus, UI), say so and keep a list, not a set.
- Serialization: parent back-references cause cycles; serialize DTOs.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Decorator | Also recursive composition, but a decorator has exactly **one** wrapped component and adds behaviour; a composite has **many** children and combines results |
| Visitor | Adds new operations over a composite tree without changing node classes |
| Iterator | Walks a composite (depth-first/breadth-first) without exposing its structure |
| Interpreter | A grammar's abstract syntax tree is a composite (expression trees) |
| Builder | Often used to build complex composites (`TreeBuilder`, fluent `Add`) |
| Chain of Responsibility | Requests can travel up a composite via parent links (event bubbling in UI trees) |
| Flyweight | Share identical leaves in huge trees to save memory |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Composite builds part-whole trees and lets clients treat leaves and groups uniformly.
- Leaves do the real work; composites delegate to children and combine results recursively.
- Safe composite puts child management only on the composite (type-safe); transparent puts it on the component (uniform, run-time errors).
- Guard against cycles and shared children; use an explicit stack for deep trees.
- Pair with Visitor or pattern-matching `switch` to add operations without changing node classes.
- .NET: UI control trees, `IConfigurationSection`, expression trees, `JsonNode`, `CompositeFileProvider`.

**Cheat sheet**

```csharp
public interface IItem { decimal GetPrice(); }                         // Component

public sealed record Product(string Name, decimal Price) : IItem       // Leaf
{
    public decimal GetPrice() => Price;
}

public sealed class Bundle : IItem                                     // Composite
{
    private readonly List<IItem> _children = [];
    public Bundle Add(IItem item) { _children.Add(item); return this; }
    public decimal GetPrice() => _children.Sum(c => c.GetPrice());     // recursive
}

var kit = new Bundle().Add(new Product("A", 100)).Add(new Bundle().Add(new Product("B", 50)));
Console.WriteLine(kit.GetPrice());   // 150
```

**Checklist**

- [ ] Explain Composite with the org-chart analogy
- [ ] Name component, leaf, composite and client
- [ ] Implement recursive salary and headcount for a department tree
- [ ] Implement a bundle price with nested bundles and discounts
- [ ] Explain safe vs transparent composite and pick one
- [ ] Prevent cycles when adding children
- [ ] Traverse a tree without recursion using a stack
- [ ] Add a new operation using Visitor or a `switch` expression
- [ ] Name three composites in .NET

**Interview questions (short answers)**

1. **What is the Composite pattern?** Organising objects into trees where leaves and groups share one interface so clients treat them uniformly.
2. **What are the participants?** Component (common interface), Leaf (no children), Composite (has children, delegates and combines), Client.
3. **Safe vs transparent composite?** Safe: child methods only on composites, compile-time safety. Transparent: child methods on all nodes, uniform but leaves throw at run time.
4. **How does a composite compute a total?** It calls the same method on each child and combines the results, e.g. `children.Sum(c => c.GetPrice())`.
5. **Composite vs Decorator?** Both use recursive composition; Decorator wraps one object to add behaviour, Composite holds many children to represent a whole.
6. **How do you add new operations without editing every node?** Use Visitor, or a pattern-matching switch over a closed hierarchy.
7. **What risks come with recursion?** Stack overflow on deep trees, infinite loops with cycles; use explicit stacks and cycle checks.
8. **How do you prevent cycles?** Check in `Add` that the child is not the node or any of its ancestors.
9. **Give .NET examples.** WinForms/WPF control trees, `IConfigurationSection.GetChildren()`, expression trees, `JsonNode`, `CompositeFileProvider`.
10. **When not to use Composite?** Flat lists, fixed one-level structures, or graphs with shared nodes.
11. **How do you store a composite in a database?** A self-referencing table with `ParentId` (adjacency list), or closure tables/hierarchyid for fast subtree queries.
12. **Can composites be immutable?** Yes; records with read-only child lists make trees thread-safe and cacheable.
13. **What is `CompositeFileProvider`?** An `IFileProvider` that combines several providers and searches them in order; a composite of providers.
