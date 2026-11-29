# Student Grade Manager

A console app for a small school or training institute: register students and courses, enrol students, record marks, and produce GPAs, rankings and report cards. It is a great second project because the rules (validation, grading schemes, ties in rankings) push you into proper object-oriented design and your first unit tests.

| | |
| --- | --- |
| **Level** | Beginner |
| **Time** | 1–2 weekends |
| **Stack** | C# 14, .NET 10 console app, System.Text.Json, xUnit |
| **You'll practise** | Encapsulation & validation, interfaces & inheritance, generics, LINQ, ranking logic, unit testing |

## 1. What You'll Build

A console app, `GradeManager`, that manages:

- **Students** with a roll number, name and email.
- **Courses** with a code, title, credits and a grading scheme.
- **Enrolments** linking a student to a course for a term, holding the marks.
- **Reports**: course results, student report cards, GPA, class rankings.

Different courses can grade differently: a theory course uses letter grades on a 10-point scale, a lab course is pass/fail, and an elective uses percentages. That variation is modelled with an `IGradingScheme` interface.

```text
> report S003

REPORT CARD  -  Term 2026-T1
Student: S003  Meera Iyer
Course   Title                     Credits  Marks  Grade  Points
CS101    Programming in C#         4        86     A      9
CS102    Databases                 3        74     B      8
CS110    Programming Lab           2        -      Pass   -
---------------------------------------------------------------
GPA (graded credits only): 8.57      Class rank: 2 of 18
```

Project layout:

```text
GradeManager/
├─ src/GradeManager/
│  ├─ Models/Student.cs, Course.cs, Enrolment.cs
│  ├─ Grading/IGradingScheme.cs, LetterGradeScheme.cs, PassFailScheme.cs, PercentageScheme.cs
│  ├─ Data/IRepository.cs, Repository.cs, JsonDataStore.cs
│  ├─ Services/GradeService.cs, RankingService.cs, ReportService.cs
│  └─ Program.cs
└─ tests/GradeManager.Tests/
```

## 2. Features

**Must have**

- Add, list, edit and remove students and courses, with validation (non-empty names, valid email, credits 1–6, unique codes).
- Enrol a student in a course for a term; prevent duplicate enrolments.
- Record and update marks (0–100) for an enrolment.
- Each course uses one grading scheme: letter grade, pass/fail or percentage.
- GPA per student (credit-weighted, only for schemes that produce grade points).
- Course statistics: average, highest, lowest, pass rate.
- Class ranking by GPA with correct handling of ties (1, 2, 2, 4).
- Report card for a student.
- Search students by name or roll number (partial, case-insensitive).
- Save and load all data as JSON.

**Nice to have**

- Weighted assessments per course (assignments 30%, mid-term 20%, final 50%).
- Dense ranking option (1, 2, 2, 3) chosen from the menu.
- Export report cards to text or CSV files.
- Grade distribution histogram per course.
- Import students from a CSV file.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Classes, constructors, properties with validation | OOP, Classes & Objects; Constructors, Properties & Indexers; Methods & Encapsulation |
| Interfaces and polymorphism | Abstraction & Interfaces |
| Base classes and overriding | Inheritance |
| `Repository<T>` with constraints | Generics |
| Grouping, averaging, ordering, joins in memory | LINQ |
| Records for read-only results | Pattern Matching, Immutability & Records |
| Throwing and catching validation errors | Exception Handling |
| JSON persistence | File I/O & Serialization |
| Name search, email validation | Strings & StringBuilder; DateTime, Math & Regular Expressions |

## 4. Data Model

```mermaid
erDiagram
    Student ||--o{ Enrolment : has
    Course ||--o{ Enrolment : has
    Student {
        string RollNo PK
        string Name
        string Email
    }
    Course {
        string Code PK
        string Title
        int Credits
        string Scheme
    }
    Enrolment {
        string RollNo FK
        string CourseCode FK
        string Term
        decimal Marks
    }
```

Validation lives **inside** the entity, so an invalid student can never exist. This is encapsulation doing real work.

```csharp
// Models/IEntity.cs
namespace GradeManager.Models;

public interface IEntity
{
    string Key { get; }
}
```

