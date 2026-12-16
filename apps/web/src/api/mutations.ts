import { useMutation, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { CHECKOUT_LINK_PROBLEM, safeCheckoutUrl } from "../lib/payments";
import { noConnectionOutcome, scanOutcome, type ScanOutcome } from "../lib/scan";
import { ApiError, apiFetch } from "./client";
import type { CheckoutResult, ClaimResult, DeactivateResult, DeleteAccountResult, MembershipCheckoutResult } from "./types";
import { uploadImage } from "./upload";

// Asks the API for a payment page and refuses an answer whose address is not https, so the page shows an error instead of
// sending the browser there.
const checkedCheckout = async <T extends { checkoutUrl: string }>(path: string): Promise<T> => {
  const result = await apiFetch<T>(path, { method: "POST" });
  if (!safeCheckoutUrl(result.checkoutUrl)) throw new ApiError(502, CHECKOUT_LINK_PROBLEM);
  return result;
};

// After any ticket change the event page (availability, my ticket), the ticket lists and the event list
// (sold-out badges) are out of date: mark them stale so they are fetched again.
const refreshTicketData = (queryClient: QueryClient, eventId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["event", eventId] }),
    queryClient.invalidateQueries({ queryKey: ["tickets"] }),
    queryClient.invalidateQueries({ queryKey: ["events"] }),
  ]);

// POST /events/{eventId}/tickets with a tierId. A free tier confirms at once, a paid one gives a 15 minute hold.
export const useClaimTicket = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, tierId }: { eventId: string; tierId: string }) =>
      apiFetch<ClaimResult>(`/events/${encodeURIComponent(eventId)}/tickets`, { method: "POST", body: { tierId } }),
    onSettled: (_data, _err, vars) => refreshTicketData(queryClient, vars.eventId),
  });
};

// DELETE /events/{eventId}/tickets: releases a hold or cancels a free ticket (the API decides and explains refusals).
export const useCancelTicket = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => apiFetch<unknown>(`/events/${encodeURIComponent(eventId)}/tickets`, { method: "DELETE" }),
    onSettled: (_data, _err, eventId) => refreshTicketData(queryClient, eventId),
  });
};

// POST /events/{eventId}/tickets/checkout: asks the API for the PayMongo page that pays the student's held ticket.
// The caller sends the browser to checkoutUrl. Only an error refreshes the page data (the hold may have ended);
// after a success the browser leaves, and the ticket is confirmed by PayMongo's webhook, not by this call.
export const useStartCheckout = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => checkedCheckout<CheckoutResult>(`/events/${encodeURIComponent(eventId)}/tickets/checkout`),
    onError: (_err, eventId) => refreshTicketData(queryClient, eventId),
  });
};

// POST /orgs/{orgId}/membership/checkout: asks the API for the PayMongo page that pays the org's membership fee. The caller
// sends the browser to checkoutUrl. Only an error refreshes the page data (the membership may have changed); after a success
// the browser leaves, and the membership is paid up by PayMongo's webhook, not by this call.
export const useStartMembershipCheckout = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => checkedCheckout<MembershipCheckoutResult>(`/orgs/${encodeURIComponent(orgId)}/membership/checkout`),
    onError: () => queryClient.invalidateQueries({ queryKey: ["memberships"] }),
  });
};

// POST /orgs/{orgId}/membership/renew: rejoins the org's new FREE term (in a term with a fee, paying does that). Either way the
// memberships are read again: after a success the member is active, after an error something changed.
export const useRenewMembership = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => apiFetch<unknown>(`/orgs/${encodeURIComponent(orgId)}/membership/renew`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["memberships"] }),
  });
};

// POST /orgs/{orgId}/apply
export const useApply = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => apiFetch<unknown>(`/orgs/${encodeURIComponent(orgId)}/apply`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["memberships"] }),
  });
};

// POST /events/{eventId}/check-in {code}: an officer scans a ticket. Never throws: every answer (a refusal is an answer too)
// and a lost connection become an outcome the scanner screen shows as green or red. Nothing is cached or refetched.
export const useCheckIn = (eventId: string) =>
  useMutation({
    mutationFn: async (code: string): Promise<ScanOutcome> => {
      try {
        await apiFetch<unknown>(`/events/${encodeURIComponent(eventId)}/check-in`, { method: "POST", body: { code } });
        return scanOutcome(200, null);
      } catch (err) {
        return err instanceof ApiError ? scanOutcome(err.status, err.data) : noConnectionOutcome;
      }
    },
  });

