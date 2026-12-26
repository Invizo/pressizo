// @vitest-environment jsdom
import { ToastProvider } from "@studio/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupTab } from "../../lib/backup-text";
import type { BackupView, ExecutionView, StorageItem } from "../../lib/backup-view";
import { BackupPanel } from "./backup-panel";

const router = { refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const answers: { status: number; body: unknown }[] = [];
const sent: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => {
  answers.length = sent.length = 0;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    sent.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const { status, body } = answers.shift() ?? { status: 200, body: {} };
    return Response.json(body, { status });
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const limits = { count: 0, days: 30, gigabytes: 0 };
const view: BackupView = {
  zone: "Europe/Berlin",
  settings: {
    enabled: true,
    frequency: "30 3 * * *",
    timeoutSeconds: 3600,
    s3Enabled: false,
    storageIds: [],
    localCopy: "keep",
    local: limits,
    s3: limits,
  },
  storages: [],
  plainAllowed: false,
  summary: { tone: "neutral", title: "No backup yet", body: "Next run: tomorrow, 03:30." },
  busy: false,
  importProblem: null,
  executions: [],
  page: 1,
  pages: 1,
  clean: { failed: 0, deleted: 0 },
};
const storage: StorageItem = {
  id: "s1",
  name: "R2",
  description: "",
  protocol: "https",
  host: "abc.r2.cloudflarestorage.com",
  port: null,
  path: "",
  bucket: "studio-backups",
  region: "auto",
  usable: true,
  lastError: null,
  copies: 2,
};
const row = (values: Partial<ExecutionView>): ExecutionView => ({
  id: "e1",
  state: "success",
  when: "Today, 03:30",
  ago: "7 hours ago",
  took: "1 min 12 s",
  size: "48.2 MB",
  places: ["This server"],
  download: "archive",
  copies: [],
  startedBy: "By the schedule",
  file: "studio-20261225-033000.dump",
  output: "Backup finished",
  ...values,
});
const show = (tab: BackupTab, values: Partial<BackupView> = {}) =>
  render(
    <ToastProvider>
      <BackupPanel tab={tab} view={{ ...view, ...values }} csrfToken="token" />
    </ToastProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Settings, Backup", () => {
  it("shows one tab at a time and marks it", () => {
    show("retention");
    const tabs = within(screen.getByRole("navigation", { name: "Backup" }));
    expect(tabs.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Schedule",
      "S3 storage",
      "Retention",
      "Executions",
    ]);
    expect(tabs.getByRole("link", { current: "page" }).textContent).toBe("Retention");
    expect(screen.queryByLabelText("Frequency")).toBeNull();
  });

  it("has no execution yet", () => {
    show("executions");
    expect(screen.getByRole("heading", { name: "No backup yet" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "No executions yet" })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("while one runs starts no second and looks again by itself", () => {
    vi.useFakeTimers();
    try {
      show("executions", { busy: true, executions: [row({ state: "running", download: null, size: null })] });
      expect(button("Back up now").disabled).toBe(true);
      expect(button("Import backup").disabled).toBe(true);
      expect(screen.getByText("In progress")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
      vi.advanceTimersByTime(6_500);
      expect(router.refresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists a success, an S3 warning and a failure, each with what can be done", async () => {
    show("executions", {
      clean: { failed: 1, deleted: 0 },
      executions: [
        row({ id: "ok" }),
        row({
          id: "warn",
          state: "warning",
          when: "Yesterday, 03:30",
          places: ["This server", "R2: failed"],
          copies: [{ name: "R2", ok: false, reason: "Access denied", path: null }],
        }),
        row({
          id: "bad",
          state: "failed",
          when: "23 December, 03:30",
          size: null,
          places: [],
          download: null,
        }),
      ],
    });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[0]!.textContent)).toEqual([
      "Success",
      "S3 warning",
      "Failed",
    ]);
    const link = (r: HTMLElement) => within(r).queryByRole("link")?.getAttribute("href");
    expect(rows.map(link)).toEqual([
      "/api/backup/executions/ok/download",
      "/api/backup/executions/warn/download",
      undefined,
    ]);
    expect(button("Clean failed backups").disabled).toBe(false);
    expect(button("Clean deleted entries").disabled).toBe(true);
    await userEvent.click(button("Details of the backup from yesterday, 03:30"));
    expect(within(screen.getByRole("dialog")).getByText("Access denied")).toBeTruthy();
  });

  it("asks before deleting and leaves the copies in S3 unless told otherwise", async () => {
    show("executions", {
      executions: [row({ copies: [{ name: "R2", ok: true, reason: null, path: "p" }] })],
    });
    await userEvent.click(button("Delete the backup from today, 03:30"));
    expect(sent).toEqual([]);
    const copies = screen.getByRole("checkbox", { name: "Also delete the copy in R2" }) as HTMLInputElement;
    expect(copies.checked).toBe(false);
    await userEvent.click(button("Delete backup"));
    expect(sent).toEqual([
      { method: "DELETE", path: "/api/backup/executions/e1", body: { storages: false } },
    ]);
  });

  it("writes the server's words beside the field of a wrong frequency", async () => {
    show("schedule");
    answers.push({
      status: 422,
      body: { message: "Nothing was saved.", fields: { frequency: "Not a schedule." } },
    });
    const field = screen.getByLabelText("Frequency");
    await userEvent.clear(field);
    await userEvent.type(field, "often");
    await userEvent.click(button("Save changes"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Not a schedule."));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(sent[0]!.body).toEqual({ frequency: "often", timeoutSeconds: "3600" });
  });

  it("turns the schedule off and offers to turn it on again", async () => {
    show("schedule");
    await userEvent.click(button("Disable backup"));
    expect(sent[0]!.body).toEqual({ enabled: false });
    cleanup();
    show("schedule", { settings: { ...view.settings, enabled: false } });
    expect(button("Enable backup")).toBeTruthy();
  });

  it("explains how to get a first storage", () => {
    show("storage");
    expect(screen.getByRole("heading", { name: "No S3 storage yet" })).toBeTruthy();
    expect(button("New storage")).toBeTruthy();
  });

  it("says why a storage is not usable", () => {
    show("storage", { storages: [{ ...storage, usable: false, lastError: "Access denied." }] });
    expect(screen.getByText("Not usable")).toBeTruthy();
    expect(screen.getByText(/Access denied\./)).toBeTruthy();
  });

  it("saves limits for S3 only while S3 is in use", async () => {
    show("retention");
    expect(screen.getAllByLabelText("Days to keep")).toHaveLength(1);
    await userEvent.click(button("Save changes"));
    expect(sent[0]!.body).toEqual({ local: { count: "0", days: "30", gigabytes: "0" } });
  });

  it("restores only after the file was checked and the word was typed", async () => {
    show("schedule");
    await userEvent.click(button("Import backup"));
    expect(screen.queryByRole("button", { name: "Restore backup" })).toBeNull();
    const source = { from: "server", path: "postgres/a.dump" };
    answers.push({
      status: 200,
      body: { checked: { source, name: "a", takenAt: "2026-12-24T02:30:00.000Z", bytes: 1e6, files: 3 } },
    });
    await userEvent.type(screen.getByLabelText("File path on the server"), "postgres/a.dump");
    await userEvent.click(button("Check file"));
    await waitFor(() => expect(button("Restore backup").disabled).toBe(true));
    expect(screen.getByText(/With 3 uploaded files\./)).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Type RESTORE to confirm"), "RESTORE");
    answers.push({ status: 202, body: { id: "i1" } });
    await userEvent.click(button("Restore backup"));
    expect(sent.at(-1)).toEqual({
      method: "POST",
      path: "/api/backup/import",
      body: { ...source, word: "RESTORE" },
    });
    await waitFor(() => expect(screen.getByText("Waiting for the worker")).toBeTruthy());
  });
});