```csharp
// Models/Student.cs
using System.Text.RegularExpressions;

namespace GradeManager.Models;

public partial class Student : IEntity
{
    public string RollNo { get; }
    public string Key => RollNo;

    public string Name
    {
        get;
        set => field = string.IsNullOrWhiteSpace(value)
            ? throw new ArgumentException("Name is required.", nameof(Name))
            : value.Trim();
    }                                                   // C# 14: 'field' keyword

    public string Email
    {
        get;
        set => field = EmailRegex().IsMatch(value)
            ? value.Trim().ToLowerInvariant()
            : throw new ArgumentException($"'{value}' is not a valid email.", nameof(Email));
    }

    public Student(string rollNo, string name, string email)
    {
        RollNo = rollNo;
        Name = name;     // goes through the validating setter
        Email = email;
    }

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    private static partial Regex EmailRegex();
}
```

> The `field` keyword (backing field access in property accessors) is new in C# 14. On older versions, declare a private field explicitly.

```csharp
// Models/Course.cs
namespace GradeManager.Models;

public class Course(string code, string title, int credits, string schemeName) : IEntity
{
    public string Code { get; } = code;
    public string Key => Code;
    public string Title { get; set; } = title;
    public int Credits { get; } = credits is >= 1 and <= 6
        ? credits
        : throw new ArgumentOutOfRangeException(nameof(credits), "Credits must be 1-6.");
    public string SchemeName { get; set; } = schemeName;   // "Letter", "PassFail", "Percentage"
}
```

```csharp
// Models/Enrolment.cs
namespace GradeManager.Models;

public class Enrolment(string rollNo, string courseCode, string term) : IEntity
{
    public string RollNo { get; } = rollNo;
    public string CourseCode { get; } = courseCode;
    public string Term { get; } = term;
    public string Key => $"{RollNo}|{CourseCode}|{Term}";

    public decimal? Marks
    {
        get;
        set => field = value is null or (>= 0 and <= 100)
            ? value
            : throw new ArgumentOutOfRangeException(nameof(Marks), "Marks must be 0-100.");
    }
}
```

## 5. API Endpoints / Commands / Screens

The app uses typed commands rather than a numbered menu, which keeps it fast to use:

| Command | Example | Result |
| --- | --- | --- |
| `add-student` | `add-student S003 "Meera Iyer" meera@school.test` | Adds a student or shows the validation error |
| `add-course` | `add-course CS101 "Programming in C#" 4 Letter` | Adds a course with a scheme |
| `enrol` | `enrol S003 CS101 2026-T1` | Creates an enrolment; rejects duplicates |
| `marks` | `marks S003 CS101 2026-T1 86` | Records or updates marks |
| `students` / `courses` | `students` | Lists all, sorted |
| `find` | `find mee` | Case-insensitive search by name or roll number |
| `course-stats` | `course-stats CS101 2026-T1` | Average, min, max, pass rate, grade distribution |
| `report` | `report S003` | Report card with GPA and rank |
| `rank` | `rank 2026-T1` | Class ranking with ties |
| `save` / `exit` | `exit` | Saves to `grades.json` |

## 6. Step-by-Step Build Plan

### Milestone 1: Entities with Validation

Write `Student`, `Course` and `Enrolment` as above. Try creating invalid objects in `Program.cs` and catch the exceptions.

**Done when:** `new Student("S1", "", "x")` throws a clear `ArgumentException`, and valid objects are created normally.

### Milestone 2: A Generic Repository

One generic class stores any entity that has a key, so you do not write three nearly identical classes.

```csharp
// Data/IRepository.cs
namespace GradeManager.Data;

public interface IRepository<T> where T : class, IEntity
{
    void Add(T item);
    T? Find(string key);
    IReadOnlyList<T> GetAll();
    bool Remove(string key);
}
```

```csharp
// Data/Repository.cs
namespace GradeManager.Data;

public class Repository<T> : IRepository<T> where T : class, IEntity
{
    private readonly Dictionary<string, T> _items = new(StringComparer.OrdinalIgnoreCase);

    public void Add(T item)
    {
        if (!_items.TryAdd(item.Key, item))
            throw new InvalidOperationException($"{typeof(T).Name} '{item.Key}' already exists.");
    }

    public T? Find(string key) => _items.GetValueOrDefault(key);
    public IReadOnlyList<T> GetAll() => [.. _items.Values];
    public bool Remove(string key) => _items.Remove(key);
}
```

