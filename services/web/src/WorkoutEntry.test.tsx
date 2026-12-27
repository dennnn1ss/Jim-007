import {afterAll, afterEach, beforeAll, describe, expect, it} from "vitest";
import {useState} from "react";
import {cleanup, render, screen, waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter, Route, Routes} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {http, HttpResponse} from "msw";
import {setupServer} from "msw/node";
import {ExercisePicker} from "./ExercisePicker";
import {orderExercises} from "./exerciseOrder";
import {StartWorkoutButton, WorkoutEntryAction} from "./WorkoutEntry";
import {WorkoutCard} from "./History";
import type {Exercise, ProgramVersion, WebWorkout} from "./api";

const server = setupServer();
beforeAll(() => server.listen({onUnhandledRequest: "error"}));
afterEach(() => {cleanup(); server.resetHandlers(); sessionStorage.clear();});
afterAll(() => server.close());

const exercise = (id: string, name: string): Exercise => ({id, name, normalized_name: name.toLowerCase()});
const a = exercise("a", "Bench Press");
const b = exercise("b", "Deadlift");
const c = exercise("c", "Curl");
const d = exercise("d", "Squat");
const occurrence = (id: string, position: number, entry: Exercise) => ({
  id, position, exercise: entry, program_workout_item_id: null, notes: `Note ${id}`,
  sets: [{id: `set-${id}`, set_number: 1, repetitions: 8, load: null, notes: `Set note ${id}`}],
});
const workout: WebWorkout = {
  id: "w", user_id: "u", performed_on: "2026-12-01", status: "completed", notes: null,
  created_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T11:00:00Z", program_workout: null,
  exercises: [occurrence("1", 1, a), occurrence("2", 2, b), occurrence("3", 3, a)],
};
const program: ProgramVersion = {id: "p", series_id: "series", version: 1, day_number: 1, alias: "Push", notes: null, created_at: "", deactivated_at: null, active: true, items: []};

function renderEntry(element: React.ReactNode) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter><Routes>
    <Route path="/" element={element} />
    <Route path="/workouts/active" element={<h1>Active route</h1>} />
  </Routes></MemoryRouter></QueryClientProvider>);
}

describe("workout entry", () => {
  it("checks availability before starting, then sends a free start and navigates", async () => {
    let body: unknown;
    server.use(
      http.get("/api/me/workouts/draft", () => HttpResponse.json(null)),
      http.post("/api/me/workouts", async ({request}) => {
        body = await request.json();
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        return HttpResponse.json(workout);
      }),
    );
    renderEntry(<WorkoutEntryAction />);
    expect(screen.queryByRole("button", {name: "Start workout"})).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", {name: "Start workout"}));
    expect(await screen.findByRole("heading", {name: "Active route"})).toBeInTheDocument();
    expect(body).toEqual({});
  });

  it.each([null, {...workout, program_workout: {id: "p", series_id: "series", version: 1, day_number: 1, alias: "Push", notes: null, active: true, items: []}}])(
    "offers resume for an existing draft in either mode", async plan => {
      server.use(http.get("/api/me/workouts/draft", () => HttpResponse.json({workout: {...workout, status: "draft", program_workout: plan}, previous_sets: {}, preferred_load_unit: "kg", review_token: "r"})));
      renderEntry(<WorkoutEntryAction />);
      expect(await screen.findByRole("link", {name: "Resume workout"})).toHaveAttribute("href", "/workouts/active");
      expect(screen.queryByRole("button", {name: "Start workout"})).not.toBeInTheDocument();
    },
  );

  it("retries a failed availability check", async () => {
    let calls = 0;
    server.use(http.get("/api/me/workouts/draft", () => ++calls === 1 ? new HttpResponse(null, {status: 500}) : HttpResponse.json(null)));
    renderEntry(<WorkoutEntryAction />);
    await userEvent.click(await screen.findByRole("button", {name: "Try again"}));
    expect(await screen.findByRole("button", {name: "Start workout"})).toBeInTheDocument();
  });

  it("offers resume after a concurrent start and refreshes the draft", async () => {
    let calls = 0;
    server.use(
      http.get("/api/me/workouts/draft", () => ++calls === 1 ? HttpResponse.json(null) : HttpResponse.json({workout})),
      http.post("/api/me/workouts", () => HttpResponse.json({detail: {code: "active_workout_exists", message: "Already active"}}, {status: 409})),
    );
    renderEntry(<WorkoutEntryAction />);
    await userEvent.click(await screen.findByRole("button", {name: "Start workout"}));
    expect(await screen.findByRole("link", {name: "Resume workout"})).toBeInTheDocument();
    await waitFor(() => expect(calls).toBeGreaterThan(1));
  });

  it("reuses the planned request key after an uncertain result and refreshes stale versions", async () => {
    const keys: Array<string | null> = [];
    const bodies: unknown[] = [];
    server.use(http.post("/api/me/workouts", async ({request}) => {
      keys.push(request.headers.get("Idempotency-Key"));
      bodies.push(await request.json());
      return keys.length === 1 ? new HttpResponse(null, {status: 500}) : HttpResponse.json(workout);
    }));
    renderEntry(<StartWorkoutButton program={program} />);
    await userEvent.click(screen.getByRole("button", {name: "Start workout"}));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Start workout"}));
    expect(await screen.findByRole("heading", {name: "Active route"})).toBeInTheDocument();
    expect(keys[0]).toBe(keys[1]);
    expect(bodies).toEqual([{program_workout_id: "p"}, {program_workout_id: "p"}]);
  });
});

