import { PERMISSION_GROUPS } from "@studio/core/rbac/permissions";
import { settingsText as t } from "../../lib/settings-text";

/** The member's role, apps and permissions, in the words of the Roles page. */
export function AccessCard({
  roleName,
  apps,
  permissions,
}: {
  roleName: string;
  /** Names of the apps, or null for every app. */
  apps: string[] | null;
  permissions: readonly string[];
}) {
  const groups = PERMISSION_GROUPS.map((group) => ({
    label: group.label,
    labels: group.permissions.filter((p) => permissions.includes(p.key)).map((p) => p.label),
  })).filter((group) => group.labels.length > 0);
  return (
    <section aria-labelledby="access" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <h2 id="access" className="text-md font-strong">
        {t.accessHeading}
      </h2>
      <p className="text-text-2">{t.accessIntro}</p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="text-text-2">{t.roleLabel}</dt>
        <dd>{roleName}</dd>
        <dt className="text-text-2">{t.appsLabel}</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">{apps ? apps.join(", ") : t.allApps}</dd>
      </dl>
      {groups.length === 0 ? (
        <p>{t.noPermissions}</p>
      ) : (
        <div className="grid grid-cols-3 gap-4 border-t border-border pt-3 phone:grid-cols-1">
          {groups.map((group) => (
            <div key={group.label}>
              <h3 className="pb-1 text-sm font-strong">{group.label}</h3>
              <ul className="m-0 grid list-none gap-1 p-0">
                {group.labels.map((label) => (
                  <li key={label}>{label}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
