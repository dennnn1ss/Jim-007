# Design

## Context

`CreateWorkoutCommand.program_workout_id` is already optional. `AddExerciseToWorkout` already handles `ExistingExerciseReference` and `NewExerciseReference` as well as `PlannedExerciseReference`. Telegram's `ProcessWorkoutEvent` uses the shared workout lifecycle and `LogWorkoutMessage`; the latter and the individual append service share `_append_exercise`. The web router currently exposes only plan-version starts and plan-item appends.

A performed `WorkoutExercise` requires at least one set. Each web save currently creates a separate occurrence and log batch, which allows the shared undo operation to undo one web save. The web logger already groups performed occurrences by plan item or `exercise:<catalog-id>`, but opens the set form and submits new sets only for planned items. The draft's `previous_sets` projection is keyed by plan item. The existing catalog and exercise-history endpoints already support owned exercises with no logged history.

## Goals / Non-Goals

- Extend the existing shared lifecycle and persistence; web authentication and interaction remain adapter concerns, and Telegram's current event and LLM paths remain available.
- Keep one logger, one set form, one stopwatch, one retry mechanism, and one review flow. Use explicit mode/selection data rather than copying the logger.
- Do not add a synthetic plan, persist empty workout occurrences, replace the occurrence/batch structure, add a second draft aggregate, or introduce a client-specific business-logic implementation. No new Telegram commands or plan-mode refactor beyond what is necessary to share the free path.

## Decisions

### Extend the existing web routes and use the shared application commands

| Route | Request / response change | Existing application path |
| --- | --- | --- |
| `POST /api/me/workouts` | Accept `{}` or `{ "program_workout_id": null }` for a free start; keep `{ "program_workout_id": "<uuid>" }` for planned starts. | `CreateWorkout` and its local-date default |
| `GET /api/me/workouts/draft` | Existing projection already supports a null program and performed occurrences. Do not fetch the whole free catalog's history here. | `GetWorkoutDraft` |
| `POST /api/me/workouts/{id}/sets` | Accept exactly one of `program_workout_item_id` (existing shape) or `exercise_id` (free shape) together with existing set values. | `AddExerciseToWorkout` and `_append_exercise` |
| `PATCH /api/me/workouts/{id}/sets/{set_id}`, complete and discard | No mutation-contract change. | `CorrectWorkoutSet`, `CompleteWorkout`, `CancelWorkout` |

Use the existing session, origin/CSRF dependencies, scoped idempotency keys, `request_hash` and response conventions. Model append bodies as two mutually exclusive validated variants sharing `WebSetValues`; keep the original planned variant's serialized fields and operation name so a pre-upgrade idempotency key and request hash still replay. Canonicalize omitted and explicit-null free starts equivalently. Reject ambiguous or missing exercise references at request validation.

Map a free append to `ExistingExerciseReference` rather than resolving arbitrary strings in the router. Extend `AddExerciseToWorkoutCommand` with narrowly scoped, optional application constraints (require a free workout; require the preferred load unit). The web adapter enables the appropriate constraints; check them in the existing application transaction after locking the owned draft, not through an unprotected router read. Planned references keep their existing preferred-unit and pinned-plan validation. Defaults preserve the internal API's and Telegram's existing behavior, including legacy load and exercise-resolution paths. Do not introduce a new WebFreeWorkout service or impose the browser-only restriction against extra planned-session exercises on Telegram.

Each free append creates exactly one occurrence with a null plan-item reference and its own log batch; keep its actual IDs, position and notes. Catalog ownership is validated by the existing resolver. The shared write continues cancelling stale pending clarifications as it does today. The existing partial unique index, conflict mapping, row locks, completion review token and idempotency registry remain authoritative. No new persistence is needed.

### Reuse existing history, exercise, and catalog read paths

For planned exercise suggestions, leave `GetWorkoutDraft.previous_sets` and its batch lookup untouched. For a selected free exercise, call the already-owned `historyApi.exerciseHistory(exerciseId, 1)` / `ListExerciseHistory` path. Its results are ordered by completed workout recency, independent of source or plan, and include all performed occurrences in that session. Flatten the latest session's occurrences and sets in persisted order, then index by the current displayed ordinal. Use the same flatten/number helper as existing history rendering where possible; do not extend the query to find a historically older matching ordinal.

