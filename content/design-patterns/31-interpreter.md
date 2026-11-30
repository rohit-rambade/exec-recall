# Interpreter

Define a grammar for a small language, represent each grammar rule as a class, and evaluate sentences by walking the resulting expression tree. This page builds a tiny claim auto-approval rules language with a tokenizer, parser and AST, and shows when to reach for a library instead.

## 1. Intent

**Interpreter** (behavioural) says: given a language, define a representation for its grammar along with an interpreter that uses the representation to interpret sentences in the language. In practice that means one class per grammar rule (`NumberLiteral`, `ComparisonExpression`, `AndExpression`), a tree of those objects built from the input text, and an `Interpret(context)` method that each node implements by asking its children to interpret themselves.

**Analogy:** a musical score. The notation (notes, rests, bars) is the grammar; a printed piece is a sentence; the musician walks through the symbols and turns each one into sound using the context of the current tempo and key. Change the score and the same musician plays a different tune without being retrained.

The pattern is really a **Composite** (the expression tree) plus a recursive **Interpret** operation. The parsing step (text to tree) is not formally part of the GoF pattern, but you always need one, so this page covers it too.

## 2. The Problem

The claims team wants to change the auto-approval rules without a deployment. Today the rules are hard-coded, and every new request from the business is another `if` and another release.

```csharp
public sealed class AutoApprovalService
{
    public bool CanAutoApprove(Claim claim)
    {
        // Rule set v7, changed every few weeks by request from the business
        if (claim.Amount < 20_000m && claim.HospitalName == "City Care")
            return true;

        if (claim.Amount < 10_000m && claim.HospitalName == "Sunrise Hospital")
            return true;

        if (claim.Amount < 5_000m && claim.PolicyNo.StartsWith("GOLD"))
            return true;

        // "Can we add: OR (amount < 15000 AND hospital = 'Apollo' AND NOT emergency)?"
        // ...another release, another code review, another deployment
        return false;
    }
}
```

**The pain**

- Business rules live in code, so every tweak needs a developer and a deployment.
- Rules cannot be stored per client, per policy type or per region in a database.
- No way to show the operations team "why was this claim auto-approved?".
- Testing means testing the whole service, not one rule.

What we want is to store rules as text such as:

```text
amount < 20000 AND hospital = "City Care"
(amount < 10000 AND hospital = "Sunrise Hospital") OR amount < 5000
```

and evaluate them against any claim at run time.

## 3. Structure

```mermaid
classDiagram
    class IExpression {
        <<interface>>
        +Interpret(Context) object
    }
    class TerminalExpression {
        +Interpret(Context) object
    }
    class NonterminalExpression {
        -IExpression left
        -IExpression right
        +Interpret(Context) object
    }
    class Context {
        +Lookup(name) object
    }
    class Client
    IExpression <|.. TerminalExpression
    IExpression <|.. NonterminalExpression
    NonterminalExpression o-- IExpression
    Client --> IExpression
    Client --> Context
```

| Participant | Role | In our example |
| --- | --- | --- |
| AbstractExpression | Common `Interpret` operation for every node | `IRuleExpression.Evaluate(ClaimContext)` |
| TerminalExpression | Leaf rule: a value or variable, no children | `NumberLiteral`, `StringLiteral`, `FieldReference` |
| NonterminalExpression | Rule built from other rules; interprets children recursively | `AndExpression`, `OrExpression`, `NotExpression`, `ComparisonExpression` |
| Context | Global information the expressions read | `ClaimContext` wrapping a `Claim` |
| Client | Builds (or parses) the tree and calls `Interpret` | `RuleEngine` using `Tokenizer` + `Parser` |

**The grammar (EBNF)**

```text
expr       := orExpr
orExpr     := andExpr ( "OR" andExpr )*
andExpr    := unary ( "AND" unary )*
unary      := "NOT" unary | primary
primary    := comparison | "(" expr ")"
comparison := operand op operand
op         := "=" | "!=" | "<" | "<=" | ">" | ">="
operand    := IDENT | NUMBER | STRING
```

