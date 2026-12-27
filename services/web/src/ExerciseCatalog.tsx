import {useId} from "react";
import {ApiError} from "./api";

export function ExerciseNameField({name, onChange, label = "Exercise name", autoFocus = false}: {
  name: string; onChange: (name: string) => void; label?: string; autoFocus?: boolean;
}) {
  const id = useId();
  return <>
    <label className="label" htmlFor={id}>{label}</label>
    <input id={id} aria-describedby={`${id}-help`} autoFocus={autoFocus} maxLength={255}
      placeholder="e.g. Bench Press" value={name} onChange={event => onChange(event.target.value)} />
    <span id={`${id}-help`} className="mt-1 block text-xs text-moss">Use a clear, recognisable name.</span>
  </>;
}

export function ExerciseCreateError({error}: {error: Error | null}) {
  if (!error) return null;
  return <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
    {error instanceof ApiError ? error.message : "We could not add this exercise. Please try again."}
  </p>;
}
