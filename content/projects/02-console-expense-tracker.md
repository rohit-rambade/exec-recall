# Console Expense Tracker

A menu-driven console app that records your daily spending, groups it by category and month, warns you when you go over budget, and saves everything to a JSON file. It is the ideal first project: small enough to finish in a weekend, but it touches classes, collections, LINQ, file I/O and error handling all at once.

| | |
| --- | --- |
| **Level** | Beginner |
| **Time** | 1 weekend |
| **Stack** | C# 14, .NET 10 console app, System.Text.Json, xUnit (optional) |
| **You'll practise** | Variables & control flow, classes & records, `List<T>` & `Dictionary`, LINQ grouping and sums, File I/O & JSON, exception handling, DateTime |

## 1. What You'll Build

A single console application, `ExpenseTracker`, that shows a menu, reads commands, and keeps a list of expenses in memory. On start it loads `expenses.json`; on exit (and after every change) it saves back to the file.

```text
=== Expense Tracker ===  (November 2026, 14 expenses)
1. Add expense
2. List expenses
3. Edit expense
4. Delete expense
5. Monthly summary
6. Set budget
7. Export to CSV
0. Exit
> 5

Summary for 2026-11
Category        Spent     Budget    Status
Food          8,450.00  10,000.00   OK (84%)
Transport     3,200.00   3,000.00   OVER by 200.00
Rent         18,000.00  18,000.00   OK (100%)
Fun           2,150.00          -   no budget
---------------------------------------------
Total        31,800.00
```

Project layout:

```text
ExpenseTracker/
├─ Models/Expense.cs, Category.cs, Budget.cs
├─ Services/ExpenseService.cs, BudgetService.cs
├─ Storage/JsonStore.cs, CsvExporter.cs
├─ UI/Menu.cs, ConsoleInput.cs
├─ Program.cs
└─ expenses.json          (created at run time, git-ignored)
```

## 2. Features

**Must have**

- Add an expense: date (default today), amount, category, optional note.
- List expenses, newest first, with an optional month or category filter.
- Edit and delete an expense by its Id.
- Monthly summary: total per category and grand total for a chosen month.
- Set a monthly budget per category; show a warning when an added expense pushes a category over 80% and over 100%.
- Save to and load from `expenses.json` automatically.
- Export a month (or everything) to CSV.
- Never crash on bad input: invalid numbers, dates or a corrupted file are handled with a clear message.

**Nice to have**

- Custom categories (add/rename) instead of a fixed enum.
- Recurring expenses (rent on the 1st of every month).
- Search notes by keyword.
- A simple text bar chart of category totals.
- Compare this month with last month (difference and percentage).
- Colour output (`Console.ForegroundColor`) for warnings.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Menus, loops, `switch` | Basics & Control Flow |
| Classes, records, properties | OOP, Classes & Objects; Pattern Matching, Immutability & Records |
| `List<T>`, `Dictionary<TKey,TValue>` | Collection Interfaces, Custom Collections & Variance; Arrays |
| `GroupBy`, `Sum`, `Where`, `OrderByDescending` | LINQ |
| Reading/writing files, JSON | File I/O & Serialization |
| `decimal.TryParse`, formatting, `StringBuilder` | Strings & StringBuilder |
| `DateOnly`, month arithmetic | DateTime, Math & Regular Expressions |
| `try`/`catch`, custom messages | Exception Handling |

## 4. Data Model

```mermaid
erDiagram
    Category ||--o{ Expense : classifies
    Category ||--o| Budget : "has monthly"
    Expense {
        int Id PK
        date Date
        decimal Amount
        string Category FK
        string Note
    }
    Budget {
        string Category PK
        decimal MonthlyLimit
    }
```

Use an enum to start; switch to a string-based category later for custom categories.

```csharp
// Models/Category.cs
namespace ExpenseTracker.Models;

public enum Category { Food, Transport, Rent, Utilities, Shopping, Health, Fun, Other }
```

