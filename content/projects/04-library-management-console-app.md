# Library Management Console App

A console app for a neighbourhood library: a catalogue of books, e-books and magazines, members, loans, returns, due dates, fines and reservations. It is the natural step up from the beginner projects because the rules interact (a reserved book cannot be renewed, a member with unpaid fines cannot borrow), which forces you to use inheritance, interfaces, events and custom exceptions properly.

| | |
| --- | --- |
| **Level** | Beginner → lower Intermediate |
| **Time** | 2 weekends |
| **Stack** | C# 14, .NET 10 console app, System.Text.Json, optional EF Core 10 + SQLite, xUnit |
| **You'll practise** | Inheritance & abstract classes, interfaces, events & delegates, custom exceptions, pattern matching, JSON then EF Core persistence |

## 1. What You'll Build

A console app, `LibraryApp`, with a menu for librarians:

- A **catalogue** of `LibraryItem`s: `Book`, `EBook` and `Magazine`, each with different loan rules.
- **Members** with a membership type (Standard, Premium) that sets how many items they can borrow.
- **Loans**: borrow, return, renew, with due dates and fines for late returns.
- **Reservations**: a queue for items that are currently on loan.
- **Notifications** raised as events (item overdue, reserved item available) and handled by a console notifier.

```text
> return 1042
Returned "Clean Code" (copy 1042) by M-007 Arjun Rao.
Returned 3 days late. Fine: 30.00 (outstanding total: 30.00)
[NOTIFY] "Clean Code" is now held for M-012 Divya Menon until 2026-12-03.
```

Project layout:

```text
LibraryApp/
├─ src/LibraryApp/
│  ├─ Domain/LibraryItem.cs, Book.cs, EBook.cs, Magazine.cs, Member.cs, Loan.cs, Reservation.cs
│  ├─ Domain/Exceptions/LibraryException.cs (+ specific exceptions)
│  ├─ Services/LoanService.cs, ReservationService.cs, FinePolicy.cs, OverdueChecker.cs
│  ├─ Persistence/ILibraryStore.cs, JsonLibraryStore.cs, (later) EfLibraryStore.cs
│  ├─ UI/Menu.cs, ConsoleNotifier.cs
│  └─ Program.cs
└─ tests/LibraryApp.Tests/
```

## 2. Features

**Must have**

- Add, list, search (title, author, ISBN) and remove catalogue items.
- Three item types with different rules: books (14-day loan), e-books (7-day loan, no fines, auto-return), magazines (7-day loan, reference-only for the latest issue).
- Register members; Standard members may borrow 3 items, Premium 6.
- Borrow an item: reject if unavailable, member over limit, member has fines above a threshold, or item reserved for someone else.
- Return an item; calculate the fine for late returns (per day, capped).
- Renew once, only if nobody has reserved the item.
- Reserve an item that is on loan; first-come-first-served queue; hold the item for 3 days when returned.
- Overdue check raises an event for each overdue loan; the console prints notices.
- Custom exceptions for every business rule violation, caught and shown nicely in the UI.
- Save and load everything to JSON.

**Nice to have**

- Pay fines (partially or fully).
- Member history and "most borrowed" report.
- Multiple copies of the same title (a `Title` with many `Copy` records).
- Swap JSON for SQLite with EF Core behind the same interface.
- A fake clock so you can "fast-forward" days to test fines and holds.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| `abstract` base class, `override`, `sealed` | Inheritance |
| `ILoanable`, `IReservable`, strategy objects | Abstraction & Interfaces |
| `event EventHandler<T>`, raising and subscribing | Delegates, Events & Lambdas |
| Custom exception hierarchy, `when` filters | Exception Handling |
| Type and property patterns, `switch` expressions | Pattern Matching, Immutability & Records |
| `Queue<T>`, `Dictionary`, `HashSet` | Collection Interfaces, Custom Collections & Variance |
| Search, reports | LINQ |
| Polymorphic JSON | File I/O & Serialization |
| Due dates, day differences | DateTime, Math & Regular Expressions |
| SQLite with EF Core (optional) | Entity Framework Core with SQL Server (same concepts) |

