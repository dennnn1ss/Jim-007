import asyncio
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.api.dependencies import get_uow_factory
from app.api.web_security import SESSION_COOKIE
from app.application.exercises import CreateExercise
from app.application.programs import (
    CreateProgram,
    ProgramItemInput,
    ProgramWriteInput,
)
from app.domain.exceptions import ProgramWorkoutConflictError
from app.infrastructure.database.models import (
    AppUser,
    PerformedSet,
    ProgramWorkout,
    WebAccount,
    WebSession,
    Workout,
    WorkoutExercise,
)
from app.infrastructure.database.uow import SqlAlchemyUnitOfWork
from app.infrastructure.security import PasswordService, token_hash
from app.main import app


async def _web_session(session_factory, user_id) -> str:
    raw = f"program-session-{user_id}"
    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        session.add(
            WebAccount(
                user_id=user_id,
                email=f"program-{user_id}@example.com",
                normalized_email=f"program-{user_id}@example.com",
                password_hash=PasswordService().hash("a-secure-password"),
                email_verified_at=now,
            )
        )
        session.add(
            WebSession(
                user_id=user_id,
                token_hash=token_hash(raw),
                created_at=now,
                expires_at=now + timedelta(hours=1),
            )
        )
        await session.commit()
    return raw


def _payload(exercise_ids, *, day=1, alias="Push"):
    return {
        "day_number": day,
        "alias": alias,
        "notes": "Strength",
        "items": [
            {
                "exercise_id": str(exercise_id),
                "target_sets": index + 2,
                "target_repetitions": 8,
                "rest_seconds": 120,
            }
            for index, exercise_id in enumerate(exercise_ids)
        ],
    }


