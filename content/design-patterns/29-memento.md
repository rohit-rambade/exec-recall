# Memento

Capture an object's internal state as a snapshot so it can be restored later, without exposing that state to the rest of the program. Covers originator, memento and caretaker, undo/redo for a claim form editor and a report designer, records as mementos, snapshot size and storage, serialisation-based snapshots, Memento vs Command for undo, and the link to event sourcing.

## 1. Intent

**Memento** captures and externalises an object's internal state so that the object can be restored to that state later, **without violating encapsulation**. The object that owns the state (the *originator*) creates the snapshot and is the only one that can read it back; whoever stores the snapshots (the *caretaker*) treats them as opaque tokens.

**Analogy:** a save point in a video game. The game (originator) writes a save file; the save menu (caretaker) lists and keeps the save files but has no idea what's inside them. Loading a save puts the game back exactly where it was.

## 2. The Problem

A claim form editor needs Undo. The first attempt lets the undo manager copy fields out of the form.

```csharp
public class ClaimForm
{
    public string PatientName { get; set; } = "";
    public string HospitalName { get; set; } = "";
    public decimal Amount { get; set; }
    public List<string> Diagnoses { get; set; } = [];
    private int _revision;                 // private: the undo manager can't see it
}

public class UndoManager
{
    private readonly Stack<(string, string, decimal, List<string>)> _history = new();

    public void Save(ClaimForm f) =>
        _history.Push((f.PatientName, f.HospitalName, f.Amount, f.Diagnoses));  // BUG: shares the list

    public void Undo(ClaimForm f)
    {
        var (p, h, a, d) = _history.Pop();
        f.PatientName = p; f.HospitalName = h; f.Amount = a; f.Diagnoses = d;  // needs public setters
        // _revision can't be restored at all
    }
}
```

**Pain points**

- Every field must be public and settable just so undo can work: encapsulation is gone.
- The undo manager must change whenever the form gains a field.
- Private state (`_revision`) can't be captured.
- Mutable references (`Diagnoses`) are shared, so later edits corrupt "saved" history.

## 3. Structure

```mermaid
classDiagram
    class ClaimFormEditor {
        -string _patientName
        -decimal _amount
        -ImmutableList~string~ _diagnoses
        -int _revision
        +Save() IMemento
        +Restore(IMemento)
    }
    class IMemento {
        <<interface>>
        +Label string
        +CreatedAt DateTimeOffset
    }
    class Snapshot {
        <<private nested record>>
        +PatientName string
        +Amount decimal
        +Diagnoses ImmutableList~string~
        +Revision int
    }
    class History {
        -Stack~IMemento~ _undo
        -Stack~IMemento~ _redo
        +Backup()
        +Undo()
        +Redo()
    }
    IMemento <|.. Snapshot
    ClaimFormEditor ..> Snapshot : creates / reads
    History o--> IMemento : stores
    History --> ClaimFormEditor : asks to save/restore
```

| Participant | Role | In our example |
| --- | --- | --- |
| Originator | Owns the state; creates and restores mementos | `ClaimFormEditor` |
| Memento | Immutable snapshot; full contents visible only to the originator | private `Snapshot` record behind `IMemento` |
| Caretaker | Stores mementos, decides when to save/restore, never reads them | `History` (undo/redo stacks) |

The **narrow interface** (`IMemento`: label and timestamp only) is what the caretaker sees; the **wide interface** (all fields) is visible only inside the originator because `Snapshot` is a private nested type.

## 4. Implementation

