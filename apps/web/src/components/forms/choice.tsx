import { useId, type ReactNode } from "react";

/** A group of choices under one question. */
export function Choices({ legend, children }: { legend: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="grid min-w-0 gap-1">
      <legend className="mb-1 text-sm">{legend}</legend>
      {children}
    </fieldset>
  );
}

export const choiceRow =
  "flex min-h-8 w-fit max-w-full items-start gap-2 rounded-md py-1 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2 touch:min-h-tap touch:py-2.5";

/** One radio button with an optional line that says what choosing it means. */
export function Choice({
  name,
  checked,
  disabled = false,
  onChange,
  label,
  help,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: ReactNode;
  help?: string;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={choiceRow}>
      <input
        id={id}
        type="radio"
        name={name}
        className="mt-0.5 size-4 shrink-0"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-describedby={help ? `${id}-help` : undefined}
      />
      <span className="min-w-0">
        {label}
        {help ? (
          <span id={`${id}-help`} className="block text-xs text-text-2">
            {help}
          </span>
        ) : null}
      </span>
    </label>
  );
}