@pytest.mark.asyncio
async def test_web_program_lifecycle_versions_archive_and_latest_performance(
    session_factory, user_id
) -> None:
    factory = lambda: SqlAlchemyUnitOfWork(session_factory)
    bench = await CreateExercise(factory).execute(user_id=user_id, name="Bench Press")
    row = await CreateExercise(factory).execute(user_id=user_id, name="Barbell Row")
    other_user_id = uuid4()
    async with session_factory() as session:
        session.add(AppUser(id=other_user_id))
        await session.commit()
    other_exercise = await CreateExercise(factory).execute(
        user_id=other_user_id, name="Private Exercise"
    )
    other_program = await CreateProgram(factory).execute(
        user_id=other_user_id,
        value=ProgramWriteInput(
            day_number=1,
            alias="Private",
            notes=None,
            items=(ProgramItemInput(other_exercise.exercise.id, 3, 8, None),),
        ),
    )
    app.dependency_overrides[get_uow_factory] = lambda: factory
    transport = ASGITransport(app=app)
    origin = "http://localhost:3000"
    try:
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.get("/api/me/programs")).status_code == 401
            client.cookies.set(SESSION_COOKIE, await _web_session(session_factory, user_id))
            auth = await client.get("/api/auth/session")
            headers = {
                "Origin": origin,
                "X-CSRF-Token": auth.json()["csrf_token"],
            }
            no_csrf = await client.post(
                "/api/me/programs", json=_payload([bench.exercise.id])
            )
            assert no_csrf.status_code == 403

            created = await client.post(
                "/api/me/programs",
                headers=headers,
                json=_payload([bench.exercise.id, row.exercise.id]),
            )
            assert created.status_code == 201, created.text
            first = created.json()
            series_id = first["series_id"]
            assert first["version"] == 1
            assert [item["exercise_name"] for item in first["items"]] == [
                "Bench Press",
                "Barbell Row",
            ]

            now = datetime.now(timezone.utc)
            workout_id, occurrence_id = uuid4(), uuid4()
            async with session_factory() as session:
                session.add(
                    Workout(
                        id=workout_id,
                        user_id=user_id,
                        performed_on=date(2026, 8, 20),
                        status="completed",
                        completed_at=now,
                    )
                )
                session.add(
                    WorkoutExercise(
                        id=occurrence_id,
                        user_id=user_id,
                        workout_id=workout_id,
                        exercise_id=bench.exercise.id,
                        log_batch_id=uuid4(),
                        position=1,
                    )
                )
                session.add(
                    PerformedSet(
                        id=uuid4(),
                        user_id=user_id,
                        workout_exercise_id=occurrence_id,
                        set_number=1,
                        repetitions=8,
                        load_value=Decimal("80"),
                        load_unit="kg",
                        load_kg=Decimal("80"),
                    )
                )
                await session.commit()

            active = await client.get("/api/me/programs", params={"status": "active"})
            assert [item["series_id"] for item in active.json()["items"]] == [series_id]
            detail = await client.get(f"/api/me/programs/{series_id}")
            assert detail.json()["history"][0]["latest_performed_on"] == "2026-08-20"
            assert detail.json()["history"][0]["latest_occurrences"][0]["sets"][0]["load"]["value"] == "80.000"

            revised = await client.post(
                f"/api/me/programs/{series_id}/versions",
                headers=headers,
                json=_payload([row.exercise.id, bench.exercise.id], day=2, alias="Upper"),
            )
            assert revised.status_code == 201, revised.text
            assert revised.json()["version"] == 2
            assert [item["exercise_name"] for item in revised.json()["items"]] == [
                "Barbell Row",
                "Bench Press",
            ]
            old = await client.get(
                f"/api/me/programs/{series_id}", params={"version": 1}
            )
            assert old.json()["program"]["active"] is False
            assert old.json()["program"]["alias"] == "Push"
            assert [item["version"] for item in old.json()["versions"]] == [2, 1]

            conflict = await client.post(
                "/api/me/programs",
                headers=headers,
                json=_payload([bench.exercise.id], day=2, alias="Other"),
            )
            assert conflict.status_code == 409
            assert conflict.json()["detail"]["code"] == "program_workout_conflict"

            archived = await client.request(
                "DELETE", f"/api/me/programs/{series_id}", headers=headers, json={}
            )
            assert archived.status_code == 204
            assert (await client.get("/api/me/programs", params={"status": "active"})).json()["items"] == []
            archived_list = await client.get(
                "/api/me/programs", params={"status": "archived"}
            )
            assert archived_list.json()["items"][0]["version"] == 2

            restored = await client.post(
                f"/api/me/programs/{series_id}/versions",
                headers=headers,
                json=_payload([bench.exercise.id, row.exercise.id]),
            )
            assert restored.status_code == 201
            assert restored.json()["version"] == 3
            assert restored.json()["active"] is True

            invalid_exercise = await client.post(
                f"/api/me/programs/{series_id}/versions",
                headers=headers,
                json=_payload([uuid4()]),
            )
            assert invalid_exercise.status_code == 404
            current = await client.get(f"/api/me/programs/{series_id}")
            assert current.json()["program"]["version"] == 3

            missing = await client.get(f"/api/me/programs/{uuid4()}")
            assert missing.status_code == 404
            not_owned = await client.get(
                f"/api/me/programs/{other_program.series_id}"
            )
            assert not_owned.status_code == 404
            foreign_exercise = await client.post(
                f"/api/me/programs/{series_id}/versions",
                headers=headers,
                json=_payload([other_exercise.exercise.id]),
            )
            assert foreign_exercise.status_code == 404

        async with session_factory() as session:
            versions = tuple(await session.scalars(
                select(ProgramWorkout)
                .where(ProgramWorkout.series_id == series_id)
                .order_by(ProgramWorkout.version)
            ))
            assert [item.alias for item in versions] == ["Push", "Upper", "Push"]
            assert sum(item.deactivated_at is None for item in versions) == 1
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_concurrent_web_program_creation_preserves_active_identity_uniqueness(
    session_factory, user_id
) -> None:
    factory = lambda: SqlAlchemyUnitOfWork(session_factory)
    exercise = await CreateExercise(factory).execute(user_id=user_id, name="Squat")
    value = ProgramWriteInput(
        day_number=1,
        alias="Legs",
        notes=None,
        items=(ProgramItemInput(exercise.exercise.id, 3, 5, 180),),
    )
    results = await asyncio.gather(
        CreateProgram(factory).execute(user_id=user_id, value=value),
        CreateProgram(factory).execute(user_id=user_id, value=value),
        return_exceptions=True,
    )
    assert sum(not isinstance(item, Exception) for item in results) == 1
    assert sum(isinstance(item, ProgramWorkoutConflictError) for item in results) == 1