```csharp
using System.Collections.Immutable;

namespace Patterns.Memento;

public interface IMemento
{
    string Label { get; }
    DateTimeOffset CreatedAt { get; }
}

// ORIGINATOR
public sealed class ClaimFormEditor
{
    private string _patientName = "";
    private string _hospitalName = "";
    private decimal _amount;
    private ImmutableList<string> _diagnoses = [];
    private int _revision;

    public void SetPatient(string name)    { _patientName = name; _revision++; }
    public void SetHospital(string name)   { _hospitalName = name; _revision++; }
    public void SetAmount(decimal amount)  { _amount = amount; _revision++; }
    public void AddDiagnosis(string code)  { _diagnoses = _diagnoses.Add(code); _revision++; }

    public override string ToString() =>
        $"rev {_revision}: {_patientName} @ {_hospitalName}, {_amount:N0} INR, dx [{string.Join(", ", _diagnoses)}]";

    // MEMENTO: private nested record, so only ClaimFormEditor can read its fields.
    private sealed record Snapshot(
        string PatientName, string HospitalName, decimal Amount,
        ImmutableList<string> Diagnoses, int Revision,
        string Label, DateTimeOffset CreatedAt) : IMemento;

    public IMemento Save(string label) =>
        new Snapshot(_patientName, _hospitalName, _amount, _diagnoses, _revision, label, DateTimeOffset.UtcNow);

    public void Restore(IMemento memento)
    {
        if (memento is not Snapshot s)
            throw new ArgumentException("Memento was not created by ClaimFormEditor", nameof(memento));
        (_patientName, _hospitalName, _amount, _diagnoses, _revision) =
            (s.PatientName, s.HospitalName, s.Amount, s.Diagnoses, s.Revision);
    }
}

// CARETAKER: undo/redo with a size limit
public sealed class History(ClaimFormEditor editor, int maxDepth = 50)
{
    private readonly LinkedList<IMemento> _undo = new();   // LinkedList: drop oldest when full
    private readonly Stack<IMemento> _redo = new();

    public void Backup(string label)
    {
        _undo.AddLast(editor.Save(label));
        if (_undo.Count > maxDepth) _undo.RemoveFirst();
        _redo.Clear();                                       // a new edit invalidates redo
    }

    public bool Undo()
    {
        if (_undo.Last is null) return false;
        var m = _undo.Last.Value; _undo.RemoveLast();
        _redo.Push(editor.Save("redo"));
        editor.Restore(m);
        Console.WriteLine($"  undo '{m.Label}'");
        return true;
    }

    public bool Redo()
    {
        if (!_redo.TryPop(out var m)) return false;
        _undo.AddLast(editor.Save("undo"));
        editor.Restore(m);
        Console.WriteLine("  redo");
        return true;
    }

    public IEnumerable<string> Labels => _undo.Select(m => $"{m.CreatedAt:HH:mm:ss} {m.Label}");
}

// Program.cs
var editor = new ClaimFormEditor();
var history = new History(editor);

history.Backup("set patient");   editor.SetPatient("Ravi Kumar");
history.Backup("set hospital");  editor.SetHospital("City Care");
history.Backup("set amount");    editor.SetAmount(45_000m);
history.Backup("add diagnosis"); editor.AddDiagnosis("I21.9");
Console.WriteLine(editor);

history.Undo(); Console.WriteLine(editor);
history.Undo(); Console.WriteLine(editor);
history.Redo(); Console.WriteLine(editor);
```

```text
rev 4: Ravi Kumar @ City Care, 45,000 INR, dx [I21.9]
  undo 'add diagnosis'
rev 3: Ravi Kumar @ City Care, 45,000 INR, dx []
  undo 'set amount'
rev 2: Ravi Kumar @ City Care, 0 INR, dx []
  redo
rev 3: Ravi Kumar @ City Care, 45,000 INR, dx []
```

**Why this keeps encapsulation**

- `History` holds `IMemento` values and can only read `Label`/`CreatedAt`.
- `Snapshot` is `private`, so no other class can construct or deconstruct one.
- The editor has no public setters for undo to abuse; its own methods stay the only way to change state.

**Immutable state makes snapshots cheap.** `ImmutableList<string>` (and `string`, `decimal`) can be shared safely between the live object and the snapshot; with a `List<string>` you would need a deep copy (`[.. _diagnoses]`) in `Save`.

### Records as mementos

If the whole state of the originator is already an immutable record, the record *is* the memento: saving is just keeping a reference, and `with` creates the next state.

```csharp
public sealed record ReportLayout(string Title, ImmutableList<string> Columns, string Orientation);

var v1 = new ReportLayout("Claims by Hospital", ["Hospital", "Count"], "Portrait");
var v2 = v1 with { Columns = v1.Columns.Add("Amount") };
var v3 = v2 with { Orientation = "Landscape" };
// v1 and v2 are untouched: undo = go back to the previous reference.
```

This is how Redux-style state stores and many UI frameworks implement undo: keep a list of immutable states.

## 5. Real-World Example

**Report designer with persisted drafts.** Users design claim reports (columns, filters, grouping) in a web UI. They need in-session undo and also "versions" stored in the database so they can return to yesterday's layout. Snapshots are serialised to JSON.

