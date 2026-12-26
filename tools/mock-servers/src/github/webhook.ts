import { createHmac, randomUUID } from "node:crypto";

export interface WebhookTarget {
  url: string;
  secret: string;
}

export function signBody(secret: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

export interface Delivery {
  guid: string;
  status: number | null;
  error?: string;
}

/** POSTs an event the way GitHub does: JSON body, X-GitHub-Event, X-GitHub-Delivery, X-Hub-Signature-256 over the raw bytes. */
export async function deliverWebhook(
  target: WebhookTarget,
  event: string,
  payload: unknown,
  hookId = 1,
): Promise<Delivery> {
  const guid = randomUUID();
  const body = JSON.stringify(payload);
  try {
    const res = await fetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "GitHub-Hookshot/mock",
        "x-github-event": event,
        "x-github-delivery": guid,
        "x-github-hook-id": String(hookId),
        "x-github-hook-installation-target-type": "integration",
        "x-github-hook-installation-target-id": "12345",
        "x-hub-signature-256": signBody(target.secret, body),
      },
      body,
    });
    return { guid, status: res.status };
  } catch (error) {
    return { guid, status: null, error: String(error) };
  }
}