## 4. Data Model

```mermaid
erDiagram
    LibraryItem ||--o{ Loan : "is borrowed in"
    Member ||--o{ Loan : borrows
    LibraryItem ||--o{ Reservation : "is reserved in"
    Member ||--o{ Reservation : places
    LibraryItem {
        int Id PK
        string Kind "Book, EBook, Magazine"
        string Title
        int Year
        string Isbn "Book, EBook"
        string Author "Book, EBook"
        int IssueNumber "Magazine"
    }
    Member {
        string MemberId PK
        string Name
        string Type
        decimal OutstandingFines
    }
    Loan {
        int Id PK
        int ItemId FK
        string MemberId FK
        date BorrowedOn
        date DueOn
        date ReturnedOn
        int Renewals
        decimal Fine
    }
    Reservation {
        int Id PK
        int ItemId FK
        string MemberId FK
        datetime PlacedAt
        date HoldUntil
    }
```

The inheritance hierarchy puts shared data in the base class and lets each subclass override the rules:

```csharp
// Domain/LibraryItem.cs
namespace LibraryApp.Domain;

public abstract class LibraryItem(int id, string title, int year)
{
    public int Id { get; } = id;
    public string Title { get; set; } = title;
    public int Year { get; } = year;
    public bool IsOnLoan { get; internal set; }

    public abstract int LoanDays { get; }
    public virtual decimal FinePerDay => 10m;
    public virtual bool CanBeBorrowed => true;

    public abstract string Describe();
    public override string ToString() => $"#{Id} {Describe()}";
}
```

```csharp
// Domain/Book.cs
namespace LibraryApp.Domain;

public class Book(int id, string title, int year, string author, string isbn)
    : LibraryItem(id, title, year)
{
    public string Author { get; } = author;
    public string Isbn { get; } = isbn;
    public override int LoanDays => 14;
    public override string Describe() => $"\"{Title}\" by {Author} ({Year})";
}

public sealed class EBook(int id, string title, int year, string author, string isbn, double sizeMb)
    : Book(id, title, year, author, isbn)
{
    public double SizeMb { get; } = sizeMb;
    public override int LoanDays => 7;
    public override decimal FinePerDay => 0m;          // auto-returned, never late
}

public sealed class Magazine(int id, string title, int year, int issueNumber, bool isLatestIssue)
    : LibraryItem(id, title, year)
{
    public int IssueNumber { get; } = issueNumber;
    public bool IsLatestIssue { get; set; } = isLatestIssue;
    public override int LoanDays => 7;
    public override bool CanBeBorrowed => !IsLatestIssue;  // latest issue is reference-only
    public override string Describe() => $"{Title}, issue {IssueNumber}";
}
```

```csharp
// Domain/Member.cs, Loan.cs, Reservation.cs
namespace LibraryApp.Domain;

public enum MembershipType { Standard, Premium }

public class Member(string memberId, string name, MembershipType type)
{
    public string MemberId { get; } = memberId;
    public string Name { get; set; } = name;
    public MembershipType Type { get; set; } = type;
    public decimal OutstandingFines { get; set; }
    public int MaxLoans => Type == MembershipType.Premium ? 6 : 3;
}

public class Loan
{
    public int Id { get; init; }
    public int ItemId { get; init; }
    public required string MemberId { get; init; }
    public DateOnly BorrowedOn { get; init; }
    public DateOnly DueOn { get; set; }
    public DateOnly? ReturnedOn { get; set; }
    public int Renewals { get; set; }
    public decimal Fine { get; set; }
    public bool IsActive => ReturnedOn is null;
}

public record Reservation(int Id, int ItemId, string MemberId, DateTime PlacedAt)
{
    public DateOnly? HoldUntil { get; set; }
}
```

## 5. API Endpoints / Commands / Screens

