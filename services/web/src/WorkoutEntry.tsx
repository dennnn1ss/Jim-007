import {useRef, useState} from "react";
import {Link, useNavigate} from "react-router-dom";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {ApiError, type ProgramVersion, workoutApi, workoutDraftKey} from "./api";
import {activeWorkoutPath, newWorkoutCommandKey} from "./workoutView";

type StartAttempt = {programId: string | null; key: string};

function readAttempt(storageKey: string): StartAttempt | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as StartAttempt | null;
    return value && typeof value.key === "string" ? value : null;
  } catch {
    return null;
  }
}

export function StartWorkoutButton({program}: {program?: ProgramVersion}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const programId = program?.id ?? null;
  const storageKey = `jim007.start-workout:${programId ?? "free"}`;
  const attempt = useRef<StartAttempt | null>(null);
  const [conflict, setConflict] = useState(false);
  const forgetAttempt = () => {
    attempt.current = null;
    try {sessionStorage.removeItem(storageKey);} catch { /* In-memory retry remains available. */ }
  };
  const mutation = useMutation({
    mutationFn: (value: StartAttempt) => workoutApi.start(value.programId, value.key),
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
  const start = () => {
    if (!attempt.current || attempt.current.programId !== programId) {
      const saved = readAttempt(storageKey);
      attempt.current = saved?.programId === programId ? saved : {programId, key: newWorkoutCommandKey()};
      try {sessionStorage.setItem(storageKey, JSON.stringify(attempt.current));} catch { /* Keep the in-memory attempt. */ }
    }
    mutation.mutate(attempt.current);
  };
  if (conflict) return <div className="space-y-1">
    <Link className="button" to={activeWorkoutPath}>Resume workout</Link>
    <p role="status" className="text-sm text-moss">You already have an active workout.</p>
  </div>;
  return <div className="space-y-1">
    <button type="button" className="button" disabled={mutation.isPending} onClick={start}>
      {mutation.isPending ? "Starting." : "Start workout"}
    </button>
    {mutation.error && <p role="alert" className="text-sm text-red-800">{mutation.error.message}</p>}
  </div>;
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
  if (draft.data === null && draft.isFetching) return <p role="status" className="text-sm text-moss">Checking workout status.</p>;
  return draft.data
    ? <Link className="button" to={activeWorkoutPath}>Resume workout</Link>
    : <StartWorkoutButton />;
}
