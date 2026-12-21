"use client";

import { useQuery } from "@tanstack/react-query";
import type { SkillRegistry } from "../lib/registry";
import { json } from "./api";

export function useSkills(initial: SkillRegistry) {
  return useQuery({
    queryKey: ["skills"],
    queryFn: ({ signal }) => json<SkillRegistry>("/api/skills", { signal }),
    initialData: initial.unavailable ? undefined : initial,
    staleTime: 60_000,
  });
}
