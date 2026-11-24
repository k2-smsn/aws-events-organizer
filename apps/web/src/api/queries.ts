import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PAYMENT_POLL_LIMIT_MS, PAYMENT_POLL_MS } from "../lib/tickets";
import { apiFetch } from "./client";
import type { EventDetail, EventList, MembershipList, OrgList, TicketList } from "./types";

const PAGE_SIZE = 12;

// GET /events, page after page (?cursor = the previous page's nextCursor). past = already started events.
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

// GET /me/tickets: the caller's tickets, soonest event first (past = latest first), 20 at a time.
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
