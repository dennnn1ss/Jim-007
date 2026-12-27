import type {Exercise, Load, PerformedSet, ProgramItem, WebWorkout, WebWorkoutExercise, WorkoutExercise} from "./api";

export type WorkoutExerciseGroup = {
  id: string;
  name: string;
  item: ProgramItem | null;
  exercise: Exercise | null;
  occurrences: WebWorkoutExercise[];
  sets: PerformedSet[];
};

export const activeWorkoutPath = "/workouts/active";

export function newWorkoutCommandKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function programVersionPath(program: NonNullable<WebWorkout["program_workout"]>) {
  return `/programs/${program.series_id}?version=${program.version}`;
}

export function groupWorkoutExercises(workout: WebWorkout) {
  const groups = new Map<string, WorkoutExerciseGroup>();
  for (const item of workout.program_workout?.items ?? []) {
    groups.set(item.id, {id: item.id, name: item.exercise_name, item, exercise: null, occurrences: [], sets: []});
  }

  for (const occurrence of workout.exercises) {
    const planned = occurrence.program_workout_item_id && groups.get(occurrence.program_workout_item_id);
    const key = `exercise:${occurrence.exercise.id}`;
    const group = planned || groups.get(key) || {
      id: key,
      name: occurrence.exercise.name,
      item: null,
      exercise: occurrence.exercise,
      occurrences: [],
      sets: [],
    };
    group.occurrences.push(occurrence);
    group.sets.push(...occurrence.sets.map((set, index) => ({...set, set_number: group.sets.length + index + 1})));
    groups.set(group.id, group);
  }
  return [...groups.values()];
}

export function freeExerciseGroup(exercise: Exercise): WorkoutExerciseGroup {
  return {id: `exercise:${exercise.id}`, name: exercise.name, item: null, exercise, occurrences: [], sets: []};
}

export function numberOccurrenceSets<T extends WorkoutExercise>(occurrences: T[]) {
  let ordinal = 0;
  return occurrences.map(occurrence => ({
    ...occurrence,
    sets: occurrence.sets.map(set => ({...set, set_number: ++ordinal})),
  }));
}

export function weightInUnit(load: Load, unit: Load["unit"]) {
  const [whole = "0", fraction = ""] = load.value.split(".");
  const thousandths = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  // Use the exact pounds-to-kilograms ratio and round once to the stored precision.
  const kgScale = 100000000n;
  const lbScale = 45359237n;
  const numerator = load.unit === "kg" ? kgScale : lbScale;
  const denominator = unit === "kg" ? kgScale : lbScale;
  const converted = (thousandths * numerator + denominator / 2n) / denominator;
  const decimal = String(converted % 1000n).padStart(3, "0").replace(/0+$/, "");
  return decimal ? `${converted / 1000n}.${decimal}` : String(converted / 1000n);
}

export function formatWorkoutLoad(set: PerformedSet, unit?: Load["unit"]) {
  if (!set.load) return "Bodyweight";
  const displayUnit = unit ?? set.load.unit;
  const value = Number(weightInUnit(set.load, displayUnit)).toLocaleString("en-GB", {maximumFractionDigits: 3});
  return `${value} ${displayUnit}`;
}

export function stopwatchKey(workout: WebWorkout) {
  return `jim007.stopwatch:${workout.user_id}:${workout.id}`;
}

export function clearWorkoutStopwatch(workout: WebWorkout) {
  try {
    localStorage.removeItem(stopwatchKey(workout));
  } catch {
    // The stopwatch still works without browser storage.
  }
}
