import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from "vitest";
import {act, cleanup, render, screen, waitFor, within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {http, HttpResponse} from "msw";
import {setupServer} from "msw/node";
import {App} from "./App";
import {setCsrf, type PerformedSet, type SetValues, type WebWorkout, type WorkoutDraft} from "./api";

const server = setupServer();
beforeAll(() => server.listen({onUnhandledRequest: "error"}));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
  localStorage.clear();
  setCsrf(null);
});
afterAll(() => server.close());

const session = {user_id: "u1", email: "athlete@example.com", email_verified: true, csrf_token: "csrf-test", telegram_linked: false};
const bench = {id: "e1", name: "Bench Press", normalized_name: "bench press"};
const row = {id: "e2", name: "Barbell Row", normalized_name: "barbell row"};
const benchItem = {id: "i1", position: 1, exercise_name: bench.name, exercise_id: bench.id, target_sets: 1, target_repetitions: 8, rest_seconds: 120};
const rowItem = {id: "i2", position: 2, exercise_name: row.name, exercise_id: row.id, target_sets: 2, target_repetitions: 10, rest_seconds: null};
const program = {
  id: "version-3", series_id: "upper-plan", version: 3, day_number: 1, alias: "Upper Body", notes: null,
  active: true, created_at: "2026-12-20T08:00:00Z", deactivated_at: null, items: [benchItem, rowItem],
};
const blankWorkout: WebWorkout = {
  id: "w1", user_id: session.user_id, performed_on: "2026-12-27", status: "draft", notes: null,
  created_at: "2026-12-27T09:00:00Z", completed_at: null, program_workout: program, exercises: [],
};
const previousSet: PerformedSet = {id: "previous", set_number: 1, repetitions: 7, load: {value: "80", unit: "kg", kilograms: "80"}, notes: null};

function renderAt(path: string) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider>);
}

function mockWorkout(started = true) {
  const state: {draft: WorkoutDraft | null; completed: WebWorkout | null} = {draft: null, completed: null};
  const start = () => {
    state.draft = {workout: structuredClone(blankWorkout), previous_sets: {[benchItem.id]: [previousSet]}, preferred_load_unit: "kg", review_token: "initial"};
    return state.draft.workout;
  };
  if (started) start();

  server.use(
    http.get("/api/auth/session", () => HttpResponse.json(session)),
    http.get("/api/me/programs/upper-plan", () => HttpResponse.json({program, versions: [program], history: []})),
    http.get("/api/me/workouts/draft", () => HttpResponse.json(state.draft)),
    http.get("/api/me/workouts", () => HttpResponse.json({items: state.completed ? [state.completed] : [], next_cursor: null})),
    http.post("/api/me/workouts", async ({request}) => {
      expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
      expect(request.headers.get("Idempotency-Key")).toBeTruthy();
      expect(await request.json()).toEqual({program_workout_id: program.id});
      if (state.draft) {
        return HttpResponse.json({detail: {code: "active_workout_exists", message: "An active workout already exists"}}, {status: 409});
      }
      return HttpResponse.json(start(), {status: 201});
    }),
    http.post("/api/me/workouts/w1/complete", async ({request}) => {
      expect(request.headers.get("Idempotency-Key")).toBeTruthy();
      const body = await request.json() as {review_token: string};
      if (body.review_token !== state.draft?.review_token) {
        return HttpResponse.json({detail: {message: "The workout has changed. Review the saved sets and confirm again."}}, {status: 409});
      }
      state.completed = {...state.draft!.workout, status: "completed", completed_at: "2026-12-27T09:15:00Z"};
      state.draft = null;
      return HttpResponse.json(state.completed);
    }),
  );

  return state;
}

function encodeSet(id: string, values: SetValues): PerformedSet {
  return {
    id, set_number: 1, repetitions: values.repetitions,
    load: values.load_value !== null && values.load_unit !== null ? {
      value: values.load_value, unit: values.load_unit, kilograms: values.load_value,
    } : null,
    notes: null,
  };
}

function appendSet(draft: WorkoutDraft, itemId: string, values: SetValues) {
  const ordinal = draft.workout.exercises.length + 1;
  draft.workout.exercises.push({
    id: `performed-${ordinal}`, exercise: itemId === benchItem.id ? bench : row, position: ordinal,
    notes: null, program_workout_item_id: itemId, sets: [encodeSet(`set-${ordinal}`, values)],
  });
  draft.review_token = `sets-${ordinal}`;
}

