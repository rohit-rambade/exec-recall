# Hospital Appointment Booking System

A booking platform where patients find a doctor by speciality, pick a free slot and receive reminders, while doctors and admins manage schedules. It is a good advanced project because "two people cannot book the same slot" sounds simple and turns out to exercise constraints, transactions, concurrency, time zones and real-time updates all at once.

| | |
| --- | --- |
| **Level** | Advanced |
| **Time** | 3–4 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core Web API, EF Core 10, SQL Server 2022, SignalR, BackgroundService, xUnit |
| **You'll practise** | Unique constraints and transactions, race conditions, DateTimeOffset and time zones, SignalR groups, role-based authorization, window-function reports, handling PII |

## 1. What You'll Build

An API (plus a thin web or Blazor front end if you want one) for a multi-clinic hospital:

- **Admins** create specialities, doctors and clinics, and define weekly schedule templates (for example Dr Rao, Cardiology, Mon/Wed 09:00–13:00, 20-minute slots, clinic time zone `Asia/Kolkata`).
- A **slot generator** turns templates into concrete `TimeSlot` rows for the next N weeks, skipping doctor leave and public holidays.
- **Patients** search by speciality and date, see availability update live (SignalR), book, cancel and reschedule.
- **Doctors** see their day, mark appointments as completed or no-show, and block time.
- A **reminder service** sends reminders 24 hours and 2 hours before each appointment.
- **Reports** show utilisation per doctor, no-show rates and booking lead times.

The central rule: a slot can hold at most one active appointment, enforced by the database, not just by an `if` in C#.

## 2. Features

**Must have**

- Specialities, doctors, clinics, schedule templates, leave/blocked periods.
- Slot generation that is idempotent (running it twice creates no duplicates).
- Search available slots by speciality, doctor, date range; results shown in the patient's time zone.
- Book, cancel (with a cut-off, for example not within 2 hours) and reschedule (atomic: new slot booked and old one freed together, or neither).
- Double-booking prevention with a filtered unique index plus a transaction, with a clear `409` on conflict.
- Patients limited to one active appointment per doctor per day (another constraint).
- Roles: `Patient`, `Doctor`, `Admin`, with resource checks (a doctor sees only their own appointments).
- Reminders through a `BackgroundService` and a pluggable `INotificationSender` (console/email fake).
- SignalR hub pushing `SlotBooked` / `SlotReleased` to clients watching a doctor/date.
- Audit trail of booking changes.

**Nice to have**

- Waiting list: when a slot is released, offer it to the first waiting patient.
- ICS calendar attachment in confirmations.
- Doctor dashboards with daily utilisation charts.
- Video-consultation link for telehealth appointments.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Schema design, keys, constraints | Normalization & Database Design, Indexes |
| Transactions and isolation | Transactions & ACID |
| EF Core mapping, concurrency tokens | Entity Framework Core with SQL Server, EF Core in Depth |
| `DateTimeOffset`, `TimeZoneInfo`, `DateOnly`/`TimeOnly` | DateTime, Math & Regular Expressions |
| Validation of booking requests | Validation |
| Roles and resource-based authorization | Authentication with JWT, Authorization |
| Reminders | Background Services |
| Live slot updates | Real-Time & Files |
| Utilisation reports | Window Functions, Aggregates, GROUP BY & HAVING, CTEs & Recursive Queries |
| Logging without leaking PII | Logging |
| Concurrency tests | Testing Web APIs, Tasks & the Task Parallel Library (TPL) |

## 4. Data Model

```mermaid
erDiagram
    SPECIALITY ||--o{ DOCTOR : has
    CLINIC ||--o{ DOCTOR : hosts
    DOCTOR ||--o{ SCHEDULE_TEMPLATE : defines
    DOCTOR ||--o{ BLOCKED_PERIOD : takes
    DOCTOR ||--o{ TIME_SLOT : offers
    TIME_SLOT ||--o{ APPOINTMENT : "booked as"
    PATIENT ||--o{ APPOINTMENT : books
    APPOINTMENT ||--o{ APPOINTMENT_EVENT : logs
    APPOINTMENT ||--o{ REMINDER : schedules
```

