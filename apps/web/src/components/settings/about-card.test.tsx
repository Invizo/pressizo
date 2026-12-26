// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AboutCard } from "./about-card";

it("says which version runs and links to the source code of this Studio", () => {
  render(<AboutCard sourceUrl="https://code.example.com/my-studio" />);
  expect(screen.getByRole("region", { name: "About this Studio" }).textContent).toMatch(
    /Pressizo \d+\.\d+\.\d+ is free software/,
  );
  expect(screen.getByRole("link", { name: "Source code and license" }).getAttribute("href")).toBe(
    "https://code.example.com/my-studio",
  );
});
