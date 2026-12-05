import { useState, type FormEvent } from "react";
import { useDeleteRole, useSaveRole } from "../../api/mutations";
import { useRoles } from "../../api/queries";
import type { PermissionInfo, Role } from "../../api/types";
import { Badge, dangerButton, ErrorBox, Field, inputClass, primaryButton, secondaryButton, Spinner } from "../../components/ui";
import { errorMessage } from "../../lib/format";
import { actionError, roleFormError } from "../../lib/org-page";

// The Director's roles: a title plus permissions. A changed role applies to everyone holding it at once.
export const RolesTab = ({ orgId }: { orgId: string }) => {
  const roles = useRoles(orgId);
  const remove = useDeleteRole(orgId);
  const [editing, setEditing] = useState<string | null>(null); // a roleId, "new", or nothing

  if (roles.isPending) return <Spinner />;
  if (roles.error) return <ErrorBox>{errorMessage(roles.error)}</ErrorBox>;
  const { availablePermissions } = roles.data;
  const label = (id: string) => availablePermissions.find((p) => p.id === id)?.label ?? id;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">The Director holds every permission. Give members a role from the Members tab.</p>
      {remove.error && <ErrorBox>{actionError(remove.error)}</ErrorBox>}
      {editing === "new" ? (
        <RoleForm orgId={orgId} role={null} permissions={availablePermissions} onDone={() => setEditing(null)} />
      ) : (
        <button type="button" className={primaryButton} onClick={() => setEditing("new")}>
          New role
        </button>
      )}
      {roles.data.roles.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No custom roles yet.</p>}
      <ul className="space-y-3">
        {roles.data.roles.map((role) =>
          editing === role.roleId ? (
            <li key={role.roleId}>
              <RoleForm orgId={orgId} role={role} permissions={availablePermissions} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={role.roleId} className="flex flex-wrap items-start gap-3 rounded-lg border border-slate-200 bg-white p-4">
              <div className="min-w-0 flex-1 space-y-2">
                <p className="font-medium text-slate-900">{role.title}</p>
                <div className="flex flex-wrap gap-1">
                  {role.permissions.map((p) => (
                    <Badge key={p} tone="indigo">
                      {label(p)}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className={secondaryButton} onClick={() => setEditing(role.roleId)}>
                  Edit
                </button>
                <button
                  type="button"
                  className={dangerButton}
                  disabled={remove.isPending && remove.variables === role.roleId}
                  onClick={() => window.confirm(`Delete the role "${role.title}"?`) && remove.mutate(role.roleId)}
                >
                  Delete
                </button>
              </div>
            </li>
          )
        )}
      </ul>
    </div>
  );
};

type FormProps = { orgId: string; role: Role | null; permissions: PermissionInfo[]; onDone: () => void };

// Create (role = null) or edit one role.
const RoleForm = ({ orgId, role, permissions, onDone }: FormProps) => {
  const [title, setTitle] = useState(role?.title ?? "");
  const [chosen, setChosen] = useState<string[]>(role?.permissions ?? []);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveRole(orgId);

  const toggle = (id: string) => setChosen((list) => (list.includes(id) ? list.filter((p) => p !== id) : [...list, id]));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const error = roleFormError(title, chosen);
    setProblem(error);
    if (!error) save.mutate({ roleId: role?.roleId ?? null, title: title.trim(), permissions: chosen }, { onSuccess: onDone });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-indigo-200 bg-white p-4">
      <Field label="Title">
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} placeholder="e.g. Treasurer" />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Permissions</legend>
        {permissions.map((p) => (
          <label key={p.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} />
            <span>
              <span className="font-medium text-slate-800">{p.label}</span>
              <span className="block text-slate-500">{p.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {(problem || save.error) && <ErrorBox>{problem ?? actionError(save.error)}</ErrorBox>}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={save.isPending}>
          {save.isPending ? "Saving..." : role ? "Save role" : "Create role"}
        </button>
        <button type="button" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
};