describe("live planned workouts", () => {
  it("starts from the plan, records sets, switches exercise, and completes with a skipped item", async () => {
    const user = userEvent.setup();
    const state = mockWorkout(false);
    server.use(http.post("/api/me/workouts/w1/sets", async ({request}) => {
      expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
      expect(request.headers.get("Idempotency-Key")).toBeTruthy();
      const {program_workout_item_id: itemId, ...values} = await request.json() as SetValues & {program_workout_item_id: string};
      appendSet(state.draft!, itemId, values);
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/programs/upper-plan");
    await user.click(await screen.findByRole("button", {name: "Start workout"}));
    const weight = await screen.findByRole("textbox", {name: "Weight"});
    const reps = screen.getByRole("textbox", {name: "Reps"});
    expect(weight).toHaveValue("80");
    expect(reps).toHaveValue("7");
    await user.click(weight);
    expect(weight).toHaveValue("");
    expect(screen.getByText("80 kg × 7")).toBeInTheDocument();
    expect(reps).toHaveValue("7");
    await user.keyboard("{Enter}");
    expect(state.draft!.workout.exercises).toHaveLength(0);
    await user.tab();
    expect(weight).toHaveValue("80");
    expect(reps).toHaveValue("");
    await user.click(weight);
    await user.type(weight, "82,5");
    await user.click(screen.getByRole("button", {name: "Save set 1"}));
    expect(await screen.findByRole("button", {name: "Edit set 1, 82.5 kg × 7"})).toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: /1 of 2 · Bench Press/}));
    await user.click(screen.getByRole("button", {name: /Barbell Row.*0\/2 saved/}));
    expect(screen.getByRole("heading", {name: "Barbell Row"})).toBeInTheDocument();
    expect(screen.getByRole("textbox", {name: "Weight"})).toHaveValue("");
    await user.click(screen.getByRole("button", {name: /2 of 2 · Barbell Row/}));
    await user.click(screen.getByRole("button", {name: /Bench Press.*1\/1 saved/}));
    await user.click(screen.getByRole("button", {name: "Add another set"}));
    expect(screen.getByRole("textbox", {name: "Weight"})).toHaveValue("");
    await user.click(screen.getByRole("checkbox", {name: "Bodyweight"}));
    await user.type(screen.getByRole("textbox", {name: "Reps"}), "8");
    await user.click(screen.getByRole("button", {name: "Save set 2"}));
    expect(await screen.findByRole("button", {name: "Edit set 2, Bodyweight × 8"})).toBeInTheDocument();

    await user.click(screen.getByRole("button", {name: "Finish workout"}));
    const review = screen.getByRole("region", {name: "Workout review"});
    expect(within(review).getByText("1 exercise · 2 sets saved")).toBeInTheDocument();
    expect(within(review).getByText("Skipped")).toBeInTheDocument();
    await user.click(within(review).getByRole("button", {name: "Back to workout"}));
    expect(screen.getByRole("heading", {name: "Bench Press"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Finish workout"}));
    await user.click(screen.getByRole("button", {name: "Confirm and finish"}));
    expect(await screen.findByText("Workout completed.")).toBeInTheDocument();
    expect(await screen.findByRole("link", {name: "View plan version 3"})).toHaveAttribute("href", "/programs/upper-plan?version=3");
    expect(await screen.findByText("82.5 kg")).toBeInTheDocument();
    expect(screen.getByText("2 sets")).toBeInTheDocument();
  });

  it("resumes an existing draft from the plan and keeps the stopwatch across saves and reopening", async () => {
    const user = userEvent.setup();
    const state = mockWorkout();
    let time = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => time);
    server.use(http.post("/api/me/workouts/w1/sets", async ({request}) => {
      const {program_workout_item_id: itemId, ...values} = await request.json() as SetValues & {program_workout_item_id: string};
      expect(values).toEqual({repetitions: 7, load_value: "80", load_unit: "kg"});
      appendSet(state.draft!, itemId, values);
      return new HttpResponse(null, {status: 204});
    }));
    const view = renderAt("/programs/upper-plan");
    await user.click(await screen.findByRole("button", {name: "Start workout"}));
    await user.click(await screen.findByRole("link", {name: "Resume workout"}));
    const timer = await screen.findByRole("timer");
    expect(timer).toHaveTextContent("00:00");
    await user.click(screen.getByRole("button", {name: "Start"}));
    act(() => {
      time += 62_000;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(timer).toHaveTextContent("01:02");
    await user.click(screen.getByRole("button", {name: "Save set 1"}));
    expect(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 7"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Next exercise"}));
    expect(timer).toHaveTextContent("01:02");
    view.unmount();

    time += 3_000;
    renderAt("/workouts");
    await user.click(await screen.findByRole("link", {name: "Active workout"}));
    expect(await screen.findByRole("timer")).toHaveTextContent("01:05");
    expect(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 7"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Pause"}));
    await user.click(screen.getByRole("button", {name: "Reset"}));
    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    expect(screen.getByRole("button", {name: "Resume"})).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "Resume"}));
    await user.click(screen.getByRole("button", {name: "Reset"}));
    act(() => {
      time += 2_000;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByRole("timer")).toHaveTextContent("00:02");
  });

  it("retries a lost set response with the same key and payload", async () => {
    const state = mockWorkout();
    const requests: {key: string | null; values: unknown}[] = [];
    server.use(http.post("/api/me/workouts/w1/sets", async ({request}) => {
      const {program_workout_item_id: itemId, ...values} = await request.json() as SetValues & {program_workout_item_id: string};
      requests.push({key: request.headers.get("Idempotency-Key"), values});
      if (requests.length === 1) {
        appendSet(state.draft!, itemId, values);
        return HttpResponse.error();
      }
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/workouts/active");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", {name: "Save set 1"}));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("textbox", {name: "Weight"})).toHaveValue("80");
    expect(screen.getByRole("textbox", {name: "Weight"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Retry save"}));
    expect(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 7"})).toBeInTheDocument();
    expect(requests).toHaveLength(2);
    expect(requests[0]!.key).toBeTruthy();
    expect(requests[1]).toEqual(requests[0]);
    expect(state.draft!.workout.exercises).toHaveLength(1);
  });

  it("corrects the saved row and refreshes it when another client wins a later edit", async () => {
    const user = userEvent.setup();
    const state = mockWorkout();
    appendSet(state.draft!, benchItem.id, {repetitions: 7, load_value: "80", load_unit: "kg"});
    let editCount = 0;
    server.use(http.patch("/api/me/workouts/w1/sets/set-1", async ({request}) => {
      const {expected, ...values} = await request.json() as SetValues & {expected: SetValues};
      editCount += 1;
      expect(expected).toEqual({repetitions: 6 + (editCount === 1 ? 1 : 0), load_value: "80", load_unit: "kg"});
      state.draft!.workout.exercises[0]!.sets[0] = encodeSet("set-1", editCount === 1 ? values : {...values, repetitions: 4});
      if (editCount === 2) return HttpResponse.json({detail: {message: "The saved set changed"}}, {status: 409});
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/workouts/active");
    await user.click(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 7"}));
    const reps = screen.getByRole("textbox", {name: "Reps"});
    expect(reps).toHaveValue("7");
    await user.clear(reps);
    await user.type(reps, "6");
    await user.click(screen.getByRole("button", {name: "Save correction"}));
    await user.click(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 6"}));
    const reopened = screen.getByRole("textbox", {name: "Reps"});
    await user.clear(reopened);
    await user.type(reopened, "5");
    await user.click(screen.getByRole("button", {name: "Save correction"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("The saved set changed");
    expect(await screen.findByRole("button", {name: "Edit set 1, 80 kg × 4"})).toBeInTheDocument();
    expect(reopened).toHaveValue("5");
    expect(screen.getByRole("button", {name: "Save correction"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Edit set 1, 80 kg × 4"}));
    expect(screen.getByRole("textbox", {name: "Reps"})).toHaveValue("4");
    expect(screen.getByRole("button", {name: "Save correction"})).toBeEnabled();
  });

  it("requires a performed set to finish and confirms discard separately", async () => {
    const user = userEvent.setup();
    const state = mockWorkout();
    let discarded = false;
    server.use(http.delete("/api/me/workouts/w1", ({request}) => {
      expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
      expect(request.headers.get("Idempotency-Key")).toBeTruthy();
      discarded = true;
      state.draft = null;
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/workouts/active");
    await user.click(await screen.findByRole("button", {name: "Finish workout"}));
    expect(screen.getByRole("button", {name: "Confirm and finish"})).toBeDisabled();
    await user.click(screen.getByRole("button", {name: "Back to workout"}));
    await user.click(screen.getByRole("button", {name: "Discard workout"}));
    expect(discarded).toBe(false);
    await user.click(screen.getByRole("button", {name: "Confirm discard"}));
    await waitFor(() => expect(discarded).toBe(true));
    expect(await screen.findByText("No workouts found")).toBeInTheDocument();
  });

  it("uses the preferred unit across alternating historical units and bodyweight", async () => {
    const user = userEvent.setup();
    const state = mockWorkout();
    state.draft!.workout.program_workout!.items[0]!.target_sets = 4;
    state.draft!.previous_sets[benchItem.id] = [
      encodeSet("last-1", {repetitions: 8, load_value: "80", load_unit: "kg"}),
      encodeSet("last-2", {repetitions: 7, load_value: "165", load_unit: "lb"}),
      encodeSet("last-3", {repetitions: 5, load_value: null, load_unit: null}),
      encodeSet("last-4", {repetitions: 6, load_value: "65", load_unit: "kg"}),
    ];
    const saved: SetValues[] = [];
    server.use(http.post("/api/me/workouts/w1/sets", async ({request}) => {
      const {program_workout_item_id: itemId, ...values} = await request.json() as SetValues & {program_workout_item_id: string};
      appendSet(state.draft!, itemId, values);
      saved.push(values);
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/workouts/active");
    for (let ordinal = 1; ordinal <= 4; ordinal += 1) {
      await user.click(await screen.findByRole("button", {name: `Save set ${ordinal}`}));
      await screen.findByRole("button", {name: new RegExp(`^Edit set ${ordinal},`)});
    }
    expect(screen.queryByRole("combobox", {name: "Unit"})).not.toBeInTheDocument();
    expect(saved).toEqual([
      {repetitions: 8, load_value: "80", load_unit: "kg"},
      {repetitions: 7, load_value: "74.843", load_unit: "kg"},
      {repetitions: 5, load_value: null, load_unit: null},
      {repetitions: 6, load_value: "65", load_unit: "kg"},
    ]);
  });

  it("keeps input through switching and the review, and rejects a stale review before reconfirming", async () => {
    const user = userEvent.setup();
    const state = mockWorkout();
    appendSet(state.draft!, benchItem.id, {repetitions: 7, load_value: "165", load_unit: "lb"});
    let corrected: unknown;
    server.use(http.patch("/api/me/workouts/w1/sets/set-1", async ({request}) => {
      corrected = await request.json();
      return new HttpResponse(null, {status: 204});
    }));
    renderAt("/workouts/active");
    await user.click(await screen.findByRole("button", {name: "Edit set 1, 74.843 kg × 7"}));
    expect(screen.getByRole("textbox", {name: "Weight"})).toHaveFocus();
    const reps = screen.getByRole("textbox", {name: "Reps"});
    await user.clear(reps);
    await user.type(reps, "11");
    await user.click(screen.getByRole("button", {name: /1 of 2 · Bench Press/}));
    await user.click(screen.getByRole("button", {name: /Barbell Row.*0\/2 saved/}));
    await user.click(screen.getByRole("button", {name: /2 of 2 · Barbell Row/}));
    await user.click(screen.getByRole("button", {name: /Bench Press.*1\/1 saved/}));
    await user.click(screen.getByRole("button", {name: "Finish workout"}));
    await user.click(screen.getByRole("button", {name: "Back to workout"}));
    expect(screen.getByRole("textbox", {name: "Reps"})).toHaveValue("11");
    await user.click(screen.getByRole("button", {name: "Save correction"}));
    await waitFor(() => expect(corrected).toEqual({
      repetitions: 11, load_value: "165", load_unit: "lb", expected: {repetitions: 7, load_value: "165", load_unit: "lb"},
    }));
    await user.click(await screen.findByRole("button", {name: "Finish workout"}));
    appendSet(state.draft!, rowItem.id, {repetitions: 6, load_value: null, load_unit: null});
    await user.click(screen.getByRole("button", {name: "Confirm and finish"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Review the saved sets and confirm again");
    expect(await screen.findByText("2 exercises · 2 sets saved")).toBeInTheDocument();
    expect(state.completed).toBeNull();
    await user.click(screen.getByRole("button", {name: "Confirm and finish"}));
    expect(await screen.findByText("Workout completed.")).toBeInTheDocument();
  });
});
