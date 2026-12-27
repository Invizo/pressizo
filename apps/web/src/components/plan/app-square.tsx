import { markerColour } from "../../lib/apps";

/** The square in an app's own colour, the same mark the accounts table uses. The app's name always stands beside it. */
export const AppSquare = ({ app }: { app: string | null }) =>
  app ? (
    <span
      aria-hidden="true"
      className="size-2.5 flex-none rounded-[3px]"
      style={{ background: markerColour(app) }}
    />
  ) : null;
