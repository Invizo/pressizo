import { buttonClasses } from "@studio/ui";
import { PageHeader } from "./page-header";

export type WayOut = { href: string; label: string };

/** What a page says when its address leads nowhere. The first link is the one most people want, so it stands out. */
export function NotFoundPage({ title, body, links }: { title: string; body: string; links: WayOut[] }) {
  return (
    <>
      <PageHeader title={title} />
      <p className="max-w-[60ch] text-sm text-text-2">{body}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {links.map((link, i) => (
          <a key={link.href} href={link.href} className={buttonClasses(i === 0 ? "primary" : "default")}>
            {link.label}
          </a>
        ))}
      </div>
    </>
  );
}
