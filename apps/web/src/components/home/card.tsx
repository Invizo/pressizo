import { useId, type ReactNode } from "react";

/** One part of the dashboard: its name, the question it answers, its content, and when the numbers were read. */
export function Card({
  title,
  question,
  action,
  updated,
  children,
}: {
  title: string;
  question?: string;
  action?: ReactNode;
  updated?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex h-full flex-col gap-4 rounded-lg bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex-1 basis-56">
          <h2 id={id} className="text-md font-strong">
            {title}
          </h2>
          {question ? <p className="text-text-2">{question}</p> : null}
        </div>
        {action}
      </div>
      <div className="flex-1">{children}</div>
      {updated ? (
        <p className="text-xs text-text-2" data-testid="chart-updated">
          {updated}
        </p>
      ) : null}
    </section>
  );
}

/** A part with nothing to show yet: what is missing and what will fill it, in place of numbers. */
export function EmptyCard({
  title,
  heading,
  body,
  children,
}: {
  title: string;
  heading: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <Card title={title}>
      <div className="grid gap-1" data-testid="analytics-empty">
        <h3 className="font-medium">{heading}</h3>
        <p className="max-w-[60ch] text-text-2">{body}</p>
        {children}
      </div>
    </Card>
  );
}
