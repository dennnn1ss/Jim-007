import type {Exercise, WebWorkout} from "./api";

export function orderExercises(catalog: Exercise[], workouts: WebWorkout[], search: string) {
  const term = search.trim().toLocaleLowerCase();
  const alphabetical = [...catalog].sort((a, b) => a.name.localeCompare(b.name, "en", {sensitivity: "base"}) || a.id.localeCompare(b.id));
  if (term) return {recent: [], remaining: alphabetical.filter(item => item.name.toLocaleLowerCase().includes(term))};
  const byId = new Map(catalog.map(item => [item.id, item]));
  const recent: Exercise[] = [];
  const seen = new Set<string>();
  for (const workout of workouts.slice(0, 3)) {
    for (const occurrence of [...workout.exercises].sort((a, b) => b.position - a.position)) {
      const exercise = byId.get(occurrence.exercise.id);
      if (!exercise || seen.has(exercise.id)) continue;
      seen.add(exercise.id);
      recent.push(exercise);
      if (recent.length === 5) break;
    }
    if (recent.length === 5) break;
  }
  return {recent, remaining: alphabetical.filter(item => !seen.has(item.id))};
}