```csharp
namespace Hospital.Domain;

public enum AppointmentStatus { Booked, Cancelled, Completed, NoShow }

public sealed class Doctor
{
    public int Id { get; init; }
    public required string FullName { get; set; }
    public int SpecialityId { get; set; }
    public int ClinicId { get; set; }
    public Clinic Clinic { get; set; } = null!;
    public string? UserId { get; set; }            // link to identity for the Doctor role
}

public sealed class Clinic
{
    public int Id { get; init; }
    public required string Name { get; set; }
    public required string TimeZoneId { get; set; } // IANA, e.g. "Asia/Kolkata"
}

public sealed record ScheduleTemplate(int Id, int DoctorId, DayOfWeek Day, TimeOnly Start, TimeOnly End,
                                      int SlotMinutes, DateOnly ValidFrom, DateOnly? ValidTo);

public sealed class TimeSlot
{
    public long Id { get; init; }
    public int DoctorId { get; init; }
    public DateTimeOffset StartsAt { get; init; }   // stored with offset; compare in UTC
    public DateTimeOffset EndsAt { get; init; }
    public bool IsBlocked { get; set; }
}

public sealed class Appointment
{
    public long Id { get; init; }
    public long TimeSlotId { get; set; }
    public TimeSlot Slot { get; set; } = null!;
    public int PatientId { get; init; }
    public AppointmentStatus Status { get; set; } = AppointmentStatus.Booked;
    public string? Reason { get; set; }              // PII: never log
    public DateTimeOffset BookedAt { get; init; }
    public byte[] RowVersion { get; set; } = [];
}

public sealed class Patient
{
    public int Id { get; init; }
    public required string UserId { get; init; }
    public required string FullName { get; set; }
    public DateOnly DateOfBirth { get; set; }
    public required string Phone { get; set; }
    public required string PreferredTimeZoneId { get; set; }
}
```

The key constraints, in SQL so you can see exactly what the database guarantees:

```sql
-- One generated slot per doctor per start time (makes slot generation idempotent)
CREATE UNIQUE INDEX UX_TimeSlot_Doctor_Start ON dbo.TimeSlots (DoctorId, StartsAt);

-- At most one ACTIVE appointment per slot; cancelled rows are kept for history
CREATE UNIQUE INDEX UX_Appointment_ActiveSlot ON dbo.Appointments (TimeSlotId)
    WHERE Status = 0;   -- 0 = Booked
```

In EF Core: `b.HasIndex(a => a.TimeSlotId).IsUnique().HasFilter("[Status] = 0");`.

## 5. API Endpoints

