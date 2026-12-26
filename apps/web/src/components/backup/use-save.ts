import { useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "./send";

/** Saves a part of the settings: the server's words beside each field, a message when it worked. */
export function useSave(csrfToken: string) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function save(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true);
    const answer = await send(csrfToken, "PATCH", "settings", body);
    setBusy(false);
    setErrors(answer.fields);
    toast.show({ title: answer.ok ? done : answer.message, tone: answer.ok ? "success" : "error" });
    if (answer.ok) router.refresh();
    return answer.ok;
  }
  return { save, busy, errors };
}
