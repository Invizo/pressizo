// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDraft, type Outcome } from "./use-draft";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setUp = (outcome: Outcome = "saved") => {
  const save = vi.fn(async (_next: string, _was: string, _closing: boolean) => outcome);
  const hook = renderHook(({ saved }) => useDraft(saved, save, 700), { initialProps: { saved: "one" } });
  return { save, ...hook };
};

it("saves once after the last letter, with what the field said before", async () => {
  const { save, result } = setUp();
  act(() => result.current.write("tw"));
  await act(() => vi.advanceTimersByTimeAsync(500));
  act(() => result.current.write("two"));
  await act(() => vi.advanceTimersByTimeAsync(699));
  expect(save).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(save.mock.calls).toEqual([["two", "one", false]]);
});

it("keeps what is written while others change the field, and saves nothing when it is as before", async () => {
  const { save, result, rerender } = setUp();
  act(() => result.current.write("two"));
  rerender({ saved: "from Ben" });
  expect(result.current.value).toBe("two");
  act(() => result.current.write("one"));
  await act(() => result.current.commit());
  expect(save).not.toHaveBeenCalled();
  expect(result.current.value).toBe("from Ben");
});

it("shows the newer words after a conflict and offers the own ones", async () => {
  const { save, result, rerender } = setUp("changed");
  act(() => result.current.write("mine"));
  rerender({ saved: "theirs" });
  await act(() => result.current.commit());
  expect(result.current).toMatchObject({ value: "theirs", mine: "mine" });
  save.mockResolvedValue("saved");
  act(() => result.current.useMine());
  await act(() => result.current.commit());
  expect(save).toHaveBeenLastCalledWith("mine", "theirs", false);
  expect(result.current.mine).toBeNull();
});

it("leaves refused words in the field", async () => {
  const { result } = setUp("refused");
  act(() => result.current.write(""));
  await act(() => result.current.commit());
  expect(result.current.value).toBe("");
});

it("saves when the panel closes", async () => {
  const { save, result, unmount } = setUp();
  act(() => result.current.write("last words"));
  unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(save.mock.calls).toEqual([["last words", "one", true]]);
});