Each rule on the left becomes a parser method, and each kind of node becomes a class.

## 4. Implementation

A complete console program: tokenizer, recursive-descent parser, AST and evaluation.

**Domain and context**

```csharp
namespace ClaimsRules;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public record Claim(int ClaimId, string PolicyNo, string PatientName,
                    string HospitalName, decimal Amount, bool IsEmergency = false)
{
    public ClaimStatus Status { get; set; } = ClaimStatus.Pending;
}

public sealed class ClaimContext(Claim claim)
{
    // The "variables" the language understands
    public object Lookup(string name) => name.ToLowerInvariant() switch
    {
        "amount"    => claim.Amount,
        "hospital"  => claim.HospitalName,
        "policy"    => claim.PolicyNo,
        "emergency" => claim.IsEmergency,
        _ => throw new RuleException($"Unknown field '{name}'")
    };
}

public sealed class RuleException(string message) : Exception(message);
```

**Tokenizer (lexer): text to tokens**

```csharp
public enum TokenKind { Ident, Number, String, Op, And, Or, Not, LParen, RParen, End }

public readonly record struct Token(TokenKind Kind, string Text, int Position);

public static class Tokenizer
{
    public static List<Token> Tokenize(string input)
    {
        List<Token> tokens = [];
        int i = 0;
        while (i < input.Length)
        {
            char c = input[i];
            if (char.IsWhiteSpace(c)) { i++; continue; }

            int start = i;
            if (char.IsDigit(c))
            {
                while (i < input.Length && (char.IsDigit(input[i]) || input[i] == '.')) i++;
                tokens.Add(new(TokenKind.Number, input[start..i], start));
            }
            else if (char.IsLetter(c))
            {
                while (i < input.Length && (char.IsLetterOrDigit(input[i]) || input[i] == '_')) i++;
                string word = input[start..i];
                TokenKind kind = word.ToUpperInvariant() switch
                {
                    "AND" => TokenKind.And,
                    "OR"  => TokenKind.Or,
                    "NOT" => TokenKind.Not,
                    _     => TokenKind.Ident
                };
                tokens.Add(new(kind, word, start));
            }
            else if (c == '"')
            {
                i++;
                while (i < input.Length && input[i] != '"') i++;
                if (i >= input.Length) throw new RuleException($"Unclosed string at {start}");
                tokens.Add(new(TokenKind.String, input[(start + 1)..i], start));
                i++;                                            // skip closing quote
            }
            else if (c is '(' or ')')
            {
                tokens.Add(new(c == '(' ? TokenKind.LParen : TokenKind.RParen, c.ToString(), i++));
            }
            else if (c is '<' or '>' or '=' or '!')
            {
                i++;
                if (i < input.Length && input[i] == '=') i++;   // <=, >=, !=
                tokens.Add(new(TokenKind.Op, input[start..i], start));
            }
            else throw new RuleException($"Unexpected '{c}' at {i}");
        }
        tokens.Add(new(TokenKind.End, "", input.Length));
        return tokens;
    }
}
```

**AST: one class per grammar rule**

