import {afterAll, afterEach, beforeAll, describe, expect, it} from "vitest";
import {cleanup, render, screen, waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {http, HttpResponse} from "msw";
import {setupServer} from "msw/node";
import {App} from "./App";
import {setCsrf} from "./api";

const server = setupServer();
beforeAll(() => server.listen({onUnhandledRequest: "error"}));
afterEach(() => { cleanup(); server.resetHandlers(); setCsrf(null); });
afterAll(() => server.close());

const session = {user_id: "u1", email: "user@example.com", email_verified: true, csrf_token: "csrf-test", telegram_linked: false};
const exercises = [
  {id: "e1", name: "Bench Press", normalized_name: "bench press"},
  {id: "e2", name: "Barbell Row", normalized_name: "barbell row"},
];
const firstItem = {id: "i1", position: 1, exercise_name: "Bench Press", exercise_id: "e1", target_sets: 3, target_repetitions: 8, rest_seconds: 120};
const activeProgram = {id: "p2", series_id: "series-1", version: 2, day_number: 2, alias: "Upper", notes: "Strength", created_at: "2026-08-24T10:00:00Z", deactivated_at: null, active: true, items: [firstItem]};
const historicalProgram = {...activeProgram, id: "p1", version: 1, day_number: 1, alias: "Push", created_at: "2026-08-20T10:00:00Z", deactivated_at: "2026-08-24T10:00:00Z", active: false};

function renderAt(path: string) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App/></MemoryRouter></QueryClientProvider>);
}

function authenticate() {
  server.use(http.get("/api/auth/session", () => HttpResponse.json(session)));
}

