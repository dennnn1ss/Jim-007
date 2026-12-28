## Why

Athletes who log a free workout after the day it happened need to record it under its actual date so their history and statistics reflect when they trained.

## What Changes

- Add a workout date field to the shared free start action. It defaults to today in the account's time zone and accepts past dates.
- Preserve the selected date through draft resumption, completion, history, and statistics.
- Update the README feature list and roadmap.

## Capabilities

### New Capabilities

### Modified Capabilities

- `web-free-workouts` allows choosing the performed date when starting a free draft.

## Impact

The web start action, session response, and workout start request gain date support. The existing workout date and validation in the application and database cover persistence and reporting. The Telegram contract and planned start behavior remain compatible.