| Menu | Command | Input | Possible errors |
| --- | --- | --- | --- |
| 1 | Add item | kind, title, year, kind-specific fields | Validation |
| 2 | Search catalogue | text | - |
| 3 | Register member | id, name, type | Duplicate id |
| 4 | Borrow | member id, item id | `ItemNotAvailableException`, `LoanLimitExceededException`, `OutstandingFinesException`, `ItemReservedException` |
| 5 | Return | item id | `LoanNotFoundException` |
| 6 | Renew | item id | `RenewalNotAllowedException` |
| 7 | Reserve | member id, item id | `AlreadyReservedException`, item already available |
| 8 | Pay fine | member id, amount | Amount above outstanding |
| 9 | Run overdue check | (uses today's date) | - |
| 10 | Reports | member history, overdue list, most borrowed | - |
| 0 | Save and exit | - | - |

## 6. Step-by-Step Build Plan

### Milestone 1: The Item Hierarchy

Write `LibraryItem`, `Book`, `EBook` and `Magazine`. Put a few items in a `List<LibraryItem>` and print them: each one uses its own `Describe()` and `LoanDays`. That is polymorphism.

Use pattern matching to show kind-specific details:

```csharp
static string Details(LibraryItem item) => item switch
{
    EBook { SizeMb: > 50 } e  => $"{e.Describe()} [large e-book, {e.SizeMb:N0} MB]",
    EBook e                   => $"{e.Describe()} [e-book]",
    Book b                    => $"{b.Describe()} ISBN {b.Isbn}",
    Magazine { IsLatestIssue: true } m => $"{m.Describe()} [reference only]",
    Magazine m                => m.Describe(),
    _                         => item.Describe()
};
```

Order matters: `EBook` must come before `Book` because every `EBook` is a `Book`. The compiler warns if a case can never be reached.

**Done when:** a mixed list prints correct descriptions and loan periods.

### Milestone 2: Members and the Custom Exception Hierarchy

Create one base exception so the UI can catch all business errors in one place, and specific ones that carry useful data.

```csharp
// Domain/Exceptions/LibraryException.cs
namespace LibraryApp.Domain.Exceptions;

public abstract class LibraryException(string message) : Exception(message);

public sealed class ItemNotAvailableException(LibraryItem item)
    : LibraryException($"{item.Title} is not available for loan.")
{
    public int ItemId { get; } = item.Id;
}

public sealed class LoanLimitExceededException(Member member)
    : LibraryException($"{member.Name} already has {member.MaxLoans} items (the limit).");

public sealed class OutstandingFinesException(Member member, decimal limit)
    : LibraryException($"{member.Name} owes {member.OutstandingFines:N2}; pay below {limit:N2} to borrow.");
```

**Done when:** each rule has its own exception type and message.

### Milestone 3: Borrow, Return and Fines

The loan service enforces rules in a fixed order and throws the first violation. Inject a clock so tests can control "today".

```csharp
// Services/LoanService.cs
namespace LibraryApp.Services;

public class LoanService(LibraryData data, IFinePolicy finePolicy, TimeProvider clock)
{
    private DateOnly Today => DateOnly.FromDateTime(clock.GetLocalNow().DateTime);

    public Loan Borrow(string memberId, int itemId)
    {
        var member = data.FindMember(memberId) ?? throw new MemberNotFoundException(memberId);
        var item   = data.FindItem(itemId)     ?? throw new ItemNotFoundException(itemId);

        if (!item.CanBeBorrowed || item.IsOnLoan) throw new ItemNotAvailableException(item);
        if (ActiveLoans(memberId).Count() >= member.MaxLoans) throw new LoanLimitExceededException(member);
        if (member.OutstandingFines > finePolicy.BorrowingThreshold)
            throw new OutstandingFinesException(member, finePolicy.BorrowingThreshold);
        // TODO: if the item is held for another member, throw ItemReservedException

        var loan = new Loan
        {
            Id = data.NextLoanId(), ItemId = itemId, MemberId = memberId,
            BorrowedOn = Today, DueOn = Today.AddDays(item.LoanDays)
        };
        item.IsOnLoan = true;
        data.Loans.Add(loan);
        return loan;
    }

    public Loan Return(int itemId) { /* close loan, compute fine, add to member, raise ItemReturned */ throw new NotImplementedException(); }
}
```

`TimeProvider` (built into .NET 8+) replaces `DateTime.Now` and has a `FakeTimeProvider` in the `Microsoft.Extensions.TimeProvider.Testing` package.

Fine rules belong in their own class, so they can change without touching the loan service:

```csharp
public interface IFinePolicy
{
    decimal BorrowingThreshold { get; }
    decimal Calculate(LibraryItem item, DateOnly dueOn, DateOnly returnedOn);
}

public class StandardFinePolicy : IFinePolicy
{
    public decimal BorrowingThreshold => 100m;
    private const decimal MaxFine = 200m;

    public decimal Calculate(LibraryItem item, DateOnly dueOn, DateOnly returnedOn)
    {
        var daysLate = returnedOn.DayNumber - dueOn.DayNumber;
        return daysLate <= 0 ? 0 : Math.Min(daysLate * item.FinePerDay, MaxFine);
    }
}
```

**Done when:** borrowing respects all rules, returning on time costs nothing, and a book returned 3 days late costs 30.00.

### Milestone 4: Events for Notifications

The loan and reservation services should not know about the console. They raise events; the UI subscribes.

```csharp
// Services/LibraryEvents.cs
namespace LibraryApp.Services;

public record OverdueEventArgs(Loan Loan, LibraryItem Item, Member Member, int DaysOverdue);
public record HoldReadyEventArgs(Reservation Reservation, LibraryItem Item, Member Member);

public class OverdueChecker(LibraryData data, TimeProvider clock)
{
    public event EventHandler<OverdueEventArgs>? LoanOverdue;

    public int Run()
    {
        var today = DateOnly.FromDateTime(clock.GetLocalNow().DateTime);
        var count = 0;
        foreach (var loan in data.Loans.Where(l => l.IsActive && l.DueOn < today))
        {
            var item = data.FindItem(loan.ItemId)!;
            var member = data.FindMember(loan.MemberId)!;
            LoanOverdue?.Invoke(this, new(loan, item, member, today.DayNumber - loan.DueOn.DayNumber));
            count++;
        }
        return count;
    }
}
```

```csharp
// Program.cs (wiring)
checker.LoanOverdue += (_, e) =>
    Console.WriteLine($"[NOTIFY] {e.Member.Name}: \"{e.Item.Title}\" is {e.DaysOverdue} day(s) overdue.");
```

> `EventHandler<TEventArgs>` no longer requires `TEventArgs : EventArgs`, so a record works as the event data.

**Done when:** running the overdue check prints one notice per overdue loan, and a second subscriber (e.g. a log file writer) can be added without changing the checker.

### Milestone 5: Reservations and Renewals

Keep one `Queue<Reservation>` per item (or a list ordered by `PlacedAt`). On return, if the queue is not empty, set `HoldUntil = today + 3`, keep the item unavailable to others, and raise `HoldReady`. A renewal must fail with `RenewalNotAllowedException` when the queue is not empty or the loan was already renewed once.

**Done when:** member A borrows, B reserves, A cannot renew, A returns, B is notified, and C cannot borrow the held item.

### Milestone 6: The Menu and Error Handling

Catch business exceptions in one place and let unexpected exceptions surface as bugs:

```csharp
try
{
    action();
}
catch (LibraryException ex)
{
    WriteError(ex.Message);                       // expected: rule violated
}
catch (Exception ex) when (ex is FormatException or OverflowException)
{
    WriteError("Invalid input: " + ex.Message);   // exception filter + type pattern
}
```

**Done when:** every rule violation shows a friendly message and the app keeps running.

### Milestone 7: Persistence (JSON, then Optionally SQLite)

Serializing a `List<LibraryItem>` needs **polymorphic JSON**, or every item comes back as the base type (which is abstract, so it fails).

```csharp
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(Book), "book")]
[JsonDerivedType(typeof(EBook), "ebook")]
[JsonDerivedType(typeof(Magazine), "magazine")]
public abstract class LibraryItem(int id, string title, int year) { /* ... */ }
```

Put storage behind an interface so the database version is a drop-in replacement:

```csharp
public interface ILibraryStore
{
    LibraryData Load();
    void Save(LibraryData data);
}
```

Optional EF Core step: add `Microsoft.EntityFrameworkCore.Sqlite`, map the hierarchy with table-per-hierarchy (the default) and a discriminator:

```csharp
modelBuilder.Entity<LibraryItem>()
    .HasDiscriminator<string>("Kind")
    .HasValue<Book>("Book")
    .HasValue<EBook>("EBook")
    .HasValue<Magazine>("Magazine");
```

**Done when:** a restart restores items of all three kinds, loans and reservations; optionally the same works against `library.db`.

## 7. Stretch Goals

- Model copies: a `Title` (ISBN, author) with several physical `Copy` items, so reservations are per title, not per copy.
- Replace the hold timer with a background loop (`PeriodicTimer`) that expires holds automatically.
- Add a `Specification` pattern for search (`new AuthorSpec("Martin").And(new YearSpec(2008))`).
- Make the services `async` and use `SaveChangesAsync` with EF Core.
- Wrap the domain in a minimal API, then add a small Blazor or React front end.
- Add an audit log of every borrow/return using another event subscriber.

## 8. Testing & Deployment

Business rules are the valuable part to test. Use `FakeTimeProvider` to control dates.

```csharp
[Fact]
public void Return_ThreeDaysLate_ChargesThirty()
{
    var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 1, 10, 0, 0, TimeSpan.Zero));
    var data = TestData.WithBookAndMember();          // your own helper
    var service = new LoanService(data, new StandardFinePolicy(), clock);

    service.Borrow("M-001", 1);                       // due 2026-11-15
    clock.Advance(TimeSpan.FromDays(17));             // returned 2026-11-18

    var loan = service.Return(1);

    Assert.Equal(30m, loan.Fine);
}
```

What to test:

- Each borrowing rule throws the right exception (limit, fines, unavailable, reserved, reference-only magazine).
- Fines: on time, late, capped, e-books never fined.
- Reservations: queue order, hold expiry, renewal blocked.
- Events: subscribe a test handler and assert it was called with the right data.
- JSON round trip keeps the concrete item types.

Publish as a single-file executable (`dotnet publish -c Release -r win-x64 -p:PublishSingleFile=true --self-contained`).

## 9. Show It Off

- Include a class diagram (Mermaid `classDiagram`) of the item hierarchy and the exception hierarchy in the README.
- Provide a seed file with 20 items and 5 members and a "demo script" of commands that shows a full borrow, reserve, return, fine cycle.
- Record a GIF of the overdue check printing notifications.

**Interview talking points**

1. Why `LibraryItem` is abstract and how `EBook` and `Magazine` override the rules.
2. Why the services raise events instead of writing to the console (separation of concerns, testability).
3. Your custom exception hierarchy and why business errors are exceptions here (and when a result type would be better).
4. How `TimeProvider` made date-based rules testable.
5. How polymorphic JSON and EF Core's table-per-hierarchy store the same class hierarchy.

## 10. Checklist

- [ ] `LibraryItem` hierarchy with overridden rules
- [ ] Pattern matching for item details (correct case order)
- [ ] Members with loan limits by membership type
- [ ] Custom exception hierarchy
- [ ] Borrow and return with rule checks and fines
- [ ] `IFinePolicy` and an injectable `TimeProvider`
- [ ] Overdue and hold-ready events with console subscribers
- [ ] Reservations queue, holds and renewal rules
- [ ] Central error handling in the menu
- [ ] Polymorphic JSON persistence
- [ ] Optional: SQLite with EF Core behind `ILibraryStore`
- [ ] Unit tests with `FakeTimeProvider`
- [ ] README with class diagrams and a demo script
