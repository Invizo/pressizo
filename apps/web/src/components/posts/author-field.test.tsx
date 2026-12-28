// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthorField, type AuthorChoice } from "./author-field";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const people = [
  { id: "1", name: "Ana" },
  { id: "2", name: "Ben" },
];
const show = (author: AuthorChoice, answer?: Response) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer ?? Response.json({}));
  vi.stubGlobal("fetch", fetch);
  render(<AuthorField postId="p1" csrfToken="t" author={author} />);
  return fetch;
};
const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Author" });

describe("the author of a post in the editor", () => {
  it("is stored as soon as it is chosen", async () => {
    const fetch = show({ id: "1", name: "Ana", choices: people });
    await userEvent.selectOptions(select(), "Ben");
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Ben is the author now.");
    expect(fetch).toHaveBeenCalledWith(
      "/api/posts/p1/author",
      expect.objectContaining({ body: '{"memberId":"2"}' }),
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("goes back to the one before when the server refuses, and says why", async () => {
    show({ id: "1", name: "Ana", choices: people }, Response.json({ message: "Not Ben." }, { status: 422 }));
    await userEvent.selectOptions(select(), "Ben");
    expect((await screen.findByRole("alert")).textContent).toBe("Not Ben.");
    await waitFor(() => expect(select().value).toBe("1"));
  });

  it("names an author who can no longer be chosen", () => {
    show({ id: null, name: "Imported", choices: people });
    expect([...select().options].map((o) => o.text)).toEqual(["Imported", "Ana", "Ben"]);
    expect(select().value).toBe("");
  });

  it("is only read by who may not change it", () => {
    show({ id: "1", name: "Ana", choices: [] });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByTestId("post-author-fixed").textContent).toBe("AuthorAna");
  });
});
