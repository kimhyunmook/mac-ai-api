"use client";

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { parseExecution, parseDiscovery } from "../components/chat/execution-result";
import type { StoredMessage } from "../components/chat/sessions";
import { messageMetadata } from "../lib/message-metadata";
import { post, request } from "./api";
import type { Activity } from "../lib/activity";
import { replyFailure, replyStream } from "../lib/chat-stream";

async function readReply(body: ReadableStream<Uint8Array>, onText: Send["onText"], onActivity: Send["onActivity"]) {
  const reader = body.getReader();
  const stream = replyStream(onText, onActivity);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      stream.push(value);
    }
    const { content, terminal } = stream.end();
    const execution = parseExecution(terminal.execution);
    if (execution) execution.discovery = parseDiscovery(terminal.discovery);
    return {
      assistant: { role: "assistant", content, references: terminal.references_read, execution,
        ...messageMetadata(terminal) } satisfies StoredMessage,
      needsWorkspace: terminal.workspace_permission === "select_folder",
      failure: replyFailure(terminal),
    };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type Send = {
  sessionId: string | null;
  dir: string | null;
  disconnected: boolean;
  skill: string;
  autoSkill: boolean;
  mcpWriteApproved: boolean;
  messages: StoredMessage[];
  signal: AbortSignal;
  onActivity: (event: Activity) => void;
  onText: (text: string) => void;
};

export function useSendChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ sessionId, dir, disconnected, skill, autoSkill, mcpWriteApproved, messages, signal, onText, onActivity }: Send) => {
      const desktop = !disconnected && isTauri();
      if (desktop) onActivity({ stage: "permission" });
      const desktopTicket = desktop ? await invoke<string>("authorize_workspace_request") : undefined;
      const init = post({
        sessionId, dir, messages: messages.map(({ role, content }) => ({ role, content })),
        desktop, desktopTicket, autoSkill, mcpWriteApproved, ...(skill && { skill }),
      }, signal);
      const response = await request("/api/chat", {
        ...init, headers: { ...init.headers, Accept: "application/x-ndjson" },
      });
      if (!response.body) throw new Error("응답 본문이 비어 있습니다.");
      return readReply(response.body, onText, onActivity);
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: ["workspace"] }); },
    gcTime: 0,
  });
}
