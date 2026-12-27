"""Read and correct performed sets in an account's active workout."""

from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from app.application.commands import CorrectWorkoutSetCommand, WorkoutSetValues
from app.application.idempotency import CommandOperation, claim_or_replay
from app.application.ports import ProcessedCommand, UnitOfWorkFactory
from app.application.programs import latest_program_exercise_history
from app.domain.exceptions import InvalidWorkoutStateError, NotFoundError, WorkoutNotEditableError
from app.domain.models import LoadUnit, PerformedSet, Workout, WorkoutStatus


@dataclass(frozen=True, slots=True)
class WorkoutDraft:
    workout: Workout
    previous_sets: dict[UUID, tuple[PerformedSet, ...]]
    preferred_load_unit: LoadUnit


class GetWorkoutDraft:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(self, user_id: UUID) -> WorkoutDraft | None:
        async with self._uow_factory() as uow:
            workout = await uow.workouts.get_active_draft(user_id)
            if workout is None or workout.status is not WorkoutStatus.DRAFT:
                return None
            user = await uow.users.get_by_id(user_id)
            if user is None:
                raise NotFoundError("User not found")
            history = (
                await latest_program_exercise_history(uow, user_id, workout.program_workout)
                if workout.program_workout is not None else ()
            )
            previous_sets = {
                entry.item.id: tuple(
                    performed
                    for occurrence in entry.latest.occurrences
                    for performed in occurrence.sets
                )
                for entry in history
                if entry.latest is not None and entry.latest.workout_id != workout.id
            }
            return WorkoutDraft(workout, previous_sets, user.preferred_load_unit)


class CorrectWorkoutSet:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(self, command: CorrectWorkoutSetCommand) -> None:
        processed = ProcessedCommand(
            idempotency_key=command.idempotency_key,
            user_id=command.user_id,
            operation=CommandOperation.CORRECT_WORKOUT_SET,
            request_hash=command.request_hash,
            resource_id=command.workout_id,
        )
        async with self._uow_factory() as uow:
            replay = await claim_or_replay(
                uow, processed,
                lambda resource_id: uow.workouts.get_by_id(resource_id, command.user_id),
            )
            if replay is not None:
                return

            workout = await uow.workouts.get_for_update(command.workout_id, command.user_id)
            if workout is None:
                raise NotFoundError("Workout not found")
            if workout.status is not WorkoutStatus.DRAFT:
                raise WorkoutNotEditableError("A completed workout cannot be changed")
            target = next(
                (
                    (occurrence, performed)
                    for occurrence in workout.exercises
                    for performed in occurrence.sets
                    if performed.id == command.set_id
                ),
                None,
            )
            if target is None:
                raise NotFoundError("Set not found in this workout")
            occurrence, performed = target
            observed = WorkoutSetValues(repetitions=performed.repetitions, load=performed.load)
            if observed != command.expected:
                raise InvalidWorkoutStateError("This set has changed since you opened it")
            corrected_load = command.corrected.load
            if corrected_load is not None and corrected_load != performed.load:
                user = await uow.users.get_by_id(command.user_id)
                if user is None:
                    raise NotFoundError("User not found")
                if corrected_load.unit != user.preferred_load_unit:
                    raise InvalidWorkoutStateError("Use your account's preferred weight unit")

            await uow.workouts.correct_set(
                user_id=command.user_id,
                occurrence_id=occurrence.id,
                set_id=performed.id,
                repetitions=command.corrected.repetitions,
                load=corrected_load,
            )
            await uow.workout_log_clarifications.cancel_pending_for_workout(
                command.user_id, workout.id, terminal_at=datetime.now(timezone.utc),
            )
            await uow.commit()
