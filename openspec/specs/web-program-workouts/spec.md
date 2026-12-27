# web-program-workouts Specification

## Purpose

Lets athletes follow a training plan and record each set from a phone or a desktop browser. The workout draft can also be used from a linked Telegram account.

## Requirements

### Requirement: Start from an active plan version
An authenticated athlete SHALL be able to start a draft from an owned active plan version. The draft SHALL retain the version selected at start.

#### Scenario: Start a planned workout from the browser
- **WHEN** an athlete starts a workout from the active version of their plan
- **THEN** a draft is opened for their current local date, including the reference to that plan version
- **AND** prescribed sets, reps, and rest are displayed as guidance and the performed log starts empty

#### Scenario: A displayed version is superseded or archived
- **WHEN** a start request names a version that has since been superseded or archived
- **THEN** the request is rejected and the displayed plan can be refreshed
- **AND** a draft started before the change continues to show its original prescription

### Requirement: Resume one shared draft
The browser SHALL allow athletes to resume the active workout after reload or from workout history. An account SHALL have at most one draft across its web and Telegram clients.

#### Scenario: Telegram has already opened a workout
- **WHEN** an athlete attempts to start a planned workout while a draft already exists
- **THEN** the browser offers to resume the existing draft without replacing it or changing its plan

### Requirement: Focus on one exercise
The logger SHALL show one planned exercise at a time in phone and desktop layouts. The athlete SHALL be able to open the plan list in one action, see saved set counts for each item, and select any item. Each planned item SHALL retain its own progress, including when a plan lists the same exercise twice.

#### Scenario: Change exercise during a workout
- **WHEN** an athlete opens the plan list and selects another exercise
- **THEN** the selected exercise, its target, and its saved sets become visible
- **AND** returning to the earlier exercise shows its saved sets and next set number

#### Scenario: Reach the planned set count
- **WHEN** an athlete saves the last planned set for an exercise
- **THEN** they can choose the next exercise or add another set from the current exercise

### Requirement: Show the previous performance as editable suggestions
For the current set number, the logger SHALL show the matching set from the latest completed workout for that exercise, including sessions on a different plan. It SHALL show the previous load and reps above the form and suggest those values inside the corresponding fields.

#### Scenario: Replace one suggested value
- **WHEN** an athlete focuses a field with an untouched suggestion
- **THEN** that field clears for entry and the other field retains its value
- **AND** the previous performance stays visible above the form

#### Scenario: Leave an empty field or return to an edited value
- **WHEN** an athlete leaves a field without entering a replacement
- **THEN** its suggestion reappears
- **AND** a value the athlete entered is retained when the field is focused again

#### Scenario: Record the same set as last time
- **WHEN** an athlete saves with the suggestions untouched
- **THEN** the suggested load and reps are recorded as their actual set

#### Scenario: There is no matching previous set
- **WHEN** the exercise has no completed performance or the last performance has fewer sets than the current set number
- **THEN** the athlete sees the plan target and enters the performed values with the load field initially empty

### Requirement: Save and correct one set at a time
Each save SHALL persist one set with positive reps and either a load in the account's preferred unit or bodyweight. A successful save SHALL advance the current exercise's set number. The athlete SHALL be able to open a saved set and correct its load and reps while the workout remains a draft.

#### Scenario: History uses another unit
- **WHEN** a historical set has a load in a different unit from the athlete's account preference
- **THEN** the browser shows the converted reference and weight suggestion in the preferred unit
- **AND** accepting the suggestion stores the converted value in that unit

#### Scenario: Change only the reps on a saved set
- **WHEN** an athlete changes the reps on a saved set while retaining its displayed weight
- **THEN** the edit keeps the exact recorded weight and unit

#### Scenario: A planned exercise has no catalog reference
- **WHEN** an athlete saves a set for a legacy plan item that has only a name
- **THEN** the corresponding exercise is resolved or created in their personal catalog as part of saving the set

#### Scenario: A save is retried
- **WHEN** the same save is retried with the same idempotency key
- **THEN** only one set is recorded

#### Scenario: A save's outcome is uncertain
- **WHEN** the browser cannot determine whether a set was saved
- **THEN** the athlete can retry the original save with the same data and key
- **AND** the browser resolves that attempt before offering another set

#### Scenario: Correct a saved set
- **WHEN** an athlete opens a saved set and updates its reps or load
- **THEN** the same saved set shows the corrected values and keeps its position

### Requirement: Keep a manual stopwatch within reach
A fixed stopwatch SHALL be available during the workout. It SHALL begin paused at zero and start on the athlete's first tap. The athlete SHALL be able to pause, resume, and reset it. Saving a set and changing exercises SHALL leave the stopwatch running or paused as chosen.

#### Scenario: Reset the stopwatch
- **WHEN** the athlete resets the stopwatch
- **THEN** elapsed time returns to zero and the stopwatch retains its running or paused state

#### Scenario: Return after locking the phone
- **WHEN** an athlete returns to the workout after locking their phone while the stopwatch was running
- **THEN** the elapsed display includes the time spent with the screen locked

### Requirement: Review and confirm completion
The finish action SHALL open a short review showing recorded exercise and set totals, saved set counts per exercise, and skipped planned items. The athlete SHALL be able to return to the same exercise or confirm completion with at least one saved set.

#### Scenario: Finish with skipped exercises or fewer sets than planned
- **WHEN** the athlete confirms a workout containing at least one set and any skipped or partial exercises
- **THEN** the workout appears once in history with its performed values and original plan version
- **AND** statistics include the recorded work

#### Scenario: Review an empty draft
- **WHEN** the athlete opens the review before saving any sets
- **THEN** the review asks them to log a set before confirming and lets them return to the draft

#### Scenario: The saved sets change after review opens
- **WHEN** a client changes the draft between opening its review and confirming it
- **THEN** the browser shows an updated review and requests confirmation again

#### Scenario: Return to an unfinished entry
- **WHEN** the athlete opens and leaves the completion review or switches away from an unfinished entry and returns to it
- **THEN** the values entered in that form are still available for saving or correction

### Requirement: Discard a draft after confirmation
The athlete SHALL be able to discard their draft after explicit confirmation.

#### Scenario: Discard a draft
- **WHEN** an athlete confirms that they want to discard their draft
- **THEN** the draft is removed and contributes no workout to history or statistics

### Requirement: Scope browser actions to the signed-in account
Workout data and plan references SHALL be scoped to the signed-in account. Every browser write SHALL require the established session and CSRF validation.

#### Scenario: Attempt to use another account's data
- **WHEN** a request references a plan, plan item, draft, or set owned by another account
- **THEN** the request is rejected and no data is changed
