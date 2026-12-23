"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session, SessionDetail } from "../components/chat/sessions";
import { json, post } from "./api";

const listKey = ["sessions", "list"] as const;

function detailOptions(id: string | null) {
  return queryOptions({
    queryKey: ["sessions", "detail", id] as const,
    queryFn: ({ signal }) => json<SessionDetail>(`/api/sessions/${id}`, { signal }),
    enabled: id !== null,
  });
}

export function useSessions(enabled: boolean, dir: string | null) {
  return useQuery({
    queryKey: [...listKey, dir],
    queryFn: ({ signal }) => json<{ sessions: Session[] }>(dir ? `/api/sessions?dir=${encodeURIComponent(dir)}` : "/api/sessions", { signal }),
    enabled,
  });
}

export function useSession(id: string | null, busy: boolean) {
  return useQuery({
    ...detailOptions(id),
    refetchOnWindowFocus: !busy,
    refetchInterval: (query) => !busy && query.state.data?.turns.some(
      (turn) => turn.status === "pending" && Date.now() - Date.parse(turn.created_at) < 600_000,
    ) ? 1600 : false,
  });
}

export function useCreateSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (dir: string | null) => json<Session>("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir }) }),
    onSuccess: (session) => {
      client.setQueryData<SessionDetail>(detailOptions(session.id).queryKey, { ...session, turns: [] });
    },
  });
}

export function useDeleteSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => json<{ id: string }>(`/api/sessions/${id}`, { method: "DELETE" }),
    onSuccess: (_result, id) => {
      client.removeQueries({ queryKey: detailOptions(id).queryKey });
      void client.invalidateQueries({ queryKey: listKey });
    },
  });
}

export function useCancelTurn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ session, turn }: { session: string; turn: string }) =>
      json<{ id: string; status: "cancelled" }>(`/api/sessions/${session}/turns/${turn}/cancel`, post({})),
    onSettled: async (_data, _error, { session }) => {
      await client.invalidateQueries({ queryKey: detailOptions(session).queryKey });
    },
  });
}

export function useRefreshSession() {
  const client = useQueryClient();
  return async (id: string) => {
    await client.invalidateQueries({ queryKey: detailOptions(id).queryKey, refetchType: "none" });
    try {
      return await client.fetchQuery(detailOptions(id));
    } finally {
      void client.invalidateQueries({ queryKey: listKey });
    }
  };
}
