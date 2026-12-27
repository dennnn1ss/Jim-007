"""Session-authenticated structured programmed-workout APIs."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.dependencies import UowFactory
from app.api.schemas import (
    ProgramExerciseHistoryResponse,
    ProgramWorkoutItemResponse,
    WebProgramDetailResponse,
    WebProgramListResponse,
    WebProgramVersionResponse,
    WebProgramVersionSummaryResponse,
    WebProgramWriteRequest,
    workout_exercise_response,
)
from app.api.web_security import WebAuth, WebAuthCsrf, require_safe_public_mutation
from app.application.programs import (
    ArchiveProgram,
    CreateProgram,
    CreateProgramVersion,
    GetProgram,
    ListPrograms,
    ProgramDetail,
    ProgramItemInput,
    ProgramWriteInput,
)
from app.domain.models import ProgramWorkout


router = APIRouter(prefix="/api/me/programs", tags=["web-programs"])


def _write_value(request: WebProgramWriteRequest) -> ProgramWriteInput:
    return ProgramWriteInput(
        day_number=request.day_number,
        alias=request.alias,
        notes=request.notes,
        items=tuple(
            ProgramItemInput(
                exercise_id=item.exercise_id,
                target_sets=item.target_sets,
                target_repetitions=item.target_repetitions,
                rest_seconds=item.rest_seconds,
            )
            for item in request.items
        ),
    )


def _program_response(value: ProgramWorkout) -> WebProgramVersionResponse:
    return WebProgramVersionResponse(
        id=value.id,
        series_id=value.series_id,
        version=value.version,
        day_number=value.day_number,
        alias=value.alias,
        notes=value.notes,
        created_at=value.created_at,
        deactivated_at=value.deactivated_at,
        active=value.deactivated_at is None,
        items=tuple(
            ProgramWorkoutItemResponse(
                id=item.id,
                position=item.position,
                exercise_name=item.exercise_name,
                exercise_id=item.exercise_id,
                target_sets=item.target_sets,
                target_repetitions=item.target_repetitions,
                rest_seconds=item.rest_seconds,
            )
            for item in value.items
        ),
    )


def _detail_response(value: ProgramDetail) -> WebProgramDetailResponse:
    return WebProgramDetailResponse(
        program=_program_response(value.program),
        versions=tuple(
            WebProgramVersionSummaryResponse(
                id=item.id,
                version=item.version,
                day_number=item.day_number,
                alias=item.alias,
                created_at=item.created_at,
                deactivated_at=item.deactivated_at,
                active=item.deactivated_at is None,
            )
            for item in value.versions
        ),
        history=tuple(
            ProgramExerciseHistoryResponse(
                item=ProgramWorkoutItemResponse(
                    id=entry.item.id,
                    position=entry.item.position,
                    exercise_name=entry.item.exercise_name,
                    exercise_id=entry.item.exercise_id,
                    target_sets=entry.item.target_sets,
                    target_repetitions=entry.item.target_repetitions,
                    rest_seconds=entry.item.rest_seconds,
                ),
                latest_performed_on=(entry.latest.performed_on if entry.latest else None),
                latest_workout_notes=(entry.latest.workout_notes if entry.latest else None),
                latest_occurrences=tuple(
                    workout_exercise_response(item)
                    for item in (entry.latest.occurrences if entry.latest else ())
                ),
            )
            for entry in value.history
        ),
    )


@router.get("", response_model=WebProgramListResponse)
async def list_my_programs(
    context: WebAuth,
    uow_factory: UowFactory,
    program_status: Annotated[
        Literal["active", "archived"], Query(alias="status")
    ] = "active",
) -> WebProgramListResponse:
    programs = await ListPrograms(uow_factory).execute(
        user_id=context.user_id, active=program_status == "active"
    )
    return WebProgramListResponse(items=tuple(_program_response(item) for item in programs))


@router.post(
    "",
    response_model=WebProgramVersionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_safe_public_mutation)],
)
async def create_my_program(
    request: WebProgramWriteRequest,
    context: WebAuthCsrf,
    uow_factory: UowFactory,
) -> WebProgramVersionResponse:
    program = await CreateProgram(uow_factory).execute(
        user_id=context.user_id, value=_write_value(request)
    )
    return _program_response(program)


@router.get("/{series_id}", response_model=WebProgramDetailResponse)
async def get_my_program(
    series_id: UUID,
    context: WebAuth,
    uow_factory: UowFactory,
    version: Annotated[int | None, Query(gt=0, le=32767)] = None,
) -> WebProgramDetailResponse:
    detail = await GetProgram(uow_factory).execute(
        user_id=context.user_id, series_id=series_id, version=version
    )
    return _detail_response(detail)


@router.post(
    "/{series_id}/versions",
    response_model=WebProgramVersionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_safe_public_mutation)],
)
async def create_my_program_version(
    series_id: UUID,
    request: WebProgramWriteRequest,
    context: WebAuthCsrf,
    uow_factory: UowFactory,
) -> WebProgramVersionResponse:
    program = await CreateProgramVersion(uow_factory).execute(
        user_id=context.user_id,
        series_id=series_id,
        value=_write_value(request),
    )
    return _program_response(program)


@router.delete(
    "/{series_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_safe_public_mutation)],
)
async def archive_my_program(
    series_id: UUID,
    context: WebAuthCsrf,
    uow_factory: UowFactory,
) -> Response:
    await ArchiveProgram(uow_factory).execute(
        user_id=context.user_id, series_id=series_id
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
