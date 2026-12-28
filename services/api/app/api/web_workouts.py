"""Session-authenticated endpoints for logging planned and free workouts."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response, status

from app.api.dependencies import UowFactory
from app.api.idempotency import IdempotencyKey, hash_canonical_json, request_hash
from app.api.web_security import WebAuth, WebAuthCsrf, require_safe_public_mutation
from app.api.web_workout_schemas import (
    WebSetAppendRequest,
    WebFreeSetAppendRequest,
    WebSetCorrectionRequest,
    WebWorkoutCompleteRequest,
    WebWorkoutDraftResponse,
    WebWorkoutResponse,
    WebWorkoutStartRequest,
    web_workout_draft_response,
    web_workout_response,
)
from app.application.commands import (
    AddExerciseToWorkoutCommand,
    CancelWorkoutCommand,
    CompleteWorkoutCommand,
    CorrectWorkoutSetCommand,
    CreateWorkoutCommand,
    ExistingExerciseReference,
    PerformedSetInput,
    PlannedExerciseReference,
)
from app.application.services import AddExerciseToWorkout, CancelWorkout, CompleteWorkout, CreateWorkout
from app.application.workout_drafts import CorrectWorkoutSet, GetWorkoutDraft


router = APIRouter(prefix="/api/me/workouts", tags=["web-workouts"])
WEB_MUTATION = [Depends(require_safe_public_mutation)]


def _web_idempotency_key(context: WebAuthCsrf, key: IdempotencyKey) -> str:
    return f"web-workout:{context.user_id}:{hash_canonical_json(key)}"


WebIdempotencyKey = Annotated[str, Depends(_web_idempotency_key)]


@router.get("/draft", response_model=WebWorkoutDraftResponse | None)
async def get_my_draft(context: WebAuth, uow_factory: UowFactory) -> WebWorkoutDraftResponse | None:
    draft = await GetWorkoutDraft(uow_factory).execute(context.user_id)
    return web_workout_draft_response(draft) if draft is not None else None


@router.post(
    "", response_model=WebWorkoutResponse, status_code=status.HTTP_201_CREATED,
    dependencies=WEB_MUTATION,
)
async def start_my_workout(
    request: WebWorkoutStartRequest,
    response: Response,
    context: WebAuthCsrf,
    key: WebIdempotencyKey,
    uow_factory: UowFactory,
) -> WebWorkoutResponse:
    # Keep the original hash for planned starts and older free starts.
    payload = request.model_dump(
        mode="json", exclude={"performed_on"} if request.performed_on is None else None,
    )
    result = await CreateWorkout(uow_factory).execute(
        CreateWorkoutCommand(
            user_id=context.user_id,
            idempotency_key=key,
            request_hash=request_hash("web_start_workout", {}, payload),
            program_workout_id=request.program_workout_id,
            performed_on=request.performed_on,
        )
    )
    if result.replayed:
        response.status_code = status.HTTP_200_OK
    return web_workout_response(result.value)


@router.post("/{workout_id}/sets", status_code=status.HTTP_204_NO_CONTENT, dependencies=WEB_MUTATION)
async def append_my_set(
    workout_id: UUID,
    request: WebSetAppendRequest,
    context: WebAuthCsrf,
    key: WebIdempotencyKey,
    uow_factory: UowFactory,
) -> Response:
    await AddExerciseToWorkout(uow_factory).execute(
        AddExerciseToWorkoutCommand(
            user_id=context.user_id,
            workout_id=workout_id,
            idempotency_key=key,
            request_hash=request_hash("web_append_set", {"workout_id": workout_id}, request),
            exercise=(
                ExistingExerciseReference(kind="existing", exercise_id=request.exercise_id)
                if isinstance(request, WebFreeSetAppendRequest) else
                PlannedExerciseReference(
                    kind="planned", program_workout_item_id=request.program_workout_item_id
                )
            ),
            require_free_workout=isinstance(request, WebFreeSetAppendRequest),
            require_preferred_load_unit=True,
            sets=(PerformedSetInput(
                repetitions=request.repetitions,
                load_value=request.load_value,
                load_unit=request.load_unit,
            ),),
        )
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch(
    "/{workout_id}/sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT,
    dependencies=WEB_MUTATION,
)
async def correct_my_set(
    workout_id: UUID,
    set_id: UUID,
    request: WebSetCorrectionRequest,
    context: WebAuthCsrf,
    key: WebIdempotencyKey,
    uow_factory: UowFactory,
) -> Response:
    await CorrectWorkoutSet(uow_factory).execute(
        CorrectWorkoutSetCommand(
            user_id=context.user_id,
            workout_id=workout_id,
            set_id=set_id,
            idempotency_key=key,
            request_hash=request_hash(
                "web_correct_set", {"workout_id": workout_id, "set_id": set_id}, request
            ),
            expected=request.expected.to_command(),
            corrected=request.to_command(),
        )
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{workout_id}/complete", response_model=WebWorkoutResponse, dependencies=WEB_MUTATION)
async def complete_my_workout(
    workout_id: UUID,
    request: WebWorkoutCompleteRequest,
    context: WebAuthCsrf,
    key: WebIdempotencyKey,
    uow_factory: UowFactory,
) -> WebWorkoutResponse:
    result = await CompleteWorkout(uow_factory).execute(
        CompleteWorkoutCommand(
            user_id=context.user_id,
            workout_id=workout_id,
            idempotency_key=key,
            request_hash=request_hash("web_complete_workout", {"workout_id": workout_id}, request),
            review_token=request.review_token,
        )
    )
    return web_workout_response(result.value)


@router.delete("/{workout_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=WEB_MUTATION)
async def discard_my_workout(
    workout_id: UUID,
    context: WebAuthCsrf,
    key: WebIdempotencyKey,
    uow_factory: UowFactory,
) -> Response:
    await CancelWorkout(uow_factory).execute(
        CancelWorkoutCommand(
            user_id=context.user_id,
            workout_id=workout_id,
            idempotency_key=key,
            request_hash=request_hash("web_discard_workout", {"workout_id": workout_id}, {}),
        )
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
