# Introduction to Design Patterns

What design patterns are (and are not), where they came from, the 23 Gang of Four patterns at a glance, how they relate to SOLID and architecture, and how to learn and use them without over-engineering.

## 1. What a Design Pattern Is

A **design pattern** is a named, reusable solution to a problem that keeps coming up in object-oriented design. It describes a shape of classes and objects, how they collaborate and why, and the trade-offs of using it. You adapt it to your code; you don't copy it.

Every pattern has four parts (the format the Gang of Four used):

| Part | Meaning | Example (Strategy) |
| --- | --- | --- |
| **Name** | A short label everyone can use | "Strategy" |
| **Problem** | When the pattern applies | Several algorithms for one job, chosen at run time; a growing `switch` |
| **Solution** | The participants and how they collaborate | `IDiscountStrategy` with one class per algorithm; the context holds one |
| **Consequences** | Benefits and costs | Easy to add algorithms; more classes; caller must pick one |

**Real-world analogy:** an architect saying "put a porch here" doesn't hand you a porch. They name a well-known solution (a covered transition between outside and inside) that every builder understands and then builds to fit this house.

### What a design pattern is NOT

- **Not code to paste.** Two Strategy implementations can look completely different; one uses interfaces, another uses `Func<decimal, decimal>` delegates. The idea is the same.
- **Not a library or framework.** You can't `dotnet add package Observer`. Libraries may *use* patterns (MediatR uses Mediator, Polly uses Decorator-style pipelines), but the pattern is the design idea.
- **Not an algorithm.** An algorithm (binary search, quicksort) solves a computational problem with exact steps. A pattern solves a *structural* problem: how responsibilities are split between objects.
- **Not a goal.** "We used six patterns" is not a quality metric. The goal is code that is easy to change; patterns are one tool for that.
- **Not always object-oriented classes.** In modern C#, many patterns shrink to a lambda, a record, a `switch` expression or a DI registration.

```csharp
// Same pattern (Strategy), two very different shapes

// 1) Classic: interface + classes
public interface IShippingCost { decimal For(decimal weightKg); }
public sealed class StandardShipping : IShippingCost { public decimal For(decimal kg) => 40 + kg * 10; }
public sealed class ExpressShipping  : IShippingCost { public decimal For(decimal kg) => 99 + kg * 25; }

// 2) Functional: a delegate
Func<decimal, decimal> standard = kg => 40 + kg * 10;
Func<decimal, decimal> express  = kg => 99 + kg * 25;

decimal Quote(decimal kg, Func<decimal, decimal> rule) => rule(kg);
Console.WriteLine(Quote(2, express));   // 149
```

## 2. A Short History

| Year | Milestone |
| --- | --- |
| 1977 | **Christopher Alexander** (an architect, not a programmer) publishes *A Pattern Language*: 253 patterns for towns and buildings, each "a problem which occurs over and over again ... and the core of the solution". |
| 1987 | Kent Beck and Ward Cunningham apply Alexander's ideas to software (Smalltalk UI patterns). |
| 1994 | **Gamma, Helm, Johnson and Vlissides**, the **Gang of Four (GoF)**, publish *Design Patterns: Elements of Reusable Object-Oriented Software*. 23 patterns, examples in C++ and Smalltalk. |
| 1990s–2000s | Pattern catalogues grow: *Pattern-Oriented Software Architecture* (POSA), Fowler's *Patterns of Enterprise Application Architecture* (Repository, Unit of Work, Data Mapper), *Enterprise Integration Patterns* (messaging). |
| 2000s | Robert C. Martin collects the **SOLID** principles that explain *why* patterns work. |
| Today | Languages absorb patterns: C# has events (Observer), `IEnumerable`/`yield` (Iterator), `Lazy<T>` (lazy Singleton), records with `with` (Prototype), built-in DI (Factory/Abstract Factory wiring). |

Two ideas from the GoF book are quoted in almost every interview:

1. **Program to an interface, not an implementation.**
2. **Favour object composition over class inheritance.**

Both are covered on the OOP Principles Refresher page.

## 3. The Three Families and All 23 GoF Patterns

The GoF grouped patterns by **purpose**:

- **Creational:** how objects are *created*. Hide `new` and the choice of concrete class.
- **Structural:** how objects are *composed* into larger structures. Adapt, wrap, simplify.
- **Behavioural:** how objects *communicate* and share responsibility. Algorithms, events, requests, state.

