/** The shape of a setup guide. No imports, so the page in the browser can use it without the guides themselves. */
export type SetupFieldKey = "clientId" | "clientSecret";

export type SetupField = {
  key: SetupFieldKey;
  label: string;
  secret: boolean;
  help: string;
};

/** One thing to choose or add in the developer portal: the name it has there, and what to set. */
export type SetupSetting = {
  label: string;
  value: string;
  /** Offered with a copy button, for names that are searched for or typed. */
  copy?: boolean;
  /** Only for this kind of app (SetupGuide.choice). */
  only?: string;
};

export type SetupStep = {
  id: string;
  title: string;
  body: string;
  settings?: SetupSetting[];
  /** What costs money, cannot be undone, or is easily missed. */
  warning?: string;
  /** Good to know, nothing goes wrong without it. */
  note?: string;
  /** Where the callback addresses or the two fields belong. */
  shows?: "callbacks" | "values";
  /** What the portal calls the field for the address, when it stands among other settings. */
  addressField?: string;
  /** Only for this kind of app (SetupGuide.choice). */
  only?: string;
};

export type SetupChoice = {
  label: string;
  options: { value: string; label: string; help: string }[];
  /** True when the server keeps the answer (LinkedIn), false when it only changes the steps on screen. */
  saved: boolean;
};

/** The steps and settings for one kind of app. Without a choice, all of them. */
export function stepsFor<T extends { steps: SetupStep[] }>(guide: T, kind: string | null): SetupStep[] {
  const fits = (item: { only?: string }) => kind === null || !item.only || item.only === kind;
  return guide.steps.filter(fits).map((s) => (s.settings ? { ...s, settings: s.settings.filter(fits) } : s));
}
