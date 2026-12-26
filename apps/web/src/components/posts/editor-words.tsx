"use client";

import { createContext, useContext, type ReactNode } from "react";
import { editorText, wordsFor, type EditorWords } from "../../lib/editor-text";

const Words = createContext<EditorWords>(editorText);

/** Gives the parts of the editor the words of the place posts are kept in: GitHub, or the Studio itself. */
export const EditorWordsProvider = ({ inStudio, children }: { inStudio: boolean; children: ReactNode }) => (
  <Words.Provider value={wordsFor(inStudio)}>{children}</Words.Provider>
);

export const useEditorWords = (): EditorWords => useContext(Words);
