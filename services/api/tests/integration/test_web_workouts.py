import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from app.api.dependencies import get_uow_factory, get_workout_text_interpreter
from app.api.idempotency import request_hash
from app.api.web_security import SESSION_COOKIE
from app.application.commands import (
    InterpretedExercise, InterpretationStatus, PerformedSetInput, WorkoutLogInterpretation,
)
from app.config import get_settings
from app.infrastructure.database.models import (
    AppUser, PerformedSet, ProgramWorkoutItem, WebAccount, WebSession,
)
from app.infrastructure.database.uow import SqlAlchemyUnitOfWork
from app.infrastructure.database.repositories import SqlAlchemyWorkoutRepository
from app.infrastructure.security import token_hash
from app.main import app


WORKOUTS = "/api/me/workouts"
ORIGIN = "http://localhost:3000"


@pytest.fixture
async def workout_client(session_factory, monkeypatch):
    monkeypatch.setitem(app.dependency_overrides, get_uow_factory, lambda: (
        lambda: SqlAlchemyUnitOfWork(session_factory)
    ))
    monkeypatch.setitem(app.dependency_overrides, get_workout_text_interpreter, object)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


async def sign_in(client, session_factory, user_id):
    raw_token = str(uuid4())
    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        session.add(WebAccount(
            user_id=user_id,
            email=f"workout-{user_id}@example.com",
            normalized_email=f"workout-{user_id}@example.com",
            password_hash="unused-in-session-test",
            email_verified_at=now,
        ))
        session.add(WebSession(
            user_id=user_id, token_hash=token_hash(raw_token),
            created_at=now, expires_at=now + timedelta(hours=1),
        ))
        await session.commit()
    client.cookies.set(SESSION_COOKIE, raw_token)
    session = (await client.get("/api/auth/session")).json()
    return {"Origin": ORIGIN, "X-CSRF-Token": session["csrf_token"]}


async def write(client, auth, method, path, body, *, key=None):
    return await client.request(
        method, path, headers={**auth, "Idempotency-Key": key or str(uuid4())}, json=body
    )