| Verb | Route | Role | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/specialities` | Anonymous | |
| `GET` | `/api/doctors?specialityId=` | Anonymous | |
| `GET` | `/api/doctors/{id}/slots?from=2026-12-01&to=2026-12-07&tz=Europe/London` | Anonymous | Free slots, times converted to `tz` |
| `POST` | `/api/appointments` | Patient | `{ slotId, reason }`; `201` or `409 SlotTaken` |
| `GET` | `/api/appointments/mine` | Patient | |
| `POST` | `/api/appointments/{id}/cancel` | Patient (own) / Admin | Cut-off rule |
| `POST` | `/api/appointments/{id}/reschedule` | Patient (own) / Admin | `{ newSlotId }`, atomic |
| `GET` | `/api/doctors/me/appointments?date=` | Doctor | Own day only |
| `POST` | `/api/appointments/{id}/complete` / `no-show` | Doctor | |
| `POST` | `/api/admin/doctors/{id}/templates` | Admin | |
| `POST` | `/api/admin/doctors/{id}/blocks` | Admin, Doctor (own) | Blocks slots; booked ones need handling |
| `POST` | `/api/admin/slots/generate?weeks=8` | Admin | Idempotent |
| `GET` | `/api/reports/utilisation?from=&to=` | Admin | |
| Hub | `/hubs/availability` | Anonymous (read) | `Watch(doctorId, date)` |

## 6. Step-by-Step Build Plan

### Milestone 1: Schema and seed

Create the entities, configurations and migration. Seed 4 specialities, 2 clinics in different time zones, 8 doctors and a few patients.

**Done when** the two unique indexes above exist in the database (check in SSMS) and the seed runs repeatedly without errors.

### Milestone 2: Time zones and slot generation

Templates are in the clinic's local time. Convert each local start to a `DateTimeOffset` using the clinic's `TimeZoneInfo`, which handles daylight-saving changes. .NET on Windows and Linux both accept IANA ids since .NET 6 (with ICU).

```csharp
public IEnumerable<TimeSlot> Generate(Doctor d, ScheduleTemplate t, DateOnly from, DateOnly to)
{
    var tz = TimeZoneInfo.FindSystemTimeZoneById(d.Clinic.TimeZoneId);

    for (var day = from; day <= to; day = day.AddDays(1))
    {
        if (day.DayOfWeek != t.Day || day < t.ValidFrom || (t.ValidTo is { } end && day > end)) continue;

        for (var start = t.Start; start.AddMinutes(t.SlotMinutes) <= t.End; start = start.AddMinutes(t.SlotMinutes))
        {
            var local = day.ToDateTime(start);                       // Kind = Unspecified
            if (tz.IsInvalidTime(local)) continue;                   // skipped hour in DST spring-forward
            var offset = tz.GetUtcOffset(local);
            var startsAt = new DateTimeOffset(local, offset);
            yield return new TimeSlot { DoctorId = d.Id, StartsAt = startsAt, EndsAt = startsAt.AddMinutes(t.SlotMinutes) };
        }
    }
}
```

Insert generated slots and ignore duplicates (catch the unique-key violation per batch, or use a `MERGE`/`INSERT ... WHERE NOT EXISTS` via raw SQL). Store `DateTimeOffset` as `datetimeoffset` in SQL Server and always query with UTC values.

**Done when** generating the same 8 weeks twice produces the same row count, and a clinic in a DST-observing zone shows correct offsets on both sides of the change.

### Milestone 3: Booking without double booking

The naive version has a race: two requests both check "slot free?", both see yes, both insert. Show it to yourself first with a test that fires 10 parallel bookings at one slot.

The fix has layers:

1. **The filtered unique index** is the real guarantee. The second insert fails with SQL error 2601/2627.
2. **A transaction** wraps related checks (the slot is not blocked, the patient has no other appointment with that doctor that day) so they are consistent with the insert.
3. **Translate the failure** into a domain result rather than a 500.

```csharp
public async Task<BookingResult> BookAsync(int patientId, long slotId, string? reason, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);

    var slot = await db.TimeSlots.SingleOrDefaultAsync(s => s.Id == slotId, ct);
    if (slot is null || slot.IsBlocked) return BookingResult.NotFound;
    if (slot.StartsAt <= clock.GetUtcNow()) return BookingResult.InThePast;

    db.Appointments.Add(new Appointment { TimeSlotId = slotId, PatientId = patientId, Reason = reason, BookedAt = clock.GetUtcNow() });

    try
    {
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
    catch (DbUpdateException ex) when (ex.InnerException is SqlException { Number: 2601 or 2627 })
    {
        return BookingResult.SlotTaken;
    }

    await notifier.SlotBookedAsync(slot.DoctorId, slot.StartsAt, slotId, ct);   // after commit only
    return BookingResult.Booked;
}
```

Write a short note in your README comparing alternatives: `SERIALIZABLE` isolation or `WITH (UPDLOCK, HOLDLOCK)` on the slot row (works, but holds locks and can deadlock), a `RowVersion` on the slot with an `IsBooked` flag (optimistic, needs retry logic), and the unique index (simplest, database-enforced). The "one appointment per doctor per day" rule is harder to express as an index; use `UPDLOCK` on the patient's appointments for that day or a computed column for the date plus a filtered unique index.

**Done when** the 10-parallel-requests test results in exactly one `Booked` and nine `SlotTaken`.

### Milestone 4: Cancel and reschedule

Cancel sets `Status = Cancelled` (the filtered index then frees the slot). Reschedule does cancel + book in one transaction; if the new slot is taken, roll back so the patient keeps the original.

**Done when** a failed reschedule leaves the original appointment intact.

### Milestone 5: Roles and PII

Add JWT auth with `Patient`, `Doctor`, `Admin` roles. Use resource-based authorization (`IAuthorizationService.AuthorizeAsync(User, appointment, "CanManageAppointment")`) so a patient touches only their own appointments and a doctor only theirs.

Treat patient names, phone numbers, dates of birth and appointment reasons as sensitive:

- Never put them in logs. Log ids instead; use structured logging and review templates.
- Return only what each role needs (a doctor's day view does not need the patient's phone number unless policy says so).
- Consider column encryption for `Reason` (Always Encrypted or app-level encryption) and mention data retention and the right to erasure (anonymise instead of deleting appointment history).
- Use HTTPS only and keep secrets out of `appsettings.json`.

**Done when** an authorization test matrix (role × own/other resource × action) passes and a grep of your logs shows no patient names.

### Milestone 6: Real-time availability with SignalR

Clients join a group per doctor/date and get pushed changes after commits.

```csharp
public sealed class AvailabilityHub : Hub<IAvailabilityClient>
{
    public Task Watch(int doctorId, DateOnly date) =>
        Groups.AddToGroupAsync(Context.ConnectionId, GroupName(doctorId, date));

