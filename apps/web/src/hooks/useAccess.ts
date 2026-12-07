import { useMe, useMyMemberships } from "../api/queries";
import { scanOrgIds } from "../lib/scan";

// Who sees the Scan link: people who may check in at least one org (read from their memberships).
export const useCanScan = (): boolean => {
  const { data } = useMyMemberships();
  return !!data && scanOrgIds(data.memberships).length > 0;
};

// Who sees the Admin link: the admin group (read from GET /me).
export const useIsAdmin = (): boolean => {
  const { data } = useMe();
  return !!data?.groups.includes("admin");
};