async def exercise(client, auth, name):
    response = await client.post("/api/me/exercises", headers=auth, json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["exercise"]["id"]


def plan_payload(alias, exercise_ids, day=1):
    return {
        "day_number": day, "alias": alias,
        "items": [
            {"exercise_id": exercise_id, "target_sets": 3, "target_repetitions": 8, "rest_seconds": 120}
            for exercise_id in exercise_ids
        ],
    }


async def plan(client, auth, alias, exercise_ids, day=1):
    response = await client.post("/api/me/programs", headers=auth, json=plan_payload(alias, exercise_ids, day))
    assert response.status_code == 201, response.text
    return response.json()


async def start(client, auth, program, *, key=None):
    response = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": program["id"]}, key=key)
    assert response.status_code == 201, response.text
    return response.json()


def set_values(repetitions, load_value=None, load_unit=None):
    return {"repetitions": repetitions, "load_value": load_value, "load_unit": load_unit}


async def save_set(client, auth, workout, item, values, *, key=None):
    return await write(
        client, auth, "POST", f"{WORKOUTS}/{workout['id']}/sets",
        {"program_workout_item_id": item["id"], **values}, key=key,
    )


async def review_body(client):
    response = await client.get(f"{WORKOUTS}/draft")
    return {"review_token": response.json()["review_token"]}


async def telegram_event(client, subject, action, text=None):
    return await write(
        client,
        {"Authorization": f"Bearer {get_settings().internal_api_token.get_secret_value()}"},
        "POST", "/internal/workout-events",
        {"provider": "telegram", "provider_subject": str(subject), "action": action, "text": text},
    )


async def test_live_workout_pins_plan_and_records_only_saved_sets(
    workout_client, session_factory, user_id
):
    client = workout_client
    assert (await client.get(f"{WORKOUTS}/draft")).status_code == 401
    auth = await sign_in(client, session_factory, user_id)
    async with session_factory.begin() as session:
        user = await session.get(AppUser, user_id)
        user.timezone = "Pacific/Kiritimati"
        user.preferred_load_unit = "lb"
    bench = await exercise(client, auth, "Bench Press")
    row = await exercise(client, auth, "Barbell Row")
    old_plan = await plan(client, auth, "Baseline", [bench])
    new_plan = await plan(client, auth, "Push", [bench, bench, row], day=2)

    failed_csrf = await write(client, {"Origin": ORIGIN}, "POST", WORKOUTS, {"program_workout_id": old_plan["id"]})
    assert failed_csrf.status_code == 403
    assert (await client.get(f"{WORKOUTS}/draft")).json() is None

    old = await start(client, auth, old_plan)
    assert old["performed_on"] == datetime.now(ZoneInfo("Pacific/Kiritimati")).date().isoformat()
    assert (await save_set(client, auth, old, old_plan["items"][0], set_values(8, "80", "lb"))).status_code == 204
    assert (await save_set(client, auth, old, old_plan["items"][0], set_values(7))).status_code == 204
    assert (await write(client, auth, "POST", f"{WORKOUTS}/{old['id']}/complete", await review_body(client))).status_code == 200

    start_key = str(uuid4())
    workout = await start(client, auth, new_plan, key=start_key)
    async with session_factory() as session:
        stored_hash = await session.scalar(text(
            "SELECT request_hash FROM processed_command WHERE resource_id = :workout_id"
        ), {"workout_id": UUID(workout["id"])})
    assert stored_hash == request_hash("web_start_workout", {}, {"program_workout_id": new_plan["id"]})
    complete_path = f"{WORKOUTS}/{workout['id']}/complete"
    assert (await write(client, auth, "POST", complete_path, await review_body(client))).status_code == 409
    first, duplicate, skipped = new_plan["items"]
    draft = (await client.get(f"{WORKOUTS}/draft")).json()
    assert draft["preferred_load_unit"] == "lb"
    assert draft["workout"]["exercises"] == []
    previous = draft["previous_sets"]
    assert previous[first["id"]] == previous[duplicate["id"]]
    assert [(item["repetitions"], item["load"] and item["load"]["unit"]) for item in previous[first["id"]]] == [
        (8, "lb"), (7, None),
    ]
    assert skipped["id"] not in previous

    revision = await client.post(
        f"/api/me/programs/{new_plan['series_id']}/versions",
        headers=auth, json=plan_payload("Push Revised", [row], day=2),
    )
    assert revision.status_code == 201, revision.text
    replay = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": new_plan["id"]}, key=start_key)
    assert replay.status_code == 200
    assert replay.json()["id"] == workout["id"]
    assert replay.json()["program_workout"]["version"] == 1
    assert replay.json()["program_workout"]["active"] is False
    wrong_version = await save_set(client, auth, workout, revision.json()["items"][0], set_values(4))
    assert wrong_version.status_code == 404

    original = set_values(7, "80", "lb")
    append_key = str(uuid4())
    saved_attempts = await asyncio.gather(
        save_set(client, auth, workout, first, original, key=append_key),
        save_set(client, auth, workout, first, original, key=append_key),
    )
    assert [attempt.status_code for attempt in saved_attempts] == [204, 204]
    assert (await save_set(client, auth, workout, duplicate, set_values(6))).status_code == 204
    assert (await save_set(client, auth, workout, first, set_values(5, "77.5", "lb"))).status_code == 204
    saved = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["exercises"]
    assert [entry["program_workout_item_id"] for entry in saved] == [first["id"], duplicate["id"], first["id"]]
    set_id = saved[0]["sets"][0]["id"]
    correction_path = f"{WORKOUTS}/{workout['id']}/sets/{set_id}"
    corrected = {**set_values(7, "82.5", "lb"), "expected": original}
    correction_key = str(uuid4())
    assert (await write(client, auth, "PATCH", correction_path, corrected, key=correction_key)).status_code == 204
    assert (await write(client, auth, "PATCH", correction_path, corrected, key=correction_key)).status_code == 204
    assert (await write(client, auth, "PATCH", correction_path, corrected)).status_code == 409
    async with session_factory() as session:
        performed = await session.get(PerformedSet, UUID(set_id))
        assert (performed.set_number, performed.load_value, performed.load_unit, performed.load_kg) == (
            1, Decimal("82.5"), "lb", Decimal("37.421371"),
        )

    finish_key = str(uuid4())
    reviewed = await review_body(client)
    completed = await write(client, auth, "POST", complete_path, reviewed, key=finish_key)
    assert completed.status_code == 200, completed.text
    assert (await write(client, auth, "POST", complete_path, reviewed, key=finish_key)).json() == completed.json()
    assert (await write(client, auth, "PATCH", correction_path, corrected)).status_code == 409
    assert (await client.get(f"{WORKOUTS}/draft")).json() is None
    archived_start = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": new_plan["id"]})
    assert archived_start.status_code == 409
    history = (await client.get(WORKOUTS)).json()["items"]
    assert len(history) == 2
    entry = next(item for item in history if item["id"] == workout["id"])
    assert entry["program_workout"]["version"] == 1
    assert entry["exercises"][0]["sets"][0]["id"] == set_id
    overview = (await client.get("/api/me/statistics/overview")).json()["current"]
    assert (overview["workout_count"], overview["set_count"], overview["repetition_count"]) == (2, 5, 33)


async def test_web_and_telegram_share_the_same_draft_and_undo(
    workout_client, session_factory, telegram_identity_factory
):
    client = workout_client
    subject = 72501
    user_id = await telegram_identity_factory(subject)
    auth = await sign_in(client, session_factory, user_id)
    bench = await exercise(client, auth, "Bench Press")
    program = await plan(client, auth, "Push", [bench])

    opened = await telegram_event(client, subject, "open")
    assert opened.status_code == 200, opened.text
    telegram_workout = opened.json()["workout"]
    blocked = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": program["id"]})
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["workout_id"] == telegram_workout["id"]
    draft = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]
    assert draft["program_workout"] is None

    discard_key = str(uuid4())
    for _ in range(2):
        response = await write(client, auth, "DELETE", f"{WORKOUTS}/{draft['id']}", {}, key=discard_key)
        assert response.status_code == 204, response.text

    workout = await start(client, auth, program)
    assert (await save_set(client, auth, workout, program["items"][0], set_values(8))).status_code == 204
    undone = await telegram_event(client, subject, "undo")
    assert undone.status_code == 200, undone.text
    assert undone.json()["removed_exercises"][0]["sets"][0]["repetitions"] == 8
    assert (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["exercises"] == []
    assert (await client.get(WORKOUTS)).json()["items"] == []


async def test_workout_mutations_cannot_access_another_accounts_plan_or_sets(
    workout_client, session_factory, telegram_identity_factory, user_id
):
    client = workout_client
    owner_auth = await sign_in(client, session_factory, user_id)
    squat = await exercise(client, owner_auth, "Squat")
    program = await plan(client, owner_auth, "Legs", [squat])
    workout = await start(client, owner_auth, program)
    assert (await save_set(client, owner_auth, workout, program["items"][0], set_values(6))).status_code == 204
    owner_cookie = client.cookies.get(SESSION_COOKIE)
    set_id = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["exercises"][0]["sets"][0]["id"]

    other_user_id = await telegram_identity_factory(72502)
    other_auth = await sign_in(client, session_factory, other_user_id)
    foreign_plan = await write(client, other_auth, "POST", WORKOUTS, {"program_workout_id": program["id"]})
    assert foreign_plan.status_code == 404
    foreign_set = await save_set(client, other_auth, workout, program["items"][0], set_values(9))
    assert foreign_set.status_code == 404
    foreign_edit = await write(
        client, other_auth, "PATCH", f"{WORKOUTS}/{workout['id']}/sets/{set_id}",
        {**set_values(9), "expected": set_values(6)},
    )
    assert foreign_edit.status_code == 404
    assert (await client.get(f"{WORKOUTS}/draft")).json() is None

    client.cookies.set(SESSION_COOKIE, owner_cookie)
    entry = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["exercises"][0]["sets"][0]
    assert (entry["id"], entry["repetitions"]) == (set_id, 6)


async def test_legacy_plan_items_resolve_on_save_and_untagged_sets_map_only_when_unique(
    workout_client, session_factory, user_id
):
    client = workout_client
    auth = await sign_in(client, session_factory, user_id)
    pull = await exercise(client, auth, "Pull-up")
    row = await exercise(client, auth, "Row")
    program = await plan(client, auth, "Pull", [pull, row, row])
    legacy, _, _ = program["items"]
    async with session_factory.begin() as session:
        item = await session.get(ProgramWorkoutItem, UUID(legacy["id"]))
        item.exercise_id = None
        item.exercise_name = "Chin-up"
        item.normalized_exercise_name = "chin-up"

    workout = await start(client, auth, program)
    assert workout["program_workout"]["items"][0]["exercise_id"] is None
    assert (await save_set(client, auth, workout, legacy, set_values(8))).status_code == 204
    client_draft = (await client.get(f"{WORKOUTS}/draft")).json()
    recorded = client_draft["workout"]["exercises"][0]
    assert recorded["exercise"]["name"] == "Chin-up"
    assert recorded["program_workout_item_id"] == legacy["id"]

    internal_headers = {
        "Authorization": f"Bearer {get_settings().internal_api_token.get_secret_value()}"
    }
    for exercise_id in (recorded["exercise"]["id"], row):
        response = await write(
            client, internal_headers, "POST", f"/users/{user_id}/workouts/{workout['id']}/exercises",
            {"exercise": {"kind": "existing", "exercise_id": exercise_id}, "sets": [set_values(5)]},
        )
        assert response.status_code == 201, response.text
    logged = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["exercises"]
    assert [entry["program_workout_item_id"] for entry in logged] == [legacy["id"], legacy["id"], None]


async def test_workout_insert_infers_draft_partial_index_in_generic_plan(session_factory, user_id):
    async with session_factory.begin() as session:
        await session.execute(text("SET LOCAL plan_cache_mode = force_generic_plan"))
        workout = await SqlAlchemyWorkoutRepository(session).create(
            workout_id=uuid4(), user_id=user_id, performed_on=datetime.now(timezone.utc).date(), notes=None,
        )
        assert workout.status.value == "draft"


async def test_completion_requires_reviewing_new_sets_and_corrected_values(
    workout_client, session_factory, user_id,
):
    client = workout_client
    auth = await sign_in(client, session_factory, user_id)
    bench = await exercise(client, auth, "Bench Press")
    program = await plan(client, auth, "Push", [bench])
    workout = await start(client, auth, program)
    item = program["items"][0]
    values = set_values(8, "80", "kg")
    assert (await save_set(client, auth, workout, item, values)).status_code == 204
    reviewed_before_append = await review_body(client)
    assert (await save_set(client, auth, workout, item, set_values(7))).status_code == 204
    finish = f"{WORKOUTS}/{workout['id']}/complete"
    assert (await write(client, auth, "POST", finish, reviewed_before_append)).status_code == 409

    draft = (await client.get(f"{WORKOUTS}/draft")).json()
    reviewed_before_edit = {"review_token": draft["review_token"]}
    performed = draft["workout"]["exercises"][0]["sets"][0]
    correction = f"{WORKOUTS}/{workout['id']}/sets/{performed['id']}"
    assert (await write(client, auth, "PATCH", correction, {**set_values(9, "82.5", "kg"), "expected": values})).status_code == 204
    assert (await write(client, auth, "POST", finish, reviewed_before_edit)).status_code == 409
    assert (await client.get(WORKOUTS)).json()["items"] == []

    completed = await write(client, auth, "POST", finish, await review_body(client))
    assert completed.status_code == 200
    sets = [entry["sets"][0] for entry in completed.json()["exercises"]]
    assert [entry["repetitions"] for entry in sets] == [9, 7]


async def test_preferred_unit_applies_to_web_loads_and_preserves_a_reps_only_correction(
    workout_client, session_factory, user_id,
):
    client = workout_client
    auth = await sign_in(client, session_factory, user_id)
    bench = await exercise(client, auth, "Bench Press")
    program = await plan(client, auth, "Push", [bench])
    workout = await start(client, auth, program)
    historical = set_values(8, "165", "lb")
    assert (await save_set(client, auth, workout, program["items"][0], historical)).status_code == 409

    internal_headers = {
        "Authorization": f"Bearer {get_settings().internal_api_token.get_secret_value()}"
    }
    seeded = await write(client, internal_headers, "POST", f"/users/{user_id}/workouts/{workout['id']}/exercises", {
        "exercise": {"kind": "existing", "exercise_id": bench}, "sets": [historical],
    })
    assert seeded.status_code == 201
    performed = seeded.json()["sets"][0]
    correction = f"{WORKOUTS}/{workout['id']}/sets/{performed['id']}"
    changed_load = {**set_values(9, "170", "lb"), "expected": historical}
    assert (await write(client, auth, "PATCH", correction, changed_load)).status_code == 409
    reps_only = {**historical, "repetitions": 9, "expected": historical}
    assert (await write(client, auth, "PATCH", correction, reps_only)).status_code == 204
    draft = (await client.get(f"{WORKOUTS}/draft")).json()
    actual = draft["workout"]["exercises"][0]["sets"][0]
    assert (actual["repetitions"], Decimal(actual["load"]["value"]), actual["load"]["unit"]) == (9, Decimal("165"), "lb")


async def test_free_start_append_validation_and_original_hashes(
    workout_client, session_factory, telegram_identity_factory, monkeypatch,
):
    client = workout_client
    subject = 72503
    user_id = await telegram_identity_factory(subject)
    auth = await sign_in(client, session_factory, user_id)
    async with session_factory.begin() as session:
        user = await session.get(AppUser, user_id)
        user.timezone = "Pacific/Kiritimati"
        user.preferred_load_unit = "lb"
    bench = await exercise(client, auth, "Bench Press")
    program = await plan(client, auth, "Push", [bench])
    start_key = str(uuid4())
    started = await write(client, auth, "POST", WORKOUTS, {}, key=start_key)
    assert started.status_code == 201, started.text
    workout = started.json()
    assert workout["performed_on"] == datetime.now(ZoneInfo("Pacific/Kiritimati")).date().isoformat()
    assert workout["program_workout"] is None and workout["exercises"] == []
    async with session_factory() as session:
        stored_hash = await session.scalar(text(
            "SELECT request_hash FROM processed_command WHERE resource_id = :workout_id"
        ), {"workout_id": UUID(workout["id"])})
    assert stored_hash == request_hash("web_start_workout", {}, {"program_workout_id": None})
    replay = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": None, "performed_on": None}, key=start_key)
    assert replay.status_code == 200 and replay.json()["id"] == workout["id"]
    blocked = await telegram_event(client, subject, "open")
    assert blocked.status_code == 409 and blocked.json()["detail"]["workout_id"] == workout["id"]
    competing = await write(client, auth, "POST", WORKOUTS, {"program_workout_id": program["id"]})
    assert competing.status_code == 409 and competing.json()["detail"]["workout_id"] == workout["id"]

    path = f"{WORKOUTS}/{workout['id']}/sets"
    for body in (
        set_values(8), {"exercise_id": bench, "program_workout_item_id": program["items"][0]["id"], **set_values(8)},
        {"exercise_id": bench, **set_values(0)}, {"exercise_id": bench, **set_values(-1)},
        {"exercise_id": bench, **set_values(8, "-1", "lb")},
        {"exercise_id": bench, **set_values(8, "10", None)},
        {"exercise_id": bench, **set_values(8, None, "lb")},
    ):
        assert (await write(client, auth, "POST", path, body)).status_code == 422
    assert (await write(client, auth, "POST", path, {"exercise_id": bench, **set_values(8, "10", "kg")})).status_code == 409
    assert (await save_set(client, auth, workout, program["items"][0], set_values(8))).status_code == 404

    foreign_id = await telegram_identity_factory(72504)
    owner_cookie = client.cookies.get(SESSION_COOKIE)
    foreign_auth = await sign_in(client, session_factory, foreign_id)
    foreign_exercise = await exercise(client, foreign_auth, "Foreign")
    assert (await write(client, foreign_auth, "POST", path, {"exercise_id": foreign_exercise, **set_values(8)})).status_code == 404
    assert (await write(client, foreign_auth, "DELETE", f"{WORKOUTS}/{workout['id']}", {})).status_code == 409
    client.cookies.set(SESSION_COOKIE, owner_cookie)
    assert (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["id"] == workout["id"]
    assert (await write(client, auth, "POST", path, {"exercise_id": foreign_exercise, **set_values(8)})).status_code == 404

    append_key = str(uuid4())
    values = {"exercise_id": bench, **set_values(8, "80", "lb")}
    attempts = await asyncio.gather(
        write(client, auth, "POST", path, values, key=append_key),
        write(client, auth, "POST", path, values, key=append_key),
    )
    assert [attempt.status_code for attempt in attempts] == [204, 204]
    assert (await write(client, auth, "POST", path, {"exercise_id": bench, **set_values(7)})).status_code == 204
    draft = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]
    assert draft["distinct_exercise_count"] == 1
    assert len(draft["exercises"]) == 2
    assert all(item["program_workout_item_id"] is None for item in draft["exercises"])
    assert draft["exercises"][1]["sets"][0]["load"] is None
    assert (await write(client, auth, "DELETE", f"{WORKOUTS}/{workout['id']}", {})).status_code == 204

    planned = await start(client, auth, program)
    assert (await write(client, auth, "POST", f"{WORKOUTS}/{planned['id']}/sets", values)).status_code == 409
    planned_key = str(uuid4())
    item = program["items"][0]
    assert (await save_set(client, auth, planned, item, set_values(8), key=planned_key)).status_code == 204
    assert (await save_set(client, auth, planned, item, set_values(8), key=planned_key)).status_code == 204


async def test_backdated_free_workout_keeps_date_through_history_and_statistics(
    workout_client, session_factory, user_id,
):
    client = workout_client
    account_zone = "Pacific/Kiritimati"
    async with session_factory.begin() as session:
        user = await session.get(AppUser, user_id)
        user.timezone = account_zone
    auth = await sign_in(client, session_factory, user_id)
    assert (await client.get("/api/auth/session")).json()["timezone"] == account_zone
    bench = await exercise(client, auth, "Bench Press")
    program = await plan(client, auth, "Push", [bench])
    today = datetime.now(ZoneInfo(account_zone)).date()
    performed_on = (today - timedelta(days=2)).isoformat()
    body = {"performed_on": performed_on}

    for invalid_body in (
        {"performed_on": "2026-02-30"},
        {"performed_on": "2026-02-01T00:00:00"},
        {"performed_on": 0},
        {"program_workout_id": program["id"], **body},
    ):
        assert (await write(client, auth, "POST", WORKOUTS, invalid_body)).status_code == 422
    key = str(uuid4())
    future = await write(client, auth, "POST", WORKOUTS, {
        "performed_on": (today + timedelta(days=2)).isoformat(),
    }, key=key)
    assert future.status_code == 422 and "future" in future.json()["detail"]["message"]
    assert (await client.get(f"{WORKOUTS}/draft")).json() is None

    response = await write(client, auth, "POST", WORKOUTS, body, key=key)
    assert response.status_code == 201, response.text
    workout = response.json()
    assert workout["performed_on"] == performed_on and workout["program_workout"] is None
    replay = await write(client, auth, "POST", WORKOUTS, body, key=key)
    assert replay.status_code == 200 and replay.json()["id"] == workout["id"]
    assert (await write(client, auth, "POST", WORKOUTS, {
        "performed_on": today.isoformat(),
    }, key=key)).status_code == 409

    draft = (await client.get(f"{WORKOUTS}/draft")).json()
    assert draft["workout"]["performed_on"] == performed_on
    path = f"{WORKOUTS}/{workout['id']}"
    saved = await write(client, auth, "POST", f"{path}/sets", {"exercise_id": bench, **set_values(8)})
    assert saved.status_code == 204
    completed = await write(client, auth, "POST", f"{path}/complete", await review_body(client))
    assert completed.status_code == 200 and completed.json()["performed_on"] == performed_on
    history = (await client.get(WORKOUTS)).json()["items"]
    assert [(item["id"], item["performed_on"]) for item in history] == [(workout["id"], performed_on)]
    stats = (await client.get(f"/api/me/exercises/{bench}/statistics")).json()
    assert [(item["performed_on"], item["set_count"]) for item in stats["series"]] == [(performed_on, 1)]


async def test_free_cross_client_undo_correction_review_and_statistics(
    workout_client, session_factory, telegram_identity_factory, monkeypatch,
):
    client = workout_client
    subject = 72505
    user_id = await telegram_identity_factory(subject)
    auth = await sign_in(client, session_factory, user_id)
    bench = await exercise(client, auth, "Bench Press")
    row = await exercise(client, auth, "Row")

    class Interpreter:
        async def interpret_exercises(self, *, text, **kwargs):
            if text == "unclear":
                return WorkoutLogInterpretation(
                    status=InterpretationStatus.NEEDS_CLARIFICATION,
                    clarification_message="Which exercise?",
                )
            return WorkoutLogInterpretation(
                status=InterpretationStatus.READY,
                exercises=(InterpretedExercise(
                    catalog_exercise_id=UUID(row), name="Row",
                    sets=(PerformedSetInput(repetitions=10),), notes="controlled",
                ),),
            )

    monkeypatch.setitem(app.dependency_overrides, get_workout_text_interpreter, Interpreter)
    opened = await telegram_event(client, subject, "open")
    assert opened.status_code == 200, opened.text
    workout = opened.json()["workout"]
    assert (await write(client, auth, "POST", WORKOUTS, {})).status_code == 409
    assert (await client.get(f"{WORKOUTS}/draft")).json()["workout"]["id"] == workout["id"]
    finish = f"{WORKOUTS}/{workout['id']}/complete"
    assert (await write(client, auth, "POST", finish, await review_body(client))).status_code == 409
    path = f"{WORKOUTS}/{workout['id']}/sets"
    assert (await write(client, {"Origin": ORIGIN}, "POST", path, {"exercise_id": bench, **set_values(8)})).status_code == 403
    clarification = await telegram_event(client, subject, "log", "unclear")
    assert clarification.status_code == 200 and clarification.json()["kind"] == "needs_clarification"
    assert (await write(client, auth, "POST", path, {"exercise_id": bench, **set_values(8)})).status_code == 204
    assert (await write(client, auth, "POST", path, {"exercise_id": bench, **set_values(7)})).status_code == 204
    undone = await telegram_event(client, subject, "undo")
    assert undone.status_code == 200, undone.text
    assert len(undone.json()["removed_exercises"]) == 1
    assert undone.json()["removed_exercises"][0]["sets"][0]["repetitions"] == 7
    assert "distinct_exercise_count" not in undone.json()["workout"]
    draft = (await client.get(f"{WORKOUTS}/draft")).json()["workout"]
    assert draft["distinct_exercise_count"] == 1 and len(draft["exercises"]) == 1
    set_id = draft["exercises"][0]["sets"][0]["id"]
    correction = f"{path}/{set_id}"
    change = {**set_values(9), "expected": set_values(8)}
    assert (await write(client, auth, "PATCH", correction, change)).status_code == 204
    assert (await write(client, auth, "PATCH", correction, change)).status_code == 409
    async with session_factory() as session:
        status = await session.scalar(text(
            "SELECT status FROM workout_log_clarification WHERE workout_id = :workout_id"
        ), {"workout_id": UUID(workout["id"])})
        assert status == "cancelled"
    reviewed = await review_body(client)
    logged = await telegram_event(client, subject, "log", "row")
    assert logged.status_code == 200, logged.text
    assert len(logged.json()["added_exercises"]) == 1
    assert (await write(client, auth, "POST", finish, reviewed)).status_code == 409
    reviewed = await review_body(client)
    key = str(uuid4())
    completed = await write(client, auth, "POST", finish, reviewed, key=key)
    assert completed.status_code == 200, completed.text
    assert completed.json()["distinct_exercise_count"] == 2
    assert (await write(client, auth, "POST", finish, reviewed, key=key)).json() == completed.json()
    assert (await write(client, auth, "POST", path, {"exercise_id": bench, **set_values(8)})).status_code == 409
    assert (await write(client, auth, "PATCH", correction, change)).status_code == 409
    history = (await client.get(WORKOUTS)).json()["items"]
    assert len(history) == 1 and history[0]["program_workout"] is None
    assert history[0]["exercises"][0]["sets"][0]["id"] == set_id
    stats = (await client.get("/api/me/statistics/overview")).json()["current"]
    assert (stats["workout_count"], stats["set_count"], stats["repetition_count"]) == (1, 2, 19)

    # Start on web, log on both clients and complete on Telegram.
    second = await write(client, auth, "POST", WORKOUTS, {})
    assert second.status_code == 201
    second_path = f"{WORKOUTS}/{second.json()['id']}/sets"
    for reps in (8, 7):
        assert (await write(client, auth, "POST", second_path, {"exercise_id": bench, **set_values(reps)})).status_code == 204
    assert (await telegram_event(client, subject, "log", "row")).status_code == 200
    finished = await telegram_event(client, subject, "complete")
    assert finished.status_code == 200, finished.text
    assert "distinct_exercise_count" not in finished.json()["workout"]
    assert len(finished.json()["workout"]["exercises"]) == 3
    history = (await client.get(WORKOUTS)).json()["items"]
    assert next(item for item in history if item["id"] == second.json()["id"])["distinct_exercise_count"] == 2
