import {useEffect, useRef, useState} from "react";
import {Link, useNavigate} from "react-router-dom";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
  ApiError, type Exercise, type PerformedSet, type SetValues, type WebWorkout, type WorkoutDraft,
  type WorkoutSetReference, historyApi, workoutApi, workoutDraftKey,
} from "./api";
import {LoadingCards, QueryError} from "./History";
import {formatDate} from "./date";
import {ExercisePicker} from "./ExercisePicker";
import {StartWorkoutButton} from "./WorkoutEntry";
import {WorkoutSetForm, type SetEntry} from "./WorkoutSetForm";
import {WorkoutStopwatch} from "./WorkoutStopwatch";
import {
  clearWorkoutStopwatch, formatWorkoutLoad, freeExerciseGroup, groupWorkoutExercises, newWorkoutCommandKey,
  numberOccurrenceSets, programVersionPath,
  type WorkoutExerciseGroup,
} from "./workoutView";

export function ActiveWorkoutPage() {
  const query = useQuery({
    queryKey: workoutDraftKey,
    queryFn: workoutApi.draft,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const lastWorkout = useRef<WebWorkout | null>(null);
  useEffect(() => {
    if (query.data === undefined) return;
    const workout = query.data?.workout ?? null;
    if (lastWorkout.current && workout?.id !== lastWorkout.current.id) {
      clearWorkoutStopwatch(lastWorkout.current);
    }
    lastWorkout.current = workout;
  }, [query.data]);

  if (query.isLoading) return <section className="mx-auto max-w-5xl px-4 py-8"><LoadingCards /></section>;
  if (query.data === undefined && query.error) {
    return <section className="mx-auto max-w-5xl px-4 py-8"><QueryError error={query.error} retry={() => void query.refetch()} /></section>;
  }
  if (!query.data) {
    return (
      <section className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <div className="card space-y-4">
          <h1 className="text-3xl font-extrabold">No active workout</h1>
          <p className="text-moss">Start a free workout or open a program to log your sets.</p>
          <div className="flex flex-wrap items-end gap-2">
            <StartWorkoutButton checking={query.isFetching} />
            <Link className="button-secondary" to="/programs">View programs</Link>
            <Link className="button-secondary" to="/workouts">Workout history</Link>
          </div>
        </div>
      </section>
    );
  }
  return (
    <WorkoutLogger
      key={query.data.workout.id}
      draft={query.data}
      refreshFailed={query.isRefetchError}
      refresh={() => void query.refetch()}
    />
  );
}

type WorkoutAction =
  | {kind: "save"; reference: WorkoutSetReference; groupId: string; entryKey: string; ordinal: number; values: SetValues}
  | {kind: "correct"; setId: string; groupId: string; entryKey: string; values: SetValues; expected: SetValues}
  | {kind: "complete"; reviewToken: string}
  | {kind: "discard"};

type SaveAttempt = {action: Extract<WorkoutAction, {kind: "save"}>; key: string};
const emptyEntry: SetEntry = {};

function readSaveAttempt(key: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as
      (SaveAttempt & {action: SaveAttempt["action"] & {itemId?: string}}) | null;
    if (saved?.action.kind !== "save" || typeof saved.key !== "string") return null;
    // Older clients stored a planned item directly on the action.
    if (!saved.action.reference && saved.action.itemId) {
      const {itemId, ...action} = saved.action;
      return {...saved, action: {...action, reference: {kind: "plan" as const, itemId}, groupId: itemId}};
    }
    return saved.action.reference ? saved : null;
  } catch {
    return null;
  }
}

function unknownOutcome(error: Error) {
  return !(error instanceof ApiError) || error.status === 408 || error.status >= 500;
}

function revealPrimaryAction(container: HTMLElement | null) {
  const action = container?.querySelector("[data-workout-action]");
  const stopwatch = document.querySelector("aside[aria-label='Workout stopwatch']")?.getBoundingClientRect();
  if (action && stopwatch?.height && action.getBoundingClientRect().bottom + 12 > stopwatch.top) {
    action.scrollIntoView({block: "center"});
  }
}

function performedValues(set: PerformedSet): SetValues {
  return {repetitions: set.repetitions, load_value: set.load?.value ?? null, load_unit: set.load?.unit ?? null};
}

function description(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function WorkoutLogger({draft, refreshFailed, refresh}: {draft: WorkoutDraft; refreshFailed: boolean; refresh: () => void}) {
  const {workout} = draft;
  const program = workout.program_workout;
  const [localExercises, setLocalExercises] = useState<Exercise[]>([]);
  const groups = groupWorkoutExercises(workout);
  if (!program) {
    for (const exercise of localExercises) {
      const local = freeExerciseGroup(exercise);
      if (!groups.some(group => group.id === local.id)) groups.push(local);
    }
  }
  const planned = groups.filter(group => group.item);
  const [selectedId, setSelectedId] = useState(groups[0]?.id);
  const selected = groups.find(group => group.id === selectedId) ?? groups[0];
  const selectedIndex = selected?.item ? planned.indexOf(selected) : -1;
  const next = selectedIndex >= 0 ? planned[selectedIndex + 1] : undefined;
  const ordinal = (selected?.sets.length ?? 0) + 1;
  const [mode, setMode] = useState<"log" | "pick" | "review" | "discard">("log");
  const selectedExerciseId = !program ? selected?.exercise?.id : undefined;
  const latest = useQuery({
    queryKey: ["exercise-history", selectedExerciseId, "latest-reference"],
    queryFn: () => historyApi.exerciseHistory(selectedExerciseId!, 1),
    enabled: !!selectedExerciseId && mode === "log",
    refetchOnWindowFocus: "always",
  });
  const historicalSets = numberOccurrenceSets(
    latest.data && latest.data.exercise.id === selectedExerciseId ? latest.data.items[0]?.occurrences ?? [] : [],
  ).flatMap(occurrence => occurrence.sets);
  const previous = selected?.item ? draft.previous_sets[selected.item.id]?.[ordinal - 1] : historicalSets[ordinal - 1];
  const [listOpen, setListOpen] = useState(false);
  const [extraSets, setExtraSets] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, PerformedSet>>({});
  const editing = selected ? edits[selected.id] : undefined;
  const [entries, setEntries] = useState<Record<string, SetEntry>>({});
  const entryKey = editing ? `edit:${editing.id}` : program ? `new:${selected?.id}` : `new:${selected?.id}:${ordinal}`;
  const [notice, setNotice] = useState("");
  const [conflictedSet, setConflictedSet] = useState<string>();
  const editConflict = !!editing && editing.id === conflictedSet;
  const [review, setReview] = useState<WorkoutDraft | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const logCard = useRef<HTMLElement>(null);
  const reviewCard = useRef<HTMLElement>(null);
  const returnScroll = useRef<number | null>(null);
  const retryKeys = useRef(new Map<string, string>());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const attemptStorageKey = `jim007.pending-set:${workout.user_id}:${workout.id}`;
  const [pendingSave, setPendingSave] = useState(() => readSaveAttempt(attemptStorageKey));

  const recordAttempt = (attempt: SaveAttempt | null) => {
    setPendingSave(attempt);
    try {
      if (attempt) sessionStorage.setItem(attemptStorageKey, JSON.stringify(attempt));
      else sessionStorage.removeItem(attemptStorageKey);
    } catch {
      // The workout screen can keep the pending attempt in memory.
    }
  };
  const clearEntry = (key: string) => setEntries(current => {
    const nextEntries = {...current};
    delete nextEntries[key];
    return nextEntries;
  });
  const closeEdit = (groupId: string) => setEdits(current => {
    const nextEdits = {...current};
    delete nextEdits[groupId];
    return nextEdits;
  });

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (mode === "log" && returnScroll.current !== null) {
        if (window.scrollY !== returnScroll.current) window.scrollTo({top: returnScroll.current});
        returnScroll.current = null;
      }
      if (mode === "review") {
        reviewCard.current?.querySelector("h2")?.focus({preventScroll: true});
        revealPrimaryAction(reviewCard.current);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode, review?.review_token]);

  const mutation = useMutation({
    mutationFn: async ({action, key}: {action: WorkoutAction; signature: string; key: string}) => {
      switch (action.kind) {
        case "save": return workoutApi.saveSet(workout.id, action.reference, action.values, key);
        case "correct": return workoutApi.correctSet(workout.id, action.setId, action.values, action.expected, key);
        case "complete": return workoutApi.complete(workout.id, action.reviewToken, key);
        case "discard": return workoutApi.discard(workout.id, key);
      }
    },
    onSuccess: async (_, {action, signature}) => {
      retryKeys.current.delete(signature);
      if (action.kind === "save" || action.kind === "correct") {
        await queryClient.invalidateQueries({queryKey: workoutDraftKey});
        clearEntry(action.entryKey);
        if (action.kind === "save") recordAttempt(null);
        else closeEdit(action.groupId);
        setNotice(action.kind === "save" ? `Set ${action.ordinal} saved.` : "Correction saved.");
        setConflictedSet(undefined);
        if (action.kind === "save" && action.reference.kind === "plan") {
          setExtraSets(current => ({...current, [action.groupId]: false}));
        }
        window.requestAnimationFrame(() => {
          titleRef.current?.focus({preventScroll: true});
          revealPrimaryAction(logCard.current);
        });
        return;
      }
      clearWorkoutStopwatch(workout);
      queryClient.setQueryData<WorkoutDraft | null>(workoutDraftKey, current => current?.workout.id === workout.id ? null : current);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ["workouts"]}),
        queryClient.invalidateQueries({queryKey: ["statistics"]}),
        queryClient.invalidateQueries({queryKey: ["exercise-history"]}),
        queryClient.invalidateQueries({queryKey: ["exercise-statistics"]}),
        queryClient.invalidateQueries({queryKey: ["program"]}),
      ]);
      navigate(action.kind === "complete" ? `/workouts?completed=${workout.id}` : "/workouts", {replace: true});
    },
    onError: async (error, {action}) => {
      if (action.kind === "save" && !unknownOutcome(error)) recordAttempt(null);
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        if (action.kind === "correct") setConflictedSet(action.setId);
        await queryClient.invalidateQueries({queryKey: workoutDraftKey});
        if (action.kind === "complete") {
          const current = queryClient.getQueryData<WorkoutDraft | null>(workoutDraftKey);
          if (current?.workout.id === workout.id) setReview(current);
        }
      }
    },
  });

  const perform = (action: WorkoutAction) => {
    if (mutation.isPending || refreshFailed || pendingSave) return;
    const signature = JSON.stringify(action);
    const key = retryKeys.current.get(signature) ?? newWorkoutCommandKey();
    retryKeys.current.set(signature, key);
    if (action.kind === "save") recordAttempt({action, key});
    mutation.mutate({action, signature, key});
  };
  const cancelEdit = () => {
    if (!selected || !editing) return;
    clearEntry(entryKey);
    closeEdit(selected.id);
    if (editing.id === conflictedSet) setConflictedSet(undefined);
    mutation.reset();
  };
  const select = (group: WorkoutExerciseGroup) => {
    setSelectedId(group.id);
    setListOpen(false);
    setNotice("");
    mutation.reset();
  };
  const save = (values: SetValues) => {
    if (editing && selected) {
      perform({kind: "correct", setId: editing.id, groupId: selected.id, entryKey, expected: performedValues(editing), values});
    } else if (selected?.item || (!program && selected?.exercise)) {
      const reference: WorkoutSetReference = selected.item
        ? {kind: "plan", itemId: selected.item.id}
        : {kind: "exercise", exerciseId: selected.exercise!.id};
      perform({kind: "save", reference, groupId: selected.id, entryKey, ordinal, values});
    }
  };
  const selectExercise = (exercise: Exercise) => {
    const group = freeExerciseGroup(exercise);
    setLocalExercises(current => current.some(item => item.id === exercise.id) ? current : [...current, exercise]);
    setSelectedId(group.id);
    setMode("log");
    setListOpen(false);
    setNotice("");
    mutation.reset();
    window.requestAnimationFrame(() => titleRef.current?.focus({preventScroll: true}));
  };
  const startEdit = (set: PerformedSet) => {
    if (!selected) return;
    if (set.id === conflictedSet) {
      clearEntry(`edit:${set.id}`);
      setConflictedSet(undefined);
    }
    setEdits(current => ({...current, [selected.id]: set}));
    setNotice("");
    mutation.reset();
  };
  const changeMode = (value: typeof mode) => {
    if (mode === "log") returnScroll.current = window.scrollY;
    if (value === "review") setReview(draft);
    setNotice("");
    setMode(value);
    setListOpen(false);
    mutation.reset();
  };
  const reviewedGroups = review ? groupWorkoutExercises(review.workout).filter(group => !!program || group.sets.length > 0) : [];
  const setCount = reviewedGroups.reduce((count, group) => count + group.sets.length, 0);
  const exerciseCount = !program
    ? review?.workout.distinct_exercise_count ?? reviewedGroups.length
    : reviewedGroups.filter(group => group.sets.length > 0).length;
  const showForm = !!editing || (!!selected && !program) || !!selected?.item && (ordinal <= selected.item.target_sets || extraSets[selected.id]);
  const busy = mutation.isPending;
  const locked = busy || !!pendingSave;
  const retrySave = () => {
    if (!pendingSave || busy) return;
    mutation.mutate({...pendingSave, signature: JSON.stringify(pendingSave.action)});
  };
  const closePicker = () => {
    setMode("log");
    window.requestAnimationFrame(() => titleRef.current?.focus({preventScroll: true}));
  };

  return (
    <section className="mx-auto max-w-5xl px-4 pt-6 pb-[calc(8rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{formatDate(workout.performed_on)}</p>
          <h1 className="mt-1 text-3xl font-extrabold sm:text-4xl">{program?.alias ?? "Free workout"}</h1>
        </div>
        {program && <Link className="min-h-11 content-center text-sm font-bold underline" to={programVersionPath(program)}>View plan version {program.version}</Link>}
      </header>

      {refreshFailed && (
        <div role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-red-800">
          <p>The draft could not be refreshed.</p>
          <button type="button" className="mt-2 text-sm font-bold underline" onClick={refresh}>Refresh workout</button>
        </div>
      )}
      {mutation.error && !pendingSave && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-red-800">{mutation.error.message}</p>}
      {pendingSave && !busy && (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-red-800">
          <p>Set {pendingSave.action.ordinal} could not be confirmed. Retry the original save before logging another set.</p>
          <button type="button" className="button-secondary" onClick={retrySave}>Retry save</button>
        </div>
      )}
      {notice && <p role="status" className="sr-only">{notice}</p>}

      {mode === "pick" && <div className="mt-5">
        <ExercisePicker onSelect={selectExercise} onCancel={closePicker} />
      </div>}

      {mode === "log" && (
        <>
          {selected && (
            <div className="mt-5">
              <button
                type="button"
                className="button-secondary w-full justify-between sm:w-auto sm:gap-8"
                aria-expanded={listOpen}
                aria-controls="workout-exercise-list"
                disabled={locked}
                onClick={() => setListOpen(open => !open)}
              >
                {selectedIndex >= 0 ? `${selectedIndex + 1} of ${planned.length} · ` : ""}{selected.name}
                <span aria-hidden="true">{listOpen ? "▴" : "▾"}</span>
              </button>
              {listOpen && (
                <ul id="workout-exercise-list" aria-label="Workout exercises" className="mt-2 grid gap-1 rounded-2xl border border-ink/15 bg-white p-2 sm:max-w-lg">
                  {groups.map(group => (
                    <li key={group.id}>
                      <button type="button" disabled={locked} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 text-left hover:bg-cream"
                        aria-current={group.id === selected.id ? "true" : undefined} onClick={() => select(group)}>
                        <span className="font-bold">{group.item && <span className="mr-2 text-moss">{group.item.position}.</span>}{group.name}</span>
                        <span className="shrink-0 text-sm text-moss">{group.sets.length}{group.item ? `/${group.item.target_sets}` : ""} saved</span>
                      </button>
                    </li>
                  ))}
                  {!program && <li><button type="button" className="button-secondary mt-1 w-full" disabled={locked}
                    onClick={() => changeMode("pick")}>Add exercise</button></li>}
                </ul>
              )}
            </div>
          )}
          <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-6">
            <article ref={logCard} className="card p-4 sm:p-6">
              <h2 ref={titleRef} tabIndex={-1} className="text-2xl font-extrabold outline-none">{selected?.name ?? "Workout log"}</h2>
              {selected?.item && (
                <p className="mt-1 text-sm text-moss">
                  Target {selected.item.target_sets} × {selected.item.target_repetitions}{selected.item.rest_seconds ? ` · Rest ${selected.item.rest_seconds} s` : ""}
                </p>
              )}
              {!program && selected && latest.isLoading && <p role="status" className="mt-2 text-sm text-moss">Loading previous performance.</p>}
              {!program && selected && latest.error && <div role="status" className="mt-2 text-sm text-moss">
                <p>Previous performance could not be loaded. You can enter a set manually.</p>
                <button type="button" className="min-h-11 font-bold underline" onClick={() => void latest.refetch()}>Retry history</button>
              </div>}
              {showForm && selected && (
                <div className="mt-5 border-t border-ink/10 pt-4">
                  <WorkoutSetForm
                    key={editing ? entryKey : `${entryKey}:${ordinal}`}
                    ordinal={editing?.set_number ?? ordinal}
                    unit={draft.preferred_load_unit}
                    previous={editing ? undefined : previous}
                    editing={editing}
                    values={entries[entryKey] ?? emptyEntry}
                    busy={busy}
                    blocked={refreshFailed || editConflict || !!pendingSave}
                    onChange={values => setEntries(current => ({...current, [entryKey]: values}))}
                    onSave={save}
                    onCancel={cancelEdit}
                  />
                  {editConflict && <p className="mt-2 text-sm text-moss">{selected.sets.some(set => set.id === editing?.id)
                    ? "Open the saved set again to use its latest values."
                    : "This set was removed. Cancel the edit to return to the workout."}</p>}
                </div>
              )}
              {selected?.item && !showForm && (
                <div className="mt-5 flex flex-wrap gap-2">
                  <button type="button" className="button-secondary" data-workout-action={next ? undefined : true} disabled={locked} onClick={() => {
                    setExtraSets(current => ({...current, [selected.id]: true}));
                    setNotice("");
                  }}>Add another set</button>
                  {next && <button type="button" data-workout-action className="button" disabled={locked} onClick={() => select(next)}>Next exercise</button>}
                </div>
              )}
              {!selected && (!program ? <div className="mt-3 space-y-3">
                <p className="text-moss">Add an exercise to start logging sets.</p>
                <button type="button" className="button" disabled={locked} onClick={() => changeMode("pick")}>Add exercise</button>
              </div> : <p className="mt-2 text-moss">There are no saved sets in this draft.</p>)}
              {!program && selected && <button type="button" className="button-secondary mt-4" disabled={locked}
                onClick={() => changeMode("pick")}>Add exercise</button>}
            </article>
            {selected && (
              <section className="card p-4 sm:p-6" aria-labelledby="saved-sets">
                <h3 id="saved-sets" className="text-xl font-extrabold">Saved sets</h3>
                {selected.sets.length ? (
                  <ul className="mt-3 divide-y divide-ink/10">
                    {selected.sets.map(set => (
                      <li key={set.id}>
                        <button type="button" className="flex min-h-12 w-full items-center justify-between gap-2 px-2 text-left hover:bg-cream"
                          aria-label={`Edit set ${set.set_number}, ${formatWorkoutLoad(set, draft.preferred_load_unit)} × ${set.repetitions}`} disabled={locked} onClick={() => startEdit(set)}>
                          <span className="text-sm text-moss">Set {set.set_number}</span>
                          <strong className="text-sm">{formatWorkoutLoad(set, draft.preferred_load_unit)} × {set.repetitions}</strong>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-moss">No sets saved for this exercise.</p>}
              </section>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <button type="button" className="min-h-11 text-sm font-bold text-red-800 underline" disabled={locked} onClick={() => changeMode("discard")}>Discard workout</button>
            <button type="button" className="button-secondary" disabled={locked} onClick={() => changeMode("review")}>Finish workout</button>
          </div>
        </>
      )}

      {mode === "review" && (
        <section ref={reviewCard} className="card mt-5 max-w-2xl" aria-labelledby="workout-review">
          <h2 id="workout-review" tabIndex={-1} className="text-2xl font-extrabold outline-none">Workout review</h2>
          <p className="mt-2 text-sm text-moss">{description(exerciseCount, "exercise")} · {description(setCount, "set")} saved</p>
          <ul className="mt-4 divide-y divide-ink/10">
            {reviewedGroups.map(group => (
              <li key={group.id} className="py-3 text-sm">
                {group.sets.length ? (
                  <details>
                    <summary className="flex cursor-pointer items-center justify-between gap-3 font-bold"><span>{group.name}</span><span className="shrink-0 text-moss">{description(group.sets.length, "set")} <span aria-hidden="true">▾</span></span></summary>
                    <ul className="mt-2 space-y-1 text-moss">
                      {group.sets.map(set => <li key={set.id}>Set {set.set_number} · {formatWorkoutLoad(set, review?.preferred_load_unit)} × {set.repetitions}</li>)}
                    </ul>
                  </details>
                ) : <div className="flex items-center justify-between gap-3"><span className="font-bold">{group.name}</span><span className="text-moss">Skipped</span></div>}
              </li>
            ))}
          </ul>
          {!setCount && <p className="mt-3 text-sm text-moss">Save at least one set before finishing.</p>}
          {Object.values(entries).some(entry => Object.keys(entry).length > 0) && <p className="mt-3 text-sm text-moss">Only saved sets are included. Go back to save your edits.</p>}
          <div className="mt-6 flex flex-wrap gap-2">
            <button type="button" className="button-secondary" disabled={busy} onClick={() => changeMode("log")}>Back to workout</button>
            <button type="button" data-workout-action className="button scroll-mb-28" disabled={!review || !setCount || locked || refreshFailed}
              onClick={() => review && perform({kind: "complete", reviewToken: review.review_token})}>
              {busy ? "Finishing…" : "Confirm and finish"}
            </button>
          </div>
        </section>
      )}

      {mode === "discard" && (
        <section className="card mt-5 max-w-2xl" aria-labelledby="workout-discard">
          <h2 id="workout-discard" className="text-2xl font-extrabold">Discard this workout?</h2>
          <p className="mt-2 text-moss">Discarding removes this draft and its saved sets.</p>
          <div className="mt-6 flex flex-wrap gap-2">
            <button type="button" className="button-secondary" disabled={busy} onClick={() => changeMode("log")}>Back to workout</button>
            <button type="button" className="button bg-red-800" disabled={busy || refreshFailed} onClick={() => perform({kind: "discard"})}>
              {busy ? "Discarding…" : "Confirm discard"}
            </button>
          </div>
        </section>
      )}

      <WorkoutStopwatch workout={workout} />
    </section>
  );
}
