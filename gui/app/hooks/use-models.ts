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
  action?: "activate" | "download" | "provision";
  phase: "downloaded" | "checking" | "downloading" | "warming" | "ready" | "failed";
  progress: number | null;
  error: string | null;
};

type Settings = {
  active: string;
  catalog: Model[];
  installed: string[];
  separate_download?: boolean;
  ollama_available?: boolean;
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
  return !!job && ["checking", "downloading", "warming"].includes(job.phase);
}

export function useModelInventory() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: ({ signal }) => json<Settings>("/api/model-settings", { signal }),
    refetchOnMount: "always",
    refetchInterval: (query) => isInstalling(query.state.data?.job) ? 1600 : false,
    refetchIntervalInBackground: true,
  });
}

export function useModelSettings() {
  const query = useModelInventory();
  const client = useQueryClient();
  const selection = useMutation({
    mutationFn: (request: { tag: string; action: "download" | "activate" }) => json("/api/model-settings", post(request)),
    onMutate: () => client.cancelQueries({ queryKey: settingsKey }),
    onSuccess: (_, { tag, action }) => {
      client.setQueryData<Settings>(settingsKey, (current) => current && {
        ...current, job: { tag, action, phase: "checking", progress: null, error: null },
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
