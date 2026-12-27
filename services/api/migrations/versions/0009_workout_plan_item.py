"""Associate performed workout occurrences with their planned items."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "0009_workout_plan_item"
down_revision: str | None = "0008_program_workout_series"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "workout_exercise",
        sa.Column("program_workout_item_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_workout_exercise_program_item",
        "workout_exercise",
        "program_workout_item",
        ["program_workout_item_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_workout_exercise_program_item",
        "workout_exercise",
        type_="foreignkey",
    )
    op.drop_column("workout_exercise", "program_workout_item_id")
