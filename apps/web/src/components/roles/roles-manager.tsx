"use client";

import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { rolesText } from "../../lib/roles-text";

export type PermissionGroupView = {
  label: string;
  permissions: { key: string; label: string; description: string }[];
};
export type RoleRowView = {
  id: string;
  name: string;
  /** The Owner role: always full access, cannot be edited or deleted. */
  fixed: boolean;
  /** One of the six roles made on first start; an ordinary role otherwise. */
  starting: boolean;
  permissions: string[];
  /** null: every app. */
  appScope: string[] | null;
  memberCount: number;
};
export type AppChoice = { slug: string; name: string };

async function send(
  method: string,
  path: string,
  csrfToken: string,
  body?: unknown,
): Promise<{ ok: boolean; code?: string; message?: string }> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    return { ok: false, code: data.error, message: data.message };
  } catch {
    return { ok: false };
  }
}

function PermissionList({
  role,
  groups,
  locked,
}: {
  role: RoleRowView;
  groups: PermissionGroupView[];
  locked: readonly string[];
}) {
  return (
    <div className="grid gap-4 pt-3">
      {groups.map((group) => (
        <section key={group.label} aria-label={`${group.label} permissions`}>
          <h3 className="pb-1 text-xs font-medium text-text-2">{group.label}</h3>
          <ul className="m-0 grid list-none gap-1 p-0">
            {group.permissions.map((p) => {
              const allowed = role.permissions.includes(p.key);
              return (
                <li key={p.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="min-w-24 text-xs font-medium">
                    {allowed
                      ? rolesText.allowed
                      : locked.includes(p.key)
                        ? rolesText.ownerOnly
                        : rolesText.notAllowed}
                  </span>
                  <span className="flex-1 basis-60">
                    <span className="font-medium">{p.label}.</span>{" "}
                    <span className="text-text-2">{p.description}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Where the role form shows an error: at the name, at the apps, or beside the buttons for anything else. */
type RoleProblem = { at: "name" | "apps" | "form"; message: string };

function RoleEditor({
  groups,
  locked,
  apps,
  csrfToken,
  role,
  triggerLabel,
  triggerVariant,
}: {
  groups: PermissionGroupView[];
  locked: readonly string[];
  apps: AppChoice[];
  csrfToken: string;
  role?: RoleRowView;
  triggerLabel: ReactNode;
  triggerVariant?: "primary";
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(role?.name ?? "");
  const [selected, setSelected] = useState<string[]>(role?.permissions ?? []);
  const [limited, setLimited] = useState(role?.appScope != null);
  const [chosenApps, setChosenApps] = useState<string[]>(role?.appScope ?? []);
  const [problem, setProblem] = useState<RoleProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = `role-form-${role?.id ?? "new"}`;
  const appMissing = problem?.at === "apps" && limited && chosenApps.length === 0;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setName(role?.name ?? "");
      setSelected(role?.permissions ?? []);
      setLimited(role?.appScope != null);
      setChosenApps(role?.appScope ?? []);
      setProblem(null);
    }
  }

  /** The form is longer than the dialog, so the focus goes to the field, which scrolls it and its error into view. */
  function refuse(at: RoleProblem["at"], message: string) {
    setProblem({ at, message });
    if (at !== "form") document.getElementById(`${formId}-${at}`)?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    if (limited && chosenApps.length === 0) {
      refuse("apps", rolesText.pickAnApp);
      return;
    }
    setBusy(true);
    const body = { name, permissions: selected, appScope: limited ? chosenApps : null };
    const result = role
      ? await send("PATCH", `/api/roles/${role.id}`, csrfToken, body)
      : await send("POST", "/api/roles", csrfToken, body);
    setBusy(false);
    if (!result.ok) {
      const atName = result.code === "name_taken" || result.code === "name_invalid";
      refuse(atName ? "name" : "form", result.message ?? rolesText.failed);
      return;
    }
    toast.show({
      title: role ? rolesText.saved(name.trim()) : rolesText.created(name.trim()),
      tone: "success",
    });
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant}>{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent
        title={role ? rolesText.editTitle(role.name) : rolesText.createTitle}
        footer={
          <>
            {problem?.at === "form" ? (
              <p role="alert" className="w-full text-xs font-medium text-crit">
                {problem.message}
              </p>
            ) : null}
            <DialogClose asChild>
              <Button>{rolesText.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form={formId} disabled={busy}>
              {role ? rolesText.save : rolesText.create}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="grid gap-4" noValidate>
          <Field
            id={`${formId}-name`}
            label={rolesText.nameLabel}
            help={rolesText.nameHelp}
            error={problem?.at === "name" ? problem.message : undefined}
          >
            <Input
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(null);
              }}
              autoComplete="off"
            />
          </Field>
          <fieldset className="m-0 grid gap-3 border-0 p-0">
            <legend className="pb-1 text-sm font-strong">{rolesText.permissionsLegend}</legend>
            {groups.map((group) => (
              <div key={group.label} className="grid gap-1">
                <p className="text-xs font-medium text-text-2">{group.label}</p>
                {group.permissions.map((p) => {
                  const id = `${formId}-${p.key}`;
                  const isLocked = locked.includes(p.key);
                  return (
                    <label
                      key={p.key}
                      htmlFor={id}
                      className="flex min-h-8 items-start gap-2 py-1 touch:min-h-tap touch:items-center"
                    >
                      <input
                        id={id}
                        type="checkbox"
                        className="mt-0.5 size-4 flex-none touch:size-5"
                        checked={selected.includes(p.key)}
                        disabled={isLocked}
                        onChange={(e) =>
                          setSelected((cur) =>
                            e.target.checked ? [...cur, p.key] : cur.filter((k) => k !== p.key),
                          )
                        }
                      />
                      <span>
                        <span className="font-medium">{p.label}</span>
                        <span className="block text-xs text-text-2">{p.description}</span>
                        {isLocked ? (
                          <span className="block text-xs font-medium">{rolesText.lockedNote}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </fieldset>
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className="pb-1 text-sm font-strong">{rolesText.appsLegend}</legend>
            <p className="pb-1 text-xs text-text-2">{rolesText.appsHelp}</p>
            <label className="flex min-h-8 items-center gap-2 touch:min-h-tap">
              <input
                type="radio"
                name={`${formId}-scope`}
                className="size-4 flex-none touch:size-5"
                checked={!limited}
                onChange={() => setLimited(false)}
              />
              <span className="font-medium">{rolesText.allApps}</span>
            </label>
            <label className="flex min-h-8 items-center gap-2 touch:min-h-tap">
              <input
                id={`${formId}-apps`}
                type="radio"
                name={`${formId}-scope`}
                className="size-4 flex-none touch:size-5"
                checked={limited}
                onChange={() => setLimited(true)}
                aria-describedby={appMissing ? `${formId}-apps-error` : undefined}
              />
              <span className="font-medium">{rolesText.onlyThese}</span>
            </label>
            {appMissing ? (
              <p id={`${formId}-apps-error`} role="alert" className="text-xs font-medium text-crit">
                {problem.message}
              </p>
            ) : null}
            {limited ? (
              apps.length === 0 ? (
                <p className="text-xs text-text-2">{rolesText.noApps}</p>
              ) : (
                <div className="grid gap-1 pl-6">
                  {apps.map((a) => (
                    <label key={a.slug} className="flex min-h-8 items-center gap-2 touch:min-h-tap">
                      <input
                        type="checkbox"
                        className="size-4 flex-none touch:size-5"
                        checked={chosenApps.includes(a.slug)}
                        onChange={(e) =>
                          setChosenApps((cur) =>
                            e.target.checked ? [...cur, a.slug] : cur.filter((k) => k !== a.slug),
                          )
                        }
                      />
                      <span>{a.name}</span>
                    </label>
                  ))}
                </div>
              )
            ) : null}
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteRole({ role, csrfToken }: { role: RoleRowView; csrfToken: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await send("DELETE", `/api/roles/${role.id}`, csrfToken);
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? rolesText.failed);
      return;
    }
    toast.show({ title: rolesText.deleted(role.name), tone: "success" });
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={`${rolesText.remove} ${role.name}`}>{rolesText.remove}</Button>
      </DialogTrigger>
      <DialogContent
        title={rolesText.deleteTitle(role.name)}
        description={role.memberCount === 0 ? rolesText.deleteBody : undefined}
        footer={
          <>
            <DialogClose asChild>
              <Button>{rolesText.cancel}</Button>
            </DialogClose>
            <Button variant="critical" onClick={confirm} disabled={busy}>
              {rolesText.remove}
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="font-medium text-crit">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PreviewButton({ role, csrfToken }: { role: RoleRowView; csrfToken: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    const result = await send("POST", "/api/account/preview", csrfToken, { roleId: role.id });
    if (!result.ok) {
      setBusy(false);
      toast.show({ title: result.message ?? rolesText.previewFailed, tone: "error" });
      return;
    }
    window.location.assign("/");
  }
  return (
    <Button onClick={start} disabled={busy}>
      {rolesText.previewAs(role.name)}
    </Button>
  );
}

export function RolesManager({
  roles,
  groups,
  locked,
  apps,
  csrfToken,
}: {
  roles: RoleRowView[];
  groups: PermissionGroupView[];
  locked: readonly string[];
  apps: AppChoice[];
  csrfToken: string;
}) {
  const appName = (slug: string) => apps.find((a) => a.slug === slug)?.name ?? slug;
  const hasCustom = roles.some((r) => !r.fixed && !r.starting);
  const total = groups.reduce((n, g) => n + g.permissions.length, 0);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="max-w-[62ch] flex-1 basis-72 text-text-2">{rolesText.intro}</p>
        <RoleEditor
          groups={groups}
          locked={locked}
          apps={apps}
          csrfToken={csrfToken}
          triggerLabel={rolesText.newRole}
          triggerVariant="primary"
        />
      </div>
      {!hasCustom ? (
        <section className="grid gap-1 rounded-lg bg-surface px-4 py-5 shadow-card">
          <h2 className="text-md font-strong">{rolesText.noCustomTitle}</h2>
          <p className="text-text-2">{rolesText.noCustomBody}</p>
        </section>
      ) : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {roles.map((role) => (
          <li key={role.id} className="rounded-lg bg-surface p-4 shadow-card">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 basis-60 flex-wrap items-center gap-2">
                <h2 className="text-md font-strong [overflow-wrap:anywhere]">{role.name}</h2>
                <Badge tone={role.fixed || role.starting ? "neutral" : "info"}>
                  {role.fixed ? rolesText.fixed : role.starting ? rolesText.starting : rolesText.custom}
                </Badge>
                <span className="text-xs whitespace-nowrap text-text-2">
                  {rolesText.people(role.memberCount)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PreviewButton role={role} csrfToken={csrfToken} />
                {!role.fixed ? (
                  <>
                    <RoleEditor
                      groups={groups}
                      locked={locked}
                      apps={apps}
                      csrfToken={csrfToken}
                      role={role}
                      triggerLabel={rolesText.edit}
                    />
                    <DeleteRole role={role} csrfToken={csrfToken} />
                  </>
                ) : null}
              </div>
            </div>
            <p className="pt-1 text-xs text-text-2">
              {role.fixed ? `${rolesText.fixedNote} ` : ""}
              {role.appScope === null ? rolesText.appsAll : rolesText.appsOnly(role.appScope.map(appName))}
            </p>
            <details className="pt-2">
              <summary className="min-h-8 cursor-pointer py-1 text-xs font-medium text-link touch:min-h-tap">
                {`${role.permissions.length} of ${total} permissions`}
              </summary>
              <PermissionList role={role} groups={groups} locked={locked} />
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
