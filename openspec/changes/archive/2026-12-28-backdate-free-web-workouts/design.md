## Context

The three free entry points share a start action. `CreateWorkout` already accepts `performed_on`, defaults it using the account time zone, and validates future dates. The logger, history, and statistics already consume the persisted date.

## Goals

- Share one date control across free entry points and use the same calendar and time zone as the backend.
- Preserve replay for existing start payloads and for new requests with explicit dates.

## Decisions

- Include the account time zone in the existing authenticated session response so the date picker can compute today without a separate network request. Use a native date field and submit the selected date as a calendar string.
- Add optional `performed_on` to the browser start request and pass it to `CreateWorkout` for free starts. Keep the existing hash when the date is omitted or null, and include it in the hash for explicit dates.
- Keep the requested date alongside the idempotency key in session storage. An uncertain request can reuse the saved date after reload. Selecting another date constitutes a new request and uses a fresh key.

## Risks / Trade-offs

- Near midnight the account and browser may be on different dates. Derive today and the input limit using the account time zone. The server independently checks the date when creating the workout.
- New browser builds require the updated session and start API. Deploy the API first when deploying services separately. Existing stored workouts require no migration.
