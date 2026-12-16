import { useState, type FormEvent } from "react";
import { useDeleteRole, useSaveRole } from "../../api/mutations";
import { useRoles } from "../../api/queries";
import type { PermissionInfo, Role } from "../../api/types";
import { AskDialog, Badge, Button, Card, EmptyState, ErrorBox, Field, inputClass, Skeleton } from "../../components/ui";
import { errorMessage } from "../../lib/format";
import { actionError, deleteRoleConfirm, roleFormError } from "../../lib/org-page";

// The Director's roles: a title plus permissions. A changed role applies to everyone holding it at once.
export const RolesTab = ({ orgId }: { orgId: string }) => {
  const roles = useRoles(orgId);
  const remove = useDeleteRole(orgId);
  const [editing, setEditing] = useState<string | null>(null); // a roleId, "new", or nothing
  const [deleting, setDeleting] = useState<Role | null>(null);

  if (roles.isPending) return <Skeleton lines={4} />;
  if (roles.error) return <ErrorBox>{errorMessage(roles.error)}</ErrorBox>;
  const { availablePermissions } = roles.data;
  const label = (id: string) => availablePermissions.find((p) => p.id === id)?.label ?? id;
  const text = deleting ? deleteRoleConfirm(deleting.title) : null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">The Director holds every permission. Give members a role from the Members tab.</p>
      {remove.error && <ErrorBox>{actionError(remove.error)}</ErrorBox>}
      {editing === "new" ? (
        <RoleForm orgId={orgId} role={null} permissions={availablePermissions} onDone={() => setEditing(null)} />
      ) : (
        <Button onClick={() => setEditing("new")}>New role</Button>
      )}
      {roles.data.roles.length === 0 && editing !== "new" && (
        <Card>
          <EmptyState title="No custom roles yet">A role gives a member some of the Director&apos;s permissions, for example to check people in.</EmptyState>
        </Card>
      )}
      <ul className="space-y-3">
        {roles.data.roles.map((role) =>
          editing === role.roleId ? (
            <li key={role.roleId}>
              <RoleForm orgId={orgId} role={role} permissions={availablePermissions} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={role.roleId}>
              <Card className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="font-medium text-ink">{role.title}</p>
                  <div className="flex flex-wrap gap-1">
                    {role.permissions.map((p) => (
                      <Badge key={p} tone="brand">
                        {label(p)}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setEditing(role.roleId)}>
                    Edit
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      remove.reset();
                      setDeleting(role);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            </li>
          )
        )}
      </ul>
      <AskDialog text={text} busy={remove.isPending} onConfirm={() => deleting && remove.mutate(deleting.roleId, { onSettled: () => setDeleting(null) })} onClose={() => setDeleting(null)} />
    </div>
  );
};

type FormProps = { orgId: string; role: Role | null; permissions: PermissionInfo[]; onDone: () => void };

// Creates one role when role is null, otherwise edits it.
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
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Title">
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} minLength={2} maxLength={40} required placeholder="e.g. Treasurer" />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">Permissions</legend>
          {permissions.map((p) => (
            <label key={p.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-brand" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} />
              <span>
                <span className="font-medium text-ink">{p.label}</span>
                <span className="block text-ink-muted">{p.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {(problem || save.error) && <ErrorBox>{problem ?? actionError(save.error)}</ErrorBox>}
        <div className="flex gap-2">
          <Button type="submit" busy={save.isPending} busyLabel="Saving...">
            {role ? "Save role" : "Create role"}
          </Button>
          <Button variant="secondary" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
};
