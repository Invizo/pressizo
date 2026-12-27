"use client";

type Props<T extends string> = {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
};

/** Two ways to look at the same post. Quiet on purpose: neither is the page's main action. */
export function ModeSwitch<T extends string>({ label, options, value, onChange }: Props<T>) {
  return (
    <div role="group" aria-label={label} className="flex flex-none gap-0.5 rounded-md bg-surface-2 p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={
            "inline-flex min-h-7 items-center rounded-sm px-2.5 text-sm text-text-2 hover:text-text active:bg-pressed " +
            "aria-pressed:bg-surface aria-pressed:font-medium aria-pressed:text-text aria-pressed:shadow-control " +
            "touch:min-h-tap"
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}