```csharp
public interface IRuleExpression
{
    object Evaluate(ClaimContext ctx);
    string Explain();                                   // bonus operation: human-readable
}

// ---- Terminal expressions ----
public sealed record NumberLiteral(decimal Value) : IRuleExpression
{
    public object Evaluate(ClaimContext ctx) => Value;
    public string Explain() => Value.ToString();
}

public sealed record StringLiteral(string Value) : IRuleExpression
{
    public object Evaluate(ClaimContext ctx) => Value;
    public string Explain() => $"\"{Value}\"";
}

public sealed record FieldReference(string Name) : IRuleExpression
{
    public object Evaluate(ClaimContext ctx) => ctx.Lookup(Name);
    public string Explain() => Name;
}

// ---- Nonterminal expressions ----
public sealed record ComparisonExpression(IRuleExpression Left, string Op, IRuleExpression Right)
    : IRuleExpression
{
    public object Evaluate(ClaimContext ctx)
    {
        object l = Left.Evaluate(ctx), r = Right.Evaluate(ctx);
        return (l, r) switch
        {
            (decimal a, decimal b) => Op switch
            {
                "="  => a == b, "!=" => a != b,
                "<"  => a < b,  "<=" => a <= b,
                ">"  => a > b,  ">=" => a >= b,
                _ => throw new RuleException($"Bad operator {Op}")
            },
            (string a, string b) => Op switch
            {
                "="  => string.Equals(a, b, StringComparison.OrdinalIgnoreCase),
                "!=" => !string.Equals(a, b, StringComparison.OrdinalIgnoreCase),
                _ => throw new RuleException($"Operator {Op} not valid for text")
            },
            _ => throw new RuleException($"Cannot compare {l.GetType().Name} with {r.GetType().Name}")
        };
    }
    public string Explain() => $"{Left.Explain()} {Op} {Right.Explain()}";
}

public sealed record AndExpression(IRuleExpression Left, IRuleExpression Right) : IRuleExpression
{
    // Short-circuit: right side only evaluated when needed
    public object Evaluate(ClaimContext ctx) => (bool)Left.Evaluate(ctx) && (bool)Right.Evaluate(ctx);
    public string Explain() => $"({Left.Explain()} AND {Right.Explain()})";
}

public sealed record OrExpression(IRuleExpression Left, IRuleExpression Right) : IRuleExpression
{
    public object Evaluate(ClaimContext ctx) => (bool)Left.Evaluate(ctx) || (bool)Right.Evaluate(ctx);
    public string Explain() => $"({Left.Explain()} OR {Right.Explain()})";
}

public sealed record NotExpression(IRuleExpression Inner) : IRuleExpression
{
    public object Evaluate(ClaimContext ctx) => !(bool)Inner.Evaluate(ctx);
    public string Explain() => $"NOT {Inner.Explain()}";
}
```

**Parser: tokens to tree (recursive descent, one method per grammar rule)**

```csharp
public sealed class Parser(List<Token> tokens)
{
    private int _pos;
    private Token Current => tokens[_pos];

    public static IRuleExpression Parse(string text)
    {
        var parser = new Parser(Tokenizer.Tokenize(text));
        var expr = parser.ParseOr();
        parser.Expect(TokenKind.End);
        return expr;
    }

    private IRuleExpression ParseOr()
    {
        var left = ParseAnd();
        while (Current.Kind == TokenKind.Or) { _pos++; left = new OrExpression(left, ParseAnd()); }
        return left;
    }

    private IRuleExpression ParseAnd()
    {
        var left = ParseUnary();
        while (Current.Kind == TokenKind.And) { _pos++; left = new AndExpression(left, ParseUnary()); }
        return left;
    }

    private IRuleExpression ParseUnary()
    {
        if (Current.Kind == TokenKind.Not) { _pos++; return new NotExpression(ParseUnary()); }
        if (Current.Kind == TokenKind.LParen)
        {
            _pos++;
            var inner = ParseOr();
            Expect(TokenKind.RParen);
            return inner;
        }
        return ParseComparison();
    }

    private IRuleExpression ParseComparison()
    {
        var left = ParseOperand();
        if (Current.Kind != TokenKind.Op)
            return left;                                 // bare field, e.g. "emergency"
        string op = Current.Text; _pos++;
        return new ComparisonExpression(left, op, ParseOperand());
    }

    private IRuleExpression ParseOperand()
    {
        Token t = Current; _pos++;
        return t.Kind switch
        {
            TokenKind.Number => new NumberLiteral(decimal.Parse(t.Text, CultureInfo.InvariantCulture)),
            TokenKind.String => new StringLiteral(t.Text),
            TokenKind.Ident  => new FieldReference(t.Text),
            _ => throw new RuleException($"Expected value at {t.Position}, got '{t.Text}'")
        };
    }

    private void Expect(TokenKind kind)
    {
        if (Current.Kind != kind)
            throw new RuleException($"Expected {kind} at {Current.Position}, got '{Current.Text}'");
        _pos++;
    }
}
```

