import { forwardSessions } from "../../store";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[1-9]\d{0,18}$/.test(id)) {
    return Response.json({ error: "잘못된 세션 ID입니다." }, { status: 400 });
  }
  return forwardSessions(`/api/sessions/${id}/context`);
}
