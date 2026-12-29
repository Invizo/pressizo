import type { DocNews, DocReader, SentStep } from "@studio/core/docs/steps";
import type { Node as DocNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Step } from "@tiptap/pm/transform";
import { getVersion, receiveTransaction, sendableSteps } from "prosemirror-collab";

/**
 * Keeps an open doc and the server at one text (design.md, D18). It sends what was written, asks for what others
 * wrote, and puts both in the order of the server. One question is on the way at a time, so an answer always fits the
 * text it is for.
 */

export type News = Omit<DocNews, "ok">;
export type { DocReader, SentStep };

export type Reply<T> =
  | { kind: "ok"; data: T }
  /** Others were faster. Their steps come first. */
  | { kind: "behind"; steps: SentStep[] }
  /** The steps cannot be joined any more, or the doc was locked or deleted meanwhile. */
  | { kind: "over"; reason: "too_far" | "locked" | "gone" }
  /** Asking again does not help before something changes: too large, or signed out. */
  | { kind: "refused"; message: string }
  /** No answer. */
  | { kind: "later" };

export type SyncPort = {
  news(ask: {
    since: number;
    client: string;
    anchor: number | null;
    head: number | null;
  }): Promise<Reply<News>>;
  send(what: { version: number; steps: unknown[]; client: string }): Promise<Reply<{ version: number }>>;
};

export type SyncView = { readonly state: EditorState; dispatch(tr: Transaction): void };

export type SaveState =
  { is: "saved" } | { is: "saving" } | { is: "waiting" } | { is: "refused"; message: string };

export type Kept = { client: string; version: number; base: unknown; steps: unknown[] };

export type SyncEvents = {
  onSave(state: SaveState): void;
  /** `askedAt`: when the question left. What this page saved after that is not in the answer. */
  onNews(news: News, askedAt: number): void;
  /** This page cannot go on with its text. What was not saved is still in the editor. */
  onOver(reason: "too_far" | "locked" | "gone"): void;
  /** The text that waits for a connection, or null when nothing waits any more. */
  onKeep(kept: Kept | null): void;
};

/** A change that came from the server. The editor does not touch it again. */
export const FROM_OTHERS = "fromOthers";

export const SYNC_TIMES = {
  /** From the first letter to the request. Short enough that others see it within three seconds. */
  sendWithOthers: 600,
  sendAlone: 1_500,
  askWithOthers: 2_000,
  askAlone: 15_000,
  longestPause: 30_000,
} as const;
const AT_ONCE = 500;
const NEVER = Number.POSITIVE_INFINITY;

const pause = (failed: number) => Math.min(SYNC_TIMES.longestPause, 1_000 * 2 ** Math.min(failed, 10));

export class DocSync {
  private sendAt = NEVER;
  private askAt = 0;
  /** Questions in a row without an answer: to save, and for news. */
  private failed = 0;
  private silent = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private over = false;
  private hidden = false;
  private others = 0;
  private refused = false;
  private said: SaveState["is"] | null = null;
  private keeping = false;
  /** The text the server has at the version of this page. */
  private base: DocNode;

  constructor(
    private readonly view: SyncView,
    private readonly port: SyncPort,
    private readonly client: string,
    private readonly events: SyncEvents,
    base?: DocNode,
  ) {
    this.base = base ?? view.state.doc;
  }

  start(): void {
    if (this.unsaved) this.sendAt = 0;
    this.arm();
  }

  stop(): void {
    this.over = true;
    if (this.timer) clearTimeout(this.timer);
  }

  get unsaved(): boolean {
    return sendableSteps(this.view.state) !== null;
  }

  /** Call it after every change of the editor. */
  changed(): void {
    if (this.over || !this.unsaved) return;
    this.refused = false;
    // While there is no connection the page says so and does not go back to "Saving" with each letter.
    if (this.failed === 0) {
      this.say({ is: "saving" });
      this.sendSoon();
    }
    if (this.keeping) this.keep();
    this.arm();
  }

  private sendSoon(): void {
    const wait = this.others > 0 ? SYNC_TIMES.sendWithOthers : SYNC_TIMES.sendAlone;
    this.sendAt = Math.min(this.sendAt, Date.now() + wait);
  }

  /** The connection is back, or the member asks to try again. */
  now(): void {
    this.failed = 0;
    this.silent = 0;
    this.askAt = 0;
    if (this.unsaved) this.sendAt = 0;
    this.arm();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (!hidden) this.askAt = 0;
    else if (this.unsaved && this.failed === 0) this.sendAt = 0;
    this.arm();
  }

  /** Sends everything now. False when something is still not saved after that. */
  async flush(): Promise<boolean> {
    for (let round = 0; round < 20 && this.unsaved && !this.over; round++) {
      if (this.running) await this.running;
      else {
        this.sendAt = 0;
        await this.turn();
        if (this.failed > 0 || this.refused) break;
      }
    }
    return !this.unsaved;
  }