**Client**

```csharp
var rule = Parser.Parse("""amount < 20000 AND hospital = "City Care" """);
Console.WriteLine(rule.Explain());

Claim[] claims =
[
    new(1001, "POL-778", "Ravi Kumar",  "City Care",        45_000m),
    new(1002, "POL-512", "Anita Desai", "City Care",        12_500m),
    new(1003, "POL-901", "Sameer Shah", "Sunrise Hospital",  8_000m),
];

foreach (var c in claims)
{
    bool ok = (bool)rule.Evaluate(new ClaimContext(c));
    Console.WriteLine($"Claim {c.ClaimId}: {(ok ? "auto-approve" : "manual review")}");
}

var rule2 = Parser.Parse("""(amount < 10000 AND hospital = "Sunrise Hospital") OR NOT emergency""");
Console.WriteLine(rule2.Explain());
```

```text
(amount < 20000 AND hospital = "City Care")
Claim 1001: manual review
Claim 1002: auto-approve
Claim 1003: manual review
((amount < 10000 AND hospital = "Sunrise Hospital") OR NOT emergency)
```

The tree for the first rule:

```text
AndExpression
├── ComparisonExpression  (<)
│   ├── FieldReference  amount
│   └── NumberLiteral   20000
└── ComparisonExpression  (=)
    ├── FieldReference  hospital
    └── StringLiteral   "City Care"
```

**Parse once, evaluate many.** Parsing is the expensive part; cache the tree (for example in a `ConcurrentDictionary<string, IRuleExpression>`) and evaluate it per claim.

## 5. Real-World Example

Store rules in the database per insurer, parse and cache them, and expose the engine through DI.

```csharp
public sealed record ApprovalRule(int Id, string Name, string Expression, int Priority);

public interface IApprovalRuleStore
{
    Task<IReadOnlyList<ApprovalRule>> GetActiveRulesAsync(CancellationToken ct);
}

// Singleton: parsed trees are immutable, so they are safe to share across requests
public sealed class RuleCache
{
    private readonly ConcurrentDictionary<string, IRuleExpression> _trees = new();
    public IRuleExpression GetOrAdd(string expression, Func<string, IRuleExpression> parse)
        => _trees.GetOrAdd(expression, parse);
}

// Scoped: depends on a scoped, database-backed store
public sealed class RuleEngine(IApprovalRuleStore store, RuleCache _cache, ILogger<RuleEngine> logger)
{
    public async Task<(bool Approved, string? MatchedRule)> EvaluateAsync(Claim claim, CancellationToken ct)
    {
        var ctx = new ClaimContext(claim);
        foreach (var rule in (await store.GetActiveRulesAsync(ct)).OrderBy(r => r.Priority))
        {
            var tree = _cache.GetOrAdd(rule.Expression, Parser.Parse);
            if ((bool)tree.Evaluate(ctx))
            {
                logger.LogInformation("Claim {ClaimId} matched rule {Rule}: {Explain}",
                    claim.ClaimId, rule.Name, tree.Explain());
                return (true, rule.Name);
            }
        }
        return (false, null);
    }

    // Validate before saving a rule, so a typo never reaches production
    public static string? Validate(string expression)
    {
        try { Parser.Parse(expression); return null; }
        catch (RuleException ex) { return ex.Message; }
    }
}

// Program.cs
builder.Services.AddScoped<IApprovalRuleStore, EfApprovalRuleStore>();
builder.Services.AddSingleton<RuleCache>();
builder.Services.AddScoped<RuleEngine>();

app.MapPost("/rules/validate", (string expression) =>
    RuleEngine.Validate(expression) is { } error
        ? Results.BadRequest(new { error })
        : Results.Ok());
```