```mermaid
flowchart LR
    GoF[23 GoF Patterns] --> C[Creational - 5]
    GoF --> S[Structural - 7]
    GoF --> B[Behavioural - 11]
    C --> C1[Singleton, Factory Method, Abstract Factory, Builder, Prototype]
    S --> S1[Adapter, Bridge, Composite, Decorator, Facade, Flyweight, Proxy]
    B --> B1[Chain of Responsibility, Command, Interpreter, Iterator, Mediator, Memento, Observer, State, Strategy, Template Method, Visitor]
```

| # | Pattern | Family | One-line intent |
| --- | --- | --- | --- |
| 1 | Singleton | Creational | Ensure a class has only one instance and give a global access point to it. |
| 2 | Factory Method | Creational | Let subclasses (or a method) decide which concrete class to create. |
| 3 | Abstract Factory | Creational | Create families of related objects without naming their concrete classes. |
| 4 | Builder | Creational | Construct a complex object step by step; same process, different representations. |
| 5 | Prototype | Creational | Create new objects by cloning an existing instance. |
| 6 | Adapter | Structural | Convert one interface into another that clients expect. |
| 7 | Bridge | Structural | Separate an abstraction from its implementation so both can vary independently. |
| 8 | Composite | Structural | Treat individual objects and trees of objects the same way. |
| 9 | Decorator | Structural | Add behaviour to an object dynamically by wrapping it. |
| 10 | Facade | Structural | Provide one simple interface to a complex subsystem. |
| 11 | Flyweight | Structural | Share common state between many fine-grained objects to save memory. |
| 12 | Proxy | Structural | Provide a stand-in that controls access to another object. |
| 13 | Chain of Responsibility | Behavioural | Pass a request along a chain of handlers until one handles it. |
| 14 | Command | Behavioural | Turn a request into an object so it can be queued, logged or undone. |
| 15 | Interpreter | Behavioural | Represent a small language's grammar as classes and evaluate sentences in it. |
| 16 | Iterator | Behavioural | Traverse a collection without exposing its internal structure. |
| 17 | Mediator | Behavioural | Centralise communication between objects so they don't refer to each other. |
| 18 | Memento | Behavioural | Capture and restore an object's state without breaking encapsulation. |
| 19 | Observer | Behavioural | Notify many dependants automatically when one object changes. |
| 20 | State | Behavioural | Let an object change its behaviour when its internal state changes. |
| 21 | Strategy | Behavioural | Define a family of interchangeable algorithms and choose one at run time. |
| 22 | Template Method | Behavioural | Define an algorithm's skeleton in a base class; subclasses fill in steps. |
| 23 | Visitor | Behavioural | Add new operations to a class hierarchy without changing its classes. |

**Memory trick:** creational is about `new`; structural is about *wrapping and connecting*; behavioural is about *who does what, and when*.

**The patterns you will meet most in .NET work:** Strategy, Factory Method, Decorator, Adapter, Facade, Observer, Builder, Chain of Responsibility (middleware), Command (CQRS/MediatR), Template Method, Singleton (as a DI lifetime), Repository and Unit of Work (not GoF, but everywhere).

## 4. Patterns, Principles and Architecture

Patterns sit in the middle of three levels of design advice.

| Level | Scope | Examples | Answers |
| --- | --- | --- | --- |
| **Principles** | Any code | SOLID, DRY, KISS, YAGNI, composition over inheritance | *Why* is this design good or bad? |
| **Design patterns** | A few classes | Strategy, Decorator, Observer | *How* do I structure these classes? |
| **Architecture patterns** | Whole application or system | Layered, Clean Architecture, MVC, CQRS, microservices, event-driven | *How* is the system split into parts? |

**How principles and patterns connect:** principles are the rules; patterns are proven ways to follow them in a specific situation.

| Principle | Patterns that put it into practice |
| --- | --- |
| Single Responsibility | Facade, Command, Builder (split creation from use) |
| Open/Closed | Strategy, Decorator, Observer, Template Method, Chain of Responsibility |
| Liskov Substitution | Required by every pattern that relies on polymorphism |
| Interface Segregation | Adapter, role interfaces used by Repository and CQRS |
| Dependency Inversion | Factory, Abstract Factory, DI container, Strategy |

**How design patterns and architecture connect:** architecture patterns are built from design patterns. MVC uses Observer (views watch models), Strategy (controllers) and Composite (views). Clean Architecture leans on Dependency Inversion, Repository and Adapter. ASP.NET Core's pipeline is Chain of Responsibility; its filters and `HttpClient` handlers are Decorator.

## 5. Why Learn Them: A Shared Vocabulary

The biggest everyday benefit is **communication**. One word replaces a paragraph.

```text
Without the vocabulary:
"Make a class that holds the real repository, implements the same interface,
checks the memory cache first and only calls the real one on a miss."

With the vocabulary:
"Add a caching decorator around IClaimRepository."
```