```csharp
namespace Reports.Designer;

public sealed class ReportDesign
{
    private DesignState _state = DesignState.Empty;

    public string Title => _state.Title;
    public IReadOnlyList<string> Columns => _state.Columns;

    public void Rename(string title)             => _state = _state with { Title = title };
    public void AddColumn(string col)            => _state = _state with { Columns = _state.Columns.Add(col) };
    public void SetFilter(string key, string v)  => _state = _state with { Filters = _state.Filters.SetItem(key, v) };
    public void GroupBy(string? col)             => _state = _state with { GroupBy = col };

    // Opaque, serialisable memento: callers get a byte[]/string, not the state.
    public DesignMemento CreateMemento(string label) =>
        new(label, DateTimeOffset.UtcNow, JsonSerializer.Serialize(_state, Json.Options), DesignState.SchemaVersion);

    public void Restore(DesignMemento m)
    {
        if (m.SchemaVersion != DesignState.SchemaVersion)
            throw new NotSupportedException($"Snapshot schema v{m.SchemaVersion} needs migration");
        _state = JsonSerializer.Deserialize<DesignState>(m.Payload, Json.Options)
                 ?? throw new InvalidDataException("Corrupt snapshot");
    }

    // The state itself stays internal to this assembly.
    internal sealed record DesignState(
        string Title, ImmutableList<string> Columns,
        ImmutableDictionary<string, string> Filters, string? GroupBy)
    {
        public const int SchemaVersion = 2;
        public static readonly DesignState Empty = new("Untitled", [], ImmutableDictionary<string, string>.Empty, null);
    }
}

public sealed record DesignMemento(string Label, DateTimeOffset CreatedAt, string Payload, int SchemaVersion);

internal static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}
```

**Caretaker backed by EF Core**

```csharp
public sealed class ReportVersion
{
    public int Id { get; set; }
    public int ReportId { get; set; }
    public required string Label { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public required string Payload { get; set; }      // nvarchar(max) / jsonb
    public int SchemaVersion { get; set; }
    public required string CreatedBy { get; set; }
}

public sealed class ReportVersionStore(ReportsDb db)       // CARETAKER
{
    public async Task SaveAsync(int reportId, DesignMemento m, string user, CancellationToken ct)
    {
        db.Versions.Add(new ReportVersion
        {
            ReportId = reportId, Label = m.Label, CreatedAt = m.CreatedAt,
            Payload = m.Payload, SchemaVersion = m.SchemaVersion, CreatedBy = user
        });
        // Retention: keep the latest 20 versions per report.
        await db.Versions.Where(v => v.ReportId == reportId)
                         .OrderByDescending(v => v.CreatedAt).Skip(19)
                         .ExecuteDeleteAsync(ct);
        await db.SaveChangesAsync(ct);
    }

    public Task<DesignMemento?> GetAsync(int versionId, CancellationToken ct) =>
        db.Versions.Where(v => v.Id == versionId)
                   .Select(v => new DesignMemento(v.Label, v.CreatedAt, v.Payload, v.SchemaVersion))
                   .FirstOrDefaultAsync(ct);
}

// Program.cs
builder.Services.AddScoped<ReportVersionStore>();

app.MapPost("/reports/{id:int}/versions/{versionId:int}/restore",
    async (int id, int versionId, ReportVersionStore store, IReportRepository reports, CancellationToken ct) =>
{
    var memento = await store.GetAsync(versionId, ct);
    if (memento is null) return Results.NotFound();

    var design = await reports.GetAsync(id, ct);
    design.Restore(memento);
    await reports.SaveAsync(id, design, ct);
    return Results.Ok(new { design.Title, design.Columns });
});
```

The caretaker stores and returns an opaque JSON payload. Only `ReportDesign` knows its shape; the schema version guards against restoring snapshots taken before the state changed shape.

### Snapshot size and storage concerns

| Concern | Guidance |
| --- | --- |
| Memory per snapshot | Full copies of big objects add up fast. Cap history depth (`maxDepth`), or snapshot only the part that changed. |
| Sharing vs copying | Immutable members (strings, records, `ImmutableList<T>`) can be shared; mutable ones need deep copies. |
| Frequency | Snapshot per meaningful action, not per keystroke; coalesce rapid edits (typing in a textbox) into one entry. |
| Persistence | Store as JSON with a schema version; compress large payloads; set a retention policy. |
| Sensitive data | Snapshots copy PII/PHI too (patient names, diagnoses). Apply the same encryption, access control and deletion rules. |
| Schema evolution | Old snapshots must be migrated or rejected when the originator's state changes shape. |
| External resources | Don't snapshot handles, connections or file streams; snapshot the data needed to recreate them. |

