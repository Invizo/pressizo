import { markdownToDoc } from "./markdown";
import type { DocJson } from "./schema";

export type StudioTemplate = { key: string; title: string; about: string; body: () => DocJson };

const template = (key: string, title: string, about: string, markdown: string): StudioTemplate => ({
  key,
  title,
  about,
  body: () => markdownToDoc(markdown),
});

/** The templates the Studio brings. They are texts of the Studio, so they are nobody's to change or to delete. */
export const STUDIO_TEMPLATES: readonly StudioTemplate[] = [
  template(
    "brief",
    "Brief for a post",
    "What the post has to do, for whom, and what must be in it",
    `## What it is for

What should a reader do or know after reading it?

## Who reads it

## What must be in it

- 

## Where the facts come from

- 

## To do

- [ ] First draft
- [ ] Pictures
- [ ] Somebody else has read it`,
  ),
  template(
    "meeting",
    "Meeting notes",
    "Who was there, what was decided, and who does what",
    `Who was there:

## What we talked about

- 

## Decided

- 

## To do

- [ ] `,
  ),
  template(
    "campaign",
    "Campaign plan",
    "The goal, the message, and what goes out when",
    `## Goal

What is different when this worked, and by when?

## Message

The one sentence people should remember.

## What goes out

| What | Where | When | Who |
| --- | --- | --- | --- |
|  |  |  |  |
|  |  |  |  |
|  |  |  |  |

## Before it starts

- [ ] 

## How we know that it worked`,
  ),
  template(
    "voice",
    "Brand voice",
    "How we sound, with words we use and words we do not",
    `## How we sound

Three words, each with a sentence that shows it.

## Words we use

- 

## Words we do not use

- 

## The same thing, wrong and right

| Not like this | Like this |
| --- | --- |
|  |  |
|  |  |

## Names and spelling

- `,
  ),
];
