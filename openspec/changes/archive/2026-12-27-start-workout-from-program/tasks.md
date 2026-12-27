# Tasks

## 1. Drafts and plan context

- [x] 1.1 Add session-authenticated start and active-draft endpoints with plan-version validation and the web plan projection. Test the local-date default, an outdated version, a draft already opened by Telegram, and account ownership and CSRF checks.
- [x] 1.2 Return the previous performance for each planned exercise from completed workouts. Test cross-plan lookup, missing or shorter history, bodyweight, and load units.

## 2. Set persistence and shared lifecycle

- [x] 2.1 Add the nullable plan-item reference and idempotent single-set append. Test migration with existing workouts, retries, duplicate exercise slots, name-only items, cross-account references, and Telegram undo after a browser save.
- [x] 2.2 Add draft-only correction of a saved set. Test stable IDs and set order, normalized load updates, a stale edit from another client, and a completed workout rejecting a correction.
- [x] 2.3 Expose completion and confirmed draft discard through the shared lifecycle commands. Test empty and partial drafts, completion retries, the original plan version in history, and statistics based on performed sets.

## 3. Responsive workout screen

- [x] 3.1 Add start and resume entry points, the one-exercise view, and the one-action plan list with saved set counts. Test switching and returning to an exercise, reload after saving, and adding a set after reaching the target.
- [x] 3.2 Implement per-field suggestions, single-set save and retry, and editing a saved row. Test the example of changing 80 kg to 82.5 kg while keeping 7 reps, restoring a suggestion after leaving a field empty, and saving untouched suggestions and explicit bodyweight.
- [x] 3.3 Add the fixed stopwatch with manual start, pause, resume, and reset. Test elapsed time across a simulated screen suspension, exercise changes, saves, and reopening the same draft.
- [x] 3.4 Add the completion review and history link. Test returning to the same exercise, finishing with a skipped item, changing the display after a server conflict, and discarding from explicit confirmation.

## 4. Integration checks

- [x] 4.1 Run API and bot suites, contract tests, web tests, lint, and build. Exercise the responsive plan-to-history flow at phone and desktop widths against PostgreSQL using a web-only account. Start the stopwatch, save and correct a set, switch exercises, reopen the draft, skip one planned item, then confirm and verify the completed workout and statistics.

## 5. Follow-up from desktop and phone QA

- [x] 5.1 Keep the workout draft partial-index predicate literal. Verify draft creation with PostgreSQL forced to use a generic prepared plan.
- [x] 5.2 Use the account's preferred unit throughout the logger and preserve the original stored weight in reps-only corrections. Test consecutive kg, lb, and bodyweight references and cross-unit corrections.
- [x] 5.3 Reconcile the original append after a lost response and validate the reviewed sets under the workout lock. Test duplicate prevention and a second client changing the draft before confirmation.
- [x] 5.4 Preserve unfinished inputs during navigation within the logger, keep mobile actions above the fixed stopwatch, focus corrections and show field errors, and number history sets consecutively across occurrences. Verify at desktop width and with touch emulation.
