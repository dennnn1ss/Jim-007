import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type CreateExerciseResult, type ExerciseCatalog, historyApi} from "./api";

export const exerciseCatalogKey = ["exercises"] as const;

export function useExerciseCatalog() {
  return useQuery({queryKey: exerciseCatalogKey, queryFn: historyApi.exercises});
}

export function useCreateExercise(onCreated: (result: CreateExerciseResult) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => historyApi.createExercise(name.trim()),
    onSuccess: result => {
      client.setQueryData<ExerciseCatalog>(exerciseCatalogKey, current => {
        if (!current) return current;
        const items = [...current.items.filter(item => item.id !== result.exercise.id), result.exercise];
        items.sort((a, b) => a.name.localeCompare(b.name, "en", {sensitivity: "base"}));
        return {items};
      });
      if (!client.getQueryData(exerciseCatalogKey)) void client.invalidateQueries({queryKey: exerciseCatalogKey});
      onCreated(result);
    },
  });
}