**In teams:** code reviews ("this switch wants to be a Strategy"), design discussions, naming (`ClaimExportFactory`, `LoggingPaymentGatewayDecorator`), and onboarding (a new developer who sees `...Adapter` knows what it does before opening the file).

**In interviews:** questions usually come in three forms.

1. **Definition:** "What is the Decorator pattern? How is it different from Proxy?"
2. **Recognition:** "Which pattern does ASP.NET Core middleware use?" (Chain of Responsibility.) "What is `IEnumerable` an example of?" (Iterator.)
3. **Application:** "We have five payment providers and add one every quarter; design it." (Strategy + Factory + DI.)

Being able to say *when not to use* a pattern often impresses more than reciting its UML.

## 6. How to Learn Them

### Start from the problem, not the pattern

For each pattern, learn the **pain it removes** first. If you can't describe the "before" code, you will apply the pattern in the wrong place. Every pattern page in this section starts with **The Problem** for this reason.

| Smell in your code | Pattern to consider |
| --- | --- |
| `switch` on a type or mode that grows every sprint | Strategy, State, Factory Method |
| `new ConcreteClass()` scattered everywhere | Factory Method, Abstract Factory, DI |
| Constructor with 10 parameters, many optional | Builder |
| Third-party SDK with an awkward API | Adapter, Facade |
| Need logging/caching/retry around existing calls | Decorator, Proxy |
| Many objects must react when one changes | Observer |
| Undo, queueing or auditing of operations | Command, Memento |
| Steps of an algorithm identical, a few differ | Template Method |
| A request passes through several checks | Chain of Responsibility |
| Trees (menus, org charts, folders) | Composite |

### Recognise them in .NET

You already use most patterns daily. Spotting them makes the abstract idea concrete:

```csharp
IEnumerable<Claim> pending = claims.Where(c => c.Status == ClaimStatus.Pending); // Iterator
var sb = new StringBuilder().Append("Claim ").Append(1001);                       // Builder
button.Click += OnClick;                                                          // Observer
using var stream = new GZipStream(File.OpenWrite("a.gz"), CompressionMode.Compress); // Decorator
builder.Services.AddSingleton<IClock, SystemClock>();                             // Singleton lifetime + DI
app.Use(async (ctx, next) => { await next(ctx); });                                // Chain of Responsibility
var copy = claim with { Status = ClaimStatus.Approved };                          // Prototype (records)
```

Each pattern page has a **Where .NET Uses It** section.

### Refactor towards a pattern

Patterns are best introduced when the code asks for them, not up front.

1. Write the simplest code that works.
2. Notice the pain: the third `case` added to a switch, the second copy of a block, a test that's impossible to write.
3. Refactor in small steps, with tests green, until the pattern emerges.
4. Stop when the pain is gone. Don't add the parts of the pattern you don't need.

This is the approach of Joshua Kerievsky's *Refactoring to Patterns*. The SOLID pages in this section show it step by step.

### Practise

- Write each pattern from memory in a console app with the site's domains (claims, payments, notifications, orders).
- Then write the same thing the "modern" way (delegates, records, DI) and compare.
- Explain each one out loud in under a minute: intent, analogy, example, when not to use.

## 7. The Danger: Over-Engineering ("Pattern-itis")

Patterns add indirection: more types, more files, more jumps for the reader. That cost is worth paying only when it buys flexibility you actually need.

```csharp
// Pattern-itis: four types to print one greeting
public interface IGreetingStrategy { string Greet(string name); }
public sealed class DefaultGreetingStrategy : IGreetingStrategy
{
    public string Greet(string name) => $"Hello, {name}";
}
public interface IGreetingStrategyFactory { IGreetingStrategy Create(); }
public sealed class GreetingStrategyFactory : IGreetingStrategyFactory
{
    public IGreetingStrategy Create() => new DefaultGreetingStrategy();
}

// What was needed
Console.WriteLine($"Hello, {name}");
```

**Symptoms**

- Interfaces with exactly one implementation and no plan (or test) needing a second.
- A `Factory` that only calls `new` on one class.
- A "Manager", "Helper", "Provider" and "Handler" for the same concept.
- Abstract base classes with one subclass.
- Juniors needing a debugger to find which code actually runs.

**Guard rails**

