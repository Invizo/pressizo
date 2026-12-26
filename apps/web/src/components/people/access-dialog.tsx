"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Select,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { peopleText } from "../../lib/people-text";
import { send } from "./send";

export type RoleOption = { id: string; name: string };
/** What the acting member may hand out. The server checks the same again. */
export type AccessOptions = {
  roles: RoleOption[];
  apps: { slug: string; name: string }[];
  /** They work on some apps only, so whatever they give must name apps. */
  scoped: boolean;
};

/** A role and the apps it holds for. No app chosen means every app. */
export function AccessFields({
  id,
  options,
  roleId,
  onRole,
  apps,
  onApps,
  scopedHelp,
}: {
  id: string;
  options: AccessOptions;
  roleId: string;
  onRole: (id: string) => void;
  apps: string[];
  onApps: (apps: string[]) => void;
  scopedHelp: string;
}) {
  return (
    <>
      <Field id={`${id}-role`} label={peopleText.roleLabel}>
        <Select
          options={options.roles.map((r) => ({ value: r.id, label: r.name }))}
          placeholder={peopleText.rolePlaceholder}
          value={roleId || undefined}
          onValueChange={onRole}
        />
      </Field>
      <fieldset className="m-0 grid gap-1 border-0 p-0">
        <legend className="pb-1 text-sm text-text">{peopleText.appsLegend}</legend>
        {options.apps.length === 0 ? (
          <p className="text-xs text-text-2">{peopleText.noApps}</p>
        ) : (
          <>
            {options.apps.map((a) => (
              <label
                key={a.slug}
                htmlFor={`${id}-app-${a.slug}`}
                className="flex min-h-8 items-center gap-2 touch:min-h-tap"
              >
                <input
                  id={`${id}-app-${a.slug}`}
                  type="checkbox"
                  className="size-4 flex-none touch:size-5"
                  checked={apps.includes(a.slug)}
                  onChange={(e) =>
                    onApps(e.target.checked ? [...apps, a.slug] : apps.filter((s) => s !== a.slug))
                  }
                />
                <span>{a.name}</span>
              </label>
            ))}
            <p className="text-xs text-text-2">{options.scoped ? scopedHelp : peopleText.appsHelp}</p>
          </>
        )}
      </fieldset>
    </>
  );
}

/** Gives a person a role and apps: when they are let in, and whenever that changes later. */
export function AccessDialog({
  label,
  describedAs,
  title,
  body,
  submit,
  done,
  path,
  action,
  start,
  options,
  csrfToken,
}: {
  label: string;
  describedAs: string;
  title: string;
  body: string;
  submit: string;
  done: string;
  path: string;
  action: "approve" | "access";
  /** What the person has now. */
  start?: { role: RoleOption; apps: string[] };
  options: AccessOptions;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [roleId, setRoleId] = useState("");
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = `${action}-${path.split("/").at(-1)}`;
  // Someone may hold a role this member cannot give. It stays in the list, so only their apps can be changed.
  const roles =
    start && !options.roles.some((r) => r.id === start.role.id)
      ? [start.role, ...options.roles]
      : options.roles;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setRoleId(start?.role.id ?? "");
    setApps(start?.apps ?? []);
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (options.scoped && apps.length === 0) {
      setError(peopleText.appsHelpAccessScoped);
      return;
    }
    setBusy(true);
    const result = await send("POST", path, csrfToken, {
      action,
      roleId,
      appScope: apps.length > 0 ? apps : undefined,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? peopleText.failed);
      return;
    }
    toast.show({ title: done, tone: "success" });
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant={action === "approve" ? "primary" : "default"} aria-label={describedAs}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={title}
        description={body}
        footer={
          <>
            <DialogClose asChild>
              <Button>{peopleText.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form={form} disabled={busy}>
              {busy ? peopleText.saving : submit}
            </Button>
          </>
        }
      >
        <form id={form} onSubmit={save} className="grid gap-4" noValidate>
          <AccessFields
            id={form}
            options={{ ...options, roles }}
            roleId={roleId}
            onRole={setRoleId}
            apps={apps}
            onApps={setApps}
            scopedHelp={peopleText.appsHelpAccessScoped}
          />
          {error ? (
            <p role="alert" className="text-xs font-medium text-crit">
              {error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
