import type { BlogName, SocialName } from "@studio/core/docs/names";
import { Badge } from "@studio/ui";
import { blogText } from "../../lib/blog-text";
import { composeText } from "../../lib/compose-text";

const BLOG_TONE = {
  hidden: "neutral",
  in_review: "info",
  scheduled: "ok",
  visible: "ok",
  failed: "crit",
} as const satisfies Record<BlogName["status"], string>;
const SOCIAL_TONE = {
  draft: "neutral",
  waiting_approval: "info",
  queued: "ok",
  publishing: "info",
  published: "ok",
  partly_failed: "warn",
  failed: "crit",
  missed: "warn",
} as const satisfies Record<SocialName["status"], string>;

/** Where a post is now, in the words of the Posts and Compose pages. */
export function PostState({
  kind,
  status,
}: {
  kind: "blog" | "social";
  status: BlogName["status"] | SocialName["status"];
}) {
  if (kind === "blog") {
    const blog = status as BlogName["status"];
    return <Badge tone={BLOG_TONE[blog]}>{blogText.statuses[blog]}</Badge>;
  }
  const social = status as SocialName["status"];
  return <Badge tone={SOCIAL_TONE[social]}>{composeText.statuses[social]}</Badge>;
}
