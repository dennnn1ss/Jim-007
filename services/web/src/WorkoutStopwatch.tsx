import {useEffect, useState} from "react";
import type {WebWorkout} from "./api";
import {stopwatchKey} from "./workoutView";

type StopwatchState = {elapsed: number; started: number | null; activated: boolean};
const stopped: StopwatchState = {elapsed: 0, started: null, activated: false};

function readStopwatch(key: string): StopwatchState {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as StopwatchState | null;
    if (saved && Number.isFinite(saved.elapsed) && saved.elapsed >= 0 && (saved.started === null || Number.isFinite(saved.started)) && typeof saved.activated === "boolean") {
      return saved;
    }
  } catch {
    // A blocked or stale storage entry should not prevent a new stopwatch.
  }
  return stopped;
}

function elapsedAt({elapsed, started}: StopwatchState, now: number) {
  return elapsed + (started === null ? 0 : Math.max(0, now - started));
}

function formatElapsed(elapsed: number) {
  const total = Math.floor(elapsed / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours ? `${hours}:` : ""}${minutes}:${seconds}`;
}

export function WorkoutStopwatch({workout}: {workout: WebWorkout}) {
  const key = stopwatchKey(workout);
  const [watch, setWatch] = useState(() => readStopwatch(key));
  const [now, setNow] = useState(Date.now);
  const running = watch.started !== null;

  useEffect(() => {
    if (!running) return;
    const refresh = () => setNow(Date.now());
    const interval = window.setInterval(refresh, 250);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [running]);

  const change = (action: "toggle" | "reset") => {
    const time = Date.now();
    const next = action === "reset"
      ? {elapsed: 0, started: running ? time : null, activated: watch.activated}
      : {elapsed: elapsedAt(watch, time), started: running ? null : time, activated: true};
    setWatch(next);
    setNow(time);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Retain the current page's clock when storage is unavailable.
    }
  };

  return (
    <aside aria-label="Workout stopwatch" className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/15 bg-white shadow-card">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
        <div>
          <p className="label mb-0 text-moss">Stopwatch</p>
          <p role="timer" className="text-2xl font-extrabold tabular-nums">{formatElapsed(elapsedAt(watch, now))}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="button-secondary px-3 sm:px-5" onClick={() => change("reset")}>Reset</button>
          <button type="button" className="button min-w-24 px-3 sm:px-5" onClick={() => change("toggle")}>
            {running ? "Pause" : watch.activated ? "Resume" : "Start"}
          </button>
        </div>
      </div>
    </aside>
  );
}
