# Proposal

## Why

Athletes can prepare a training plan in the web app. The workout screen lets them follow that plan on a phone or desktop, see what they lifted last time, and record each set as they finish it.

## What Changes

- Start from an active plan version and focus on one exercise at a time. Open the full plan with one tap to check progress or change exercises.
- Show load in the account's preferred unit and reps from the matching set in the latest completed workout for that exercise. Put those values in the form as suggestions that clear individually when the athlete focuses a field.
- Save each set immediately in the shared draft. Let the athlete resume a draft, correct a saved set, and add sets beyond the target.
- Keep a stopwatch visible in a fixed position, with manual start, pause, resume, and reset controls.
- Show a short review before finishing. A workout with at least one saved set can be completed even when some planned exercises were skipped. The result appears in history and statistics with a link to the plan version used.

## Capabilities

### New Capabilities

- `web-program-workouts` covers following and logging a planned workout live in the browser.

### Modified Capabilities

## Impact

FastAPI adds session-authenticated workout endpoints and a web-specific draft view. PostgreSQL records the plan item associated with a browser-saved set. React adds the responsive logger, stopwatch, completion review, and history link.