    public Task Unwatch(int doctorId, DateOnly date) =>
        Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupName(doctorId, date));

    public static string GroupName(int doctorId, DateOnly date) => $"doc:{doctorId}:{date:yyyy-MM-dd}";
}

public interface IAvailabilityClient
{
    Task SlotBooked(long slotId);
    Task SlotReleased(long slotId);
}
```

Inject `IHubContext<AvailabilityHub, IAvailabilityClient>` into the booking service's notifier. Decide which date the group uses (the clinic's local date is the natural choice) and document it.

**Done when** two browser tabs watching the same doctor see a slot disappear in one when it is booked in the other.

### Milestone 7: Reminders

A `BackgroundService` wakes every minute, finds appointments starting within the reminder windows that have no `Reminder` row of that type, inserts the row (unique on `AppointmentId, Type`) and sends the notification. The unique row makes it safe to run more than one instance.

```csharp
protected override async Task ExecuteAsync(CancellationToken stoppingToken)
{
    using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
    while (await timer.WaitForNextTickAsync(stoppingToken))
    {
        await using var scope = scopes.CreateAsyncScope();
        var job = scope.ServiceProvider.GetRequiredService<ReminderJob>();
        await job.RunAsync(stoppingToken);
    }
}
```

Format the reminder time in the patient's preferred time zone with `TimeZoneInfo.ConvertTime`.

**Done when** reminders fire once per window even if the service restarts mid-run (use `TimeProvider` and `FakeTimeProvider` in tests).

### Milestone 8: Utilisation reports

Utilisation = booked-and-attended slots / available (unblocked) slots per doctor per week. Use window functions for ranking and running totals.

```sql
WITH Weekly AS (
    SELECT  s.DoctorId,
            DATEADD(WEEK, DATEDIFF(WEEK, 0, s.StartsAt), 0) AS WeekStart,
            COUNT(*)                                        AS SlotsOffered,
            COUNT(CASE WHEN a.Status IN (0, 2) THEN 1 END)  AS SlotsUsed,
            COUNT(CASE WHEN a.Status = 3 THEN 1 END)        AS NoShows
    FROM    dbo.TimeSlots s
    LEFT JOIN dbo.Appointments a ON a.TimeSlotId = s.Id AND a.Status <> 1
    WHERE   s.IsBlocked = 0 AND s.StartsAt >= @From AND s.StartsAt < @To
    GROUP BY s.DoctorId, DATEADD(WEEK, DATEDIFF(WEEK, 0, s.StartsAt), 0)
)
SELECT  d.FullName, w.WeekStart, w.SlotsOffered, w.SlotsUsed,
        CAST(100.0 * w.SlotsUsed / NULLIF(w.SlotsOffered, 0) AS decimal(5,1)) AS UtilisationPct,
        RANK() OVER (PARTITION BY w.WeekStart ORDER BY 1.0 * w.SlotsUsed / NULLIF(w.SlotsOffered, 0) DESC) AS RankInWeek,
        AVG(1.0 * w.SlotsUsed / NULLIF(w.SlotsOffered, 0))
            OVER (PARTITION BY w.DoctorId ORDER BY w.WeekStart ROWS BETWEEN 3 PRECEDING AND CURRENT ROW) AS Rolling4Wk
