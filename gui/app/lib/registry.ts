export type SkillRegistry = {
  skills: { name: string; description: string }[];
  configured?: boolean;
  unavailable?: boolean;
};

export function backendUrl(path: string) {
  return `http://127.0.0.1:${process.env.AI_API_PORT || "8080"}${path}`;
}

export async function listSkills(): Promise<SkillRegistry> {
  const key = process.env.AI_API_KEY;
  if (!key) return { skills: [], configured: false };
  try {
    const response = await fetch(backendUrl("/api/skills"), {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) return await response.json();
  } catch {
    // The chat page remains available when the API is restarting.
  }
  return { skills: [], unavailable: true };
}
