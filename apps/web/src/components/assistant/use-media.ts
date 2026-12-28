"use client";

import { useEffect, useState } from "react";

export const PHONE = "(max-width: 760px)";
/** The same as the `touch:` variant in base.css. */
export const TOUCH = "(pointer: coarse), (max-width: 760px)";

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const read = () => setMatches(media.matches);
    read();
    media.addEventListener("change", read);
    return () => media.removeEventListener("change", read);
  }, [query]);
  return matches;
}
