import { recordedActivities, type Activity } from "./activity";

type TokenUsage = { input: number; output: number; partial: boolean };

export type MessageMetadata = { usage?: TokenUsage; skill?: string; activities?: Activity[] };

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function messageMetadata(value: unknown): MessageMetadata {
  if (typeof value !== "object" || value === null) return {};
  const frame = value as Record<string, unknown>;
  const skill = typeof frame.skill === "string" && frame.skill ? frame.skill : undefined;
  const activities = recordedActivities(frame);
  const usage = frame.usage;
  if (typeof usage === "object" && usage !== null) {
    const { input_tokens, output_tokens, unmeasured_calls } = usage as Record<string, unknown>;
    if (isCount(input_tokens) && isCount(output_tokens)) {
      return {
        usage: { input: input_tokens, output: output_tokens, partial: isCount(unmeasured_calls) && unmeasured_calls > 0 },
        skill, activities,
      };
    }
  }
  if (isCount(frame.prompt_eval_count) && isCount(frame.eval_count)) {
    return { usage: { input: frame.prompt_eval_count, output: frame.eval_count, partial: false }, skill, activities };
  }
  return { skill, activities };
}

export function storedMessageMetadata(raw: string | null): MessageMetadata {
  if (!raw) return {};
  const body = raw.trimEnd();
  try {
    return messageMetadata(JSON.parse(body.slice(body.lastIndexOf("\n") + 1)));
  } catch {
    return {};
  }
}
