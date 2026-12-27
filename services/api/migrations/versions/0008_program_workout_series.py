"""Add stable series and version numbers to programmed workouts.

Revision ID: 0008_program_workout_series
Revises: 0007_workout_log_clarifications
Create Date: 2026-08-24
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "0008_program_workout_series"
down_revision: str | None = "0007_workout_log_clarifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "program_workout_series",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["app_user.id"], name="fk_program_workout_series_user_id_app_user"
        ),
        sa.PrimaryKeyConstraint("id", name="pk_program_workout_series"),
        sa.UniqueConstraint("user_id", "id", name="uq_program_workout_series_user_id_id"),
    )
    op.add_column(
        "program_workout",
        sa.Column("series_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "program_workout", sa.Column("version", sa.SmallInteger(), nullable=True)
    )
    op.execute(
        """
        WITH ranked AS (
            SELECT
                id,
                first_value(id) OVER (
                    PARTITION BY user_id, day_number, normalized_alias
                    ORDER BY created_at, id
                ) AS series_id,
                row_number() OVER (
                    PARTITION BY user_id, day_number, normalized_alias
                    ORDER BY created_at, id
                ) AS version
            FROM program_workout
        )
        UPDATE program_workout AS target
        SET series_id = ranked.series_id, version = ranked.version
        FROM ranked
        WHERE target.id = ranked.id
        """
    )
    op.execute(
        """
        INSERT INTO program_workout_series (id, user_id, created_at)
        SELECT series_id, user_id, min(created_at)
        FROM program_workout
        GROUP BY series_id, user_id
        """
    )
    op.alter_column("program_workout", "series_id", nullable=False)
    op.alter_column("program_workout", "version", nullable=False)
    op.create_foreign_key(
        "fk_program_workout_user_id_series_id_program_workout_series",
        "program_workout",
        "program_workout_series",
        ["user_id", "series_id"],
        ["user_id", "id"],
    )
    op.create_unique_constraint(
        "uq_program_workout_series_id_version",
        "program_workout",
        ["series_id", "version"],
    )
    op.create_check_constraint(
        "ck_program_workout_version_positive", "program_workout", "version > 0"
    )
    op.create_index(
        "uq_program_workout_active_series",
        "program_workout",
        ["user_id", "series_id"],
        unique=True,
        postgresql_where=sa.text("deactivated_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_program_workout_active_series", table_name="program_workout")
    op.drop_constraint(
        "ck_program_workout_version_positive", "program_workout", type_="check"
    )
    op.drop_constraint(
        "uq_program_workout_series_id_version", "program_workout", type_="unique"
    )
    op.drop_constraint(
        "fk_program_workout_user_id_series_id_program_workout_series",
        "program_workout",
        type_="foreignkey",
    )
    op.drop_column("program_workout", "version")
    op.drop_column("program_workout", "series_id")
    op.drop_table("program_workout_series")
