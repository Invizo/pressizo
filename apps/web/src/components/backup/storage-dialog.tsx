import { Button, DialogContent, Field, Input, selectClass, useToast } from "@studio/ui";
import { useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import type { StorageItem } from "../../lib/backup-view";
import { send } from "./send";

const FORM = "backup-storage-form";
type Values = Record<
  | "name"
  | "description"
  | "protocol"
  | "host"
  | "port"
  | "path"
  | "bucket"
  | "region"
  | "accessKey"
  | "secretKey",
  string
>;

/** Adds or changes an S3 storage. Nothing is saved before the storage has answered. */
export function StorageDialog({
  storage,
  plainAllowed,
  csrfToken,
  onDone,
}: {
  storage: StorageItem | null;
  /** http is for a storage beside a Studio on this computer. */
  plainAllowed: boolean;
  csrfToken: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Values>({
    name: storage?.name ?? "",
    description: storage?.description ?? "",
    protocol: storage?.protocol ?? "https",
    host: storage?.host ?? "",
    port: storage?.port ? String(storage.port) : "",
    path: storage?.path ?? "",
    bucket: storage?.bucket ?? "",
    region: storage?.region ?? "auto",
    accessKey: "",
    secretKey: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const path = storage ? `storages/${storage.id}` : "storages";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const answer = await send(csrfToken, storage ? "PATCH" : "POST", path, values);
    setBusy(false);
    setErrors(answer.fields);
    const [first] = Object.keys(answer.fields);
    setProblem(answer.ok || first ? null : answer.message);
    if (first) return document.getElementById(`backup-storage-${first}`)?.focus();
    if (!answer.ok) return;
    toast.show({ title: storage ? t.changed : t.connected(values.name), tone: "success" });
    onDone();
  }
  async function remove() {
    setBusy(true);
    const answer = await send(csrfToken, "DELETE", path);
    setBusy(false);
    if (!answer.ok) return setProblem(answer.message);
    toast.show({ title: t.removed, tone: "success" });
    onDone();
  }

  const field = (key: keyof Values, props: React.ComponentProps<"input"> & { help?: string } = {}) => {
    const { help, ...input } = props;
    return (
      <Field id={`backup-storage-${key}`} label={t[key]} help={help} error={errors[key]}>
        <Input
          autoComplete="off"
          spellCheck={false}
          value={values[key]}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
          {...input}
        />
      </Field>
    );
  };
  const alert = problem ? (
    <p role="alert" className="font-medium text-crit">
      {problem}
    </p>
  ) : null;

  if (storage && removing)
    return (
      <DialogContent
        title={t.removeTitle(storage.name)}
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>{t.cancel}</Button>
            <Button variant="critical" disabled={busy} onClick={() => void remove()}>
              {t.remove}
            </Button>
          </>
        }
      >
        <p>{t.removeBody(storage.copies)}</p>
        {alert}
      </DialogContent>
    );
  const keep = storage ? t.keepKey : undefined;
  return (
    <DialogContent
      size="wide"
      title={storage ? t.editStorage(storage.name) : t.newStorage}
      footer={
        <>
          {storage ? (
            <Button className="mr-auto" disabled={busy} onClick={() => setRemoving(true)}>
              {t.remove}
            </Button>
          ) : null}
          <Button type="submit" form={FORM} variant="primary" disabled={busy}>
            {busy ? t.connecting : t.connect}
          </Button>
        </>
      }
    >
      <form id={FORM} noValidate onSubmit={(e) => void submit(e)} className="grid gap-3 sm:grid-cols-2">
        {field("name")}
        {field("description")}
        <div className="grid grid-cols-[6rem_1fr] gap-3">
          <Field id="backup-storage-protocol" label={t.protocol} error={errors.protocol}>
            <select
              className={selectClass}
              value={values.protocol}
              onChange={(e) => setValues({ ...values, protocol: e.target.value })}
            >
              <option>https</option>
              {plainAllowed ? <option>http</option> : null}
            </select>
          </Field>
          {field("host")}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field("port", { inputMode: "numeric" })}
          {field("path")}
        </div>
        <p className="text-xs text-text-2 [overflow-wrap:anywhere] sm:col-span-2">
          {t.hostsBefore} <code>{t.r2Host}</code> {t.r2After} <code>auto</code>. {t.hostsBetween}{" "}
          <code>{t.s3Host}</code> {t.hostsAfter}
        </p>
        {field("bucket")}
        {field("region")}
        {field("accessKey", { help: keep })}
        {field("secretKey", { type: "password", autoComplete: "new-password", help: keep })}
        <p className="text-xs text-text-2 sm:col-span-2">{t.keysNote}</p>
        {alert}
      </form>
    </DialogContent>
  );
}