describe("exercise picker", () => {
  it("orders recent unique owned exercises by reverse occurrence order and remaining alphabetically", () => {
    expect(orderExercises([d, c, b, a], [workout], "")).toEqual({recent: [a, b], remaining: [c, d]});
    expect(orderExercises([d, c, b, a], [workout], "  curl ")).toEqual({recent: [], remaining: [c]});
    expect(orderExercises([c, a], [workout], "")).toEqual({recent: [a], remaining: [c]});
  });

  it("selects a searched exercise even when recent history fails", async () => {
    let selected: Exercise | undefined;
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: [a, b, c]})),
      http.get("/api/me/workouts", () => new HttpResponse(null, {status: 500})),
    );
    renderEntry(<ExercisePicker onSelect={value => {selected = value;}} onCancel={() => {}} />);
    const search = screen.getByRole("searchbox", {name: "Search exercises"});
    expect(search).toHaveFocus();
    await userEvent.type(search, "dead");
    await userEvent.click(await screen.findByRole("button", {name: "Deadlift"}));
    expect(selected).toEqual(b);
  });

  it("creates or selects the canonical existing exercise and retries an error", async () => {
    let selected: Exercise | undefined;
    let calls = 0;
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: [a]})),
      http.get("/api/me/workouts", () => HttpResponse.json({items: [], next_cursor: null})),
      http.post("/api/me/exercises", async ({request}) => {
        expect(await request.json()).toEqual({name: "bench press"});
        return ++calls === 1 ? HttpResponse.json({detail: {message: "Try later"}}, {status: 500})
          : HttpResponse.json({exercise: a, created: false});
      }),
    );
    renderEntry(<ExercisePicker onSelect={value => {selected = value;}} onCancel={() => {}} />);
    await userEvent.click(screen.getByRole("button", {name: "Create exercise"}));
    await userEvent.type(screen.getByRole("textbox", {name: "New exercise name"}), "bench press");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try later");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    await waitFor(() => expect(selected).toEqual(a));
  });

  it("retries catalog loading and cancels without selecting", async () => {
    let calls = 0;
    let selected = false;
    let cancelled = false;
    server.use(
      http.get("/api/me/exercises", () => ++calls === 1 ? new HttpResponse(null, {status: 500}) : HttpResponse.json({items: []})),
      http.get("/api/me/workouts", () => HttpResponse.json({items: [], next_cursor: null})),
    );
    renderEntry(<ExercisePicker onSelect={() => {selected = true;}} onCancel={() => {cancelled = true;}} />);
    await userEvent.click(await screen.findByRole("button", {name: "Try again"}));
    expect(await screen.findByText("Your exercise library is empty.")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(cancelled).toBe(true);
    expect(selected).toBe(false);
  });

  it("returns keyboard focus to the opener when the picker closes", async () => {
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: []})),
      http.get("/api/me/workouts", () => HttpResponse.json({items: [], next_cursor: null})),
    );
    function PickerHarness() {
      const [open, setOpen] = useState(false);
      return <><button onClick={() => setOpen(true)}>Open picker</button>
        {open && <ExercisePicker onSelect={() => setOpen(false)} onCancel={() => setOpen(false)} />}</>;
    }
    renderEntry(<PickerHarness />);
    const opener = screen.getByRole("button", {name: "Open picker"});
    await userEvent.click(opener);
    expect(screen.getByRole("searchbox", {name: "Search exercises"})).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

  it("prevents selection during creation and ignores selection after the picker unmounts", async () => {
    let finish!: () => void;
    const delayed = new Promise<void>(resolve => {finish = resolve;});
    const created = exercise("c", "Curl");
    const selections: Exercise[] = [];
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: [a, b]})),
      http.get("/api/me/workouts", () => HttpResponse.json({items: [], next_cursor: null})),
      http.post("/api/me/exercises", async () => {
        await delayed;
        return HttpResponse.json({exercise: created, created: true});
      }),
    );
    function PickerHarness() {
      const [open, setOpen] = useState(true);
      return <>
        <button onClick={() => setOpen(current => !current)}>{open ? "Leave picker" : "Open picker"}</button>
        {open && <ExercisePicker onSelect={value => {selections.push(value); setOpen(false);}}
          onCancel={() => setOpen(false)} />}
      </>;
    }
    renderEntry(<PickerHarness />);
    await screen.findByRole("button", {name: "Deadlift"});
    await userEvent.click(screen.getByRole("button", {name: "Create exercise"}));
    await userEvent.type(screen.getByRole("textbox", {name: "New exercise name"}), "Curl");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    expect(await screen.findByRole("button", {name: "Saving."})).toBeDisabled();
    expect(screen.getByRole("button", {name: "Deadlift"})).toBeDisabled();
    expect(screen.getByRole("button", {name: "Cancel"})).toBeDisabled();
    await userEvent.click(screen.getByRole("button", {name: "Leave picker"}));
    await userEvent.click(screen.getByRole("button", {name: "Open picker"}));
    finish();
    await screen.findByRole("button", {name: "Curl"});
    expect(screen.getByRole("heading", {name: "Add exercise"})).toBeInTheDocument();
    expect(selections).toEqual([]);
  });
});

it("groups free history by catalog identity and retains occurrence and set notes", async () => {
  renderEntry(<WorkoutCard workout={workout} defaultOpen />);
  expect(screen.getByText("2 exercises")).toBeInTheDocument();
  expect(screen.getAllByRole("link", {name: "Bench Press"})).toHaveLength(1);
  expect(screen.getByText("Note 1")).toBeInTheDocument();
  expect(screen.getByText("Note 3")).toBeInTheDocument();
  expect(screen.getByText("Set note 3")).toBeInTheDocument();
});
