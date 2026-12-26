import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

export type FieldProps = {
  id: string;
  label: ReactNode;
  help?: ReactNode;
  /** Error text, announced as soon as it appears. */
  error?: ReactNode;
  children: ReactElement<Record<string, unknown>>;
};

/** A visible label, optional help and error text, wired to the one control inside. */
export function Field({ id, label, help, error, children }: FieldProps) {
  const describedBy = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  const control = Children.only(children);
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className="text-sm text-text">
        {label}
      </label>
      {isValidElement(control)
        ? cloneElement(control, {
            id,
            "aria-describedby": describedBy || undefined,
            "aria-invalid": error ? true : undefined,
          })
        : control}
      {help ? (
        <p id={`${id}-help`} className="text-xs text-text-2">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-crit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
