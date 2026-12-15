"use client";

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { parseExecution, parseDiscovery, type Execution } from "../execution-result";
import type { StoredMessage } from "../sessions";
import { post, request } from "./api";

type ReplyFrame = {
  error?: string;
  message?: { content?: string };
  done?: boolean;
  references_read?: string[];
  execution?: unknown;
  discovery?: unknown;
};

async function readReply(body: ReadableStream<Uint8Array>, onText: (text: string) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let content = "";
  let complete = false;
  let references: string[] = [];
  let execution: Execution | undefined;

  function readFrame(line: string) {
    if (!line.trim()) return;
    const frame: ReplyFrame = JSON.parse(line);
    if (frame.error) throw new Error(frame.error);
    if (frame.message?.content) {
      content += frame.message.content;
      onText(content);
    }
    if (frame.done) {
      complete = true;
      references = frame.references_read ?? [];
      execution = parseExecution(frame.execution);
      if (execution) execution.discovery = parseDiscovery(frame.discovery);
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(readFrame);
    }
    readFrame(pending + decoder.decode());
    if (!complete) throw new Error("답변 수신이 중간에 끊겼습니다.");
    if (!content.trim()) throw new Error("모델이 빈 답변을 반환했습니다.");
    return { role: "assistant", content, references, execution } satisfies StoredMessage;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type Send = {
  sessionId: string | null;
  dir: string | null;
  skill: string;
  messages: StoredMessage[];
  signal: AbortSignal;
  onText: (text: string) => void;
};

export function useSendChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ sessionId, dir, skill, messages, signal, onText }: Send) => {
      const desktop = isTauri();
      const desktopTicket = desktop ? await invoke<string>("authorize_workspace_request") : undefined;
      const response = await request("/api/chat", post({ sessionId, dir, messages, desktop, desktopTicket, ...(skill && { skill }) }, signal));
      if (!response.body) throw new Error("응답 본문이 비어 있습니다.");
      return readReply(response.body, onText);
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: ["workspace"] }); },
    gcTime: 0,
  });
}
