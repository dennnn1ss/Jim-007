# Design

## Context

PostgreSQL enforces one workout draft per account and each workout can already reference an immutable `ProgramWorkout` version. The workout lifecycle supports idempotent writes and locks the draft during mutations. A `WorkoutExercise` is an occurrence with a position, a `log_batch_id`, and one or more `PerformedSet` rows. Telegram uses the last occurrence position to identify the batch to undo. `latest_completed_for_exercises` already retrieves the most recent completed performance across plans.

## Goals / Non-Goals

- Save individual sets while the athlete trains and restore committed data on reload.
- Share draft state and lifecycle rules with Telegram.
- Follow-up scope includes creating unplanned workouts from the browser and editing completed workouts.

## Decisions

### Keep the plan and draft on the server

Start through `POST /api/me/workouts` with the displayed program version ID. Reuse the workout creation command and its local-date default. Handle replays before validating the version and serialize the active-version check with program revision and archival. When there is already a draft, link to it from the conflict state. Both the plan detail and workout history provide an entry point to `GET /api/me/workouts/draft`.

Use the existing session, origin, and CSRF dependencies for browser mutations. Keep the plan series ID and version in a web projection so history can link to the original prescription. The internal API continues to render the existing Telegram DTOs.

### Preserve set identity and shared undo semantics

Each browser save writes one set as its own occurrence and log batch. This uses the existing append order and lets Telegram undo the last web save with the same operation it uses to undo a message. Appending every set to a single occurrence would require separate ordering and provenance for each logging action.

Add a nullable `program_workout_item_id` to `workout_exercise`. The append command checks under the draft lock that the item belongs to the workout's pinned plan version. Resolve the catalog exercise from the item ID or use the existing normalized create-or-get path for a legacy item. The plan item association lets two slots that use the same exercise track progress independently. The tab records an append's payload and user-scoped idempotency key before asking the server to save. If the response is lost, the athlete can retry that exact append before starting a new one.

Retain occurrence and set UUIDs in the web view. Group tagged sets by plan item for the logger and workout history, numbering the displayed sets in append order. For an untagged Telegram occurrence, associate it with the plan only when the exercise matches a single item by catalog ID or normalized legacy name. Keep unmatched or ambiguous occurrences visible among the recorded work, including in the completion totals. If the existing draft has no plan, show its recorded exercises and allow it to be reviewed and completed.

Patch a saved set by UUID in its owned draft, preserving its position and batch. Update load, unit, and normalized weight together under the same lock. Compare the values observed when editing with the current values before writing. If a separate client has changed or removed that set or closed the draft, refresh the draft and show the conflict. Keep the athlete's input available after a recoverable save error.

### Show history as suggestions in the logger

Load the latest completed performance for the plan's exercises in a batch. Flatten the sets of each exercise in occurrence and set order, then look up the ordinal displayed for the selected item. Convert loads in the browser to the account preference using the exact unit ratio and one rounding step at the three-decimal input precision. Use the same unit label for the reference, entry, and saved rows. When a correction retains the displayed load, send the original stored value and unit with the revised reps. Both the write and the expected value check use the original stored values in that case.

Keep raw values apart from suggestions, scoped to the planned item or the saved set ID. Derive untouched suggestions from the current set ordinal. Focusing an untouched field gives an empty input, blur restores an unused suggestion, and a deliberate bodyweight selection can override a load suggestion. Keeping the input state in the workout screen lets athletes return to edits after checking the review or another exercise.

Select the first plan item when opening a fresh draft. Keep the selected item when closing the exercise list or leaving the completion review. Offer the next item and an extra set after reaching the target. Announce the set save in the UI and move focus in a way that leaves the next field ready to use with a touch or keyboard.

Place the saved sets beside the current set form at desktop widths. Stack both panels on phones and keep the plan list available in one action in either layout.

### Keep the stopwatch in the browser

Use a fixed footer within the workout screen. Store accumulated elapsed time and the running start timestamp per account and draft in local browser storage. Calculate the display from the current timestamp so suspended rendering during screen lock or tab inactivity does not stop elapsed time. Saving a set, switching items, and opening the review leave this state intact. Pause freezes the elapsed duration. Reset sets it to zero and preserves the running state. Clear the stored stopwatch when its draft is completed or discarded. A browser without storage can still run the stopwatch for the current page session.

### Review the saved data before committing

Build the review from a snapshot of the current draft. Count actual sets for each plan item, mark items with zero mapped sets as skipped, and include other recorded exercises in the totals. Include the server's review token in the confirm request. The completion command compares the token with the ordered set IDs, reps, loads, and units under the workout lock and checks that at least one set was saved. A mismatch refreshes the browser's review before it can be confirmed again. Refresh history and statistics after completion. Keep draft discard a separate action with its own confirmation.

## Risks / Trade-offs

- Concurrent saves can change the next set number displayed. Derive progress from the server response after a write and allow the athlete to refresh the active draft.
- One occurrence per browser save increases the number of occurrences stored. Plan-item grouping gives the browser a single exercise view while preserving the append order used by Telegram.
- A fixed footer uses part of a phone's viewport. Reserve space for its height and device safe area and check the layout with the software keyboard open.

## Migration Plan

Apply a new Alembic revision after `0008_program_workout_series` for the nullable plan-item reference. Existing occurrences retain their original ordering and a null reference. Verify upgrade with existing workouts and the downgrade on a test database. A downgrade removes the association while retaining the workout, set values, and log batches.
