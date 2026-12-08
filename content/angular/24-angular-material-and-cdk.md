# Angular Material & CDK

Use Google's official component library and its toolkit to build the Claims Portal UI: installing with `ng add`, Material 3 theming, the app shell, form fields and datepicker for the New Claim form, a server-paged and sorted `MatTable` for the claims list, dialogs and snackbars for approval, then CDK utilities (overlay, portal, drag-and-drop, virtual scrolling, accessibility, breakpoints) and alternatives.

## 1. Material vs CDK

| Package | What it is | Use when |
| --- | --- | --- |
| `@angular/material` | Styled components following Material Design 3 | You accept the Material look (customised with themes) |
| `@angular/cdk` | Unstyled behaviour primitives: overlay, portal, a11y, drag-drop, scrolling, layout, table, dialog, menu, listbox | You build your own design system but want solid behaviour |

Material is built on the CDK. Both are maintained by the Angular team and versioned with Angular (Material 20 for Angular 20, and so on). Always upgrade them together: `ng update @angular/core @angular/cli @angular/material`.

## 2. Installing with `ng add`

```bash
ng add @angular/material
```

The schematic installs `@angular/material` and `@angular/cdk`, asks for a theme (prebuilt or custom), whether to set up typography, and adds the Roboto font and Material Symbols/Icons links to `index.html`. Animations: older versions asked to include `BrowserAnimationsModule` / `provideAnimationsAsync()`; recent versions are moving components to native CSS animations so the animations package is becoming optional (check your version's setup notes).

Each component is a standalone import, either a module (`MatButtonModule`) or individual directives/components:

```ts
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-approve-button',
  imports: [MatButtonModule, MatIconModule],
  template: `<button mat-flat-button (click)="approve()"><mat-icon>check</mat-icon> Approve</button>`,
})
export class ApproveButtonComponent { approve() {} }
```

## 3. Material 3 Theming Basics

From v18 Material uses **Material Design 3 (M3)**; v19 simplified the Sass API to a single `mat.theme` mixin that emits **CSS custom properties** (system tokens such as `--mat-sys-primary`). The exact mixins have changed across versions, so treat this as a sketch and check the theming guide for your version.

```scss
// src/styles.scss
@use '@angular/material' as mat;

html {
  color-scheme: light dark;                 // follows the OS; light-dark() picks values
  @include mat.theme((
    color: (primary: mat.$azure-palette, tertiary: mat.$orange-palette),
    typography: Roboto,
    density: 0,
  ));
}

body { margin: 0; font: var(--mat-sys-body-medium); background: var(--mat-sys-surface); color: var(--mat-sys-on-surface); }

// Component-level override (v19+ style "overrides" mixins)
.danger-zone {
  @include mat.button-overrides((filled-container-color: var(--mat-sys-error)));
}
```

Points:

- Use the **system tokens** (`--mat-sys-primary`, `--mat-sys-surface-container`, `--mat-sys-outline`, `--mat-sys-title-medium`) in your own styles so custom components match the theme and dark mode.
- Generate a custom palette from a brand colour with `ng generate @angular/material:theme-color`.
- Avoid styling Material internals with `::ng-deep` and private class names; they change between versions. Use the overrides mixins or tokens.
- Older code (v15–v17) used `mat.define-light-theme(...)` and `@include mat.all-component-themes($theme)` with M2 palettes. You will meet it in existing apps.

More on global styles and dark mode is in "Styling & Theming".

## 4. The App Shell: Toolbar, Sidenav, Buttons

```ts
// app.component.ts
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatToolbarModule, MatSidenavModule, MatListModule, MatIconModule, MatButtonModule],
  template: `
    <mat-toolbar>
      @if (isHandset()) {
        <button mat-icon-button (click)="nav.toggle()" aria-label="Toggle navigation"><mat-icon>menu</mat-icon></button>
      }
      <span>Claims Portal</span>
      <span class="spacer"></span>
      <button mat-button (click)="auth.logout()">Log out</button>
    </mat-toolbar>

    <mat-sidenav-container class="shell">
      <mat-sidenav #nav [mode]="isHandset() ? 'over' : 'side'" [opened]="!isHandset()">
        <mat-nav-list>
          <a mat-list-item routerLink="/claims" routerLinkActive #a="routerLinkActive" [activated]="a.isActive">Claims</a>
          <a mat-list-item routerLink="/claims/new">New claim</a>
        </mat-nav-list>
      </mat-sidenav>
      <mat-sidenav-content><main><router-outlet /></main></mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styles: `.shell { height: calc(100vh - 64px); } .spacer { flex: 1; }`,
})
export class AppComponent {
  auth = inject(AuthService);
  isHandset = toSignal(
    inject(BreakpointObserver).observe(Breakpoints.Handset).pipe(map((r) => r.matches)),
    { initialValue: false });
}
```

**Button variants:** `mat-button` (text), `mat-flat-button` (filled), `mat-stroked-button` (outlined), `mat-raised-button` (elevated), `mat-icon-button`, `mat-fab`, `mat-mini-fab`. Newer versions also offer a unified `matButton="filled" | "outlined" | "tonal" | "elevated"` attribute (v20+; check your version). Icon-only buttons always need an `aria-label`.

## 5. Form Fields in the New Claim Form

`mat-form-field` wraps a native control (`matInput`), `mat-select` or datepicker, and shows label, hint and errors. It works with reactive forms (see "Reactive Forms") and shows `<mat-error>` automatically when the control is invalid and touched.

```ts
// app.config.ts
import { provideNativeDateAdapter, MAT_DATE_LOCALE } from '@angular/material/core';
providers: [provideNativeDateAdapter(), { provide: MAT_DATE_LOCALE, useValue: 'en-IN' }]
```

```html
<form [formGroup]="form" (ngSubmit)="submit()" class="claim-form">
  <mat-form-field>
    <mat-label>Policy ID</mat-label>
    <input matInput type="number" formControlName="policyId" />
    @if (form.controls.policyId.pending) { <mat-hint>Checking policy...</mat-hint> }
    @if (form.controls.policyId.hasError('policyNotFound')) { <mat-error>Policy not found</mat-error> }
  </mat-form-field>

  <mat-form-field>
    <mat-label>Hospital</mat-label>
    <mat-select formControlName="hospitalId">
      @for (h of hospitals(); track h.hospitalId) {
        <mat-option [value]="h.hospitalId">{{ h.name }}</mat-option>
      }
    </mat-select>
    <mat-error>Select a hospital</mat-error>
  </mat-form-field>

  <mat-form-field>
    <mat-label>Claim date</mat-label>
    <input matInput [matDatepicker]="picker" formControlName="claimDate" [max]="today" />
    <mat-datepicker-toggle matIconSuffix [for]="picker" />
    <mat-datepicker #picker />
    <mat-error>Date cannot be in the future</mat-error>
  </mat-form-field>

  <mat-form-field>
    <mat-label>Amount</mat-label>
    <span matTextPrefix>₹&nbsp;</span>
    <input matInput type="number" formControlName="amount" />
    <mat-hint align="end">Max 10,00,000</mat-hint>
    @if (form.controls.amount.hasError('max')) { <mat-error>Amount cannot exceed 10,00,000</mat-error> }
  </mat-form-field>

  <button mat-flat-button type="submit" [disabled]="form.invalid || form.pending">Submit claim</button>
