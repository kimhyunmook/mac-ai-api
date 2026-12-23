import { isActivity, type Activity } from "./activity";

export type ReplyFrame = {
  activity?: Activity;
  activities?: Activity[];
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  eval_count?: number;
  prompt_eval_count?: number;
  references_read?: string[];
  execution?: { status?: string };
  discovery?: { status?: string };
  workspace_permission?: unknown;
  partial?: boolean;
};

export class TurnCancelled extends Error {}

export function parseFrame(line: string): ReplyFrame {
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    throw new Error("응답 데이터 형식이 올바르지 않습니다.");
  }
  if (!frame || typeof frame !== "object" || Array.isArray(frame)
      || (frame.activity !== undefined && !isActivity(frame.activity))
      || (frame.done !== undefined && typeof frame.done !== "boolean")
      || (frame.message?.content != null && typeof frame.message.content !== "string")
      || (frame.references_read != null && (!Array.isArray(frame.references_read)
        || frame.references_read.some((item: unknown) => typeof item !== "string")))) {
    throw new Error("응답 필드 형식이 올바르지 않습니다.");
  }
  if (frame.cancelled === true && frame.error) throw new TurnCancelled("응답 생성을 중지했습니다.");
  if (frame.error) throw new Error(typeof frame.error === "string" ? frame.error : "모델 응답 오류입니다.");
  return frame;
}

export function replyFailure(frame: ReplyFrame) {
  if (frame.done_reason === "length") return "출력 한도에 도달했습니다.";
  if (frame.workspace_permission === "select_folder") return "프로젝트 폴더 선택이 필요합니다.";
  if (frame.partial === true || frame.execution?.status === "partial") return "일부 작업만 완료됐습니다.";
  if (frame.discovery?.status === "failed" || frame.partial === false || frame.execution?.status === "failed") return "작업을 완료하지 못했습니다.";
}

// Both consumers must agree on UTF-8 boundaries and the single terminal frame.
export function replyStream(onText?: (text: string) => void, onActivity?: (event: Activity) => void) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let content = "";
  let terminal: ReplyFrame | undefined;

  function consume(line: string) {
    if (!line.trim()) return;
    const frame = parseFrame(line);
    if (terminal) throw new Error("완료 뒤에 추가 응답이 도착했습니다.");
    if (frame.activity) onActivity?.(frame.activity);
    if (frame.message?.content) {
      content += frame.message.content;
      onText?.(content);
    }
    if (frame.done) terminal = frame;
  }

  return {
    push(bytes: Uint8Array) {
      const text = decoder.decode(bytes, { stream: true });
      const lines = (pending + text).split("\n");
      pending = lines.pop() ?? "";
      lines.forEach(consume);
      return text;
    },
    end() {
      consume(pending + decoder.decode());
      if (!terminal) throw new Error("답변 수신이 중간에 끊겼습니다.");
      if (!content.trim()) throw new Error("모델이 빈 답변을 반환했습니다.");
      return { content, terminal };
    },
  };
}