**Done when:** you can add and find students and courses through `Repository<Student>` and `Repository<Course>`, and duplicates are rejected.

### Milestone 3: Grading Schemes

The interface returns a grade result; each scheme decides what marks mean.

```csharp
// Grading/IGradingScheme.cs
namespace GradeManager.Grading;

public record GradeResult(string Label, decimal? GradePoints, bool Passed);

public interface IGradingScheme
{
    string Name { get; }
    GradeResult Grade(decimal marks);
}
```

```csharp
// Grading/LetterGradeScheme.cs
namespace GradeManager.Grading;

public class LetterGradeScheme : IGradingScheme
{
    public string Name => "Letter";

    public GradeResult Grade(decimal marks) => marks switch
    {
        >= 90 => new("O", 10, true),
        >= 80 => new("A", 9, true),
        >= 70 => new("B", 8, true),
        >= 60 => new("C", 7, true),
        >= 50 => new("D", 6, true),
        >= 40 => new("E", 5, true),
        _     => new("F", 0, false)
    };
}
```

Write `PassFailScheme` (pass at 50, `GradePoints = null`) and `PercentageScheme` (label `"86%"`, points = marks / 10) yourself. Register them in a dictionary keyed by name:

```csharp
var schemes = new Dictionary<string, IGradingScheme>(StringComparer.OrdinalIgnoreCase)
{
    ["Letter"] = new LetterGradeScheme(),
    ["PassFail"] = new PassFailScheme(),
    ["Percentage"] = new PercentageScheme()
};
```

**Done when:** the same marks produce different results for each scheme, and adding a new scheme needs no change to existing code (open/closed principle).

### Milestone 4: Enrolments, Marks and GPA

GPA is credit-weighted and must skip enrolments with no marks or with a scheme that has no grade points.

```csharp
// Services/GradeService.cs
public decimal? CalculateGpa(string rollNo, string? term = null)
{
    var graded = enrolments.GetAll()
        .Where(e => e.RollNo == rollNo && (term is null || e.Term == term) && e.Marks is not null)
        .Select(e =>
        {
            var course = courses.Find(e.CourseCode)!;
            var result = schemes[course.SchemeName].Grade(e.Marks!.Value);
            return (course.Credits, result.GradePoints);
        })
        .Where(x => x.GradePoints is not null)
        .ToList();

    var totalCredits = graded.Sum(x => x.Credits);
    if (totalCredits == 0) return null;                       // nothing graded yet

    return Math.Round(graded.Sum(x => x.Credits * x.GradePoints!.Value) / totalCredits, 2);
}
```

Check against the report card example: (4 x 9 + 3 x 8) / 7 = 60 / 7 = 8.57.

**Done when:** GPA matches hand calculations, returns `null` for a student with no graded courses, and ignores pass/fail courses.

### Milestone 5: Rankings with Ties

Ranking is where most beginners get it wrong. Students with the same GPA share a rank, and the next rank skips (standard competition ranking, like SQL `RANK()`).

```csharp
public record RankedStudent(int Rank, Student Student, decimal Gpa);

public IReadOnlyList<RankedStudent> Rank(IEnumerable<(Student Student, decimal Gpa)> rows)
{
    var ordered = rows.OrderByDescending(r => r.Gpa).ThenBy(r => r.Student.Name).ToList();
    var result = new List<RankedStudent>(ordered.Count);

    for (var i = 0; i < ordered.Count; i++)
    {
        var rank = i > 0 && ordered[i].Gpa == ordered[i - 1].Gpa
            ? result[i - 1].Rank          // tie: same rank as previous
            : i + 1;                      // otherwise: position
        result.Add(new RankedStudent(rank, ordered[i].Student, ordered[i].Gpa));
    }
    return result;
}
```

**Done when:** GPAs 9.1, 8.5, 8.5, 8.0 rank as 1, 2, 2, 4. Compare with the RANK vs DENSE_RANK discussion on the Window Functions page.

