# Tasks

## 1. Shared application services and web contracts

- [x] 1.1 Extend `WebWorkoutStartRequest` and the existing start endpoint to support missing/null program IDs through `CreateWorkout`; preserve planned request hashing. Add API tests for free local-date creation, idempotent retry (including omitted vs null), owned active-plan start, and a competing web/Telegram draft without replacement.
- [x] 1.2 Add the mutually exclusive free catalog-ID and existing planned-item append request variants. Extend `AddExerciseToWorkoutCommand` with reusable optional constraints and validate under the existing draft lock. Reuse the current append resolver, batch, preferred unit, idempotency and clarification invalidation. Test a new/existing free exercise, one occurrence per set, bodyweight, invalid reps/load/unit, missing/both references, wrong owner, planned-mode rejection, completed-draft rejection, replay of the original planned hash and free append retries; keep internal append and Telegram log behavior covered.
- [x] 1.3 Add the web distinct catalog-exercise-count projection without regrouping stored occurrences. Update the bot adapter to derive free completion and undo summaries from catalog IDs and preserve planned behavior, with backward-compatible parsing. Add provider/consumer tests for multiple sets of one exercise, mixed-client logging and unchanged raw log/undo payloads. Preserve the strict internal v2 schema and verify both `pytest -m contract` suites and the snapshot check.
- [x] 1.4 Exercise the existing correction, review-token completion, discard, ownership and CSRF paths on free drafts in integration tests. Cover a stale edit, another client changing sets after review, empty completion, retrying completion, cross-client undo of exactly the latest web set, and correct workout/statistics persistence. Update the workout lifecycle section of `docs/architecture.md` with the extended request shapes, shared services, and no-migration decision.

## 2. Shared frontend catalog and workout entry controls

- [x] 2.1 Extend `api.ts` workout start/append types with free and planned variants, retaining payload compatibility for planned writes. Extract the current start mutation/button into a reusable entry action and use `workoutDraftKey` on Dashboard, Workouts and empty active-workout route. Test new free start, Resume for both draft modes, loading/query failure recovery, a concurrent start conflict, retry key preservation, and existing plan detail start/version error behavior.
- [x] 2.2 Extract shared catalog query/create mutation and name-entry UI from the existing Exercise library and Program editor, using the existing canonical create endpoint and shared cache key. Keep caller-specific submission/selection behavior; avoid nested forms. Extend existing web tests to verify catalog creation, normalized duplicates, error/retry, and program-editor selection without regressions.
- [x] 2.3 Implement a reusable single-exercise picker using the shared catalog, recent completed workouts query and existing UI styles. Test recent distinct-ID ordering/deduplication and alphabetical remaining items, name search, empty/error/loading states, selection of an existing exercise, creating and selecting a canonical catalog item inline, cancelling without changing selection, and operation without recent history. Verify keyboard/touch controls and focus return.

## 3. Extend the existing responsive workout logger

- [x] 3.1 Generalize `WorkoutLogger`/`workoutView.ts` exercise selection and grouping without changing planned-item IDs. Add the empty free state, free Add exercise entry points, local-only unsaved selections, and first-saved-set merge by catalog ID. Test empty/resumed free drafts, selecting and switching exercises, deduplication after save, consecutive ordinals across web and Telegram occurrences, preserving unfinished input and restoring committed work after reload, and undo/removal of a group's last set. Keep planned target and duplicate-slot tests passing.
- [x] 3.2 Use the existing exercise history endpoint with limit one for the currently selected free exercise and a dedicated latest-reference query; reuse the current SetForm and conversion/flatten helpers. Test first-set suggestions before saving, latest completed performance across plans and clients, multiple historical occurrences, no matching ordinal, bodyweight and kg/lb conversion, history error/manual entry and successful retry, and delayed history responses not replacing input or another exercise's suggestions.
- [x] 3.3 Generalize the existing save action and session-storage retry record to carry plan/free reference, group key and values. Persist each set through the same save mutation, automatically keep the next free set form available, and retain shared correction behavior. Test retry after lost response and reload (including the old planned retry record), duplicate prevention, stale or corrected sets, saving the exact historical suggestions, and interleaved writes by another client. Verify stopwatch and form state survive picker navigation and saves.
- [x] 3.4 Reuse the review, completion, discard and cache-invalidation flow. Filter free review to performed groups and use the web count projection; exclude unsaved selections and skipped-target UI. Update `WorkoutCard` to group free history by catalog ID while preserving all sets, notes, chronological occurrence order within groups and existing planned rendering. Test empty and non-empty review, return to unfinished input, conflict refresh and reconfirmation, one completed history entry, distinct exercises/sets, statistics refresh, and confirmed discard retaining the separately created catalog exercise.