Lifetime note: the cache is a separate singleton because a singleton `RuleEngine` would capture the scoped `IApprovalRuleStore` (a captive dependency). The parser and tokenizer use `CultureInfo` from `System.Globalization` and the cache uses `System.Collections.Concurrent`.

## 6. Variations

**Compile instead of interpret.** Walk the AST once and produce an `Expression<Func<Claim,bool>>`, then `Compile()` it into a delegate. You get near-native speed, and the same expression can be passed to EF Core to filter in SQL.

```csharp
public static class RuleCompiler
{
    public static Expression<Func<Claim, bool>> ToLambda(IRuleExpression node)
    {
        var p = Expression.Parameter(typeof(Claim), "c");
        return Expression.Lambda<Func<Claim, bool>>(Build(node, p), p);
    }

    private static Expression Build(IRuleExpression node, ParameterExpression c) => node switch
    {
        AndExpression a     => Expression.AndAlso(Build(a.Left, c), Build(a.Right, c)),
        OrExpression o      => Expression.OrElse(Build(o.Left, c), Build(o.Right, c)),
        NotExpression n     => Expression.Not(Build(n.Inner, c)),
        NumberLiteral num   => Expression.Constant(num.Value),
        StringLiteral s     => Expression.Constant(s.Value),
        FieldReference f    => f.Name.ToLowerInvariant() switch
        {
            "amount"   => Expression.Property(c, nameof(Claim.Amount)),
            "hospital" => Expression.Property(c, nameof(Claim.HospitalName)),
            _ => throw new RuleException($"Unknown field {f.Name}")
        },
        ComparisonExpression cmp => cmp.Op switch
        {
            "="  => Expression.Equal(Build(cmp.Left, c), Build(cmp.Right, c)),
            "!=" => Expression.NotEqual(Build(cmp.Left, c), Build(cmp.Right, c)),
            "<"  => Expression.LessThan(Build(cmp.Left, c), Build(cmp.Right, c)),
            ">"  => Expression.GreaterThan(Build(cmp.Left, c), Build(cmp.Right, c)),
            _ => throw new RuleException($"Unsupported {cmp.Op}")
        },
        _ => throw new RuleException("Unknown node")
    };
}

var lambda = RuleCompiler.ToLambda(Parser.Parse("amount < 20000"));
Func<Claim, bool> fast = lambda.Compile();          // in-memory
// db.Claims.Where(lambda)                          // translated to SQL by EF Core
```

**Visitor over the AST.** Instead of putting `Evaluate`, `Explain`, `Compile` and `Validate` on every node, keep nodes as plain records and add operations as visitors (see the Visitor page). The `switch` on node type above is the modern pattern-matching form of the same idea.

**Pattern matching instead of virtual methods.** With records and switch expressions you can write the whole interpreter as one recursive function. Good for small languages; the class-per-rule form is better when the node set is open for extension.

**When to use a library instead of hand-rolling**

| Need | Use |
| --- | --- |
| Evaluate arithmetic/boolean formulas from users | An expression evaluator library (NCalc, DynamicExpresso, System.Linq.Dynamic.Core) |
| Full C# expressions or scripts at run time | Roslyn scripting (`Microsoft.CodeAnalysis.CSharp.Scripting`, `CSharpScript.EvaluateAsync`) |
| Your own grammar, but no hand-written tokenizer/parser | Parser combinators: Sprache, Pidgin, Superpower |
| Large grammar, tooling, error recovery | ANTLR with a C# target |
| Business rules editable by analysts | A rules engine (for example Microsoft RulesEngine with JSON workflows) |