### Milestone 6: Statistics, Search and Report Cards

Course statistics are a single LINQ pipeline over enrolments with marks: `Average`, `Max`, `Min`, `Count(passed) / Count()`. Guard against empty sequences (`Average` throws on an empty sequence of non-nullable values).

Search uses `Contains(term, StringComparison.OrdinalIgnoreCase)` on name and roll number.

**Done when:** `report`, `course-stats` and `find` produce correct, aligned output.

### Milestone 7: Command Parsing and Persistence

Split input while respecting quotes (`"Meera Iyer"` is one argument). A small regex does it: `Regex.Matches(line, "\"([^\"]*)\"|(\\S+)")`. Persist all three repositories to one JSON file. Because the entities validate in their constructors, deserialization goes through the same rules; use `[JsonConstructor]` if you have several constructors.

**Done when:** data survives a restart and quoted names work.

## 7. Stretch Goals

- Weighted assessments: `Assessment(string Name, decimal Weight, decimal? Marks)` per enrolment; the final mark is the weighted sum, validated so weights add up to 100.
- Add a base class `GradingSchemeBase` with shared validation, and compare it to the interface-only design.
- Replace JSON with SQLite and EF Core, keeping the `IRepository<T>` interface.
- Generate PDF report cards with a library such as QuestPDF.
- Turn the service layer into a Web API (`GET /students/{rollNo}/report`) and reuse every unit test.
- Add an `IComparer<RankedStudent>` for custom tie-breaking (e.g. by highest single mark).

## 8. Testing & Deployment

This is the project where unit testing should become a habit. Grade calculation is pure logic, perfect for tests.

```bash
dotnet new xunit -n GradeManager.Tests -o tests/GradeManager.Tests
dotnet add tests/GradeManager.Tests reference src/GradeManager
```

```csharp
public class LetterGradeSchemeTests
{
    private readonly LetterGradeScheme _scheme = new();

    [Theory]
    [InlineData(95, "O", 10)]
    [InlineData(90, "O", 10)]    // boundary
    [InlineData(89.99, "A", 9)]
    [InlineData(40, "E", 5)]
    [InlineData(39, "F", 0)]
    public void Grade_MapsMarksToLetter(double marks, string label, int points)
    {
        var result = _scheme.Grade((decimal)marks);   // attributes cannot hold decimal constants
        Assert.Equal(label, result.Label);
        Assert.Equal(points, result.GradePoints);
    }
}
```

What to test:

- Every grading scheme at its boundaries.
- GPA: weighted correctly, ignores pass/fail and ungraded courses, `null` when nothing is graded.
- Ranking: ties, all equal, single student, empty list.
- Validation: invalid names, emails, credits and marks throw.
- Repository: duplicate keys rejected, case-insensitive lookup.

Run with `dotnet test`. Add a GitHub Actions workflow that runs `dotnet test` on every push; a green badge in the README is a small but visible signal.

## 9. Show It Off

- README: the grading schemes table, a sample report card, and the test coverage summary.
- Ship a `sample-data.json` with 15–20 students so the ranking and statistics look realistic.
- Show the test run output (`dotnet test` with all green) in a screenshot.

**Interview talking points**

1. Why validation lives inside the entity (encapsulation) rather than in the menu code.
2. How `IGradingScheme` lets you add a new grading rule without changing existing code.
3. Why `Repository<T>` has a `where T : class, IEntity` constraint and what it buys you.
4. How you handled ties in ranking, and the difference between competition and dense ranking.
5. Which cases your unit tests cover and one bug they caught.

## 10. Checklist

- [ ] Entities with validating properties and constructors
- [ ] Generic `Repository<T>` with a key constraint
- [ ] `IGradingScheme` with letter, pass/fail and percentage implementations
- [ ] Enrolments with duplicate prevention and marks validation
- [ ] Credit-weighted GPA that skips ungraded and pass/fail courses
- [ ] Ranking with correct tie handling
- [ ] Course statistics, search and report cards
- [ ] Command parsing with quoted arguments
- [ ] JSON persistence
- [ ] xUnit tests for schemes, GPA, ranking and validation
- [ ] CI workflow running the tests
- [ ] README with sample data and a report card example
