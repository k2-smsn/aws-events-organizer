import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { noConnectionOutcome, scanOutcome, type ScanOutcome } from "../lib/scan";
import { ApiError, apiFetch } from "./client";
import type { CheckoutResult, ClaimResult, MembershipCheckoutResult } from "./types";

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

// POST /events/{eventId}/tickets/checkout: asks the API for the PayMongo page that pays the student's held ticket.
// The caller sends the browser to checkoutUrl. Only an error refreshes the page data (the hold may have ended);
// after a success the browser leaves, and the ticket is confirmed by PayMongo's webhook, not by this call.
export const useStartCheckout = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => apiFetch<CheckoutResult>(`/events/${encodeURIComponent(eventId)}/tickets/checkout`, { method: "POST" }),
    onError: (_err, eventId) => refreshTicketData(queryClient, eventId),
  });
};

// POST /orgs/{orgId}/membership/checkout: asks the API for the PayMongo page that pays the org's membership fee. The caller
// sends the browser to checkoutUrl. Only an error refreshes the page data (the membership may have changed); after a success
// the browser leaves, and the membership is paid up by PayMongo's webhook, not by this call.
export const useStartMembershipCheckout = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orgId: string) => apiFetch<MembershipCheckoutResult>(`/orgs/${encodeURIComponent(orgId)}/membership/checkout`, { method: "POST" }),
    onError: () => queryClient.invalidateQueries({ queryKey: ["memberships"] }),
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
