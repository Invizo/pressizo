import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { DeniedState, EmptyState, ErrorState, LoadingState } from "./states";

const html = (el: ReactElement) => renderToStaticMarkup(el);

describe("LoadingState", () => {
  it("says what is loading and is announced politely", () => {
    const m = html(<LoadingState what="posts" />);
    expect(m).toContain('role="status"');
    expect(m).toContain("Loading posts");
    expect(m).toContain('aria-busy="true"');
  });

  it("draws placeholder rows that screen readers skip and that do not animate", () => {
    const m = html(<LoadingState what="posts" rows={3} />);
    expect(m).toContain('aria-hidden="true"');
    expect(m.match(/grid-cols-\[40px_1fr_80px\]/g)).toHaveLength(3);
    expect(m).not.toContain("animate-pulse");
  });
});

describe("EmptyState", () => {
  it("says why it is empty and offers the next action", () => {
    const m = html(
      <EmptyState
        title="No posts yet"
        description="Posts you write for this app appear here."
        action={<Button variant="primary">Write a post</Button>}
      />,
    );
    expect(m).toContain("No posts yet");
    expect(m).toContain("Posts you write for this app appear here.");
    expect(m).toContain("Write a post");
  });

  it("is a labelled section so it has a heading of its own", () => {
    expect(html(<EmptyState title="No posts yet" description="Nothing here." />)).toContain("<h2");
  });
});

describe("ErrorState", () => {
  it("says what failed, the reason when known, and offers Try again", () => {
    const m = html(
      <ErrorState what="posts" reason="The server did not answer in time." onRetry={() => {}} />,
    );
    expect(m).toContain('role="alert"');
    expect(m).toContain("The posts could not be loaded.");
    expect(m).toContain("The server did not answer in time.");
    expect(m).toContain("Try again");
  });

  it("gives a next step when the reason is unknown", () => {
    const m = html(<ErrorState what="posts" onRetry={() => {}} />);
    expect(m).toContain("Try again");
    expect(m).toMatch(/try again|ask an Owner/i);
  });

  it("does not use colour alone: it has an icon and words", () => {
    expect(html(<ErrorState what="posts" onRetry={() => {}} />)).toContain("<svg");
  });
});

describe("DeniedState", () => {
  it("names the missing permission and who can change it", () => {
    const m = html(<DeniedState what="the Roles page" permission="Change roles" />);
    expect(m).toContain("Change roles");
    expect(m).toMatch(/Owner or Admin/);
  });
});
