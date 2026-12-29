"use client";

import type { Editor } from "@tiptap/core";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Unit } from "../../../lib/docs-editor/blocks";
import type { AddKind } from "../../../lib/docs-editor/add-list";
import type { DayUse, NameKind, NameOf, NamesStore } from "../../../lib/docs-editor/names";

/** What the lists, menus and blocks of one open doc share. */
export type EditorUse = {
  docId: string;
  names: NamesStore;
  day: DayUse;
  go: (href: string, newTab?: boolean) => void;
  /** Puts something new at the caret, or asks which one first. */
  add: (editor: Editor, kind: AddKind) => void;
  /** Opens the field for the address of a link. */
  link: () => void;
  comment: (editor: Editor, unit: Unit) => void;
  /** An older version, where nothing can be changed. */
  reading?: boolean;
  /** Asks again what a block shows: the words of a picture, or which ideas. */
  change: (editor: Editor, unit: Unit) => void;
};

const EditorUseContext = createContext<EditorUse | null>(null);
export const EditorUseProvider = EditorUseContext.Provider;

export function useEditorUse(): EditorUse {
  const value = useContext(EditorUseContext);
  if (!value) throw new Error("useEditorUse must be used inside a doc");
  return value;
}

/** A title or a state as it is now, and undefined until the server has answered. */
export function useName<K extends NameKind>(kind: K, id: string): NameOf<K> | undefined {
  const { names } = useEditorUse();
  const all = useSyncExternalStore(names.subscribe, names.all, names.all);
  const known = (all[kind] as Record<string, NameOf<K>>)[id];
  return known ?? names.of(kind, id);
}
