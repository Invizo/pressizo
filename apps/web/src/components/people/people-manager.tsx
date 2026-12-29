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
import { useState, type FormEvent } from "react";
import { peopleText } from "../../lib/people-text";
import { Avatar } from "../avatar";
import { AccessDialog, AccessFields, type AccessOptions } from "./access-dialog";
import { send } from "./send";

export type MemberRowView = {
  id: string;
  name: string;
  email: string;
  /** Address of the profile picture, or null. */
  picture: string | null;
  roleId: string;
  roleName: string;
  apps: string[] | null;
  status: "active" | "suspended";
  lastSignIn: string | null;
  isSelf: boolean;
  actions: { suspend: boolean; restore: boolean; remove: boolean; access: boolean };
  /** How many docs only they can open, for whoever may remove them. */
  ownDocs: number;
};
export type InviteRowView = {
  id: string;
  email: string;
  roleName: string;
  apps: string[] | null;
  expired: boolean;
  /** Formatted on the server so the text is the same in every browser. */
  when: string;
  invitedBy: string | null;
};
export type RegistrationRowView = { id: string; name: string; email: string; when: string };

const appsText = (apps: string[] | null) => (apps && apps.length > 0 ? apps.join(", ") : peopleText.allApps);

function InviteDialog({ options, csrfToken }: { options: AccessOptions; csrfToken: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setEmail("");
      setRoleId("");
      setChosen([]);
      setError(null);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (options.scoped && chosen.length === 0) {
      setError(peopleText.appsHelpScoped);
      return;
    }
    setBusy(true);
    const result = await send("POST", "/api/team/invites", csrfToken, {
      email,
      roleId,
      appScope: chosen.length > 0 ? chosen : undefined,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? peopleText.failed);
      return;
    }
    const mailed = result.data?.mailed !== false;
    toast.show({
      title: mailed ? peopleText.invited(email.trim()) : peopleText.invitedNoMail(email.trim()),
      tone: mailed ? "success" : "error",
    });
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="primary">{peopleText.invite}</Button>
      </DialogTrigger>
      <DialogContent
        title={peopleText.inviteTitle}
        description={peopleText.inviteIntro}
        footer={
          <>
            <DialogClose asChild>
              <Button>{peopleText.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form="invite-form" disabled={busy}>
              {busy ? peopleText.sending : peopleText.sendInvite}
            </Button>
          </>
        }
      >
        <form id="invite-form" onSubmit={submit} className="grid gap-4" noValidate>
          <Field id="invite-email" label={peopleText.emailLabel}>
            <Input
              type="email"
              inputMode="email"
              autoComplete="off"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <AccessFields
            id="invite"
            options={options}
            roleId={roleId}
            onRole={setRoleId}
            apps={chosen}
            onApps={setChosen}
            scopedHelp={peopleText.appsHelpScoped}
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

type Confirm = {
  label: string;
  title: string;
  body: string;
  tone?: "critical";
  run: () => Promise<{ ok: boolean; message?: string }>;
  done: string;
  describedAs: string;
};

function ConfirmAction({ confirm }: { confirm: Confirm }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    const result = await confirm.run();
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? peopleText.failed);
      return;
    }
    toast.show({ title: confirm.done, tone: "success" });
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
        <Button aria-label={confirm.describedAs}>{confirm.label}</Button>
      </DialogTrigger>
      <DialogContent
        title={confirm.title}
        description={confirm.body}
        footer={
          <>
            <DialogClose asChild>
              <Button>{peopleText.cancel}</Button>
            </DialogClose>
            <Button
              variant={confirm.tone === "critical" ? "critical" : "primary"}
              onClick={go}
              disabled={busy}
            >
              {confirm.label}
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

function MemberRow({
  m,
  options,
  csrfToken,
}: {
  m: MemberRowView;
  options: AccessOptions;
  csrfToken: string;
}) {
  const display = m.name || m.email;
  const act = (action: "suspend" | "restore" | "remove") => () =>
    send("POST", `/api/team/members/${m.id}`, csrfToken, { action });
  return (
    <li className="rounded-lg bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <Avatar name={m.name} email={m.email} src={m.picture} size={36} />
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-md font-strong [overflow-wrap:anywhere]">
              {display}
              {m.isSelf ? <Badge>{peopleText.you}</Badge> : null}
            </h3>
            {m.name ? <p className="text-text-2 [overflow-wrap:anywhere]">{m.email}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{m.roleName}</Badge>
          <Badge tone={m.status === "active" ? "ok" : "warn"}>
            {m.status === "active" ? peopleText.statusActive : peopleText.statusSuspended}
          </Badge>
        </div>
      </div>
      <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1 pt-2 text-xs text-text-2">
        <div className="flex gap-1">
          <dt>Apps:</dt>
          <dd className="m-0 font-medium text-text">{appsText(m.apps)}</dd>
        </div>
        <div className="flex gap-1">
          <dt>{peopleText.lastSignIn}:</dt>
          <dd className="m-0 font-medium text-text">{m.lastSignIn ?? peopleText.neverSignedIn}</dd>
        </div>
      </dl>
      {m.actions.access || m.actions.suspend || m.actions.restore || m.actions.remove ? (
        <div className="flex flex-wrap gap-2 pt-3">
          {m.actions.access ? (
            <AccessDialog
              label={peopleText.access}
              describedAs={`${peopleText.access} of ${display}`}
              title={peopleText.accessTitle(display)}
              body={peopleText.accessBody}
              submit={peopleText.save}
              done={peopleText.accessSaved(display)}
              path={`/api/team/members/${m.id}`}
              action="access"
              start={{ role: { id: m.roleId, name: m.roleName }, apps: m.apps ?? [] }}
              options={options}
              csrfToken={csrfToken}
            />
          ) : null}
          {m.actions.suspend ? (
            <ConfirmAction
              confirm={{
                label: peopleText.suspend,
                describedAs: `${peopleText.suspend} ${display}`,
                title: peopleText.suspendTitle(display),
                body: peopleText.suspendBody,
                run: act("suspend"),
                done: peopleText.suspended(display),
              }}
            />
          ) : null}
          {m.actions.restore ? (
            <ConfirmAction
              confirm={{
                label: peopleText.restore,
                describedAs: `${peopleText.restore} ${display}`,
                title: peopleText.restoreTitle(display),
                body: peopleText.restoreBody,
                run: act("restore"),
                done: peopleText.restored(display),
              }}
            />
          ) : null}
          {m.actions.remove ? (
            <ConfirmAction
              confirm={{
                label: peopleText.remove,
                describedAs: `${peopleText.remove} ${display}`,
                title: peopleText.removeTitle(display),
                body: peopleText.removeBody + peopleText.removeDocs(m.ownDocs),
                tone: "critical",
                run: act("remove"),
                done: peopleText.removed(display),
              }}
            />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function RegistrationRow({
  r,
  options,
  csrfToken,
}: {
  r: RegistrationRowView;
  options: AccessOptions;
  csrfToken: string;
}) {
  const path = `/api/team/registrations/${r.id}`;
  return (
    <li className="rounded-lg bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <Avatar name={r.name} email={r.email} src={null} size={36} />
          <div className="min-w-0">
            <h3 className="text-md font-strong [overflow-wrap:anywhere]">{r.name}</h3>
            <p className="text-text-2 [overflow-wrap:anywhere]">{r.email}</p>
          </div>
        </div>
        <Badge tone="warn">{peopleText.statusWaiting}</Badge>
      </div>
      <p className="pt-2 text-xs text-text-2">{peopleText.registered(r.when)}</p>
      <div className="flex flex-wrap gap-2 pt-3">
        <AccessDialog
          label={peopleText.approve}
          describedAs={`${peopleText.approve} ${r.name}`}
          title={peopleText.approveTitle(r.name)}
          body={peopleText.approveBody(r.email)}
          submit={peopleText.approve}
          done={peopleText.approved(r.name)}
          path={path}
          action="approve"
          options={options}
          csrfToken={csrfToken}
        />
        <ConfirmAction
          confirm={{
            label: peopleText.decline,
            describedAs: `${peopleText.decline} ${r.name}`,
            title: peopleText.declineTitle(r.name),
            body: peopleText.declineBody,
            tone: "critical",
            run: () => send("POST", path, csrfToken, { action: "decline" }),
            done: peopleText.declined(r.name),
          }}
        />
      </div>
    </li>
  );
}

function InviteRow({ i, csrfToken }: { i: InviteRowView; csrfToken: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function resend() {
    setBusy(true);
    const result = await send("POST", `/api/team/invites/${i.id}/resend`, csrfToken);
    setBusy(false);
    if (!result.ok) {
      toast.show({ title: result.message ?? peopleText.failed, tone: "error" });
      return;
    }
    const mailed = result.data?.mailed !== false;
    toast.show({
      title: mailed ? peopleText.resent(i.email) : peopleText.resentNoMail(i.email),
      tone: mailed ? "success" : "error",
    });
    router.refresh();
  }
  return (
    <li className="rounded-lg bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="min-w-0 flex-1 basis-56 text-md font-strong [overflow-wrap:anywhere]">{i.email}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{i.roleName}</Badge>
          <Badge tone={i.expired ? "crit" : "warn"}>
            {i.expired ? peopleText.inviteExpired : peopleText.invitePending}
          </Badge>
        </div>
      </div>
      <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1 pt-2 text-xs text-text-2">
        <div className="flex gap-1">
          <dt>Apps:</dt>
          <dd className="m-0 font-medium text-text">{appsText(i.apps)}</dd>
        </div>
        <div className="flex gap-1">
          <dd className="m-0">{i.expired ? peopleText.expiredOn(i.when) : peopleText.expires(i.when)}</dd>
        </div>
        {i.invitedBy ? (
          <div className="flex gap-1">
            <dd className="m-0">{peopleText.invitedBy(i.invitedBy)}</dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap gap-2 pt-3">
        <Button onClick={resend} disabled={busy} aria-label={`${peopleText.resend} to ${i.email}`}>
          {peopleText.resend}
        </Button>
        <ConfirmAction
          confirm={{
            label: peopleText.revoke,
            describedAs: `${peopleText.revoke} for ${i.email}`,
            title: peopleText.revokeTitle(i.email),
            body: peopleText.revokeBody,
            tone: "critical",
            run: () => send("DELETE", `/api/team/invites/${i.id}`, csrfToken),
            done: peopleText.revoked(i.email),
          }}
        />
      </div>
    </li>
  );
}

export function PeopleManager({
  members,
  registrations,
  invites,
  options,
  csrfToken,
}: {
  members: MemberRowView[];
  registrations: RegistrationRowView[];
  invites: InviteRowView[];
  options: AccessOptions;
  csrfToken: string;
}) {
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="max-w-[62ch] flex-1 basis-72 text-text-2">{peopleText.intro}</p>
        <InviteDialog options={options} csrfToken={csrfToken} />
      </div>
      {registrations.length > 0 ? (
        <section aria-labelledby="waiting-heading" className="grid gap-2">
          <h2 id="waiting-heading" className="text-md font-strong">
            {peopleText.waitingHeading} ({registrations.length})
          </h2>
          <p className="text-text-2">{peopleText.waitingIntro}</p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {registrations.map((r) => (
              <RegistrationRow key={r.id} r={r} options={options} csrfToken={csrfToken} />
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="members-heading" className="grid gap-2">
        <h2 id="members-heading" className="text-md font-strong">
          {peopleText.membersHeading} ({members.length})
        </h2>
        <ul className="m-0 grid list-none gap-2 p-0">
          {members.map((m) => (
            <MemberRow key={m.id} m={m} options={options} csrfToken={csrfToken} />
          ))}
        </ul>
      </section>
      <section aria-labelledby="invites-heading" className="grid gap-2">
        <h2 id="invites-heading" className="text-md font-strong">
          {peopleText.invitesHeading} ({invites.length})
        </h2>
        {invites.length === 0 ? (
          <div className="grid gap-1 rounded-lg bg-surface px-4 py-5 shadow-card">
            <h3 className="text-md font-strong">{peopleText.noInvitesTitle}</h3>
            <p className="text-text-2">{peopleText.noInvitesBody}</p>
          </div>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {invites.map((i) => (
              <InviteRow key={i.id} i={i} csrfToken={csrfToken} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
