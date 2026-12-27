/** An idea as the AI gets it: its text, then the app and the topics it is about. */
export function ideaBrief(
  text: string,
  about: { appName: string | null; topics: readonly string[] },
): string {
  const lines = [
    about.appName ? `App: ${about.appName}` : "",
    about.topics.length > 0 ? `Topics: ${about.topics.join(", ")}` : "",
  ].filter(Boolean);
  return [text, lines.join("\n")].filter(Boolean).join("\n\n");
}
