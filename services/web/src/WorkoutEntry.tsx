import {type FormEvent, useRef, useState} from "react";
import {Link, useNavigate} from "react-router-dom";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {ApiError, type ProgramVersion, type Session, sessionKey, workoutApi, workoutDraftKey} from "./api";
import {todayInTimeZone} from "./date";
import {activeWorkoutPath, newWorkoutCommandKey} from "./workoutView";

type StartAttempt = {programId: string | null; key: string; performedOn?: string};

function readAttempt(storageKey: string): StartAttempt | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as StartAttempt | null;
    return value && typeof value.key === "string" ? value : null;
  } catch {
    return null;
  }
}

export function StartWorkoutButton({program, checking = false}: {program?: ProgramVersion; checking?: boolean}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const programId = program?.id ?? null;
  const storageKey = `jim007.start-workout:${programId ?? "free"}`;
  const attempt = useRef<StartAttempt | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(() =>
    program ? null : readAttempt(storageKey)?.performedOn ?? null,
  );
  const timeZone = queryClient.getQueryData<Session>(sessionKey)?.timezone;
  const today = program ? "" : todayInTimeZone(timeZone);
  const date = selectedDate ?? today;
  const [conflict, setConflict] = useState(false);
  const forgetAttempt = () => {
    attempt.current = null;
    try {sessionStorage.removeItem(storageKey);} catch { /* In-memory retry remains available. */ }
  };
  const mutation = useMutation({
    mutationFn: (value: StartAttempt) => workoutApi.start(value.programId, value.key, value.performedOn),
    onSuccess: async () => {
      forgetAttempt();
      await queryClient.invalidateQueries({queryKey: workoutDraftKey});
      navigate(activeWorkoutPath);
    },
    onError: async error => {
      if (error instanceof ApiError && error.code === "active_workout_exists") {
        forgetAttempt();
        setConflict(true);
        await queryClient.invalidateQueries({queryKey: workoutDraftKey});
      } else if (error instanceof ApiError && error.status < 500 && error.status !== 408) {
        forgetAttempt();
        if (error.status === 409 && program) {
          await queryClient.invalidateQueries({queryKey: ["program", program.series_id]});
        }
      }
    },
  });
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (checking || mutation.isPending || (!program && !event.currentTarget.checkValidity())) return;
    const saved = attempt.current ?? readAttempt(storageKey);
    const performedOn = program ? undefined : date;
    // Older free attempts must retry their original payload without a date.
    const matchesDate = saved?.performedOn === performedOn ||
      (saved?.performedOn === undefined && selectedDate === null);
    const next = saved?.programId === programId && matchesDate
      ? saved
      : {programId, key: newWorkoutCommandKey(), performedOn};
    attempt.current = next;
    try {sessionStorage.setItem(storageKey, JSON.stringify(next));} catch { /* Keep the in-memory attempt. */ }
    if (next.performedOn) setSelectedDate(next.performedOn);
    mutation.mutate(next);
  };
  if (conflict) return <div className="space-y-1">
    <Link className="button" to={activeWorkoutPath}>Resume workout</Link>
    <p role="status" className="text-sm text-moss">You already have an active workout.</p>
  </div>;
  return <form className="space-y-1" onSubmit={start}>
    <div className="flex flex-wrap items-end gap-2">
      {!program && <label className="block">
        <span className="label">Workout date</span>
        <input type="date" required min="0001-01-01" max={today} value={date} disabled={mutation.isPending}
          onChange={event => {
            setSelectedDate(event.target.value);
            mutation.reset();
          }}/>
      </label>}
      <button type="submit" className="button" disabled={checking || mutation.isPending}>
        {mutation.isPending ? "Starting." : "Start workout"}
      </button>
    </div>
    {mutation.error && <p role="alert" className="text-sm text-red-800">{mutation.error.message}</p>}
  </form>;
}

export function WorkoutEntryAction() {
  const draft = useQuery({
    queryKey: workoutDraftKey,
    queryFn: workoutApi.draft,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  if (draft.data === undefined || (draft.data === null && draft.isError)) {
    if (draft.isError) return <div>
      <p role="alert" className="text-sm text-red-800">Could not check for an active workout.</p>
      <button type="button" className="button-secondary mt-2" onClick={() => void draft.refetch()}>Try again</button>
    </div>;
    return <p role="status" className="text-sm text-moss">Checking workout status.</p>;
  }
  return draft.data
    ? <Link className="button" to={activeWorkoutPath}>Resume workout</Link>
    : <StartWorkoutButton checking={draft.isFetching} />;
}
