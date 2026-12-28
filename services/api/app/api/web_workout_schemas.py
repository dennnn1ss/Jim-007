"""Browser-specific workout contracts and projections."""

import re
from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from app.api.schemas import (
    ApiModel,
    PerformedSetResponse,
    ProgramWorkoutResponse,
    WorkoutExerciseResponse,
    WorkoutResponse,
    performed_set_response,
    workout_response,
)
from app.application.commands import WorkoutSetValues
from app.application.services import workout_review_token
from app.application.workout_drafts import WorkoutDraft
from app.domain.models import Load, LoadUnit, ProgramWorkoutItem, Workout, WorkoutExercise


class WebWorkoutStartRequest(ApiModel):
    program_workout_id: UUID | None = None
    performed_on: date | None = None

    @field_validator("performed_on", mode="before")
    @classmethod
    def require_calendar_date(cls, value: object) -> object:
        if value is None or type(value) is date:
            return value
        if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            return value
        raise ValueError("Workout date must use YYYY-MM-DD")

    @model_validator(mode="after")
    def date_requires_free_start(self) -> "WebWorkoutStartRequest":
        if self.performed_on is not None and self.program_workout_id is not None:
            raise ValueError("A workout date can only be chosen for a free workout")
        return self


class WebWorkoutCompleteRequest(ApiModel):
    review_token: str = Field(pattern=r"^[0-9a-f]{64}$")


class WebSetValues(ApiModel):
    repetitions: int = Field(gt=0, le=32767)
    load_value: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=3)
    load_unit: LoadUnit | None = None

    @model_validator(mode="after")
    def load_requires_value_and_unit(self) -> "WebSetValues":
        if (self.load_value is None) != (self.load_unit is None):
            raise ValueError("A load requires both a value and a unit")
        return self

    def to_command(self) -> WorkoutSetValues:
        load = (
            Load(value=self.load_value, unit=self.load_unit)
            if self.load_value is not None and self.load_unit is not None else None
        )
        return WorkoutSetValues(repetitions=self.repetitions, load=load)


class WebPlannedSetAppendRequest(WebSetValues):
    program_workout_item_id: UUID


class WebFreeSetAppendRequest(WebSetValues):
    exercise_id: UUID


WebSetAppendRequest = WebPlannedSetAppendRequest | WebFreeSetAppendRequest


class WebSetCorrectionRequest(WebSetValues):
    expected: WebSetValues


class WebWorkoutProgramResponse(ProgramWorkoutResponse):
    series_id: UUID
    version: int


class WebWorkoutExerciseResponse(WorkoutExerciseResponse):
    program_workout_item_id: UUID | None


class WebWorkoutResponse(WorkoutResponse):
    program_workout: WebWorkoutProgramResponse | None = None
    exercises: tuple[WebWorkoutExerciseResponse, ...]
    distinct_exercise_count: int = Field(ge=0)


class WebWorkoutHistoryPageResponse(ApiModel):
    items: tuple[WebWorkoutResponse, ...]
    next_cursor: str | None = None


class WebWorkoutDraftResponse(ApiModel):
    workout: WebWorkoutResponse
    previous_sets: dict[UUID, tuple[PerformedSetResponse, ...]]
    preferred_load_unit: LoadUnit
    review_token: str


def _plan_item_for_occurrence(
    occurrence: WorkoutExercise, items: tuple[ProgramWorkoutItem, ...]
) -> UUID | None:
    if occurrence.program_workout_item_id is not None:
        return next(
            (item.id for item in items if item.id == occurrence.program_workout_item_id), None
        )
    matches = [
        item.id for item in items
        if item.exercise_id == occurrence.exercise.id or (
            item.exercise_id is None
            and item.normalized_exercise_name == occurrence.exercise.normalized_name
        )
    ]
    return matches[0] if len(matches) == 1 else None


def web_workout_response(value: Workout) -> WebWorkoutResponse:
    workout = workout_response(value)
    plan = value.program_workout
    summary = workout.program_workout
    items = plan.items if plan is not None else ()
    return WebWorkoutResponse(
        **workout.model_dump(exclude={"program_workout", "exercises"}),
        distinct_exercise_count=len({item.exercise.id for item in value.exercises}),
        program_workout=(
            WebWorkoutProgramResponse(
                **summary.model_dump(), series_id=plan.series_id, version=plan.version
            )
            if plan is not None and summary is not None else None
        ),
        exercises=tuple(
            WebWorkoutExerciseResponse(
                **response.model_dump(),
                program_workout_item_id=_plan_item_for_occurrence(occurrence, items),
            )
            for occurrence, response in zip(value.exercises, workout.exercises, strict=True)
        ),
    )


def web_workout_draft_response(value: WorkoutDraft) -> WebWorkoutDraftResponse:
    return WebWorkoutDraftResponse(
        workout=web_workout_response(value.workout),
        previous_sets={
            item_id: tuple(performed_set_response(performed) for performed in sets)
            for item_id, sets in value.previous_sets.items()
        },
        preferred_load_unit=value.preferred_load_unit,
        review_token=workout_review_token(value.workout),
    )
