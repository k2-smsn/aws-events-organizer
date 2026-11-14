import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { ClaimResult } from "./types";

// After any ticket change the event page (availability, my ticket), the ticket lists and the event list
// (sold-out badges) are out of date: mark them stale so they are fetched again.
const refreshTicketData = (queryClient: QueryClient, eventId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["event", eventId] }),
    queryClient.invalidateQueries({ queryKey: ["tickets"] }),
    queryClient.invalidateQueries({ queryKey: ["events"] }),
  ]);

// POST /events/{eventId}/tickets {tierId}: free = confirmed at once, paid = a 15-minute hold.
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

// POST /orgs/{orgId}/apply
export const useApply = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => apiFetch<unknown>(`/orgs/${encodeURIComponent(orgId)}/apply`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["memberships"] }),
  });
};
