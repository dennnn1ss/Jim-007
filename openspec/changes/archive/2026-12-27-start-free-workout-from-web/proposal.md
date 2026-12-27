# Proposal

## Why

Athletes cannot currently start and log a workout from the browser unless they have a training plan. They need to log an improvised session just as easily as a planned one, including resuming a free workout started in Telegram.

## What Changes

- Start a free workout from the Dashboard or Workouts page, or resume the account's existing active workout regardless of how it was started. Keep the existing start action on program details.
- Begin with an empty logger and add one exercise at a time from the personal catalog. Offer search, recently performed exercises, and inline catalog creation, without a separate setup page.
- Keep the existing one-exercise logger, previous-performance suggestions, single-set saves, corrections, and stopwatch. Free exercises have no prescribed set count, reps, or rest; another set remains available after each save.
- Switch between exercises, grouping free sets by catalog exercise identity. Persist performed sets immediately and use the existing review, completion, discard, history, and statistics flows.
- Preserve the shared web/Telegram draft and undo semantics. Extend existing application services and reusable frontend components instead of building a second workout system.

## Capabilities

### New Capabilities

- `web-free-workouts`: live logging and resumption of workouts without a training plan, including exercise selection and shared workout lifecycle behavior.

### Modified Capabilities

None. Existing planned-workout behavior remains unchanged.

## Impact

- Extend the existing session-authenticated web workout start and append contracts; reuse catalog and completed-history APIs for exercise selection and suggestions.
- Reuse shared application commands, repositories, account ownership, transaction and idempotency rules for both clients. Keep Telegram commands and raw occurrence contracts compatible; ensure free-workout summary totals do not count each individually saved set as an exercise.
- Extend the existing React logger, grouping and entry points; share catalog creation/query logic with the existing exercise library and program editor where appropriate.
- No schema migration, new tables, separate draft entity, or new dependency is expected.
- Out of scope: custom workout titles, bulk exercise selection, workouts backdated from the browser, saving a free session as a program, adding free exercises to planned sessions from the browser, editing completed workouts, and new Telegram interaction flows.