- **YAGNI** (You Aren't Gonna Need It): don't build for imagined future requirements.
- **Rule of three:** duplicate once, abstract on the third occurrence.
- **KISS:** the simplest design that passes the tests and is easy to read wins.
- Ask "what change does this make easier?" If you can't name a likely change, skip the pattern.
- An interface purely for unit-test mocking is fine; it's a real second implementation.

Two opposite mistakes:

| Under-engineering | Over-engineering |
| --- | --- |
| One 2,000-line `ClaimService` | 40 tiny classes for a CRUD screen |
| Copy-pasted `if` chains | Factories for factories |
| Hard to change | Hard to understand |

## 8. How This Section Is Organised

**Foundations**

- **Introduction to Design Patterns** (this page).
- **OOP Principles Refresher:** the four pillars, composition over inheritance, coupling and cohesion, programming to interfaces, DI basics.

**Principles**

- **SOLID: Single Responsibility Principle**, **Open/Closed**, **Liskov Substitution**, **Interface Segregation**, **Dependency Inversion**, plus **Other Design Principles** (DRY, KISS, YAGNI and friends).

**The 23 GoF patterns**, grouped as Creational, Structural and Behavioural. Every pattern page uses the same ten sections:

| # | Section | What you get |
| --- | --- | --- |
| 1 | Intent | Definition and analogy |
| 2 | The Problem | The "before" code and its pain |
| 3 | Structure | Mermaid class diagram and participants table |
| 4 | Implementation | Runnable "after" code with output |
| 5 | Real-World Example | A business example, usually wired into ASP.NET Core DI |
| 6 | Variations | Generic, thread-safe, delegate-based, modern C# forms |
| 7 | Where .NET Uses It | BCL, ASP.NET Core and EF Core examples |
| 8 | When to Use and When Not To | Plus pitfalls |
| 9 | Related Patterns | How it differs from look-alikes |
| 10 | Important Points, Cheat Sheet, Checklist and Interview Questions | For quick revision |

**Beyond the GoF:** the pages after the patterns cover patterns you meet in modern .NET applications and wrap-up/interview material.

**Code conventions:** C# 14 / .NET 10, file-scoped namespaces, records, primary constructors, collection expressions and `IServiceCollection` DI. Running examples reuse the same domains: insurance claims (claim 1001 for Ravi Kumar at City Care, 45,000 claimed, 40,000 approved), payments in INR, notifications, e-commerce orders, reports and hospitals.

## 9. Suggested Reading Order

**If you have a week (interview prep):**

1. Day 1: this page, OOP Principles Refresher, all five SOLID pages.
2. Day 2: the "big five" you will be asked about most: **Strategy, Factory Method, Singleton, Decorator, Observer**.
3. Day 3: **Builder, Adapter, Facade, Repository-style thinking with DI, Chain of Responsibility, Command**.
4. Day 4: **Abstract Factory, Template Method, State, Proxy, Composite**.
5. Day 5: the rest: **Prototype, Bridge, Flyweight, Iterator, Mediator, Memento, Visitor, Interpreter**.
6. Day 6–7: the comparison tables in each "Related Patterns" section and every interview question list.

**If you're learning properly:** read in page order. Creational patterns are the easiest to grasp, structural patterns build on wrapping and interfaces, and behavioural patterns need both.

**Pairs to read together** (they are easy to confuse):

| Pair | The difference in one line |
| --- | --- |
| Strategy vs State | Strategy is chosen by the client; State changes itself |
| Decorator vs Proxy | Decorator adds behaviour; Proxy controls access |
| Adapter vs Facade | Adapter converts one interface; Facade simplifies many |
| Factory Method vs Abstract Factory | One product vs a family of products |
| Template Method vs Strategy | Inheritance (vary steps) vs composition (vary whole algorithm) |
| Observer vs Mediator | Broadcast to subscribers vs a central coordinator |
| Composite vs Decorator | Tree of many children vs a single wrapped object |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A design pattern is a named, proven solution to a recurring design problem, described as name, problem, solution and consequences.
- It's a design idea, not code to paste and not a library.
- The GoF book (1994) lists 23 patterns in three families: 5 creational, 7 structural, 11 behavioural.
- The idea of patterns came from architect Christopher Alexander.
- Principles (SOLID) explain *why*; patterns show *how*; architecture patterns organise the whole system.
- Main benefits: shared vocabulary, proven designs, easier change.
- Main risk: over-engineering. Apply a pattern when the code shows the pain, not before.
- Modern C# makes many patterns lighter: delegates, records, `switch` expressions, built-in DI.

**Cheat sheet**

```csharp
// CREATIONAL: who calls new?
//   Singleton         -> services.AddSingleton<T>(); or Lazy<T>
//   Factory Method    -> abstract/virtual Create() decides the concrete type
//   Abstract Factory  -> IUiFactory { IButton CreateButton(); ICheckbox CreateCheckbox(); }
//   Builder           -> new ReportBuilder().WithTitle(..).AddTable(..).Build()
//   Prototype         -> record copy: var c2 = c1 with { Status = Approved };

// STRUCTURAL: how are objects wrapped and connected?
//   Adapter    -> class NewGatewayAdapter(OldSdk sdk) : IPaymentGateway
//   Bridge     -> Report (abstraction) has-a IExporter (implementation)
//   Composite  -> Department : IOrgUnit { List<IOrgUnit> Children }
//   Decorator  -> class CachedRepo(IRepo inner) : IRepo
//   Facade     -> CheckoutFacade.PlaceOrder() calls stock, payment, shipping
//   Flyweight  -> shared immutable objects from a cache/pool
//   Proxy      -> class LazyRepoProxy : IRepo (controls access/creation)

// BEHAVIOURAL: who does what, and when?
//   Chain of Resp.  -> app.Use(...) middleware; handler.SetNext(next)
//   Command         -> record ApproveClaim(int Id) + handler; undo/queue
//   Interpreter     -> expression tree classes with Evaluate()
//   Iterator        -> IEnumerable<T> + yield return
//   Mediator        -> IMediator.Send(request)
//   Memento         -> Save() returns snapshot; Restore(snapshot)
//   Observer        -> event / IObservable<T>
//   State           -> order.State = new ShippedState()
//   Strategy        -> IDiscountStrategy injected or Func<,> passed in
//   Template Method -> abstract base with sealed Run() calling abstract steps
//   Visitor         -> element.Accept(visitor) -> visitor.Visit(this)
```

**Checklist**

- [ ] Define a design pattern in one sentence and list its four parts
- [ ] Say three things a pattern is not
- [ ] Name the Gang of Four and the year of the book
- [ ] Recite the three families and how many patterns each has
- [ ] Give the one-line intent of all 23 patterns
- [ ] Explain the difference between a principle, a design pattern and an architecture pattern
- [ ] Point to five patterns built into .NET
- [ ] Map five code smells to the pattern that fixes each
- [ ] Explain pattern-itis with an example and the guard rails against it
- [ ] Explain Strategy vs State and Decorator vs Proxy

**Interview questions (short answers)**

1. **What is a design pattern?** A general, reusable, named solution to a commonly occurring problem in software design, described in terms of classes, objects and their collaboration.
2. **Who are the Gang of Four?** Erich Gamma, Richard Helm, Ralph Johnson and John Vlissides, authors of *Design Patterns* (1994), which catalogued 23 patterns.
3. **What are the three categories of GoF patterns?** Creational (object creation), structural (composition of objects) and behavioural (communication and responsibility).
4. **Pattern vs algorithm?** An algorithm is an exact sequence of steps for a computational task; a pattern is a design template for structuring code that you adapt.
5. **Pattern vs framework/library?** A library is reusable code you call; a pattern is a reusable idea. Libraries often implement patterns internally.
6. **How do SOLID and design patterns relate?** SOLID gives the goals (single responsibility, open for extension, etc.); patterns are concrete ways to reach them, e.g. Strategy achieves Open/Closed.
7. **Design pattern vs architectural pattern?** Design patterns work at the class level; architectural patterns (MVC, Clean Architecture, microservices) shape the whole application.
8. **Name patterns used in ASP.NET Core.** Chain of Responsibility (middleware), Decorator (`DelegatingHandler`), Factory (`IHttpClientFactory`), Options/Builder (`WebApplication.CreateBuilder`), Singleton (DI lifetime), Observer (`IOptionsMonitor.OnChange`).
9. **Which pattern is `IEnumerable<T>`?** Iterator. `foreach` and `yield return` are built-in support for it.
10. **What are the two key GoF principles?** Program to an interface, not an implementation; and favour composition over inheritance.
11. **What is over-engineering with patterns?** Adding abstractions (interfaces, factories, layers) for flexibility nobody needs, making code harder to read without making it easier to change.
12. **When should you introduce a pattern?** When the code shows the problem the pattern solves, usually by refactoring towards it, not by designing it in up front.
13. **Are design patterns still relevant with modern C#?** Yes, as vocabulary and design ideas, though many become lighter: Strategy as a delegate, Prototype as a record `with`, Singleton as a DI lifetime, Observer as events.
14. **What is an anti-pattern?** A common solution that looks reasonable but causes more problems than it solves, e.g. God Object, Service Locator, Singleton abuse.
15. **Which patterns would you learn first?** Strategy, Factory Method, Singleton, Decorator, Observer, then Builder, Adapter, Facade and Chain of Responsibility.
