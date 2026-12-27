import {useEffect, useRef, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {type Exercise, historyApi} from "./api";
import {ExerciseCreateError, ExerciseNameField} from "./ExerciseCatalog";
import {useCreateExercise, useExerciseCatalog} from "./catalogQueries";
import {orderExercises} from "./exerciseOrder";

export function ExercisePicker({onSelect, onCancel}: {onSelect: (exercise: Exercise) => void; onCancel: () => void}) {
  const catalog = useExerciseCatalog();
  const history = useQuery({queryKey: ["workouts", "recent", 3], queryFn: () => historyApi.workouts(3)});
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchRef.current?.focus();
    return () => {
      mounted.current = false;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  const create = useCreateExercise(result => {
    if (mounted.current) onSelect(result.exercise);
  });
  const {recent, remaining} = orderExercises(catalog.data?.items ?? [], history.data?.items ?? [], search);
  const submit = () => {if (name.trim() && !create.isPending) create.mutate(name);};
  const list = (items: Exercise[]) => <ul className="divide-y divide-ink/10">
    {items.map(item => <li key={item.id}><button type="button" disabled={create.isPending} className="min-h-12 w-full rounded-lg px-3 text-left font-bold hover:bg-cream"
      onClick={() => onSelect(item)}>{item.name}</button></li>)}
  </ul>;
  return <section className="card space-y-4" aria-labelledby="exercise-picker-title" onKeyDown={event => {
    if (event.key === "Escape" && !create.isPending) {
      event.preventDefault();
      event.stopPropagation();
      if (creating) {setCreating(false); create.reset();} else onCancel();
    }
  }}>
    <div className="flex items-center justify-between gap-3">
      <h2 id="exercise-picker-title" className="text-2xl font-bold">Add exercise</h2>
      <button type="button" className="button-secondary" disabled={create.isPending} onClick={onCancel}>Cancel</button>
    </div>
    <label className="block"><span className="label">Search exercises</span>
      <input ref={searchRef} type="search" value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    {catalog.isLoading ? <p role="status">Loading exercises.</p> : catalog.isError && !catalog.data ? <div>
      <p role="alert" className="text-red-800">Could not load exercises.</p>
      <button type="button" className="button-secondary mt-2" onClick={() => {searchRef.current?.focus(); void catalog.refetch();}}>Try again</button>
    </div> : <>
      {recent.length > 0 && <div><h3 className="eyebrow mb-2">Recently performed</h3>{list(recent)}</div>}
      {remaining.length > 0 && <div><h3 className="eyebrow mb-2">{search.trim() ? "Search results" : "Exercises"}</h3>{list(remaining)}</div>}
      {!recent.length && !remaining.length && <p className="text-moss">{search.trim() ? "No matching exercises." : "Your exercise library is empty."}</p>}
    </>}
    {creating ? <div className="border-t border-ink/10 pt-4" onKeyDown={event => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) {event.preventDefault(); submit();}
    }}>
      <ExerciseNameField name={name} onChange={setName} label="New exercise name" autoFocus />
      <ExerciseCreateError error={create.error} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="button" disabled={!name.trim() || create.isPending} onClick={submit}>{create.isPending ? "Saving." : "Save and select"}</button>
        <button type="button" className="button-secondary" disabled={create.isPending} onClick={() => {setCreating(false); create.reset();}}>Cancel creation</button>
      </div>
    </div> : <button type="button" className="button-secondary" onClick={() => {setName(search.trim()); create.reset(); setCreating(true);}}>Create exercise</button>}
  </section>;
}
