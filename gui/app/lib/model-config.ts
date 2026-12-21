import { sessionBackend } from "../api/sessions/store";

export async function activeModel(): Promise<string> {
  const response = await sessionBackend("/api/model-settings/active");
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("현재 모델을 확인할 수 없습니다.");
  }
  const { active }: { active: string } = await response.json();
  return active;
}