```csharp
// Pidgin-style combinator sketch: grammar as code
// Parser<char, IRuleExpression> Comparison =
//     from l in Operand from op in Op from r in Operand
//     select (IRuleExpression)new ComparisonExpression(l, op, r);
```

Hand-roll only when the language is tiny, stable and you need full control (good error messages, sandboxing, explanation output).

**Security note:** never evaluate user text with Roslyn scripting without a sandbox; it can run any code. A hand-written interpreter is safe by construction because it can only do what its node classes do.

## 7. Where .NET Uses It

- **`System.Linq.Expressions`**: expression trees are an AST (`BinaryExpression`, `ConstantExpression`, `MemberExpression`, `LambdaExpression`). `Compile()` interprets/compiles them; `LambdaExpression.Compile(preferInterpretation: true)` literally uses an interpreter.
- **EF Core / LINQ providers**: an `IQueryable` provider walks the expression tree and translates it to SQL; same tree, different "interpretation".
- **`Regex`**: the pattern string is parsed into a tree (`RegexNode`) and then interpreted by `RegexInterpreter`, or compiled with `RegexOptions.Compiled`, or generated at build time with `[GeneratedRegex]`.
- **Roslyn**: the C# compiler's syntax trees (`SyntaxNode`) are a huge grammar-per-class model.
- **Configuration binding paths**, **routing templates** (`{id:int}` parsed into a `RoutePattern`), **`string.Format` / composite format strings** and **JSONPath-style queries** are all small languages with a parse step.
- **`DataTable.Compute` / `DataColumn.Expression`**: an old built-in expression language.

```csharp
// Build "c => c.Amount < 20000" by hand: an interpreter tree from the BCL
var c = Expression.Parameter(typeof(Claim), "c");
var body = Expression.LessThan(Expression.Property(c, "Amount"), Expression.Constant(20000m));
var fn = Expression.Lambda<Func<Claim, bool>>(body, c).Compile();
Console.WriteLine(fn(new Claim(1002, "POL-512", "Anita Desai", "City Care", 12_500m)));   // True
```

## 8. When to Use and When Not To

**Use it when**

- You have a simple, stable grammar that non-developers (or configuration) need to express: rules, filters, formulas, search queries, feature-flag conditions.
- Sentences are evaluated many times against different data (parse once, run many).
- You need extra operations over the same sentences: explain, validate, compile to SQL, pretty-print.

**Avoid it when**

- The grammar is large or changes often: class-per-rule explodes; use a parser generator or combinator library.
- Performance is critical and the tree is evaluated in a hot loop: compile to a delegate instead of interpreting.
- A ready-made language fits: JSON-based rules, LINQ, a scripting engine or an existing query language.
- Only developers will ever change the rules: plain C# code (perhaps Strategy objects) is simpler and type-checked.

**Pitfalls**

- Weak error messages: always include token position and what was expected.
- Mixing parsing and evaluation in one class: keep tokenizer, parser and AST separate.
- Forgetting operator precedence (AND binds tighter than OR); encode it in the grammar levels.
- Unbounded input: limit rule length and nesting depth to avoid stack overflow from malicious rules.
- Type errors found only at evaluation time; add a validate pass that type-checks the tree before saving.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Composite | The AST *is* a Composite; Interpreter adds the recursive `Interpret` operation |
| Visitor | Moves operations (evaluate, explain, compile) out of the node classes; ideal when the grammar is stable but operations grow |
| Iterator | Can traverse the tree, for example to list every field a rule uses |
| Flyweight | Share terminal nodes such as common literals or field references |
| Strategy | If rules are written by developers, a Strategy per rule is simpler than a language |
| Specification | A Specification is a tiny code-built interpreter of boolean rules (see the Enterprise & Architectural Patterns page) |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- One class per grammar rule; terminal nodes are leaves, nonterminal nodes hold children.
- Interpretation is recursive: each node evaluates its children and combines the results.
- A Context object carries variables and environment the nodes need.
- Parsing (tokenizer + parser) is separate from interpreting; parse once, evaluate many times.
- Encode precedence in the grammar: `or -> and -> unary -> primary`.
- For performance, compile the tree to `Expression<Func<T,bool>>`, which EF Core can also translate to SQL.
- For anything beyond a tiny language, prefer a library (parser combinators, ANTLR, expression evaluators).