```csharp
// Models/Expense.cs
namespace ExpenseTracker.Models;

public record Expense(int Id, DateOnly Date, decimal Amount, Category Category, string? Note = null);
```

```csharp
// Models/Budget.cs
namespace ExpenseTracker.Models;

public record Budget(Category Category, decimal MonthlyLimit);
```

The whole saved file is one object, so loading and saving is a single call:

```csharp
// Storage/TrackerData.cs
namespace ExpenseTracker.Storage;

public class TrackerData
{
    public List<Expense> Expenses { get; set; } = [];
    public Dictionary<Category, decimal> Budgets { get; set; } = [];
    public int NextId { get; set; } = 1;
}
```

Why a `record` for `Expense`? Expenses are values: two expenses with the same data are equal, and editing creates a new copy with `with { Amount = 500 }`, which makes "undo" easy later.

## 5. API Endpoints / Commands / Screens

| Menu | Command | Input | Output / behaviour |
| --- | --- | --- | --- |
| 1 | Add expense | date (Enter = today), amount, category, note | `Added #15`; budget warning if over 80% / 100% |
| 2 | List expenses | optional `yyyy-MM` and category | Table: Id, Date, Category, Amount, Note; total at the bottom |
| 3 | Edit expense | Id, then each field (Enter keeps current value) | `Updated #7` or `Expense #7 not found` |
| 4 | Delete expense | Id, confirm `y/n` | `Deleted #7` |
| 5 | Monthly summary | `yyyy-MM` (Enter = current month) | Per-category spent, budget, status; grand total |
| 6 | Set budget | category, limit (0 removes it) | `Budget for Food set to 10,000.00` |
| 7 | Export to CSV | `yyyy-MM` or `all`, file name | `Exported 14 rows to nov-2026.csv` |
| 0 | Exit | - | Saves and exits |

## 6. Step-by-Step Build Plan

### Milestone 1: Project and Menu Loop

Create the project and a loop that shows the menu and dispatches commands.

```bash
dotnet new console -n ExpenseTracker
cd ExpenseTracker
```

```csharp
// Program.cs
using ExpenseTracker.UI;

var menu = new Menu(/* services come in milestone 2 */);
menu.Run();
```

```csharp
// UI/Menu.cs
namespace ExpenseTracker.UI;

public class Menu
{
    public void Run()
    {
        while (true)
        {
            PrintMenu();
            var choice = Console.ReadLine()?.Trim();
            switch (choice)
            {
                case "1": AddExpense(); break;
                case "2": ListExpenses(); break;
                // ...
                case "0": return;
                default: Console.WriteLine("Unknown option."); break;
            }
        }
    }
}
```

**Done when:** the menu shows, every option prints a placeholder, and `0` exits cleanly.

### Milestone 2: Add and List Expenses

Write a reusable input helper so that bad input never crashes the app. This is where `TryParse` earns its place.

```csharp
// UI/ConsoleInput.cs
using System.Globalization;

namespace ExpenseTracker.UI;

public static class ConsoleInput
{
    public static decimal ReadDecimal(string prompt, decimal min = 0.01m)
    {
        while (true)
        {
            Console.Write(prompt);
            if (decimal.TryParse(Console.ReadLine(), NumberStyles.Number, CultureInfo.CurrentCulture, out var value)
                && value >= min)
                return value;
            Console.WriteLine($"Enter a number of at least {min}.");
        }
    }

    public static DateOnly ReadDate(string prompt, DateOnly defaultValue)
    {
        // Empty input -> defaultValue; otherwise DateOnly.TryParseExact(text, "yyyy-MM-dd", ...)
        throw new NotImplementedException();
    }

    public static T ReadEnum<T>(string prompt) where T : struct, Enum
    {
        // Print Enum.GetValues<T>() with numbers, accept a number or a name (ignore case)
        throw new NotImplementedException();
    }
}
```

The service holds the list and assigns Ids:

```csharp
// Services/ExpenseService.cs
namespace ExpenseTracker.Services;

public class ExpenseService(TrackerData data)
{
    public Expense Add(DateOnly date, decimal amount, Category category, string? note)
    {
        var expense = new Expense(data.NextId++, date, amount, category, note);
        data.Expenses.Add(expense);
        return expense;
    }

    public IEnumerable<Expense> List(int? year = null, int? month = null, Category? category = null) =>
        data.Expenses
            .Where(e => year is null || e.Date.Year == year)
            .Where(e => month is null || e.Date.Month == month)
            .Where(e => category is null || e.Category == category)
            .OrderByDescending(e => e.Date)
            .ThenByDescending(e => e.Id);
}
```

Format the table with alignment specifiers: `$"{e.Id,4}  {e.Date:yyyy-MM-dd}  {e.Category,-10} {e.Amount,12:N2}"`.

**Done when:** you can add several expenses, list them newest first, and typing `abc` as an amount just asks again.

### Milestone 3: Edit and Delete

Records are immutable, so editing means replacing the item at its index with a modified copy.

```csharp
public bool Update(int id, Func<Expense, Expense> change)
{
    var index = data.Expenses.FindIndex(e => e.Id == id);
    if (index < 0) return false;
    data.Expenses[index] = change(data.Expenses[index]);
    return true;
}

// Caller:
service.Update(7, e => e with { Amount = newAmount, Note = newNote });
```

**Done when:** editing keeps unchanged fields when the user presses Enter, and deleting asks for confirmation and reports "not found" for unknown Ids.

### Milestone 4: Monthly Summary with LINQ

This is the heart of the project. Group the month's expenses by category and sum them.

```csharp
public record CategoryTotal(Category Category, decimal Spent, decimal? Budget);

public IReadOnlyList<CategoryTotal> MonthlySummary(int year, int month) =>
    data.Expenses
        .Where(e => e.Date.Year == year && e.Date.Month == month)
        .GroupBy(e => e.Category)
        .Select(g => new CategoryTotal(
            g.Key,
            g.Sum(e => e.Amount),
            data.Budgets.TryGetValue(g.Key, out var limit) ? limit : null))
        .OrderByDescending(t => t.Spent)
        .ToList();
```

Tricky parts to think about:

- Categories with a budget but **no spending** this month are missing from `GroupBy`. Should they appear with 0? (Hint: start from the budget keys and left-join, or `Union` the keys.)
- Use `decimal`, never `double`, for money. `0.1 + 0.2` in `double` is not `0.3`.
- Read the month as `yyyy-MM` with `DateOnly.TryParseExact($"{text}-01", "yyyy-MM-dd", ...)`.

**Done when:** the summary matches a hand calculation for a test month and shows a grand total.

### Milestone 5: Budgets and Warnings

After every add or edit, check the category's month total against its budget.

```csharp
public enum BudgetStatus { NoBudget, Ok, Warning, Over }

public static BudgetStatus Evaluate(decimal spent, decimal? limit) => limit switch
{
    null                          => BudgetStatus.NoBudget,
    var l when spent > l          => BudgetStatus.Over,
    var l when spent >= l * 0.8m  => BudgetStatus.Warning,
    _                             => BudgetStatus.Ok
};
```

**Done when:** adding an expense that crosses 80% prints a yellow warning, and crossing 100% prints a red "over budget by X" message.

### Milestone 6: Save and Load JSON

Save after every change so a crash never loses data. Write to a temporary file first, then replace, so a crash mid-write cannot corrupt the file.

```csharp
// Storage/JsonStore.cs
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ExpenseTracker.Storage;

public class JsonStore(string path)
{
    private static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() }   // "Food" instead of 0
    };

    public TrackerData Load()
    {
        if (!File.Exists(path)) return new TrackerData();
        try
        {
            var json = File.ReadAllText(path);
            return JsonSerializer.Deserialize<TrackerData>(json, Options) ?? new TrackerData();
        }
        catch (JsonException ex)
        {
            // Back up the bad file instead of silently overwriting it
            File.Copy(path, path + ".corrupt", overwrite: true);
            Console.WriteLine($"Could not read {path} ({ex.Message}). Starting empty; backup saved.");
            return new TrackerData();
        }
    }

    public void Save(TrackerData data)
    {
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(data, Options));
        File.Move(temp, path, overwrite: true);
    }
}
```

