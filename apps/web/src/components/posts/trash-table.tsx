"use client";

import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { blogText } from "../../lib/blog-text";

const t = blogText.trash;

type Row = { id: string; title: string; websites: string; deleted: string };

/** The Trash tab: deleted posts. Restoring one commits its last version again. */
export function TrashTable({ rows, csrfToken }: { rows: Row[]; csrfToken: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function restore(id: string) {
    setBusy(id);
    setError("");
    try {
      const res = await fetch(`/api/posts/${id}/undelete`, {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
      });
      const data = (await res.json()) as { message?: string };
      if (res.ok) {
        toast.show({ title: data.message ?? t.restored, tone: "success" });
        router.refresh();
      } else {
        setError(data.message ?? t.failed);
      }
    } catch {
      setError(t.offline);
    }
    setBusy(null);
  }

  return (
    <div className="@container" data-testid="trash">
      {error ? (
        <p role="alert" className="border-b border-border px-3 py-2 text-sm text-crit">
          {error}
        </p>
      ) : null}
      <Table label={t.label}>
        <TableHead>
          <tr>
            <TableHeaderCell>{blogText.columns.title}</TableHeaderCell>
            <TableHeaderCell className="@max-2xl:hidden">{blogText.columns.app}</TableHeaderCell>
            <TableHeaderCell className="@max-2xl:hidden">{t.deleted}</TableHeaderCell>
            <TableHeaderCell>
              <span className="sr-only">{t.actions}</span>
            </TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="w-full [overflow-wrap:anywhere]">
                <span id={`trash-${r.id}`} className="font-medium">
                  {r.title}
                </span>
                <span className="mt-0.5 block text-xs text-text-2 @2xl:hidden">
                  {t.line(r.websites, r.deleted)}
                </span>
              </TableCell>
              <TableCell className="min-w-32 [overflow-wrap:anywhere] @max-2xl:hidden">
                {r.websites}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums @max-2xl:hidden">{r.deleted}</TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  disabled={busy !== null}
                  aria-describedby={`trash-${r.id}`}
                  onClick={() => void restore(r.id)}
                >
                  {busy === r.id ? t.restoring : t.restore}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