</form>
```

```ts
imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatDatepickerModule, MatButtonModule]
```

**Date values:** the native date adapter gives a JavaScript `Date`, not the `'yyyy-MM-dd'` string the API wants. Make the `claimDate` control a `Date` and convert on submit (format the local date parts, not `toISOString()`, which shifts to UTC and can change the day in India). Alternatives: `provideDateFnsAdapter()` or the Luxon/Moment adapters, which also handle parsing typed dates in `dd/MM/yyyy`.

**Appearance:** `<mat-form-field appearance="outline">` or set it globally with `{ provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } }`.

## 6. `MatTable` with `MatSort` and `MatPaginator` (Server-Side)

The claims list is paged and sorted **by the API** (`GET /api/claims?page=&pageSize=&sortBy=&sortDir=`), so do not attach sort and paginator to a client-side `MatTableDataSource`. Listen to their events and reload.

```ts
// features/claims/claims-list/claims-list.component.ts
import { MatTableModule } from '@angular/material/table';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { rxResource } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-claims-list',
  imports: [MatTableModule, MatSortModule, MatPaginatorModule, MatProgressBarModule, MatButtonModule, CurrencyPipe, DatePipe, StatusBadgeComponent],
  templateUrl: './claims-list.component.html',
})
export class ClaimsListComponent {
  private api = inject(ClaimsService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  auth = inject(AuthService);

  columns = ['claimId', 'patientName', 'hospitalName', 'claimDate', 'amount', 'status', 'actions'];
  query = signal({ page: 1, pageSize: 10, sortBy: 'claimDate', sortDir: 'desc' as 'asc' | 'desc' });

  claims = rxResource({
    params: () => this.query(),                       // 'request' in earlier versions
    stream: ({ params }) => this.api.getClaims(params), // 'loader' in earlier versions
  });

  onSort(s: Sort) {
    this.query.update((q) => ({ ...q, sortBy: s.active, sortDir: (s.direction || 'asc') as 'asc' | 'desc', page: 1 }));
  }
  onPage(e: PageEvent) {
    this.query.update((q) => ({ ...q, page: e.pageIndex + 1, pageSize: e.pageSize }));   // paginator is 0-based
  }
}
```

```html
@if (claims.isLoading()) { <mat-progress-bar mode="indeterminate" /> }

<table mat-table [dataSource]="claims.value()?.items ?? []"
       matSort [matSortActive]="query().sortBy" [matSortDirection]="query().sortDir" (matSortChange)="onSort($event)">

