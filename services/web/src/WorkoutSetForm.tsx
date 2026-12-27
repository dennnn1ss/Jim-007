import {type FormEvent, useEffect, useRef, useState} from "react";
import type {Load, PerformedSet, SetValues} from "./api";
import {formatWorkoutLoad, weightInUnit} from "./workoutView";

export type SetEntry = {reps?: string; weight?: string; bodyweight?: boolean};

type SetFormProps = {
  ordinal: number;
  unit: Load["unit"];
  previous?: PerformedSet;
  editing?: PerformedSet;
  values: SetEntry;
  busy: boolean;
  blocked: boolean;
  onChange: (values: SetEntry) => void;
  onSave: (values: SetValues) => void;
  onCancel: () => void;
};

function parseLoad(value: string) {
  const cleaned = value.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(cleaned)) return null;
  const [whole = "", fractional] = cleaned.split(".");
  const digits = whole.replace(/^0+(?=\d)/, "") || "0";
  if (digits.length > 7) return null;
  const decimal = fractional?.replace(/0+$/, "");
  return decimal ? `${digits}.${decimal}` : digits;
}

export function WorkoutSetForm({ordinal, unit, previous, editing, values, busy, blocked, onChange, onSave, onCancel}: SetFormProps) {
  const [activeField, setActiveField] = useState<"weight" | "reps" | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const weightRef = useRef<HTMLInputElement>(null);
  const repsRef = useRef<HTMLInputElement>(null);
  const initial = editing ?? previous;
  const initialLoad = initial?.load ? weightInUnit(initial.load, unit) : "";
  const initialReps = initial ? String(initial.repetitions) : "";
  const bodyweight = values.bodyweight ?? (!!initial && !initial.load);
  const effectiveReps = editing ? values.reps ?? initialReps : values.reps?.trim() || initialReps;
  const enteredWeight = editing ? values.weight ?? initialLoad : values.weight?.trim() || initialLoad;
  const parsedLoad = bodyweight ? null : parseLoad(enteredWeight);
  const repetitions = Number(effectiveReps);
  const validReps = /^\d+$/.test(effectiveReps) && repetitions > 0 && repetitions <= 32767;
  const validWeight = bodyweight || parsedLoad !== null;
  const showLoadError = !validWeight && (submitted || !!enteredWeight);
  const showRepsError = !validReps && (submitted || !!effectiveReps);
  const referenceId = previous && !editing ? "previous-set-values" : undefined;
  const focusEditId = editing?.id;

  useEffect(() => {
    if (focusEditId) {
      const field = weightRef.current?.disabled ? repsRef.current : weightRef.current;
      field?.focus();
    }
  }, [focusEditId]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || blocked) return;
    if (!validReps || !validWeight) {
      setSubmitted(true);
      (validWeight ? repsRef : weightRef).current?.focus();
      return;
    }
    const original = editing?.load;
    const keepOriginal = original && parsedLoad === initialLoad;
    onSave({
      repetitions,
      load_value: keepOriginal ? original.value : parsedLoad,
      load_unit: keepOriginal ? original.unit : parsedLoad === null ? null : unit,
    });
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div>
        <h3 className="text-xl font-extrabold">{editing ? `Edit set ${ordinal}` : `Set ${ordinal}`}</h3>
        {referenceId && previous && (
          <p className="mt-1 text-sm text-moss" id={referenceId}>
            Last time <strong className="text-ink">{formatWorkoutLoad(previous, unit)} × {previous.repetitions}</strong>
          </p>
        )}
      </div>
      <fieldset disabled={busy || blocked} className="space-y-3">
        <span id="workout-weight-unit" className="sr-only">{unit === "kg" ? "Kilograms" : "Pounds"}</span>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="workout-weight" className="label flex items-center justify-between gap-1"><span>Weight</span> <span aria-hidden="true" className="text-moss">{unit}</span></label>
            <input id="workout-weight" ref={weightRef} inputMode="decimal" autoComplete="off" placeholder={bodyweight ? "—" : undefined}
              aria-describedby={["workout-weight-unit", referenceId, showLoadError && "workout-load-error"].filter(Boolean).join(" ")}
              aria-invalid={showLoadError} className={!editing && !values.weight && initialLoad ? "text-moss" : undefined}
              disabled={bodyweight}
              value={bodyweight ? "" : editing ? enteredWeight : values.weight || (activeField === "weight" ? "" : initialLoad)}
              onChange={event => onChange({...values, weight: event.target.value, bodyweight: false})}
              onKeyDown={event => { if (!editing && initialLoad && event.key === "Enter" && !event.currentTarget.value) event.preventDefault(); }}
              onFocus={() => setActiveField("weight")} onBlur={() => setActiveField(null)} />
            {showLoadError && <span className="mt-1 block text-sm text-red-800" id="workout-load-error">
              {enteredWeight ? "Enter a nonnegative weight with up to 3 decimal places." : "Enter a weight or choose Bodyweight."}
            </span>}
          </div>
          <div>
            <label htmlFor="workout-reps" className="label">Reps</label>
            <input id="workout-reps" ref={repsRef} inputMode="numeric" autoComplete="off"
              aria-describedby={[referenceId, showRepsError && "workout-reps-error"].filter(Boolean).join(" ") || undefined}
              aria-invalid={showRepsError} className={!editing && !values.reps && initialReps ? "text-moss" : undefined}
              value={editing ? effectiveReps : values.reps || (activeField === "reps" ? "" : initialReps)}
              onChange={event => onChange({...values, reps: event.target.value})}
              onKeyDown={event => { if (!editing && initialReps && event.key === "Enter" && !event.currentTarget.value) event.preventDefault(); }}
              onFocus={() => setActiveField("reps")} onBlur={() => setActiveField(null)} />
            {showRepsError && <span className="mt-1 block text-sm text-red-800" id="workout-reps-error">Enter a whole number from 1 to 32767.</span>}
          </div>
        </div>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm font-bold">
          <input type="checkbox" className="h-5 w-5 accent-ink" checked={bodyweight} onChange={event => onChange({...values, bodyweight: event.target.checked})} />
          Bodyweight
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" data-workout-action className="button grow scroll-mb-28" disabled={busy || blocked}>
          {busy ? "Saving…" : editing ? "Save correction" : `Save set ${ordinal}`}
        </button>
        {editing && <button type="button" className="button-secondary" disabled={busy} onClick={onCancel}>Cancel edit</button>}
      </div>
    </form>
  );
}
