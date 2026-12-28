from uuid import UUID

import pytest
from pydantic import TypeAdapter, ValidationError

from app.api.idempotency import hash_canonical_json, request_hash
from app.api.web_workout_schemas import (
    WebFreeSetAppendRequest, WebPlannedSetAppendRequest, WebSetAppendRequest,
)


WORKOUT = UUID("00000000-0000-0000-0000-000000000001")
ITEM = UUID("00000000-0000-0000-0000-000000000002")
EXERCISE = UUID("00000000-0000-0000-0000-000000000003")
append = TypeAdapter(WebSetAppendRequest)


def test_planned_append_hash_matches_original_payload():
    planned_set = append.validate_python({
        "program_workout_item_id": str(ITEM), "repetitions": 8, "load_value": "80",
        "load_unit": "kg",
    })
    assert isinstance(planned_set, WebPlannedSetAppendRequest)
    assert request_hash("web_append_set", {"workout_id": WORKOUT}, planned_set) == hash_canonical_json({
        "operation": "web_append_set", "path": {"workout_id": str(WORKOUT)},
        "body": {
            "program_workout_item_id": str(ITEM), "repetitions": 8,
            "load_value": "80", "load_unit": "kg",
        },
    })


def test_free_append_reference_is_exclusive_and_bodyweight_is_valid():
    free = append.validate_python({"exercise_id": str(EXERCISE), "repetitions": 8})
    assert isinstance(free, WebFreeSetAppendRequest)
    assert free.to_command().load is None
    for payload in (
        {"repetitions": 8},
        {"repetitions": 8, "exercise_id": str(EXERCISE), "program_workout_item_id": str(ITEM)},
        {"repetitions": 8, "exercise_id": str(EXERCISE), "program_workout_item_id": None},
        {"repetitions": 0, "exercise_id": str(EXERCISE)},
        {"repetitions": 8, "exercise_id": str(EXERCISE), "load_value": "-1", "load_unit": "kg"},
        {"repetitions": 8, "exercise_id": str(EXERCISE), "load_value": "5"},
        {"repetitions": 8, "exercise_id": str(EXERCISE), "load_unit": "kg"},
    ):
        with pytest.raises(ValidationError):
            append.validate_python(payload)