**Done when:** you can close and reopen the app and see the same data; deliberately breaking the JSON file produces a friendly message and a `.corrupt` backup.

### Milestone 7: CSV Export

CSV looks trivial until a note contains a comma or a quote. Escape fields properly:

```csharp
static string Csv(string? value)
{
    if (string.IsNullOrEmpty(value)) return "";
    return value.IndexOfAny([',', '"', '\n']) >= 0
        ? $"\"{value.Replace("\"", "\"\"")}\""
        : value;
}
```

Use `CultureInfo.InvariantCulture` for numbers and `yyyy-MM-dd` for dates so the file opens the same way on every machine.

**Done when:** an exported file with a note like `Dinner, "birthday"` opens correctly in Excel.

## 7. Stretch Goals

- Replace the enum with user-defined categories stored in the JSON file.
- Add recurring expenses: a `RecurringExpense` record and a method that generates missing entries on start-up.
- Add an `undo` command using a `Stack<Expense>` of previous versions.
- Use `async` file I/O (`File.ReadAllTextAsync`) and `JsonSerializer.SerializeAsync` with a `FileStream`.
- Move storage behind an `IExpenseStore` interface and add a SQLite implementation with EF Core.
- Use the `System.CommandLine` package so commands also work non-interactively: `expense add 250 Food "Lunch"`.
- Use Spectre.Console for nicer tables and bar charts.
- Turn it into a minimal API (`GET /expenses?month=2026-11`) as a first step towards the Task Manager API project.

## 8. Testing & Deployment

**What to test** (xUnit project referencing the console project):

- `MonthlySummary` totals for a known list of expenses, including an empty month.
- `Evaluate` for each budget status boundary: exactly 80%, exactly 100%, just above 100%.
- CSV escaping for commas, quotes and new lines.
- JSON round trip: save then load returns equal data (records make `Assert.Equal` easy).

```csharp
[Theory]
[InlineData(799,  1000, BudgetStatus.Ok)]
[InlineData(800,  1000, BudgetStatus.Warning)]
[InlineData(1000, 1000, BudgetStatus.Warning)]
[InlineData(1001, 1000, BudgetStatus.Over)]
public void Evaluate_ReturnsExpectedStatus(int spent, int limit, BudgetStatus expected) =>
    Assert.Equal(expected, BudgetService.Evaluate(spent, limit));   // int converts to decimal implicitly
```

**Run and publish**

```bash
dotnet run
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true
```

Store `expenses.json` next to the executable, or in the user's application data folder (`Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData)`) for a more realistic app.

## 9. Show It Off

- Record a short terminal GIF: add three expenses, trigger a budget warning, show the summary.
- Include a sample `expenses.sample.json` so reviewers can try the summary straight away.
- In the README, explain the file format and how corrupted files are handled.

**Interview talking points**

1. Why `decimal` rather than `double` for money, and how you formatted currency.
2. Why `Expense` is a record and how `with` expressions made editing simple.
3. How you made saving safe (write to a temp file, then move) and handled a corrupted file.
4. How the summary uses `GroupBy` and `Sum`, and how you handled categories with a budget but no spending.
5. How you would change the storage to a database without touching the menu code.

## 10. Checklist

- [ ] Create the console project and the menu loop
- [ ] Write safe input helpers for numbers, dates and enums
- [ ] Add and list expenses with filters
- [ ] Edit (with `with` expressions) and delete with confirmation
- [ ] Monthly summary with `GroupBy` and `Sum`
- [ ] Budgets with 80% and 100% warnings
- [ ] Save and load JSON with safe writes and corrupted-file handling
- [ ] CSV export with correct escaping
- [ ] Unit tests for summary, budget status and CSV escaping
- [ ] Publish a single-file executable
- [ ] README with a GIF, sample data and design decisions