// POST /me/notifications/read: one note ({id}) or the newest 50 ({all: true}). The bell and the inbox reload afterwards.
export const useMarkRead = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (target: { id: string } | { all: true }) => apiFetch<{ marked: number }>("/me/notifications/read", { method: "POST", body: target }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
};

// OFFICER ACTIONS ON THE ORG PAGE

const orgPath = (orgId: string, rest = "") => `/orgs/${encodeURIComponent(orgId)}${rest}`;

// A 403 on an officer action means the caller's permissions changed since the page loaded: reload them, so the tab or
// button goes away (the page shows "You no longer have permission for this").
const reloadPermissionsOn403 = (queryClient: QueryClient, err: unknown) =>
  err instanceof ApiError && err.status === 403 ? queryClient.invalidateQueries({ queryKey: ["memberships"] }) : undefined;

// The page's lists are out of date after any member or role change.
const refreshOrgPeople = (queryClient: QueryClient, orgId: string) =>
  Promise.all([queryClient.invalidateQueries({ queryKey: ["members", orgId] }), queryClient.invalidateQueries({ queryKey: ["roles", orgId] })]);

// PATCH /orgs/{orgId}/members/{userId} {status}: approve or reject a pending application (members.review).
export const useDecideMembership = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, status }: { userId: string; status: "approved" | "rejected" }) =>
      apiFetch<unknown>(orgPath(orgId, `/members/${encodeURIComponent(userId)}`), { method: "PATCH", body: { status } }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshOrgPeople(queryClient, orgId),
  });
};

// DELETE /orgs/{orgId}/members/{userId}: remove an approved member (members.review; one who holds a role: the Director only).
// The member's item stays as "removed"; they may apply again.
export const useRemoveMember = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => apiFetch<unknown>(orgPath(orgId, `/members/${encodeURIComponent(userId)}`), { method: "DELETE" }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshOrgPeople(queryClient, orgId),
  });
};

// POST /orgs/{orgId}/membership/refund: the member takes their own last fee back, inside its 28 day window. The paid
// membership ends at once, and the money follows when PayMongo accepts the refund.
export const useRefundMyFee = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => apiFetch<unknown>(orgPath(orgId, "/membership/refund"), { method: "POST" }),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["my-payments"] }), queryClient.invalidateQueries({ queryKey: ["memberships"] })]),
  });
};

// PATCH /orgs/{orgId}: org settings (org.settings.edit). The body holds only the changed fields.
export const useUpdateOrg = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch<unknown>(orgPath(orgId), { method: "PATCH", body }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    // The org list holds the settings, and every membership row shows the org's fee and end date.
    onSettled: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: ["orgs"] }), queryClient.invalidateQueries({ queryKey: ["memberships"] })]),
  });
};

// POST /orgs/{orgId}/roles (new) or PATCH /orgs/{orgId}/roles/{roleId} (edit). Director only.
export const useSaveRole = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roleId, title, permissions }: { roleId: string | null; title: string; permissions: string[] }) =>
      roleId
        ? apiFetch<unknown>(orgPath(orgId, `/roles/${encodeURIComponent(roleId)}`), { method: "PATCH", body: { title, permissions } })
        : apiFetch<unknown>(orgPath(orgId, "/roles"), { method: "POST", body: { title, permissions } }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshOrgPeople(queryClient, orgId),
  });
};

// DELETE /orgs/{orgId}/roles/{roleId}: refused with 409 while a member holds it. Director only.
export const useDeleteRole = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (roleId: string) => apiFetch<unknown>(orgPath(orgId, `/roles/${encodeURIComponent(roleId)}`), { method: "DELETE" }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshOrgPeople(queryClient, orgId),
  });
};

// PUT /orgs/{orgId}/members/{userId}/role with a roleId gives a member a role. A null roleId sends DELETE instead, back to
// a plain member. Director only.
export const useSetMemberRole = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, roleId }: { userId: string; roleId: string | null }) =>
      roleId
        ? apiFetch<unknown>(orgPath(orgId, `/members/${encodeURIComponent(userId)}/role`), { method: "PUT", body: { roleId } })
        : apiFetch<unknown>(orgPath(orgId, `/members/${encodeURIComponent(userId)}/role`), { method: "DELETE" }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshOrgPeople(queryClient, orgId),
  });
};