FROM    Weekly w JOIN dbo.Doctors d ON d.Id = w.DoctorId
ORDER BY w.WeekStart, RankInWeek;
```

Run it from EF Core with `Database.SqlQuery<UtilisationRow>(...)` or wrap it in a stored procedure. Note that week bucketing here uses the stored offset's date; decide whether reports should bucket by clinic local time.

**Done when** the report matches hand-calculated numbers for a small seeded week.

## 7. Stretch Goals

- Waiting list with automatic offer and a hold that expires (reuses the reservation idea).
- Overbooking policy per doctor (allow 1 extra slot) and how that changes the constraint design.
- Scale SignalR out with a Redis backplane and show it works with two API instances.
- Patient self-service data export and anonymisation endpoint.
- Recurring appointments (physiotherapy series) booked atomically.
- Rate limiting on the booking endpoint to stop slot-hoarding bots.

## 8. Testing & Deployment

- **Unit tests:** slot generation across DST boundaries (pick a zone like `Europe/London` and the last Sunday of March/October), cancellation cut-off, utilisation maths.
- **Integration tests:** real SQL Server (Testcontainers or LocalDB) because filtered unique indexes and error numbers are SQL Server behaviour that the in-memory provider does not reproduce.
- **Concurrency tests:** parallel booking, parallel reschedule into the same slot.
- **SignalR tests:** use `Microsoft.AspNetCore.SignalR.Client` against `WebApplicationFactory`'s server handler.
- **Deployment:** Docker Compose for local; Azure App Service or Container Apps plus Azure SQL for hosting. Enable WebSockets on the host and use sticky sessions or Azure SignalR Service if you scale out.

## 9. Show It Off

- README section titled "How double booking is prevented" with the race diagram, the index and the test result.
- GIF of two browser windows showing a slot disappearing live.
- Screenshot of the utilisation report.

Interview talking points:

1. Why a database constraint is the only reliable guard against double booking, and what the C# check is still for (a friendly early error).
2. Why times are stored as `DateTimeOffset`, templates as local `TimeOnly` plus a zone id, and what happens to a 02:30 slot on a spring-forward night.
3. Pushing real-time updates only after commit, and why a client must still handle `409` even with live data.
4. How you handled PII in logs, responses and storage.
5. How window functions made the utilisation report a single query instead of application-side loops.

## 10. Checklist

- [ ] Schema with unique slot index and filtered unique active-appointment index
- [ ] Seed data with clinics in two time zones
- [ ] Idempotent slot generation that handles DST
- [ ] Availability search returning times in the caller's time zone
- [ ] Booking with transaction and unique-violation handling
- [ ] Parallel booking test proving exactly one winner
- [ ] Cancel with cut-off and atomic reschedule
- [ ] JWT roles with resource-based authorization tests
- [ ] PII review of logs and responses
- [ ] SignalR availability hub with per-doctor/date groups
- [ ] Reminder background service with idempotent reminder rows
- [ ] Utilisation report using window functions
- [ ] README explaining the double-booking design
