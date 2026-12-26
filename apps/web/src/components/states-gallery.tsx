"use client";

import { Button, EmptyState, ErrorState, LoadingState, messages, useToast } from "@studio/ui";
import { useState } from "react";
import { PageHeader } from "./page-header";

type Shown = "loading" | "empty" | "error" | "loaded";
const CHOICES: { value: Shown; label: string }[] = [
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "loaded", label: "Loaded" },
];

export function StatesGallery() {
  const [shown, setShown] = useState<Shown>("loading");
  const toast = useToast();

  return (
    <>
      <PageHeader title="Interface states" />
      <p className="mb-4 text-text-2">
        Each state a list or panel can be in. Choose one to see it. Trying again on the error state loads the
        list and shows a success message.
      </p>
      <div role="group" aria-label="State to show" className="mb-4 flex flex-wrap gap-2">
        {CHOICES.map((c) => (
          <Button
            key={c.value}
            variant={shown === c.value ? "primary" : "default"}
            aria-pressed={shown === c.value}
            onClick={() => setShown(c.value)}
          >
            {c.label}
          </Button>
        ))}
      </div>
      {shown === "loading" ? <LoadingState what="posts" /> : null}
      {shown === "empty" ? (
        <EmptyState
          title="No posts yet"
          description="Posts you write for an app appear here. Choose an app, then write the first one."
          action={<Button variant="primary">Write a post</Button>}
        />
      ) : null}
      {shown === "error" ? (
        <ErrorState
          what="posts"
          reason="The server did not answer in time."
          onRetry={() => {
            setShown("loaded");
            toast.show({ tone: "success", title: messages.success.loadedAgain("Posts") });
          }}
        />
      ) : null}
      {shown === "loaded" ? (
        <EmptyState title="Loaded" description="This is where the loaded list would appear." />
      ) : null}
    </>
  );
}