// EVENT MANAGEMENT

const eventPath = (orgId: string, eventId: string, rest = "") => orgPath(orgId, `/events/${encodeURIComponent(eventId)}${rest}`);

// Every list that can show the event is out of date after a change: its page, the org's lists (org page and scan screen)
// and the public list.
const refreshEventData = (queryClient: QueryClient, orgId: string, eventId: string | null) =>
  Promise.all([
    eventId ? queryClient.invalidateQueries({ queryKey: ["event", eventId] }) : null,
    queryClient.invalidateQueries({ queryKey: ["org-page-events", orgId] }),
    queryClient.invalidateQueries({ queryKey: ["org-events", orgId] }),
    queryClient.invalidateQueries({ queryKey: ["events"] }),
  ]);

// POST /orgs/{orgId}/events: a new draft with its tiers (events.manage). Answers the new eventId.
export const useCreateEvent = (orgId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => apiFetch<{ eventId: string }>(orgPath(orgId, "/events"), { method: "POST", body }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshEventData(queryClient, orgId, null),
  });
};

// One change to an existing event. `path` follows /orgs/{orgId}/events/{eventId}:
// PATCH with an empty path changes the details of a draft or the description of a published event.
// POST /tiers, and PUT or DELETE /tiers/{tierId}, change the tiers of a draft.
// PUT /visibility sets the visibility with every tier's prices, for a draft.
// PUT /status sets the status, published or draft.
// DELETE with an empty path deletes a draft.
// POST /recall recalls the event with a reason, for events.recall.
// Each section of the editor has its own instance, so each shows its own saving state and error.
export const useEventChange = (orgId: string, eventId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path = "", body }: { method: "POST" | "PUT" | "PATCH" | "DELETE"; path?: string; body?: unknown }) =>
      apiFetch<unknown>(eventPath(orgId, eventId, path), { method, body }),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => refreshEventData(queryClient, orgId, eventId),
  });
};

// Upload (a File, shrunk to maxSide first if big) or remove (null) an image: the org logo or an event cover. `base` is the
// image's API path; `refresh` lists the cached data that shows it.
export const useImageChange = (base: string, refresh: QueryKey[], maxSide: number) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File | null) => (file ? uploadImage(base, file, maxSide) : apiFetch<unknown>(base, { method: "DELETE" })),
    onError: (err) => reloadPermissionsOn403(queryClient, err),
    onSettled: () => Promise.all(refresh.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
};

// ADMIN

// POST /orgs (admin only).
export const useCreateOrg = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => apiFetch<{ orgId: string }>("/orgs", { method: "POST", body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["orgs"] }),
  });
};

// POST /orgs/{orgId}/deactivate with a reason, or POST /orgs/{orgId}/reactivate, admin only. The org list and everyone's
// memberships, for the badge, reload.
export const useSetOrgStatus = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orgId, reason }: { orgId: string; reason?: string }): Promise<DeactivateResult | { status: string }> =>
      reason === undefined
        ? apiFetch<{ status: string }>(orgPath(orgId, "/reactivate"), { method: "POST", body: {} })
        : apiFetch<DeactivateResult>(orgPath(orgId, "/deactivate"), { method: "POST", body: { reason } }),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["orgs"] }), queryClient.invalidateQueries({ queryKey: ["memberships"] })]),
  });
};

// DELETE /me: the student deletes their own account. A refusal is a 409 with every reason, see deletionProblem in
// lib/account.ts. On success the caller signs out, which clears every cached query.
export const useDeleteAccount = () => useMutation({ mutationFn: () => apiFetch<DeleteAccountResult>("/me", { method: "DELETE" }) });

// DELETE /users/{email}, admin only. The user may have been a member of any org, so member lists reload when next opened.
export const useDeleteUser = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (email: string) => apiFetch<DeleteAccountResult>(`/users/${encodeURIComponent(email)}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["members"] }),
  });
};

// PUT /orgs/{orgId}/director {email} (admin only). The admin may name themselves, so their own memberships reload too.
export const useSetDirector = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orgId, email }: { orgId: string; email: string }) =>
      apiFetch<{ changed: boolean }>(orgPath(orgId, "/director"), { method: "PUT", body: { email } }),
    onSettled: (_data, _err, vars) =>
      Promise.all([queryClient.invalidateQueries({ queryKey: ["memberships"] }), queryClient.invalidateQueries({ queryKey: ["members", vars.orgId] })]),
  });
};
