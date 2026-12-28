"use client";

import { parseTags } from "@studio/core/blog/seo";
import { Button, CheckIcon, Field, Input } from "@studio/ui";
import { useState } from "react";
import { editorText as t } from "../../lib/editor-text";

const FIRST = 12;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Tags as text, separated by commas. Tags that were set up for the website can be switched on and off below it. */
export function TagsField({
  id,
  tags,
  offered = [],
  website = "",
  note,
  readOnly,
  onChange,
}: {
  id: string;
  tags: string[];
  offered?: string[];
  website?: string;
  /** Said after the help, such as that the site does not take tags. */
  note?: string;
  readOnly: boolean;
  onChange: (tags: string[]) => void;
}) {
  const [text, setText] = useState(tags.join(", "));
  const [all, setAll] = useState(false);
  const shown = all ? offered : offered.slice(0, FIRST);

  function toggle(tag: string) {
    const next = tags.some((x) => same(x, tag)) ? tags.filter((x) => !same(x, tag)) : [...tags, tag];
    setText(next.join(", "));
    onChange(next);
  }

  return (
    <div className="grid content-start gap-2">
      <Field
        id={id}
        label={t.tagsLabel}
        help={[readOnly ? null : t.tagsHelp, note].filter(Boolean).join(" ") || undefined}
      >
        <Input
          value={text}
          readOnly={readOnly}
          onChange={(e) => {
            setText(e.target.value);
            onChange(parseTags(e.target.value));
          }}
        />
      </Field>
      {!readOnly && offered.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.tagsOffered(website)}>
          {shown.map((tag) => {
            const on = tags.some((x) => same(x, tag));
            return (
              <Button
                key={tag}
                type="button"
                aria-pressed={on}
                className="max-w-full whitespace-normal text-start [overflow-wrap:anywhere] aria-pressed:bg-pressed"
                onClick={() => toggle(tag)}
              >
                {on ? <CheckIcon /> : null}
                {tag}
              </Button>
            );
          })}
          {offered.length > FIRST ? (
            <Button type="button" variant="plain" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? t.tagsFewer : t.tagsAll(offered.length)}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
