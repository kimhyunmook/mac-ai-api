const stages = [
  "session", "permission", "model_lookup", "history", "memory", "summary", "rag", "knowledge", "record", "dispatch",
  "planning", "plan", "skill", "tool", "result", "model", "answer", "generating", "delta",
] as const;

export type Activity = {
  stage: typeof stages[number];
  turnId?: string;
  round?: number;
  chunks?: number;
  text?: string;
  query?: string;
  kind?: string;
  objective?: string;
  name?: string;
  path?: string;
  destination?: string;
  code?: string;
  outcome?: string;
  output?: string;
  count?: number;
  paths?: string[];
  start_line?: number;
  end_line?: number;
  total_lines?: number;
  verified?: boolean;
  reused?: boolean;
  failed?: boolean;
};

export function isActivity(value: unknown): value is Activity {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.stage === "string" && stages.some(stage => stage === item.stage)
    && (item.turnId === undefined || (typeof item.turnId === "string" && /^[1-9]\d{0,18}$/.test(item.turnId)))
    && ["query", "text", "kind", "objective", "name", "path", "destination", "code", "outcome", "output"].every(
      key => item[key] === undefined || typeof item[key] === "string")
    && ["round", "chunks", "start_line", "end_line", "total_lines", "count"].every(
      key => item[key] === undefined || Number.isSafeInteger(item[key]))
    && ["verified", "reused", "failed"].every(key => item[key] === undefined || typeof item[key] === "boolean")
    && (item.paths === undefined || (Array.isArray(item.paths) && item.paths.every(p => typeof p === "string")));
}

// The terminal response already contains the recorded tool outputs. Keep previews out of live frames.
export function recordedActivities(frame: Record<string, unknown>): Activity[] | undefined {
  if (!Array.isArray(frame.activities)) return;
  const calls = Array.isArray(frame.tool_events) ? frame.tool_events : [];
  let index = 0;
  return frame.activities.filter(isActivity).map(item => {
    if (item.stage !== "result") return item;
    const call = calls[index++];
    if (call?.name !== item.name || item.failed || item.reused) return item;
    const result = call?.result;
    const args = call?.arguments;
    let output: string | undefined;
    if (item.verified && typeof result?.diff === "string") output = result.diff;
    else if (item.verified && item.name === "edit_file"
      && typeof args?.old_text === "string" && typeof args?.new_text === "string") {
      output = "- " + args.old_text.replaceAll("\n", "\n- ") + "\n+ " + args.new_text.replaceAll("\n", "\n+ ");
    } else if (item.verified && (item.name === "create_file" || item.name === "append_file")
      && typeof args?.content === "string") output = args.content;
    if (!output) return item;
    return { ...item, output: output.length > 4000 ? output.slice(0, 4000) + "\n… (일부만 표시)" : output };
  });
}
