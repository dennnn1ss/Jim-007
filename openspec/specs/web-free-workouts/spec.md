# web-free-workouts Specification

## Purpose

Lets athletes start, record, and complete an unplanned workout from the browser using the same account, draft, and performed history as Telegram and planned workouts.

## Requirements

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

### Requirement: Select one exercise during a free workout
The athlete SHALL be able to select one exercise at a time from their personal catalog without leaving the logger. The selector SHALL provide name search, recently performed choices, and inline creation using the account's existing catalog rules.

#### Scenario: Find an existing exercise
- **WHEN** the athlete opens Add exercise and searches by name
- **THEN** matching owned catalog entries are selectable
- **AND** selecting an entry opens its set form without creating a performed set

#### Scenario: Show recently performed exercises
- **WHEN** the athlete opens the selector without a search term
- **THEN** recently performed distinct exercises appear first based on their completed workout history, followed by remaining catalog exercises in alphabetical order
- **AND** a missing or empty recent history does not prevent choosing from the catalog

#### Scenario: Create an exercise inline
- **WHEN** the athlete enters a valid exercise name and confirms creation
- **THEN** the normalized existing exercise is returned or a new owned catalog entry is created and selected
- **AND** the catalog is immediately available to other catalog consumers, without a duplicate exercise or performed set

#### Scenario: Leave the exercise selection
- **WHEN** the athlete closes the selector without selecting an exercise
- **THEN** the previously selected exercise and unfinished fields are still available

### Requirement: Focus on one free exercise and its performed sets
The free logger SHALL show one exercise at a time and allow the athlete to open an exercise list, choose an already logged exercise, or add another exercise in either phone or desktop layouts. There SHALL be no prescribed sets, reps, or rest and no automatic target-based exercise advance.

#### Scenario: Save consecutive sets without a target
- **WHEN** the athlete saves a set for the selected exercise
- **THEN** its saved set count increases and the form advances to the next set without a target limit

#### Scenario: Return to an exercise
- **WHEN** the athlete selects an exercise already logged in the current draft
- **THEN** all its saved sets are shown in append order with consecutive displayed set numbers
- **AND** the next set number and any unfinished inputs are restored without creating a duplicate exercise group

#### Scenario: Select an exercise but do not save a set
- **WHEN** the athlete selects an exercise and leaves or reloads the logger before saving its first set
- **THEN** no performed exercise or set is persisted solely by selection
- **AND** previously saved sets remain available on resume; an unsaved selection need not survive a reload

### Requirement: Suggest the previous performance for a free exercise
For the selected catalog exercise and current set number, the logger SHALL use the matching set from its latest completed workout, even if recorded on another plan or client. Suggestions SHALL follow the editable per-field behavior and preferred load unit of the planned-workout logger.

#### Scenario: Select an exercise for the first time in this draft
- **WHEN** the selected exercise has completed history but no saved sets in the active draft
- **THEN** the latest completed workout's first set is shown and suggested before any new set is saved

#### Scenario: Continue an exercise with multiple occurrences
- **WHEN** earlier sets from the latest completed workout span more than one recorded occurrence
- **THEN** the matching historical set is selected in occurrence and set order, not reset at each occurrence

#### Scenario: No matching historical set exists
- **WHEN** the exercise has no previous completed workout or its previous workout contains fewer sets than the current set number
- **THEN** the athlete can enter load or bodyweight and reps with no historical suggestion or plan target

#### Scenario: Replace or accept historical suggestions
- **WHEN** the athlete focuses an untouched suggested field, leaves it empty, or saves without edits
- **THEN** the field behavior, conversion, and recorded values follow the same rules as planned workouts

### Requirement: Persist and correct free sets using the shared draft
Each free set save SHALL record one actual performed set with positive reps and either a load in the account's preferred unit or bodyweight. Corrections SHALL preserve set identity and ordering. The same idempotent retry, stale-edit, and draft-only restrictions as planned logging SHALL apply.

#### Scenario: A set save is retried or its outcome is uncertain
- **WHEN** the browser cannot determine the result of a save
- **THEN** the original exercise, values, and idempotency key can be retried before another set is offered
- **AND** the same save is not recorded twice

#### Scenario: Resume or log from the other client
- **WHEN** an athlete records sets in Telegram or the browser in the same free draft
- **THEN** the next refreshed browser view includes the performed sets under the matching catalog exercise
- **AND** Telegram can continue the same draft without creating another one

#### Scenario: Undo a set recorded from the browser in Telegram
- **WHEN** the last entry in the shared draft is an individual set saved from the browser and the athlete undoes the last entry from Telegram
- **THEN** just that entry is removed using the existing undo behavior
- **AND** refreshing the browser removes it from the displayed sets and recalculates the next set number

#### Scenario: Correct a saved free set
- **WHEN** the athlete opens a saved set and changes its weight or reps before completion
- **THEN** the same set is updated without creating a new occurrence or changing its order

### Requirement: Keep the existing stopwatch available
The same fixed, manually operated stopwatch SHALL be available during a free workout, including exercise selection, logging and review, with the same pause, resume, reset, and reopen behavior as in planned workouts.

#### Scenario: Switch exercises during a running stopwatch
- **WHEN** the athlete selects an exercise, saves a set, or opens the review while the stopwatch is running
- **THEN** its elapsed time and running state are retained

### Requirement: Review and finish only recorded free exercises
The free review SHALL show actual exercise and set totals, grouped by distinct catalog exercise, with no skipped planned items. The athlete SHALL be able to return to the same entry, confirm with at least one saved set, or discard after explicit confirmation.

#### Scenario: Finish a free workout
- **WHEN** the athlete confirms a free workout with at least one saved set
- **THEN** the completed workout appears once in history, with no program reference, and its actual sets contribute to statistics
- **AND** the workout history groups its sets by catalog exercise without inflating the exercise count or losing recorded data

#### Scenario: Review an empty workout
- **WHEN** the athlete attempts to finish before saving a set
- **THEN** confirmation is unavailable and they can return to logging or discard the draft

#### Scenario: The draft changes before confirmation
- **WHEN** a set changes on another client after review opens
- **THEN** the browser refreshes the review and requires confirmation again

#### Scenario: Return from the review
- **WHEN** the athlete returns from the review without confirming
- **THEN** the selected exercise and unfinished inputs are available as before

#### Scenario: Discard a free workout
- **WHEN** the athlete confirms discard
- **THEN** the shared draft is removed and contributes no workout to history or statistics
- **AND** a catalog exercise explicitly created during selection remains in the personal catalog

#### Scenario: Finish through Telegram after saving sets on the web
- **WHEN** an athlete completes a shared free workout from Telegram after recording several sets of the same exercise
- **THEN** the completion summary counts that exercise once and counts each performed set

### Requirement: Scope free logging to the signed-in account and workout mode
All catalog, draft, set, and history accesses SHALL be scoped to the signed-in account. Browser writes SHALL retain session, origin and CSRF validation. A free append SHALL identify exactly one owned catalog exercise and SHALL NOT add an unplanned exercise to a planned workout from the browser.

#### Scenario: An invalid reference is submitted
- **WHEN** a browser request references an exercise, workout, or set belonging to another account, or provides both a catalog exercise and a plan item for a free append
- **THEN** the request is rejected without changing workout data

#### Scenario: Attempt to append a free exercise to a planned draft
- **WHEN** a browser request tries to append a free catalog exercise to a planned draft
- **THEN** the request is rejected and existing plan and progress remain unchanged
- **AND** existing planned logging and Telegram commands retain their existing behavior
