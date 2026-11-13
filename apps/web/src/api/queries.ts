import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { EventDetail, EventList } from "./types";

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
export const useEvent = (eventId: string) =>
  useQuery({
    queryKey: ["event", eventId],
    queryFn: () => apiFetch<EventDetail>(`/events/${encodeURIComponent(eventId)}`),
  });