## 4. Cross-service regression and acceptance

- [x] 4.1 Run the full API and Telegram pytest suites, provider/consumer contract tests and snapshot check, and `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` in the web service. Verify no database migration or breaking internal contract was introduced and update any fixtures/docs affected by the additive projection.
- [x] 4.2 Exercise the real responsive web flow against PostgreSQL on phone and desktop: start free with a web-only account, use the empty state, select a recent and a newly created exercise, save and correct multiple sets, run/reset the stopwatch, switch exercises, reload the page, review and complete, then verify grouped history and stats. Verify Dashboard/Workouts start-resume transitions, focus, errors and fixed-footer/keyboard visibility.
- [x] 4.3 Exercise the shared draft using a linked test account (existing bot events or the test harness): start on Telegram and resume from web, then start on web and log from both, undo a last individual web save from Telegram, refresh and check ordinals, finish from either client and confirm the free exercise/set counts. Also run the planned start-to-history flow unchanged, including duplicate plan items, retained plan version, and skipped targets.

## Backend verification

Docker Testcontainers ran the PostgreSQL integration suite successfully.
The full API suite passed 111 tests with 1 skipped (the opt-in live Gemini
smoke test). The full bot suite passed 57 tests. The API and bot
`python -m pytest -m contract -q` suites passed with 16 and 20 tests
respectively, and the API snapshot check passed. The generated internal v2
snapshot is byte-identical to the original Git snapshot. A PostgreSQL
cross-client integration run validated 16 actual provider workout responses
against both the original and current strict models. Five existing Starlette
deprecation warnings were reported.

## Web verification

The web typecheck, lint, test and build scripts passed. All 50 tests passed
across 4 files. The production build reported a chunk-size warning for the
main bundle (761.13 kB before gzip). Regression tests cover picker selection
while creation is pending and preserving a manually entered load when delayed
history suggests bodyweight.

## Web acceptance verification

Task 4.2 passed against isolated PostgreSQL in Docker using the local API
and Vite servers. Docker Hub returned 502 while fetching Mailpit, so the
web-only account was registered and verified through a local test SMTP server.
Chrome/Playwright covered desktop (1440x900), mobile touch (390x844), and
focused input and save visibility above the fixed footer at 390x480.
The reduced viewport simulated keyboard space without a physical or OS
keyboard. Dashboard and Workouts start/resume, the empty state, picker search
and recent entries, inline creation, injected catalog 503 and retry, Escape
focus return, multiple sets and correction, bodyweight, switching and cancel,
reload, stopwatch reset/pause, review/back/complete, grouped history and
dashboard statistics all passed.

## Cross-client acceptance verification

Task 4.3 passed against isolated PostgreSQL in Docker using the web API,
Chrome and the internal workout-event handler with a deterministic interpreter
and synthetic linked account. Both start and completion directions passed.
Free summaries showed 1 exercise / 2 sets and 2 exercises / 3 sets. Telegram
undo removed the exact latest web set. After reload, Chrome showed Set 2
and only Edit set 1, and saving again succeeded. The planned flow retained
version 1 after version 2 was created, recorded duplicate Bench slots
independently, and showed one skipped target in review and both slots in
history with View plan version 1. No live Telegram traffic was used.
