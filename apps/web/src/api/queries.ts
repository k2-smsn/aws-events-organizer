import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BELL_POLL_MS, BELL_WINDOW } from "../lib/notifications";
import { PAYMENT_POLL_LIMIT_MS, PAYMENT_POLL_MS } from "../lib/tickets";
import { apiFetch } from "./client";
import type { AttendancePage, EventCard, EventDetail, EventList, InboxPage, LogPage, Me, MemberList, MembershipList, MemberStatus, MoneyPage, OrgEventList, OrgList, PaymentList, RoleList, TicketCode, TicketList } from "./types";

const PAGE_SIZE = 12;

// GET /events, page after page, each asked with the previous page's nextCursor. past means events that already started.
export const useEvents = (past: boolean) =>
  useInfiniteQuery({
    queryKey: ["events", { past }],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (past) query.set("past", "true");
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<EventList>(`/events?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

// GET /events/{eventId}
// pollWhileHeld: the student just came back from paying. The ticket turns confirmed when PayMongo's webhook arrives
// (a few seconds), so ask again every couple of seconds while the ticket is still "held", for at most a minute and a half.
export const useEvent = (eventId: string, pollWhileHeld = false) => {
  const [startedAt] = useState(() => Date.now());
  return useQuery({
    queryKey: ["event", eventId],
    queryFn: () => apiFetch<EventDetail>(`/events/${encodeURIComponent(eventId)}`),
    refetchInterval: pollWhileHeld
      ? (query) => (query.state.data?.myTicket?.status === "held" && Date.now() - startedAt < PAYMENT_POLL_LIMIT_MS ? PAYMENT_POLL_MS : false)
      : false,
  });
};

// GET /orgs/{orgId}/events for each org, upcoming AND already started (10 each): an event in progress is in the
// "already started" list, and that is when people are scanned. The caller keeps the ones inside the check-in window.
export const useOrgEventsForScan = (orgIds: string[]) => {
  const results = useQueries({
    queries: orgIds.flatMap((orgId) =>
      [false, true].map((past) => ({
        queryKey: ["org-events", orgId, { past }],
        queryFn: () => apiFetch<EventList>(`/orgs/${encodeURIComponent(orgId)}/events?limit=10${past ? "&past=true" : ""}`),
      }))
    ),
  });
  const events: EventCard[] = results.flatMap((r) => r.data?.events ?? []);
  return { events, isPending: results.some((r) => r.isPending), error: results.find((r) => r.error)?.error ?? null };
};

// GET /events/{eventId}/tickets/qr: the signed code of the caller's own confirmed ticket (the browser only draws it).
// gcTime 0: nothing is kept once the QR is off the screen, so a re-bought ticket never shows the old ticket's code.
export const useTicketCode = (eventId: string) =>
  useQuery({
    queryKey: ["ticket-code", eventId],
    queryFn: () => apiFetch<TicketCode>(`/events/${encodeURIComponent(eventId)}/tickets/qr`),
    gcTime: 0,
    retry: false,
  });

// GET /me/tickets: the caller's tickets, 20 at a time, the soonest event first, or for past events the latest first.
// The list reads an eventually consistent index, so a ticket claimed a second ago may take a moment to show.
export const useMyTickets = (past: boolean) =>
  useInfiniteQuery({
    queryKey: ["tickets", { past }],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: "20" });
      if (past) query.set("past", "true");
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<TicketList>(`/me/tickets?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

// GET /me/payments: the caller's payment history, newest first.
export const useMyPayments = () =>
  useInfiniteQuery({
    queryKey: ["my-payments"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: "20" });
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<PaymentList>(`/me/payments?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

// GET /orgs
export const useOrgs = () => useQuery({ queryKey: ["orgs"], queryFn: () => apiFetch<OrgList>("/orgs") });

// GET /me/memberships (the caller's own, any status)
// pollWhilePayable: the student just came back from paying a membership fee. The membership is paid up when PayMongo's webhook
// arrives (a few seconds), so ask again every couple of seconds while a fee can still be paid, for at most a minute and a half.
export const useMyMemberships = (pollWhilePayable = false) => {
  const [startedAt] = useState(() => Date.now());
  return useQuery({
    queryKey: ["memberships"],
    queryFn: () => apiFetch<MembershipList>("/me/memberships"),
    refetchInterval: pollWhilePayable
      ? (query) => (query.state.data?.memberships.some((m) => m.canPay) && Date.now() - startedAt < PAYMENT_POLL_LIMIT_MS ? PAYMENT_POLL_MS : false)
      : false,
  });
};

// GET /me/notifications?limit=50 for the bell: the newest 50 notes. Asked again every 2 minutes while the tab is visible
// (TanStack Query pauses the interval in a hidden tab) and when the tab comes back into view after the data went stale.
export const useBellNotes = () =>
  useQuery({
    queryKey: ["notifications", "bell"],
    queryFn: () => apiFetch<InboxPage>(`/me/notifications?limit=${BELL_WINDOW}`),
    refetchInterval: BELL_POLL_MS,
  });

// GET /me/notifications for the inbox page, newest first, 20 at a time.
export const useInbox = () =>
  useInfiniteQuery({
    queryKey: ["notifications", "inbox"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: "20" });
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<InboxPage>(`/me/notifications?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

// GET /orgs/{orgId}/events for the org page, 12 at a time. A separate key from the scan screen's list (that one is a plain
// query of 10; one key cannot hold both shapes). Managers also get drafts and recalled events.
export const useOrgEvents = (orgId: string, past: boolean) =>
  useInfiniteQuery({
    queryKey: ["org-page-events", orgId, { past }],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (past) query.set("past", "true");
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<OrgEventList>(`/orgs/${encodeURIComponent(orgId)}/events?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

// GET /orgs/{orgId}/members (?status= for reviewers). Asked only by people who may see it (enabled).
export const useOrgMembers = (orgId: string, status: MemberStatus | null, enabled = true) =>
  useQuery({
    queryKey: ["members", orgId, status],
    queryFn: () => apiFetch<MemberList>(`/orgs/${encodeURIComponent(orgId)}/members${status ? `?status=${status}` : ""}`),
    enabled,
  });

// GET /orgs/{orgId}/roles (Director only).
export const useRoles = (orgId: string, enabled = true) =>
  useQuery({
    queryKey: ["roles", orgId],
    queryFn: () => apiFetch<RoleList>(`/orgs/${encodeURIComponent(orgId)}/roles`),
    enabled,
  });

// GET /me: the caller's id and global groups. Groups change only when an admin edits Cognito, so this is kept for long.
export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => apiFetch<Me>("/me"), staleTime: 10 * 60_000 });

// GET /orgs/{orgId}/logs (logs.view), newest first, 20 at a time. Always asked again when the tab opens (staleTime 0), so an
// action taken a moment ago is there.
export const useOrgLogs = (orgId: string) =>
  useInfiniteQuery({
    queryKey: ["org-logs", orgId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: "20" });
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<LogPage>(`/orgs/${encodeURIComponent(orgId)}/logs?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 0,
  });

// GET /orgs/{orgId}/money for officers, lines newest first, 20 at a time. The totals come with every page, and the first
// page's are shown. staleTime 0, like the log.
// GET /orgs/{orgId}/events/{eventId}/attendance. all also lists cancelled and refunded tickets. No polling: the officer
// presses Refresh, and refetch reloads every page already loaded.
export const useAttendance = (orgId: string, eventId: string, all: boolean) =>
  useInfiniteQuery({
    queryKey: ["attendance", eventId, { all }],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (all) query.set("all", "true");
      if (pageParam) query.set("cursor", pageParam);
      const qs = query.toString();
      return apiFetch<AttendancePage>(`/orgs/${encodeURIComponent(orgId)}/events/${encodeURIComponent(eventId)}/attendance${qs ? `?${qs}` : ""}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 0,
  });

export const useOrgMoney = (orgId: string) =>
  useInfiniteQuery({
    queryKey: ["org-money", orgId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: "20" });
      if (pageParam) query.set("cursor", pageParam);
      return apiFetch<MoneyPage>(`/orgs/${encodeURIComponent(orgId)}/money?${query.toString()}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 0,
  });
