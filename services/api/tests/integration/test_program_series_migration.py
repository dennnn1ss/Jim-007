import asyncio
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine


def test_program_series_backfill_groups_versions_deterministically(database_url: str) -> None:
    config = Config(str(Path(__file__).parents[2] / "alembic.ini"))
    command.downgrade(config, "0007_workout_log_clarifications")
    user_id = uuid4()
    first_id, second_id, other_id = uuid4(), uuid4(), uuid4()

    async def seed() -> None:
        engine = create_async_engine(database_url)
        async with engine.begin() as connection:
            await connection.execute(text("INSERT INTO app_user (id) VALUES (:id)"), {"id": user_id})
            await connection.execute(
                text(
                    """
                    INSERT INTO program_workout
                        (id, user_id, day_number, alias, normalized_alias, created_at, deactivated_at)
                    VALUES
                        (:first_id, :user_id, 1, 'Push', 'push', '2026-08-01T10:00:00Z', '2026-08-02T10:00:00Z'),
                        (:second_id, :user_id, 1, 'PUSH', 'push', '2026-08-02T10:00:00Z', NULL),
                        (:other_id, :user_id, 2, 'Pull', 'pull', '2026-08-01T11:00:00Z', NULL)
                    """
                ),
                {"first_id": first_id, "second_id": second_id, "other_id": other_id, "user_id": user_id},
            )
        await engine.dispose()

    async def read_backfill() -> tuple[list[tuple], int]:
        engine = create_async_engine(database_url)
        async with engine.connect() as connection:
            rows = list((await connection.execute(text(
                "SELECT id, series_id, version FROM program_workout WHERE user_id = :user_id ORDER BY created_at, id"
            ), {"user_id": user_id})).tuples())
            series_count = int((await connection.scalar(text(
                "SELECT count(*) FROM program_workout_series WHERE user_id = :user_id"
            ), {"user_id": user_id})) or 0)
        await engine.dispose()
        return rows, series_count

    try:
        asyncio.run(seed())
        command.upgrade(config, "head")
        rows, series_count = asyncio.run(read_backfill())
        by_id = {row[0]: (row[1], row[2]) for row in rows}
        assert by_id[first_id] == (first_id, 1)
        assert by_id[second_id] == (first_id, 2)
        assert by_id[other_id] == (other_id, 1)
        assert series_count == 2
    finally:
        command.upgrade(config, "head")
