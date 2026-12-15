"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { json, post } from "./api";

type Model = {
  tag: string;
  label: string;
  category: "coding" | "general" | "reasoning";
  description: string;
  download_gb: number;
  recommended_ram_gb: number;
  source_url: string;
};

type Install = {
  tag: string;
  phase: "checking" | "downloading" | "warming" | "ready" | "failed";
  progress: number | null;
  error: string | null;
};

type Settings = {
  active: string;
  catalog: Model[];
  installed: string[];
  ram_gb: number;
  job: Install | null;
};

export type RuntimeId = "lm-studio" | "llama-cpp" | "mlx-lm";

type Inventory = {
  runtimes: { id: RuntimeId; name: string; documentation: string; port: number; available: boolean; models: string[] }[];
  recommendations: { runtime: RuntimeId; model_id: string; label: string; format: string; source_url: string }[];
};

const settingsKey = ["models", "settings"] as const;

export function isInstalling(job?: Install | null) {
  return !!job && job.phase !== "ready" && job.phase !== "failed";
}

export function useModelSettings(open: boolean) {
  const client = useQueryClient();
  // Observing cached data keeps download polling alive even when the dialog is closed.
  const query = useQuery({
    queryKey: settingsKey,
    queryFn: ({ signal }) => json<Settings>("/api/model-settings", { signal }),
    enabled: (query) => open || isInstalling(query.state.data?.job),
    refetchInterval: (query) => isInstalling(query.state.data?.job) ? 1600 : false,
    refetchIntervalInBackground: true,
  });
  const selection = useMutation({
    mutationFn: (tag: string) => json("/api/model-settings", post({ tag })),
    onMutate: () => client.cancelQueries({ queryKey: settingsKey }),
    onSuccess: (_, tag) => {
      client.setQueryData<Settings>(settingsKey, (current) => current && {
        ...current, job: { tag, phase: "checking", progress: null, error: null },
      });
      void client.invalidateQueries({ queryKey: settingsKey });
    },
  });
  return { query, selection };
}

export function useRuntimeModels() {
  return useQuery({
    queryKey: ["models", "runtimes"],
    queryFn: ({ signal }) => json<Inventory>("/api/model-runtimes", { signal }),
    staleTime: 30_000,
  });
}
