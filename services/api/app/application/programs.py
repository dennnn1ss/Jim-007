"""Structured web use cases for versioned programmed workouts."""

from dataclasses import dataclass
from uuid import UUID, uuid4

from app.application.commands import ProgramExerciseHistory
from app.application.ports import UnitOfWork, UnitOfWorkFactory
from app.domain.exceptions import NotFoundError, ProgramWorkoutConflictError
from app.domain.models import ProgramWorkout
from app.domain.normalization import clean_required_text, normalize_exercise_name


@dataclass(frozen=True, slots=True)
class ProgramItemInput:
    exercise_id: UUID
    target_sets: int
    target_repetitions: int
    rest_seconds: int | None = None


@dataclass(frozen=True, slots=True)
class ProgramWriteInput:
    day_number: int
    alias: str
    notes: str | None
    items: tuple[ProgramItemInput, ...]


@dataclass(frozen=True, slots=True)
class ProgramDetail:
    program: ProgramWorkout
    versions: tuple[ProgramWorkout, ...]
    history: tuple[ProgramExerciseHistory, ...]


def _clean_alias(value: str) -> tuple[str, str]:
    alias = clean_required_text(value)
    if not alias or alias.isdecimal():
        raise ProgramWorkoutConflictError(
            "Program alias must be non-numeric and non-blank"
        )
    if len(alias) > 64:
        raise ProgramWorkoutConflictError("Program alias must not exceed 64 characters")
    return alias, normalize_exercise_name(alias)


async def _program_rows(
    uow: UnitOfWork, user_id: UUID, items: tuple[ProgramItemInput, ...]
) -> tuple[tuple[UUID, str, str, UUID, int, int, int | None], ...]:
    catalog = {item.id: item for item in await uow.exercises.list_for_user(user_id)}
    rows = []
    for item in items:
        exercise = catalog.get(item.exercise_id)
        if exercise is None:
            raise NotFoundError("Exercise not found")
        rows.append(
            (
                uuid4(),
                exercise.name,
                exercise.normalized_name,
                exercise.id,
                item.target_sets,
                item.target_repetitions,
                item.rest_seconds,
            )
        )
    return tuple(rows)


async def _ensure_identity_available(
    uow: UnitOfWork,
    *,
    user_id: UUID,
    series_id: UUID | None,
    day_number: int,
    normalized_alias: str,
) -> None:
    active = await uow.program_workouts.list_active(user_id)
    if any(
        item.series_id != series_id
        and (
            item.day_number == day_number
            or item.normalized_alias == normalized_alias
        )
        for item in active
    ):
        raise ProgramWorkoutConflictError(
            "An active programmed workout already uses this number or alias"
        )


async def _create_version(
    uow: UnitOfWork,
    *,
    user_id: UUID,
    series_id: UUID,
    version: int,
    value: ProgramWriteInput,
) -> ProgramWorkout:
    alias, normalized_alias = _clean_alias(value.alias)
    await _ensure_identity_available(
        uow,
        user_id=user_id,
        series_id=series_id,
        day_number=value.day_number,
        normalized_alias=normalized_alias,
    )
    rows = await _program_rows(uow, user_id, value.items)
    return await uow.program_workouts.create(
        program_workout_id=uuid4(),
        series_id=series_id,
        version=version,
        user_id=user_id,
        day_number=value.day_number,
        alias=alias,
        normalized_alias=normalized_alias,
        notes=(clean_required_text(value.notes) or None) if value.notes is not None else None,
        items=rows,
    )


class ListPrograms:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(self, *, user_id: UUID, active: bool) -> tuple[ProgramWorkout, ...]:
        async with self._uow_factory() as uow:
            if await uow.users.get_by_id(user_id) is None:
                raise NotFoundError("User not found")
            return await uow.program_workouts.list_latest(user_id, active=active)


class GetProgram:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(
        self, *, user_id: UUID, series_id: UUID, version: int | None = None
    ) -> ProgramDetail:
        async with self._uow_factory() as uow:
            versions = await uow.program_workouts.list_versions(series_id, user_id)
            if not versions:
                raise NotFoundError("Program not found")
            if version is None:
                program = next(
                    (item for item in versions if item.deactivated_at is None),
                    versions[0],
                )
            else:
                program = next(
                    (item for item in versions if item.version == version), None
                )
                if program is None:
                    raise NotFoundError("Program version not found")
            history = await latest_program_exercise_history(uow, user_id, program)
            return ProgramDetail(program=program, versions=versions, history=history)


async def latest_program_exercise_history(
    uow: UnitOfWork, user_id: UUID, program: ProgramWorkout
) -> tuple[ProgramExerciseHistory, ...]:
    catalog = await uow.exercises.list_for_user(user_id)
    catalog_ids = {exercise.id for exercise in catalog}
    by_name = {exercise.normalized_name: exercise.id for exercise in catalog}
    resolved = {
        item.id: (
            item.exercise_id
            if item.exercise_id in catalog_ids
            else by_name.get(item.normalized_exercise_name)
        )
        for item in program.items
    }
    exercise_ids = tuple(
        dict.fromkeys(exercise_id for exercise_id in resolved.values() if exercise_id is not None)
    )
    latest = await uow.workouts.latest_completed_for_exercises(user_id, exercise_ids)
    return tuple(
        ProgramExerciseHistory(item=item, latest=latest.get(resolved[item.id]))
        for item in program.items
    )


class CreateProgram:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(self, *, user_id: UUID, value: ProgramWriteInput) -> ProgramWorkout:
        async with self._uow_factory() as uow:
            if await uow.users.get_by_id(user_id) is None:
                raise NotFoundError("User not found")
            await uow.program_workouts.acquire_user_lock(user_id)
            series_id = uuid4()
            await uow.program_workouts.create_series(series_id, user_id)
            program = await _create_version(
                uow,
                user_id=user_id,
                series_id=series_id,
                version=1,
                value=value,
            )
            await uow.commit()
            return program


class CreateProgramVersion:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(
        self, *, user_id: UUID, series_id: UUID, value: ProgramWriteInput
    ) -> ProgramWorkout:
        async with self._uow_factory() as uow:
            await uow.program_workouts.acquire_user_lock(user_id)
            versions = await uow.program_workouts.list_versions(series_id, user_id)
            if not versions:
                raise NotFoundError("Program not found")
            await uow.program_workouts.deactivate_series(series_id, user_id)
            program = await _create_version(
                uow,
                user_id=user_id,
                series_id=series_id,
                version=versions[0].version + 1,
                value=value,
            )
            await uow.commit()
            return program


class ArchiveProgram:
    def __init__(self, uow_factory: UnitOfWorkFactory) -> None:
        self._uow_factory = uow_factory

    async def execute(self, *, user_id: UUID, series_id: UUID) -> None:
        async with self._uow_factory() as uow:
            await uow.program_workouts.acquire_user_lock(user_id)
            if not await uow.program_workouts.series_exists(series_id, user_id):
                raise NotFoundError("Program not found")
            await uow.program_workouts.deactivate_series(series_id, user_id)
            await uow.commit()
