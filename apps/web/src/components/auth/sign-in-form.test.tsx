// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SignInForm } from "./sign-in-form";

afterEach(cleanup);

describe("the sign-in page at another address than the Studio's own", () => {
  it("links to the right address, with the way back, instead of asking for an email address", () => {
    render(<SignInForm studioAddress="https://studio-dev.example.com" returnTo="/posts?app=shop" />);
    const link = screen.getByRole("link", { name: "Sign in at studio-dev.example.com" });
    expect(link.getAttribute("href")).toBe(
      "https://studio-dev.example.com/sign-in?next=%2Fposts%3Fapp%3Dshop",
    );
    expect(screen.queryByLabelText("Email address")).toBeNull();
  });

  it("asks for the email address at the Studio's own address, whatever its path or last slash", () => {
    render(<SignInForm studioAddress={`${window.location.origin}/`} />);
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.queryByTestId("other-address")).toBeNull();
  });
});
