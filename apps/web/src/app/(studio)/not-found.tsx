import type { Metadata } from "next";
import { NotFoundPage } from "../../components/not-found-page";
import { notFoundText as t } from "../../lib/not-found-text";

export const metadata: Metadata = { title: t.page.title };

/**
 * A page inside the Studio that turns an address down, such as a Backup tab that does not exist. The layout around
 * it already draws the menu; without this file the root not-found page would draw it a second time.
 */
export default function StudioNotFound() {
  return <NotFoundPage title={t.page.title} body={t.page.body} links={[{ href: "/", label: t.toHome }]} />;
}
