import { NotFoundPage } from "../../../../components/not-found-page";
import { notFoundText as t } from "../../../../lib/not-found-text";

export default function PostNotFound() {
  return (
    <NotFoundPage
      title={t.post.title}
      body={t.post.body}
      links={[
        { href: "/posts", label: t.toPosts },
        { href: "/", label: t.toHome },
      ]}
    />
  );
}
