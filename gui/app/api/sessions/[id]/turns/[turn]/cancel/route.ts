import { forwardSessions } from "../../../../store";

export async function POST(request: Request, context: { params: Promise<{ id: string; turn: string }> }) {
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "같은 사이트에서 JSON으로 요청해 주세요." }, { status: 403 });
  }
  const { id, turn } = await context.params;
  if (![id, turn].every(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt("9223372036854775807"))) {
    return Response.json({ error: "잘못된 대화 또는 요청 ID입니다." }, { status: 400 });
  }
  return forwardSessions(`/api/sessions/${id}/turns/${turn}/cancel`, { method: "POST" });
}