describe("program management", () => {
  it("refreshes the pinned program when starting a stale version conflicts", async () => {
    authenticate();
    let reads = 0;
    let sent: unknown;
    server.use(
      http.get("/api/me/programs/series-1", () => {
        reads += 1;
        const program = reads === 1 ? activeProgram : {...activeProgram, active: false};
        return HttpResponse.json({program, versions: [program], history: []});
      }),
      http.post("/api/me/workouts", async ({request}) => {
        sent = await request.json();
        return HttpResponse.json({detail: {code: "program_workout_conflict", message: "Version is no longer active"}}, {status: 409});
      }),
    );
    renderAt("/programs/series-1?version=2");
    await userEvent.click(await screen.findByRole("button", {name: "Start workout"}));
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    expect(sent).toEqual({program_workout_id: "p2"});
    expect(await screen.findByRole("link", {name: "Restore this version"})).toBeInTheDocument();
  });

  it("switches between active and archived series without duplicating versions", async () => {
    authenticate();
    server.use(http.get("/api/me/programs", ({request}) => {
      const status = new URL(request.url).searchParams.get("status");
      return HttpResponse.json({items: status === "archived" ? [{...historicalProgram, alias: "Old Push"}] : [activeProgram]});
    }));
    renderAt("/programs");
    expect(await screen.findByRole("heading", {name: "Upper"})).toBeInTheDocument();
    expect(screen.getByText("v2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Archived"}));
    expect(await screen.findByRole("heading", {name: "Old Push"})).toBeInTheDocument();
    expect(screen.queryByRole("heading", {name: "Upper"})).not.toBeInTheDocument();
  });

  it("creates an exercise inline, reorders rows, and submits the structured prescription", async () => {
    authenticate();
    let submitted: unknown;
    const addedExercise = {id: "e3", name: "Overhead Press", normalized_name: "overhead press"};
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: exercises})),
      http.post("/api/me/exercises", async ({request}) => {
        expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
        expect(await request.json()).toEqual({name: "Overhead Press"});
        return HttpResponse.json({exercise: addedExercise, created: true}, {status: 201});
      }),
      http.post("/api/me/programs", async ({request}) => {
        expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
        submitted = await request.json();
        return HttpResponse.json({...activeProgram, items: []}, {status: 201});
      }),
      http.get("/api/me/programs/series-1", () => HttpResponse.json({program: activeProgram, versions: [activeProgram], history: []})),
    );
    renderAt("/programs/new");
    await userEvent.click(await screen.findByRole("button", {name: "Add exercise to library"}));
    await userEvent.type(screen.getByLabelText("New exercise name"), "Overhead Press");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    expect(await screen.findByDisplayValue("Overhead Press")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Add row"}));
    const selectors = screen.getAllByLabelText("Exercise");
    await userEvent.selectOptions(selectors[1]!, "e2");
    const sets = screen.getAllByLabelText("Sets");
    const repetitions = screen.getAllByLabelText("Repetitions");
    for (const input of sets) await userEvent.type(input, "3");
    for (const input of repetitions) await userEvent.type(input, "8");
    await userEvent.click(screen.getByRole("button", {name: "Move exercise 2 up"}));
    await userEvent.clear(screen.getByLabelText("Alias"));
    await userEvent.type(screen.getByLabelText("Alias"), "Upper");
    await userEvent.click(screen.getByRole("button", {name: "Create program"}));
    await waitFor(() => expect(submitted).toEqual({
      day_number: 1,
      alias: "Upper",
      notes: null,
      items: [
        {exercise_id: "e2", target_sets: 3, target_repetitions: 8, rest_seconds: null},
        {exercise_id: "e3", target_sets: 3, target_repetitions: 8, rest_seconds: null},
      ],
    }));
  });

  it("keeps editor input actionable when a program conflicts", async () => {
    authenticate();
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: exercises})),
      http.post("/api/me/programs", () => HttpResponse.json({detail: {code: "program_workout_conflict", message: "Day or alias is already used"}}, {status: 409})),
    );
    renderAt("/programs/new");
    await userEvent.click(await screen.findByRole("button", {name: "Add row"}));
    await userEvent.type(screen.getByLabelText("Alias"), "Push");
    await userEvent.type(screen.getByLabelText("Sets"), "3");
    await userEvent.type(screen.getByLabelText("Repetitions"), "8");
    await userEvent.click(screen.getByRole("button", {name: "Create program"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Day or alias is already used");
    expect(screen.getByLabelText("Alias")).toHaveValue("Push");
  });

  it("selects the canonical existing exercise after retrying inline creation", async () => {
    authenticate();
    let attempts = 0;
    server.use(
      http.get("/api/me/exercises", () => HttpResponse.json({items: exercises})),
      http.post("/api/me/exercises", () => ++attempts === 1
        ? HttpResponse.json({detail: {message: "Please retry"}}, {status: 500})
        : HttpResponse.json({exercise: exercises[0], created: false})),
    );
    renderAt("/programs/new");
    await userEvent.click(await screen.findByRole("button", {name: "Add exercise to library"}));
    await userEvent.type(screen.getByLabelText("New exercise name"), "bench press");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please retry");
    await userEvent.click(screen.getByRole("button", {name: "Save and select"}));
    expect(await screen.findByDisplayValue("Bench Press")).toBeInTheDocument();
    expect(screen.getAllByRole("option", {name: "Bench Press"})).toHaveLength(1);
  });

  it("selects a historical version, offers restore, and archives with confirmation", async () => {
    authenticate();
    let archived = false;
    server.use(
      http.get("/api/me/programs/series-1", () => HttpResponse.json({
        program: historicalProgram,
        versions: [activeProgram, historicalProgram],
        history: [{item: firstItem, latest_performed_on: null, latest_workout_notes: null, latest_occurrences: []}],
      })),
      http.delete("/api/me/programs/series-1", ({request}) => {
        expect(request.headers.get("X-CSRF-Token")).toBe("csrf-test");
        archived = true;
        return new HttpResponse(null, {status: 204});
      }),
      http.get("/api/me/programs", () => HttpResponse.json({items: []})),
    );
    renderAt("/programs/series-1?version=1");
    expect(await screen.findByRole("link", {name: "Restore this version"})).toHaveAttribute("href", "/programs/series-1/edit?version=1");
    expect(screen.getByText("No completed performance for this exercise.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Archive"}));
    expect(screen.getByRole("heading", {name: "Archive this program?"})).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Confirm archive"}));
    await waitFor(() => expect(archived).toBe(true));
    expect(await screen.findByRole("status")).toHaveTextContent("Program archived.");
  });
});
