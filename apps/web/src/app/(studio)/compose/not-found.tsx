import { NotFoundPage } from "../../../components/not-found-page";
import { notFoundText as t } from "../../../lib/not-found-text";

export default function DraftNotFound() {
  return (
    <NotFoundPage
      title={t.draft.title}
      body={t.draft.body}
      links={[
        { href: "/queue#drafts", label: t.toQueue },
        { href: "/", label: t.toHome },
      ]}
    />
  );
}