Use a distinct React Query key under the `exercise-history` prefix for the single-page latest reference (separate from the infinite history screen's cache). Fetch only for the selected free catalog ID, including before its first set, and refresh via normal history invalidation and focus behavior. Guard against stale responses for another selection. Loading or failing history must not block logging: show a loading/error state and allow manual entry and a retry without overwriting typed values. Continue using `WorkoutSetForm` and `weightInUnit` for per-field suggestions, bodyweight, unit conversion, parsing, and preservation of the original load on reps-only corrections.

Reuse `GET /api/me/exercises` and `POST /api/me/exercises`, `ListExerciseCatalog`, `CreateExercise`, and normalized create-or-get behavior. The browser does not need an LLM or Telegram-specific resolution. Extract a reusable catalog query and create mutation/cache-update hook from the existing Exercise library and Program editor; share the exercise-name input/creation fields where useful, with caller-owned submit/selection callbacks (no nested form in the program editor). Preserve each existing screen's behavior and styling. A newly created catalog item remains a real catalog item even if the free workout is discarded.

For the selector's initial ordering, derive up to five recent distinct catalog IDs from the latest three completed workouts using the existing `historyApi.workouts(3)` Dashboard query/cache. Iterate sessions newest first and occurrences in reverse append order, deduplicate by catalog ID and exclude entries missing from the current catalog. Display these first and the remaining catalog alphabetically; search filters the catalog by name. This bounded reuse avoids introducing a new recency endpoint/repository query. If the recent-history request fails, the catalog remains usable; a catalog failure has its own retry. Select exactly one exercise per action and close the selector on success; inline creation selects the canonical returned entry.

### Reuse the workout entry and logger UI

Extract the existing start mutation and button into an independent reusable component/hook (avoid a cyclic import between `History.tsx` and `WorkoutLogger.tsx`). Extend its start argument to distinguish a free start from a pinned program start, preserving the original planned request. Use `workoutDraftKey` for awareness of drafts on Dashboard, Workouts and the active route. When a draft is known, link to `/workouts/active`; when no draft is known, offer Start workout; show a loading/retry state while availability is unknown instead of guessing. Handle a concurrent `active_workout_exists` response by refreshing the draft and offering resume. Keep program detail's existing version-specific action and stale-version handling. Reuse existing mutation attempt keys; never abandon an uncertain start and silently create a second draft.

Keep `ActiveWorkoutPage` and `WorkoutLogger` for both modes. The persisted program reference, not the page from which the user navigated, determines mode. Render `Free workout` as the title when no program exists, and the empty Add exercise state when nothing is selected. Keep the existing plan list and target display/next-item behavior for a planned draft; no free selector is offered in that mode. With no draft, the existing active route offers the free start action and the existing programs/history links.

Represent a selectable group with a stable display key, its optional plan item and catalog exercise identity. Extend `groupWorkoutExercises` or compose its output with UI-only free selections; use the existing `exercise:<uuid>` key for free groups, including the first unsaved set, so that a newly saved occurrence merges into its existing selection. Do not change raw occurrence or set IDs. Keep recently selected but unsaved free exercises and their inputs only in logger state, scoped to the current draft. On reload, rebuild groups from the server's performed sets. Merge on refetch by identity; derive saved counts and next ordinals from server data, not local increments. A group whose sole saved set has been undone no longer contributes any recorded exercise to the review; retain the local selection when available or return to an available group/empty state.

Use the existing one-exercise form and saved-sets panel; in free mode show the next form immediately after each save and never show target counters, target-based advance, or the planned extra-set gate. The exercise list shows saved counts and an Add exercise control; the same selector is accessible from the empty state and the logger's main exercise controls. Preserve the existing form-entry/edit state keyed by group/set, so switching, closing a selector, or returning from review does not discard unfinished input. Use existing responsive cards, focus management, touch-sized controls and fixed-footer spacing. The existing `WorkoutStopwatch` stays mounted across exercise selection and review, with its current draft-keyed storage.

### Generalize append retries and preserve cross-client consistency

Extend the frontend save action to carry a discriminated reference (plan item or catalog exercise), stable group key, values, and ordinal. Keep the existing pending-save record/session storage and error/retry path, including preserving the payload and key across reload and blocking subsequent mutations until an uncertain append is resolved. Read the prior stored planned `itemId` shape as a planned append so an upgrade does not abandon an outstanding save. On mutation success or conflict use the existing invalidation/refetch behavior, clear only the relevant entry, and derive next ordinal from the authoritative refreshed draft. On unknown outcome, retry the same reference, not the newly selected exercise. Preserve correction optimistic comparisons and the server review-token guard.

Review only performed free groups and count actual sets; UI-only selections are not skipped plan items and do not enter the token or history. Keep completion/discard UI and invalidation/stopwatch cleanup as-is. Update `WorkoutCard` to flatten a free exercise's occurrences into one display group in first-performed order, with consecutive displayed set numbers and actual occurrence/set notes kept; do not change existing planned-item or unmatched planned-occurrence handling.

Multiple individually appended sets of a free exercise can inflate Telegram's `total_exercises` count. Compute `distinct_exercise_count` in the web-only response from catalog exercise IDs. The bot derives free completion/undo totals from the IDs in existing occurrences and retains the occurrence count when IDs are missing. Planned counts remain unchanged. Preserve the exact internal v2 response schema and payload so strict clients can exchange responses across versions. Do not group or discard raw occurrences in the API, change `added_exercises`/`removed_exercises`, or redesign Telegram status/history messages. Record positions, set UUIDs, notes and batches remain available to both clients.

## Risks / Trade-offs

- Selection alone is not persisted; refreshing before the first save can lose that selection and unfinished entry. This intentionally avoids a new draft-membership entity. Previously saved work and explicitly created catalog entries are durable.
- The bounded recent-exercise list is a convenience based on the last three sessions, not an exhaustive most-recent-per-exercise query. All owned catalog entries remain searchable.
- A free history fetch can arrive later than the form. Keep it keyed by the exercise, preserve manual inputs, and allow entry without history on failure.
- Parallel clients may add/undo sets or close the draft at any point. Existing locks, unique-draft enforcement, idempotency, review tokens, stale-edit checks, and refetches protect actual persisted data; test cross-client state transitions.
- Existing bot responses represent log occurrences. The bot derives distinct free counts from catalog IDs, and the web receives a derived count. The internal v2 response stays compatible with strict clients.
- Existing web and bot sessions may have pending commands while deploying. Preserve old planned request hashes, old browser retry records, and internal request shapes; regression-test mixed versions before release.

## Migration Plan

No Alembic migration or data backfill. Deploy the additive API and the updated clients together (API first if rolling out separately). Verify the existing database and plan-to-history flow, then verify web-only and cross-client free sessions against PostgreSQL. Roll back the frontend/bot if necessary; previously stored free workouts remain valid and readable in the previous clients. Keep the additive API enabled until all new-client pending free save attempts have resolved before rolling it back; older web clients cannot append further free sets but can still review existing free drafts.
