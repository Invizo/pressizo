// @vitest-environment jsdom
import type { Attention, AttentionItem } from "@studio/networks/analytics/attention";
import type { PublishingNumbers } from "@studio/networks/analytics/numbers";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { inPairs, type Block } from "./analytics-section";
import { AttentionList } from "./attention-list";
import { Figures } from "./figures";
import { LineChart } from "./line-chart";

afterEach(cleanup);

const days = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"];
const series = [
  { key: "linkedin" as const, name: "LinkedIn", values: [0, 5, 0, 1] },
  { key: "x" as const, name: "X", values: [null, 0, 4, null] },
];
const lines = () => [...document.querySelectorAll("path[data-channel]")].map((p) => p.getAttribute("d"));

describe("a chart over the days of a period", () => {
  it("speaks and shows every value of the day the arrow keys reach, and Escape closes it", async () => {
    render(<LineChart label="Engagement" days={days} series={series} missing="No reading" />);
    const day = screen.getByRole("slider", { name: "Day in Engagement" });
    day.focus();
    await userEvent.keyboard("{Home}{ArrowRight}{ArrowRight}");
    expect(day.getAttribute("aria-valuetext")).toBe("24 Dec 2026: LinkedIn 0, X 4");
    expect(screen.getByTestId("chart-day").textContent).toBe("24 Dec 2026LinkedIn0X4");
    await userEvent.keyboard("{End}{ArrowRight}");
    expect(day.getAttribute("aria-valuetext")).toBe("25 Dec 2026: LinkedIn 1, X No reading");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("chart-day")).toBeNull();
  });

  it("draws nothing where a day has no value, instead of falling to zero", () => {
    render(<LineChart label="Engagement" days={days} series={series} missing="No reading" />);
    expect(lines()[1]!.match(/[ML]/g)).toEqual(["M", "L"]);
  });

  it("switches a line off by its name and brings all back when the last one would go", async () => {
    render(<LineChart label="Engagement" days={days} series={series} missing="No reading" />);
    await userEvent.click(screen.getByRole("button", { name: "LinkedIn", pressed: true }));
    expect(lines()).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "X" }));
    expect(lines()).toHaveLength(2);
  });

  it("shows the lines of the next filter even when they were switched off before", async () => {
    const chart = (shown: typeof series) => (
      <LineChart label="Engagement" days={days} series={shown} missing="No reading" />
    );
    const { rerender } = render(chart(series));
    await userEvent.click(screen.getByRole("button", { name: "X" }));
    rerender(chart(series.slice(1)));
    expect(lines()).toHaveLength(1);
  });

  it("writes a gain with its sign", () => {
    render(<LineChart label="Growth" days={days} series={series.slice(0, 1)} signed missing="No reading" />);
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("25 Dec 2026: LinkedIn +1");
  });
});

describe("the four figures", () => {
  const numbers = {
    days: 30,
    app: "gridora",
    current: { blogVisible: 2, socialPublished: 1, failed: 0, scheduled: 3 },
    previous: { blogVisible: 0, socialPublished: 4, failed: 0, scheduled: 9 },
  } as PublishingNumbers;

  it("lead to the items they count, with the app, and only where there are any", () => {
    render(<Figures numbers={numbers} pages={["/", "/posts", "/calendar"]} />);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/posts?status=visible&app=gridora",
      "/calendar?status=published&app=gridora",
      "/calendar?status=scheduled&app=gridora",
    ]);
    expect(screen.getAllByRole("listitem").map((li) => li.lastChild!.textContent)).toEqual([
      "Up 2 from 0",
      "Down 3 from 4",
      "Same as before",
      "Down 6 from 9",
    ]);
  });

  it("leave out links to pages the member may not open", () => {
    render(<Figures numbers={numbers} pages={["/", "/calendar"]} />);
    expect(screen.queryByRole("link", { name: "View posts" })).toBeNull();
    expect(screen.getByRole("link", { name: "View published" })).toBeTruthy();
  });
});

describe("the attention list", () => {
  const item = (n: number, kind: AttentionItem["kind"]): AttentionItem => ({
    kind,
    id: String(n),
    title: `Item ${n}`,
    detail: "Detail",
    href: `/posts/${n}`,
    at: null,
  });

  it("keeps the first three in view and says what kind the others are", () => {
    const items = [
      item(1, "approval"),
      item(2, "approval"),
      item(3, "approval"),
      item(4, "failed"),
      item(5, "due"),
      item(6, "due"),
    ];
    render(<AttentionList attention={{ items, next: [] } as Attention} zone="Europe/Berlin" />);
    const list = within(screen.getByTestId("attention-list"));
    expect(list.getByText("Show 3 more: 1 failed, 2 due in 24 hours")).toBeTruthy();
    expect(list.getAllByRole("link", { hidden: true }).map((a) => a.getAttribute("href"))).toEqual(
      items.map((i) => i.href),
    );
  });

  it("names a pause among the others", () => {
    const items = [
      item(1, "approval"),
      item(2, "approval"),
      item(3, "approval"),
      item(4, "website_paused"),
      item(5, "queue_paused"),
    ];
    render(<AttentionList attention={{ items, next: [] } as Attention} zone="Europe/Berlin" />);
    expect(screen.getByText("Show 2 more: website access paused, paused queues")).toBeTruthy();
  });
});

describe("the grid of cards", () => {
  it("pairs half cards and widens one that is left alone", () => {
    const block = (id: string, half = false): Block => ({ id, half, node: null });
    const out = inPairs([block("a", true), block("b"), block("c", true), block("d", true), block("e", true)]);
    expect(out.map((b) => `${b.id}${b.half ? " half" : ""}`)).toEqual(["a", "b", "c half", "d half", "e"]);
  });
});