  /** Puts what is not saved yet into this browser. */
  keep(): void {
    const waiting = sendableSteps(this.view.state);
    this.keeping = waiting !== null;
    this.events.onKeep(
      waiting && {
        client: this.client,
        version: waiting.version,
        base: this.base.toJSON(),
        steps: waiting.steps.map((step) => step.toJSON()),
      },
    );
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.over || this.running) return;
    const due = Math.min(this.sendAt, this.hidden ? NEVER : this.askAt);
    if (due === NEVER) return;
    this.timer = setTimeout(() => void this.turn(), Math.max(0, due - Date.now()));
  }

  private turn(): Promise<void> {
    if (this.over || this.running) return this.running ?? Promise.resolve();
    const work = this.sendAt <= Date.now() ? this.send() : this.ask();
    this.running = work.finally(() => {
      this.running = null;
      this.arm();
    });
    return this.running;
  }

  private async send(): Promise<void> {
    this.sendAt = NEVER;
    const waiting = sendableSteps(this.view.state);
    if (!waiting) return this.settled();
    const steps = waiting.steps.slice(0, AT_ONCE);
    const reply = await this.port.send({
      version: waiting.version,
      steps: steps.map((step) => step.toJSON()),
      client: this.client,
    });
    if (this.over) return;
    switch (reply.kind) {
      case "ok":
        this.failed = 0;
        this.receive(
          steps,
          steps.map(() => this.client),
        );
        if (waiting.steps.length > AT_ONCE) this.sendAt = 0;
        // Written while this was on its way. After a failed try nothing else has set a time for it.
        else if (this.unsaved) this.sendSoon();
        return this.settled();
      case "behind":
        this.failed = 0;
        this.receiveSent(reply.steps);
        // Not all at the same moment again when several pages were behind.
        this.sendAt = Date.now() + Math.random() * 200;
        return this.settled();
      case "refused":
        this.refused = true;
        this.say({ is: "refused", message: reply.message });
        return this.keep();
      case "over":
        return this.end(reply.reason);
      case "later":
        this.sendAt = Date.now() + pause(++this.failed);
        this.say({ is: "waiting" });
        return this.keep();
    }
  }

  private async ask(): Promise<void> {
    const { state } = this.view;
    const askedAt = Date.now();
    const reply = await this.port.news({
      since: getVersion(state),
      client: this.client,
      ...this.cursor(state),
    });
    if (this.over) return;
    this.askAt = Date.now() + SYNC_TIMES.askAlone;
    if (reply.kind === "over") return this.end(reply.reason);
    if (reply.kind === "ok") {
      const news = reply.data;
      if (news.steps.length > 0) this.receiveSent(news.steps);
      this.others = news.others.length;
      if (this.others > 0) this.askAt = Date.now() + SYNC_TIMES.askWithOthers;
      this.events.onNews(news, askedAt);
      // Steps of this page can come back in the news when only the answer to them was lost.
      this.settled();
      this.silent = 0;
      // There is a connection again, so what waits does not have to wait for its own next try.
      if (this.failed > 0 && this.unsaved) this.sendAt = 0;
    } else if (reply.kind === "later") this.askAt = Date.now() + pause(++this.silent);
  }

  private settled(): void {
    if (this.over) return;
    if (this.unsaved) {
      if (this.failed === 0 && !this.refused) this.say({ is: "saving" });
      return;
    }
    this.sendAt = NEVER;
    this.refused = false;
    if (this.keeping) this.keep();
    this.say({ is: "saved" });
  }

  private say(state: SaveState): void {
    if (this.said === state.is && state.is !== "refused") return;
    this.said = state.is;
    this.events.onSave(state);
  }

  private end(reason: "too_far" | "locked" | "gone"): void {
    this.stop();
    this.events.onOver(reason);
  }

  private receiveSent(sent: readonly SentStep[]): void {
    const { schema } = this.view.state;
    try {
      this.receive(
        sent.map((s) => Step.fromJSON(schema, s.step)),
        sent.map((s) => s.client),
      );
    } catch {
      // A page from before an update of the Studio may not know a new block. It has to load again.
      this.end("too_far");
    }
  }

  private receive(steps: readonly Step[], clients: readonly string[]): void {
    let { base } = this;
    for (const step of steps) {
      const result = step.apply(base);
      if (!result.doc) throw new RangeError("The step does not fit");
      base = result.doc;
    }
    this.base = base;
    this.view.dispatch(
      receiveTransaction(this.view.state, steps, clients, { mapSelectionBackward: true }).setMeta(
        FROM_OTHERS,
        true,
      ),
    );
  }

  /** Where the caret stands in the text of the server, which does not have the last letters yet. */
  private cursor(state: EditorState): { anchor: number | null; head: number | null } {
    if (this.hidden) return { anchor: null, head: null };
    const waiting = sendableSteps(state)?.steps ?? [];
    const back = (pos: number) =>
      [...waiting].reverse().reduce((at, step) => step.getMap().invert().map(at), pos);
    return { anchor: back(state.selection.anchor), head: back(state.selection.head) };
  }
}

/** Where the caret of somebody else stands in this text, which has letters the server does not have yet. */
export function placeHere(state: EditorState, pos: number): number {
  const at = (sendableSteps(state)?.steps ?? []).reduce((here, step) => step.getMap().map(here), pos);
  return Math.max(0, Math.min(at, state.doc.content.size));
}
