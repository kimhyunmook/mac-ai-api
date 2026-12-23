import { json, post } from "../hooks/api";

export type TrainingSetup = {
  preferences: { enabled: boolean | null; python: string; checkpoint: string };
  server_enabled: boolean;
  python_source: string | null;
  checkpoint_source: string | null;
  python_paths: Record<string, string | null>;
  checkpoint_paths: Record<string, string | null>;
};

export type Capabilities = {
  setup?: TrainingSetup;
  enabled: boolean;
  reasons: string[];
  platform: string;
  memory_bytes: number | null;
  diagnostics?: {
    python: "unset" | "missing" | "present" | "probe_failed";
    checkpoint: "unset" | "missing" | "present";
    missing_files: string[];
    available_bytes: number | null;
    min_total_bytes: number;
    min_available_bytes: number;
    training_enabled: boolean;
  };
  mlx_lm_version: string | null;
  base_checkpoint: string;
};
export type Dataset = { id: string; name: string; version: number | null };
export type JobStatus = "queued" | "running" | "cancelling" | "cancelled" | "succeeded" | "failed" | "interrupted";
export type Job = {
  id: string;
  dataset_id: string;
  dataset_version: number;
  model_id: string;
  status: JobStatus;
  config: { iters?: number };
  metrics: { iteration?: number; loss?: number; source?: string };
  failure: string | null;
  created_at: string;
};
export type Adapter = { id: string; job_id: string; base_model: string; created_at: string; metadata: { sha256?: string } };
export type Manifest = Record<Split, { rows: number; sha256: string }>;
export type Preflight = {
  dataset_id: string;
  version: number;
  max_seq_length: number;
  splits: Record<Split, { rows: number; max_tokens: number; min_assistant_tokens: number }>;
};
export type Split = "train" | "valid" | "test";
export const splits: Split[] = ["train", "valid", "test"];
export const splitLabels: Record<Split, string> = { train: "학습", valid: "검증", test: "테스트" };
export const statusLabels: Record<JobStatus, string> = {
  queued: "대기", running: "실행 중", cancelling: "취소 중", cancelled: "취소됨",
  succeeded: "완료", failed: "실패", interrupted: "중단됨",
};

export function activeJob(status: JobStatus) {
  return status === "queued" || status === "running" || status === "cancelling";
}

export function trainingGet<T>(path: string, signal?: AbortSignal) {
  return json<T>("/api/training/" + path, { signal });
}

export function trainingPost<T>(path: string, body: unknown) {
  return json<T>("/api/training/" + path, post(body));
}

export async function datasetPayload(file: File) {
  if (file.size > 4 * 1024 * 1024) throw new Error("데이터 파일은 4 MiB 이하로 나눠 주세요.");
  const text = await file.text();
  if (file.name.toLowerCase().endsWith(".jsonl")) {
    const rows: unknown[] = [];
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        throw new Error(`JSONL ${index + 1}번째 줄의 JSON 형식을 확인해 주세요.`);
      }
    }
    if (!rows.length) throw new Error("파일에 학습 데이터가 없습니다.");
    return { rows };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("파일의 JSON 형식을 확인해 주세요.");
  }
  if (Array.isArray(data)) return { rows: data };
  if (data && typeof data === "object") {
    if ("rows" in data && Array.isArray(data.rows)) return { rows: data.rows };
    if ("splits" in data) return { splits: data.splits };
  }
  throw new Error("대화 배열 또는 rows/splits 객체를 담은 JSON 파일이 필요합니다.");
}