  <ng-container matColumnDef="claimId">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>ID</th>
    <td mat-cell *matCellDef="let c">{{ c.claimId }}</td>
  </ng-container>
  <ng-container matColumnDef="patientName">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Patient</th>
    <td mat-cell *matCellDef="let c">{{ c.patientName }}</td>
  </ng-container>
  <ng-container matColumnDef="hospitalName">
    <th mat-header-cell *matHeaderCellDef>Hospital</th>
    <td mat-cell *matCellDef="let c">{{ c.hospitalName }}</td>
  </ng-container>
  <ng-container matColumnDef="claimDate">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Date</th>
    <td mat-cell *matCellDef="let c">{{ c.claimDate | date: 'dd-MM-yyyy' }}</td>
  </ng-container>
  <ng-container matColumnDef="amount">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Amount</th>
    <td mat-cell *matCellDef="let c">{{ c.amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td>
  </ng-container>
  <ng-container matColumnDef="status">
    <th mat-header-cell *matHeaderCellDef>Status</th>
    <td mat-cell *matCellDef="let c"><app-status-badge [status]="c.status" /></td>
  </ng-container>
  <ng-container matColumnDef="actions">
    <th mat-header-cell *matHeaderCellDef></th>
    <td mat-cell *matCellDef="let c">
      @if (c.status === 'Pending' && auth.hasRole('ClaimsOfficer', 'Admin')) {
        <button mat-button (click)="confirmApprove(c)">Approve</button>
      }
    </td>
  </ng-container>

  <tr mat-header-row *matHeaderRowDef="columns; sticky: true"></tr>
  <tr mat-row *matRowDef="let row; columns: columns"></tr>
  <tr class="mat-row" *matNoDataRow><td class="mat-cell" [attr.colspan]="columns.length">No claims found.</td></tr>
</table>

<mat-paginator [length]="claims.value()?.totalCount ?? 0" [pageIndex]="query().page - 1"
               [pageSize]="query().pageSize" [pageSizeOptions]="[10, 25, 50]" (page)="onPage($event)" />
```

Points:

- `rxResource` re-runs and cancels the previous request whenever `query()` changes (see "Signals"; its option names changed from `request`/`loader` to `params`/`stream` around v20, and it was experimental for a while).
- Put `page`, `sortBy` and `sortDir` in the **URL query params** in a real app so the view is bookmarkable (see "Routing & Navigation").
- For **client-side** data (small lists), use `MatTableDataSource` and set `dataSource.sort = this.sort()` and `dataSource.paginator = this.paginator()` after view init; it sorts, filters (`dataSource.filter`) and pages in memory.
- `MatSort` column ids must match the API's `sortBy` names, or map them.

## 7. `MatDialog` for Approve Confirmation

```ts
// features/claims/approve-dialog.component.ts
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';

export interface ApproveDialogData { claim: Claim; }

@Component({
  selector: 'app-approve-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule],
  template: `
    <h2 mat-dialog-title>Approve claim {{ data.claim.claimId }}</h2>
    <mat-dialog-content>
      <p>{{ data.claim.patientName }}, {{ data.claim.hospitalName }}</p>
      <mat-form-field>
        <mat-label>Approved amount</mat-label>
        <input matInput type="number" [formControl]="amount" cdkFocusInitial />
        <mat-error>Between 1 and {{ data.claim.amount }}</mat-error>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button [disabled]="amount.invalid" (click)="ref.close(amount.value)">Approve</button>
    </mat-dialog-actions>
  `,
})
export class ApproveDialogComponent {
  data = inject<ApproveDialogData>(MAT_DIALOG_DATA);
  ref = inject<MatDialogRef<ApproveDialogComponent, number>>(MatDialogRef);
  amount = new FormControl(this.data.claim.amount, {
    nonNullable: true, validators: [Validators.required, Validators.min(1), Validators.max(this.data.claim.amount)],
  });
}
```

```ts
// in ClaimsListComponent
confirmApprove(claim: Claim) {
  this.dialog
    .open<ApproveDialogComponent, ApproveDialogData, number>(ApproveDialogComponent, { data: { claim }, width: '420px' })
    .afterClosed()
    .pipe(filter((amt): amt is number => amt != null), switchMap((amt) => this.api.approve(claim.claimId, amt)))
    .subscribe({
      next: () => { this.snack.open(`Claim ${claim.claimId} approved`, 'OK', { duration: 3000 }); this.claims.reload(); },
      error: () => this.snack.open(`Could not approve claim ${claim.claimId}`, 'Dismiss', { panelClass: 'snack-error' }),
    });
}
```

`MatDialog` gives you focus trapping, `Escape` to close, a backdrop, scroll blocking, `role="dialog"` and focus return to the trigger button. `afterClosed()` emits `undefined` when cancelled, hence the `filter`.

## 8. Snackbar Notifications

```ts
const ref = this.snack.open('Claim 1002 approved', 'Undo', {
  duration: 5000, horizontalPosition: 'end', verticalPosition: 'bottom', politeness: 'polite',
});
ref.onAction().subscribe(() => this.store.undoApprove(1002));
```

- One snackbar at a time; opening another dismisses the current one.
- Set defaults with `{ provide: MAT_SNACK_BAR_DEFAULT_OPTIONS, useValue: { duration: 3000 } }`.
- Use `openFromComponent` for custom content. Wrap it in a `NotificationService` so feature code does not depend on Material directly.

## 9. CDK Utilities

### Overlay and Portal

`Overlay` creates floating panels attached to `document.body` (menus, popovers, tooltips); a **portal** is content (component or template) that can be attached to an outlet anywhere.

```ts
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';

export class ClaimPreviewTriggerDirective {
  private overlay = inject(Overlay);
  private el = inject(ElementRef);
  private ref?: OverlayRef;

  open(claim: Claim) {
    this.ref = this.overlay.create({
      positionStrategy: this.overlay.position().flexibleConnectedTo(this.el)
        .withPositions([{ originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top' }]),
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      hasBackdrop: true, backdropClass: 'cdk-overlay-transparent-backdrop',
    });
    const cmp = this.ref.attach(new ComponentPortal(ClaimPreviewComponent));
    cmp.setInput('claim', claim);
    this.ref.backdropClick().subscribe(() => this.ref?.dispose());
  }
}
```

Recent CDK versions also offer standalone functions (for example `createOverlayRef(injector, config)`) alongside the `Overlay` service; check your version. For common cases, the CDK `Dialog`, `CdkMenu` and `CdkConnectedOverlay` directive save you writing this by hand.

### Drag and Drop

Reorder the documents list on a claim:

```ts
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';

@Component({
  selector: 'app-claim-documents',
  imports: [DragDropModule],
  template: `
    <ul cdkDropList (cdkDropListDropped)="drop($event)" aria-label="Claim documents, drag to reorder">
      @for (d of docs(); track d.fileName) {
        <li cdkDrag>{{ d.docType }}: {{ d.fileName }} <span cdkDragHandle aria-hidden="true">::</span></li>
      }
    </ul>
  `,
})
export class ClaimDocumentsComponent {
  docs = signal([
    { docType: 'Bill', fileName: 'bill-1002.pdf' },
    { docType: 'Discharge', fileName: 'discharge-1002.pdf' },
  ]);
  drop(e: CdkDragDrop<unknown>) {
    this.docs.update((list) => { const copy = [...list]; moveItemInArray(copy, e.previousIndex, e.currentIndex); return copy; });
  }
}
```

Copy the array before `moveItemInArray` (it mutates in place) so the signal sees a new reference. Use `cdkDropListGroup` / `[cdkDropListConnectedTo]` with `transferArrayItem` for kanban boards. Provide a keyboard alternative (up/down buttons): drag-drop alone is not accessible.

### Virtual Scrolling

Render only visible rows of a long list (thousands of claims):

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';
```

```html
<cdk-virtual-scroll-viewport itemSize="56" class="claims-viewport">
  <div *cdkVirtualFor="let c of allClaims(); trackBy: trackById" class="claim-row">
    {{ c.claimId }} · {{ c.patientName }} · {{ c.amount | currency: 'INR' }}
  </div>
</cdk-virtual-scroll-viewport>
```

```scss
.claims-viewport { height: 600px; }       // viewport needs a fixed height
.claim-row { height: 56px; }              // must match itemSize
```

Rows must have a fixed height (`itemSize`); variable heights need the experimental `autosize` strategy. Virtual scrolling breaks browser "find in page" and can confuse screen readers; for paged APIs, a paginator is often the simpler choice.

### Accessibility (`@angular/cdk/a11y`)

| Utility | Does |
| --- | --- |
| `cdkTrapFocus` (+ `cdkTrapFocusAutoCapture`) | Keeps Tab focus inside a region (custom modal, side panel) and returns it after |
| `LiveAnnouncer` | Announces messages to screen readers (`announce('Claim approved')`) |
| `FocusMonitor` | Tells whether focus came from keyboard, mouse, touch or program |
| `ListKeyManager` / `FocusKeyManager` | Arrow-key navigation in custom lists and menus |
| `cdk-visually-hidden` class | Hides text visually but keeps it for screen readers |
| `A11yModule` | Imports the above directives |

```html
<aside class="filter-panel" cdkTrapFocus cdkTrapFocusAutoCapture role="dialog" aria-label="Filter claims">...</aside>
```

See "Accessibility & Internationalization" for more.

### Layout: `BreakpointObserver`

Used in the shell above. `Breakpoints` include `Handset`, `Tablet`, `Web`, `XSmall`..`XLarge`; `observe()` also accepts media queries (`'(max-width: 768px)'`). Wrap in `toSignal` for templates. Prefer CSS media/container queries for pure styling; use `BreakpointObserver` when **behaviour** changes (sidenav mode, number of table columns).

## 10. Alternatives

| Library | Notes |
| --- | --- |
| **PrimeNG** | Very large component set (rich data table, charts, tree, editor); styled or unstyled modes with theme presets; popular in enterprise apps |
| **NG-ZORRO** | Ant Design for Angular; strong data-heavy components |
| **Spartan UI** | shadcn-style: unstyled "brain" primitives plus copy-in Tailwind "helm" styles you own |
| **Taiga UI** | Large, modern component kit with its own design |
| **Angular Aria** | Newer headless, accessible primitives from the Angular team (developer preview around v21; check status) |
| **CDK + Tailwind** | Build your own design system on CDK behaviour |

Choose Material when the Material look is acceptable and you value long-term alignment with Angular releases; choose PrimeNG or NG-ZORRO for wider ranges of enterprise widgets; choose CDK/Spartan/headless when you have your own design system.

**Angular vs React:** React has no official component library; teams pick MUI, Ant Design, Chakra or shadcn/ui. Material + CDK is the closest thing to "official" in any front-end framework, and the CDK has no single direct React equivalent (Radix UI or React Aria come close).

## 11. Practice

**1. Outline everywhere.** Make every form field use the outline appearance. Answer: `{ provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } }` in `app.config.ts`.

**2. Reset paging on filter.** Add a status `mat-select` above the table; changing it must go back to page 1.

```ts
onStatus(status: ClaimStatus | null) { this.query.update((q) => ({ ...q, status: status ?? undefined, page: 1 })); }
// <mat-select [value]="query().status" (selectionChange)="onStatus($event.value)">
```

**3. Reject dialog.** Write a `RejectDialogComponent` that requires a reason (min 10 characters) and closes with the reason string. Answer: same shape as section 7 with `reason = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(10)] })` and `ref.close(reason.value)`; the caller calls `POST /api/claims/{id}/reject` in `afterClosed()`.

**4. Announce approval.** After approving, announce it for screen-reader users as well as the snackbar.

```ts
private live = inject(LiveAnnouncer);
this.live.announce(`Claim ${claim.claimId} approved`, 'polite');
```

(The snackbar's `politeness` option already announces; use `LiveAnnouncer` for changes without a snackbar.)

**5. Pick the tool.** A list of 20,000 audit entries must scroll smoothly. Answer: `cdk-virtual-scroll-viewport` with a fixed `itemSize`, or better, server-side paging if users rarely scroll that far.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Material provides styled M3 components; CDK provides unstyled behaviour (overlay, a11y, drag-drop, scrolling, layout).
- Install with `ng add @angular/material`; upgrade Material together with Angular via `ng update`.
- M3 theming (v19+) uses `mat.theme(...)` and system CSS tokens (`--mat-sys-*`); avoid `::ng-deep` on internals.
- `mat-form-field` + `matInput`/`mat-select`/datepicker integrates with reactive forms; `mat-error` shows on invalid + touched.
- Provide a date adapter (`provideNativeDateAdapter()`) and convert `Date` to `yyyy-MM-dd` carefully (local date, not UTC).
- For server paging/sorting, listen to `matSortChange` and `page`, and reload; paginator index is 0-based.
- `MatDialog` handles focus trap, Escape, backdrop; pass data with `MAT_DIALOG_DATA`, return with `close(value)`.
- Snackbars are one at a time; wrap them in a notification service.
- Drag-drop needs a keyboard alternative; virtual scroll needs fixed item size and a fixed-height viewport.
- `BreakpointObserver` for behaviour changes; CSS for pure styling.

**Cheat sheet**

```ts
// ng add @angular/material
// styles.scss: html { @include mat.theme((color: mat.$azure-palette, typography: Roboto, density: 0)); }
providers: [provideNativeDateAdapter(), { provide: MAT_DATE_LOCALE, useValue: 'en-IN' },
            { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } }]

// table: <table mat-table [dataSource]="rows" matSort (matSortChange)="onSort($event)">
//   <ng-container matColumnDef="amount"><th mat-header-cell *matHeaderCellDef mat-sort-header>Amount</th>
//   <td mat-cell *matCellDef="let c">{{ c.amount }}</td></ng-container>
//   <tr mat-header-row *matHeaderRowDef="cols"></tr><tr mat-row *matRowDef="let r; columns: cols"></tr>
// <mat-paginator [length]="total" [pageIndex]="page-1" [pageSize]="size" (page)="onPage($event)" />

const ref = inject(MatDialog).open(ApproveDialogComponent, { data: { claim } });
ref.afterClosed().subscribe((amount?: number) => { /* undefined = cancelled */ });
// in dialog: data = inject(MAT_DIALOG_DATA); ref = inject(MatDialogRef); ref.close(value)
inject(MatSnackBar).open('Saved', 'OK', { duration: 3000 });

moveItemInArray(copy, e.previousIndex, e.currentIndex);          // cdkDropList / cdkDrag
// <cdk-virtual-scroll-viewport itemSize="56"><div *cdkVirtualFor="let c of rows">
inject(LiveAnnouncer).announce('Claim approved');                 // cdkTrapFocus on custom modals
toSignal(inject(BreakpointObserver).observe(Breakpoints.Handset).pipe(map(r => r.matches)));
```

**Checklist**

- [ ] Run `ng add @angular/material` and set up an M3 theme with `mat.theme`
- [ ] Build the shell with toolbar, sidenav and `BreakpointObserver`
- [ ] Convert the New Claim form to `mat-form-field`, `mat-select` and datepicker
- [ ] Build the claims `MatTable` with server-side sort and paging
- [ ] Add the approve `MatDialog` returning the approved amount
- [ ] Show snackbars for success and failure
- [ ] Reorder documents with CDK drag-drop plus a keyboard alternative
- [ ] Try virtual scrolling on a long list
- [ ] Use `cdkTrapFocus` and `LiveAnnouncer` in a custom panel
- [ ] Compare Material with one alternative for your project

**Interview questions (short answers)**

1. **Material vs CDK?** Material is styled Material Design components; the CDK is the unstyled behaviour layer Material is built on.
2. **What does `ng add @angular/material` do?** Installs Material and CDK, sets up a theme, fonts, icons and (in older versions) animations.
3. **How does M3 theming work?** A `mat.theme` Sass mixin emits CSS custom properties (system tokens) that components and your styles use.
4. **How do you customise a Material component safely?** Use the overrides mixins or system tokens, not `::ng-deep` on internal classes.
5. **When does `mat-error` show?** When the control is invalid and touched (or the form submitted), via the default `ErrorStateMatcher`.
6. **Client vs server paging with `MatTable`?** Client: `MatTableDataSource` with sort and paginator attached; server: handle `matSortChange`/`page` events and reload from the API.
7. **How do you pass data into and out of a `MatDialog`?** In with `data` / `MAT_DIALOG_DATA`; out with `dialogRef.close(value)` and `afterClosed()`.
8. **What accessibility does `MatDialog` give?** Focus trap, initial focus, Escape to close, `role="dialog"`, and focus return to the trigger.
9. **What is the CDK Overlay?** A service that creates positioned floating panels in a container on `document.body`, with position and scroll strategies.
10. **What is a portal?** Content (component or template) that can be dynamically attached to an outlet elsewhere.
11. **Why copy the array before `moveItemInArray` with signals?** It mutates in place; a new array reference is needed for the signal to notify.
12. **Limits of virtual scrolling?** Needs fixed item heights and a fixed viewport height; hurts find-in-page and screen reader navigation.
13. **When use `BreakpointObserver` instead of CSS media queries?** When behaviour (not just styling) changes by screen size.
14. **Alternatives to Material?** PrimeNG, NG-ZORRO, Taiga UI, Spartan UI, or CDK with your own styles.
