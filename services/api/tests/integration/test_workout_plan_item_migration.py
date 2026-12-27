import asyncio
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine


def test_plan_item_upgrade_and_downgrade_preserve_existing_sets(database_url: str) -> None:
    config = Config(str(Path(__file__).parents[2] / "alembic.ini"))
    previous_revision = "0008_program_workout_series"
    ids = {key: uuid4() for key in ("user", "workout", "exercise", "occurrence", "set", "batch")}

    async def seed_legacy_workout() -> None:
        engine = create_async_engine(database_url)
        async with engine.begin() as connection:
            for statement in (
                "INSERT INTO app_user (id) VALUES (:user)",
                "INSERT INTO exercise (id, user_id, name, normalized_name) "
                "VALUES (:exercise, :user, 'Bench Press', 'bench press')",
                "INSERT INTO workout (id, user_id, performed_on, status, completed_at) "
                "VALUES (:workout, :user, current_date, 'completed', now())",
                "INSERT INTO workout_exercise (id, user_id, workout_id, exercise_id, position, log_batch_id) "
                "VALUES (:occurrence, :user, :workout, :exercise, 1, :batch)",
                "INSERT INTO performed_set (id, user_id, workout_exercise_id, set_number, repetitions) "
                "VALUES (:set, :user, :occurrence, 1, 8)",
            ):
                await connection.execute(text(statement), ids)
        await engine.dispose()

    async def check_workout(*, upgraded: bool) -> None:
        engine = create_async_engine(database_url)
        async with engine.connect() as connection:
            result = await connection.execute(text(
                "SELECT we.position, we.log_batch_id, ps.repetitions "
                "FROM workout_exercise we JOIN performed_set ps ON ps.workout_exercise_id = we.id "
                "WHERE we.id = :occurrence AND ps.id = :set"
            ), ids)
            assert tuple(result.one()) == (1, ids["batch"], 8)
            if upgraded:
                result = await connection.execute(text(
                    "SELECT program_workout_item_id FROM workout_exercise WHERE id = :occurrence"
                ), ids)
                assert result.scalar_one() is None
        await engine.dispose()

    command.downgrade(config, previous_revision)
    try:
        asyncio.run(seed_legacy_workout())
        command.upgrade(config, "head")
        asyncio.run(check_workout(upgraded=True))
        command.downgrade(config, previous_revision)
        asyncio.run(check_workout(upgraded=False))
    finally:
        command.upgrade(config, "head")
