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
  kind?: "chat" | "embedding";
  tag: string;
  action?: "activate" | "download" | "provision" | "disable";
  phase: "downloaded" | "checking" | "downloading" | "warming" | "ready" | "failed";
  progress: number | null;
  error: string | null;
};

export type Embedding = {
  active: string | null;
  enabled: boolean;
  dimensions: number | null;
  error: string | null;
  indexed?: number;
  total?: number;
  catalog: Pick<Model, "tag" | "description" | "download_gb" | "recommended_ram_gb">[];
};

type Settings = {
  embedding?: Embedding;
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
    refetchInterval: (query) => {
      const { job, embedding } = query.state.data ?? {};
      if (isInstalling(job)) return 1600;
      if (query.state.data?.ollama_available === false) return 5000;
      if (embedding?.enabled && embedding.error) return 15000;
      return embedding?.enabled && (embedding.indexed ?? 0) < (embedding.total ?? 0) ? 3000 : false;
    },
    refetchIntervalInBackground: true,
  });
}

export function useModelSettings() {
  const query = useModelInventory();
  const client = useQueryClient();
  const selection = useMutation({
    mutationFn: (request: { tag: string; action: "download" | "activate" | "disable"; kind?: "embedding" }) => json("/api/model-settings", post(request)),
    onMutate: () => client.cancelQueries({ queryKey: settingsKey }),
    onSuccess: (_, { tag, action, kind }) => {
      client.setQueryData<Settings>(settingsKey, (current) => current && {
        ...current, job: { tag, action, kind, phase: "checking", progress: null, error: null },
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