**Cheat sheet**

```csharp
public interface IExpr { bool Eval(Ctx ctx); }
public sealed class Ctx(Dictionary<string, object> vars) { public object Get(string n) => vars[n]; }

public sealed record Var(string Name) : IExpr { public bool Eval(Ctx c) => (bool)c.Get(Name); }
public sealed record And(IExpr L, IExpr R) : IExpr { public bool Eval(Ctx c) => L.Eval(c) && R.Eval(c); }
public sealed record Or(IExpr L, IExpr R)  : IExpr { public bool Eval(Ctx c) => L.Eval(c) || R.Eval(c); }
public sealed record Not(IExpr E)          : IExpr { public bool Eval(Ctx c) => !E.Eval(c); }

// (isGold AND NOT isEmergency) OR isVip
IExpr rule = new Or(new And(new Var("isGold"), new Not(new Var("isEmergency"))), new Var("isVip"));
bool ok = rule.Eval(new Ctx(new() { ["isGold"] = true, ["isEmergency"] = false, ["isVip"] = false }));  // True
```

**Checklist**

- [ ] Write a small grammar in EBNF with correct precedence levels
- [ ] Build a tokenizer that reports positions in errors
- [ ] Write a recursive-descent parser with one method per rule
- [ ] Model terminal and nonterminal nodes as records
- [ ] Evaluate the tree against a context object
- [ ] Add a second operation (Explain or Validate) over the same tree
- [ ] Cache parsed trees and evaluate them many times
- [ ] Compile the tree to an `Expression<Func<T,bool>>`
- [ ] Explain when to use a library (NCalc, Sprache/Pidgin, Roslyn scripting) instead

**Interview questions (short answers)**

1. **What is the Interpreter pattern?** A way to evaluate sentences of a small language by representing each grammar rule as a class and interpreting a tree of those objects recursively.
2. **Terminal vs nonterminal expression?** Terminal is a leaf (literal, variable); nonterminal combines child expressions (AND, OR, comparison).
3. **What is the Context for?** It holds the variables and state the expressions read during interpretation, such as the claim being evaluated.
4. **Is parsing part of the pattern?** Not formally; GoF assumes the tree already exists. In practice you need a tokenizer and parser to build it.
5. **How is Interpreter related to Composite?** The expression tree is a Composite; Interpreter adds a recursive evaluate operation to it.
6. **How do you handle operator precedence?** By grammar levels: lower-precedence rules call higher-precedence ones (`or` calls `and`, `and` calls `unary`).
7. **Main drawback?** Many classes for a large grammar and slow tree-walking; hard to maintain when the grammar grows.
8. **How can you make it faster?** Parse once and cache, or compile the AST into an expression tree / delegate.
9. **Where does .NET use this idea?** `System.Linq.Expressions`, LINQ providers translating to SQL, `Regex` (parsed and interpreted or compiled), Roslyn syntax trees, route templates.
10. **When would you use Roslyn scripting instead?** When users need full C# expressions and the input is trusted or sandboxed.
11. **What are parser combinators?** Libraries (Sprache, Pidgin, Superpower) that let you write a grammar as composable C# parser objects instead of hand-writing a tokenizer and parser.
12. **Interpreter vs Visitor?** Interpreter puts `Interpret` on each node; Visitor moves operations into separate classes so new operations do not touch the nodes.
13. **Why is a custom interpreter safer than `eval`-style scripting?** It can only perform the operations its node classes implement; no file, network or reflection access.
14. **How do you give good error messages?** Track token positions and report what was expected versus what was found.