## 6. Variations

### Serialisation-based snapshots (deep copy)

For mutable object graphs, round-tripping through `System.Text.Json` is an easy deep copy. It is slower and requires serialisable types, but needs no hand-written copy code.

```csharp
public static class Snapshotter
{
    public static string Capture<T>(T state) => JsonSerializer.Serialize(state);
    public static T Restore<T>(string snapshot) => JsonSerializer.Deserialize<T>(snapshot)!;
}
```

Avoid `BinaryFormatter`: it is insecure and removed from .NET 9+.

### Incremental (delta) mementos

Store only the changed fields, or a JSON Patch diff between consecutive states, plus a full snapshot every N entries. Saves memory; restoring needs replaying deltas from the last full snapshot.

### Generic undo stack for immutable state

```csharp
public sealed class UndoStack<TState>(TState initial) where TState : class
{
    private readonly Stack<TState> _past = new(), _future = new();
    public TState Current { get; private set; } = initial;

    public void Apply(Func<TState, TState> change) { _past.Push(Current); _future.Clear(); Current = change(Current); }
    public void Undo() { if (_past.TryPop(out var p)) { _future.Push(Current); Current = p; } }
    public void Redo() { if (_future.TryPop(out var f)) { _past.Push(Current); Current = f; } }
}

var stack = new UndoStack<ReportLayout>(v1);
stack.Apply(s => s with { Title = "Q4 Claims" });
stack.Undo();      // Current.Title == "Claims by Hospital"
```

### Memento vs Command for undo

| | Memento (snapshot) | Command (inverse operation) |
| --- | --- | --- |
| What is stored | The state before the change | The operation and how to reverse it |
| Undo | Restore the snapshot | Call `command.Undo()` |
| Memory | Higher (whole state per step) | Lower (just the parameters) |
| Implementation effort | Low: one Save/Restore pair | Each command needs a correct `Undo` |
| Correctness | Exact: restores precisely | Risky if the inverse isn't exact (rounding, side effects) |
| Works with irreversible operations | Yes (for in-memory state) | Only if an inverse exists |
| Best for | Small/medium state, complex edits, immutable models | Large state, simple reversible operations |

They are often combined: each command stores a memento of the state it touched, and its `Undo` restores that memento (see the Command page).

### Event sourcing: a related idea

Event sourcing stores the **sequence of events** (`ClaimSubmitted`, `ClaimApproved { Amount = 40000 }`, `ClaimSettled`) instead of the current state. State at any point in time is rebuilt by replaying events. Long streams use **snapshots**, which are mementos: "state as of event 500", so replay starts there instead of from the beginning. Libraries like Marten support snapshots directly.

## 7. Where .NET Uses It

- **EF Core change tracker**: when an entity is loaded, EF keeps its *original values* (`EntityEntry.OriginalValues`), a memento used to detect changes and generate `UPDATE` statements. `entry.CurrentValues.SetValues(entry.OriginalValues)` restores it; `entry.Reload()` restores from the database.
- **`DataTable` / `DataRow`**: `RowState`, original vs current versions, `RejectChanges()` and `AcceptChanges()` form a built-in memento/undo mechanism.
- **`IEditableObject`** (`BeginEdit`, `CancelEdit`, `EndEdit`): WinForms/WPF grids call these; implementations typically take a snapshot in `BeginEdit` and restore it in `CancelEdit`.
- **WPF/WinForms text boxes**: built-in undo stacks (`TextBox.Undo()`, `UndoLimit`).
- **Roslyn**: immutable syntax trees and `Solution` snapshots; every edit returns a new tree, old ones remain valid.
- **Blazor/ASP.NET Core `PersistentComponentState`** and session state: serialise component state and restore it later.
- **`System.Collections.Immutable`**: cheap structural sharing makes snapshot-style designs practical.

## 8. When to Use and When Not To

**Use when**

- You need undo/redo, cancel-edit, rollback of in-memory changes or "versions" of a document.
- You want to restore an object without exposing its internals through public setters.
- You need checkpoints in long processes (resume an import from the last good point).

