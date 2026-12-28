## MODIFIED Requirements

### Requirement: Start or resume a workout from the browser
The Dashboard and Workouts page SHALL offer Start workout when there is no active workout and Resume workout when there is one. Starting freely SHALL create a draft for the selected date, without a program reference or prescribed exercises. The date SHALL default to today in the account's time zone and allow earlier calendar dates. The existing active-workout route SHALL support both draft types.

#### Scenario: Start a free workout
- **WHEN** an athlete without an active draft chooses Start workout with the default date
- **THEN** the browser opens an empty free workout dated today in the account's time zone with an Add exercise action and no program targets
- **AND** the draft is available to the athlete's linked Telegram account

#### Scenario: Start a free workout for an earlier day
- **WHEN** the athlete selects an earlier calendar date and starts a free workout
- **THEN** the draft retains that date when resumed and completed
- **AND** history and statistics use the selected date for the completed workout

#### Scenario: Try to start with an invalid date
- **WHEN** a request supplies a malformed or future date, or combines a date with a program reference
- **THEN** the request is rejected without creating a draft

#### Scenario: Retry a dated start
- **WHEN** the browser retries a dated start whose result was uncertain
- **THEN** the original date and idempotency key can be reused without creating a second draft

#### Scenario: An active draft already exists
- **WHEN** an athlete has an active draft started from either client, with or without a plan
- **THEN** the browser offers Resume workout and opens that draft without replacing it or changing its plan or date

#### Scenario: Another client starts a workout concurrently
- **WHEN** a different client creates a draft between the availability check and the start request
- **THEN** the browser offers to resume the existing draft and no second draft is created

#### Scenario: Open the active-workout route directly
- **WHEN** the athlete opens the active-workout route with no draft
- **THEN** the browser offers to select a date and start freely or navigate to their programs
