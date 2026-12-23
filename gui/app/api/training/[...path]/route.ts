import { sessionBackend } from "../../sessions/store";

const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const id = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const jobLog = new RegExp(`^jobs/${id}/logs$`);
const cancel = new RegExp(`^jobs/${id}/cancel$`);
const hubRead = /^huggingface\/(?:status|search|dataset|splits|preview|jobs)$/;
const hubWrite = new RegExp(`^huggingface/jobs(?:/${id}/(?:cancel|retry))?$`);
const datasetAction = new RegExp(`^datasets/${id}/(?:versions|validate|versions/[1-9][0-9]{0,9}/mlx-preflight)$`);
const readRoutes: Record<string, string> = {
  capabilities: "/api/training/capabilities",
  jobs: "/api/training/jobs",
  datasets: "/api/datasets",
  adapters: "/api/trained-models",
};

type Context = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: Context) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  if (!localHost.test(host) || request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
    return Response.json({ error: "같은 로컬 주소에서 요청해 주세요." }, { status: 403 });
  }

  const path = (await context.params).path.join("/");
  const read = request.method === "GET";
  const hub = read ? hubRead.test(path) : hubWrite.test(path);
  const target = hub ? "/api/" + path + (read ? new URL(request.url).search : "") : read
    ? (Object.hasOwn(readRoutes, path) ? readRoutes[path] : jobLog.test(path) ? "/api/training/" + path : null)
    : path === "settings" || path === "jobs" || cancel.test(path) ? "/api/training/" + path
    : path === "datasets" || datasetAction.test(path) ? "/api/" + path : null;
  if (!target) return Response.json({ error: "지원하지 않는 학습 경로입니다." }, { status: 404 });

  let body: string | undefined;
  if (!read) {
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return Response.json({ error: "JSON 요청이 필요합니다." }, { status: 415 });
    }
    const limit = path === "datasets" || path.endsWith("/versions") ? 4 * 1024 * 1024 : 16 * 1024;
    if (Number(request.headers.get("content-length")) > limit) {
      return Response.json({ error: "요청 크기 한도를 초과했습니다." }, { status: 413 });
    }
    body = await request.text();
    if (Buffer.byteLength(body) > limit) {
      return Response.json({ error: "요청 크기 한도를 초과했습니다." }, { status: 413 });
    }
  }

  try {
    const timeout = hub ? 55_000 : path.endsWith("/mlx-preflight") ? 70_000 : path === "capabilities" ? 15_000 : 12_000;
    const response = await sessionBackend(target, {
      method: request.method,
      body,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]),
    });
    return new Response(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    const timeout = error instanceof Error && error.name === "TimeoutError";
    return Response.json({ error: timeout ? "학습 서버 응답 시간이 초과됐습니다." : "Python 학습 서버에 연결하지 못했습니다." },
      { status: timeout ? 504 : 502 });
  }
}

export { forward as GET, forward as POST };