**Avoid when**

- The state is huge and changes are small: use commands or deltas.
- The state includes external resources (DB connections, files, network) that can't be "restored" by copying fields.
- The database already provides what you need (transactions, temporal tables, row versioning).

**Pitfalls**

- Shallow copies of mutable collections, so snapshots change along with the live object.
- Unlimited history causing memory growth.
- Forgetting to clear the redo stack after a new edit.
- Exposing the memento's contents (public properties) and breaking encapsulation.
- Persisted snapshots without a schema version: restoring after a model change fails or silently loses data.
- Storing sensitive data in snapshots without the same protection as the source.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Command | Alternative or partner for undo; commands can hold mementos of what they changed. See the Command page. |
| Prototype | Both copy objects; Prototype clones to create new objects, Memento copies state to restore the same object. |
| Iterator | An iterator's position can be saved as a memento (resumable cursors, keyset `lastId`). |
| State | A context's current state can be part of the snapshot; restoring brings the lifecycle back too. |
| Event sourcing | Rebuilds state from events; uses mementos as snapshots to speed up replay. |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Three roles: originator (creates/restores), memento (immutable snapshot), caretaker (stores, never reads).
- Encapsulation is kept by a narrow interface for the caretaker and a private nested memento type.
- Immutable state (records, immutable collections) makes snapshots cheap and safe.
- Limit history size, clear redo on new edits, coalesce rapid edits.
- Persisted snapshots need serialisation, a schema version, retention and data protection.
- Memento stores state; Command stores operations. Often combined.

**Cheat sheet**

```csharp
public interface IMemento { string Label { get; } }

public sealed class Editor
{
    private string _text = "";
    public void Type(string s) => _text += s;
    public override string ToString() => _text;

    private sealed record Snap(string Text, string Label) : IMemento;
    public IMemento Save(string label) => new Snap(_text, label);
    public void Restore(IMemento m) => _text = ((Snap)m).Text;
}

var ed = new Editor();
var undo = new Stack<IMemento>();
undo.Push(ed.Save("before hello")); ed.Type("hello");
undo.Push(ed.Save("before world")); ed.Type(" world");
ed.Restore(undo.Pop());              // "hello"
```

**Checklist**

- [ ] Name the three participants and their responsibilities
- [ ] Implement a memento as a private nested record behind a narrow interface
- [ ] Build a caretaker with undo, redo and a depth limit
- [ ] Explain why immutable collections make snapshots cheap
- [ ] Use records with `with` as mementos
- [ ] Serialise a memento to JSON with a schema version and store it via EF Core
- [ ] List snapshot size and storage concerns
- [ ] Compare Memento and Command for undo
- [ ] Explain how event sourcing uses snapshots

**Interview questions (short answers)**

1. **What is the Memento pattern?** Capturing an object's state in a snapshot so it can be restored later without exposing its internals.
2. **What are the participants?** Originator (owns state, creates/restores), Memento (snapshot), Caretaker (stores snapshots).
3. **How does Memento preserve encapsulation?** The caretaker sees only an opaque/narrow interface; only the originator can read the snapshot's contents.
4. **How do you implement that in C#?** A private nested record implementing a public marker interface such as `IMemento`.
5. **Why should mementos be immutable?** So a stored snapshot can't change after it's taken.
6. **What's the problem with shallow copies?** Mutable references (lists) are shared, so later edits alter old snapshots.
7. **Memento vs Command for undo?** Memento stores full state (simple, exact, more memory); Command stores operations and inverses (less memory, each inverse must be correct).
8. **How do you limit memory usage?** Cap history depth, coalesce edits, use deltas, share immutable parts.
9. **Why clear the redo stack on a new edit?** The redo states belong to a branch of history that no longer applies.
10. **How would you persist mementos?** Serialise to JSON with a schema version, store with timestamp/user, apply retention and protect sensitive data.
11. **Where does .NET use mementos?** EF Core original values, `DataRow.RejectChanges`, `IEditableObject.CancelEdit`, text box undo.
12. **How do records help?** Immutable records with `with` expressions make each state a free snapshot.
13. **How does event sourcing relate?** It stores events instead of state; snapshots (mementos) speed up rebuilding state from long event streams.
14. **Memento vs Prototype?** Prototype clones to make a new object; Memento captures state to restore the same object.
