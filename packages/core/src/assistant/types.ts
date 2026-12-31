import type { AgentCall } from "../ai/provider";
import type { AiProviderId } from "../ai/catalogue";

/** What the assistant keeps and what the panel shows. Free of server code, so the browser can use it. */

export const ASSISTANT_LIMITS = {
  textChars: 40_000,
  mentions: 10,
  /** Files with one message. */
  files: 6,
  /** All attached texts of one message together. */
  fileChars: 60_000,
  /** The newest pictures of a chat go along with every question to the model, older ones only by name. */
  pictures: 6,
  titleChars: 80,
  /** What goes to the model of one chat. Above it the older part is shortened, down to `shortenedChars`. */
  sentChars: 200_000,
  /** Far below `sentChars`, so that it happens seldom: each time the provider's cache starts again. */
  shortenedChars: 100_000,
  /** Everything of one chat as it is stored, which is more than the model gets. Only keeps the server safe. */
  chatChars: 5_000_000,
  /** One answer of the Studio to the model. */
  resultChars: 60_000,
  /** Questions to the model for one message. */
  steps: 12,
  /** Calls in one answer of the model. */
  calls: 20,
  /** Chats are removed this many days after their last message. */
  keepDays: 90,
} as const;

/** Something of the Studio the person pointed at, by its page. */
export type Mention = { title: string; path: string };

/** What the person added to a message: a file of the library, or a text that was only read in the browser. */
export type Attachment =
  { kind: "image" | "video"; id: string; name: string } | { kind: "text"; name: string; text: string };
/** The same as the chat shows it, without the text. */
export type AttachmentView =
  { kind: "image" | "video"; id: string; name: string } | { kind: "text"; name: string };

/** One message as it is stored. Nothing in it is changed afterwards. */
export type StoredMessage =
  | {
      role: "user";
      text: string;
      /** The page the person was on and when, for the model. The person knows both. */
      page: string | null;
      at: string;
      mentions?: Mention[];
      files?: Attachment[];
    }
  | {
      role: "assistant";
      text: string;
      calls: AgentCall[];
      /** As the provider sent it. Good only for the same provider and model. */
      raw?: unknown;
      provider: AiProviderId;
      model: string;
      /** The person stopped it, or it broke off. */
      stopped?: true;
    }
  | { role: "results"; results: StoredResult[] };

/** The answer to a call: at once for reading, or the change that waits for the person. */
export type StoredResult =
  { id: string; name: string; text: string; failed: boolean } | { id: string; name: string; change: string };

export type ChangeStatus = "waiting" | "running" | "done" | "failed" | "discarded";

/** One value of a change. `before` is null when there was nothing or nobody knows. */
export type ChangeField = { label: string; before: string | null; after: string };

/** What the card says about a change. Made by the Studio from its own data, never by the model. */
export type ChangeAbout = {
  /** What it does: the operation's title. */
  title: string;
  /** The item it is done to. */
  item: string | null;
  /** The item's page in the Studio. */
  link: string | null;
  fields: ChangeField[];
  /** The site or a network can show the result. */
  public: boolean;
  /** Hard to get back. */
  destructive: boolean;
  /** Somebody or some program gets in, stays out, or may do other things. Left out by cards from before. */
  access?: boolean;
};

export type ChangeView = ChangeAbout & {
  id: string;
  status: ChangeStatus;
  /** What happened, or why it did not. */
  message: string | null;
};

export type ChatEntry =
  | { kind: "user"; text: string; files?: AttachmentView[] }
  | { kind: "assistant"; text: string; stopped: boolean }
  | { kind: "steps"; steps: string[] }
  | { kind: "changes"; changes: ChangeView[] };

export type ChatView = {
  id: string;
  title: string;
  /** An answer is being written, in this window or another one. */
  busy: boolean;
  entries: ChatEntry[];
  /** What comes next: the person writes, decides about changes, or asks to go on where an answer broke off. */
  next: "write" | "decide" | "go_on";
};

export type ChatSummary = { id: string; title: string; updatedAt: string };

/** One line of an answer as it is written. An empty line only says that the Studio is still there. */
export type AnswerLine =
  | { chat: { id: string; title: string } }
  | { text: string }
  /** The Studio looks something up. */
  | { step: string }
  | { changes: ChangeView[] }
  | { done: ChatView["next"] }
  | { error: string; message: string };
