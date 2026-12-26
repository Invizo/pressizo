"use client";

import * as RadixToast from "@radix-ui/react-toast";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { cn } from "./cn";

export type ToastTone = "success" | "error" | "info";
export type ToastInput = {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** One thing to do about it, for example Undo. `altText` tells a screen reader how to do the same without the message. */
  action?: { label: string; altText: string; onSelect: () => void };
  /** A new message of the same group takes the place of the one before it. */
  group?: string;
};
type Item = ToastInput & { id: number };

const ToastContext = createContext<{ show: (toast: ToastInput) => void } | null>(null);

/** Shows a message that goes away by itself. Success and info are polite; errors interrupt. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}

const tones: Record<ToastTone, string> = {
  success: "border-l-ok",
  error: "border-l-crit-fill",
  info: "border-l-info",
};

const linkButton = "text-left text-xs text-link hover:underline touch:min-h-tap touch:min-w-tap";

let counter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const show = useCallback(
    (toast: ToastInput) =>
      setItems((list) => [
        ...list.filter((i) => !toast.group || i.group !== toast.group),
        { ...toast, id: ++counter },
      ]),
    [],
  );
  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      <RadixToast.Provider label="Notification" duration={6000}>
        {children}
        {items.map((item) => (
          <RadixToast.Root
            key={item.id}
            type={item.tone === "error" ? "foreground" : "background"}
            onOpenChange={(open) => {
              if (!open) setItems((list) => list.filter((i) => i.id !== item.id));
            }}
            className={cn(
              "grid gap-0.5 rounded-lg border-l-4 bg-surface p-3 text-text shadow-pop",
              tones[item.tone ?? "info"],
            )}
          >
            <RadixToast.Title className="text-sm font-strong">{item.title}</RadixToast.Title>
            {item.description ? (
              <RadixToast.Description className="text-text-2">{item.description}</RadixToast.Description>
            ) : null}
            <div className="mt-1 flex gap-4">
              {item.action ? (
                <RadixToast.Action
                  altText={item.action.altText}
                  onClick={item.action.onSelect}
                  className={cn(linkButton, "font-strong")}
                >
                  {item.action.label}
                </RadixToast.Action>
              ) : null}
              <RadixToast.Close className={cn(linkButton, "font-medium")}>Dismiss</RadixToast.Close>
            </div>
          </RadixToast.Root>
        ))}
        <RadixToast.Viewport
          aria-label="Notifications"
          className="fixed bottom-4 left-1/2 z-80 grid w-[min(380px,calc(100vw-2rem))] -translate-x-1/2 gap-2 outline-none"
        />
      </RadixToast.Provider>
    </ToastContext.Provider>
  );
}
