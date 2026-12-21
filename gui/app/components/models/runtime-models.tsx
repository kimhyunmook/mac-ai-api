"use client";

import { useRuntimeModels, type RuntimeId } from "../../hooks/use-models";
import { ExternalLink } from "../external-link";
export type { RuntimeId } from "../../hooks/use-models";

export const alternativeRuntimes = [
  { id: "lm-studio", label: "LM Studio" },
  { id: "llama-cpp", label: "llama.cpp" },
  { id: "mlx-lm", label: "MLX LM" },
] as const;

export function RuntimeModels({ id }: { id: RuntimeId }) {
  const { data: inventory, isFetching: loading, isError, refetch } = useRuntimeModels();

  const runtime = inventory?.runtimes.find((entry) => entry.id === id);
  const recommendations = inventory?.recommendations.filter((entry) => entry.runtime === id) ?? [];

  return (
    <section className="runtime-panel" aria-label="다른 로컬 엔진 모델">
      <div className="runtime-status">
        <div>
          {runtime && <p role="status">{runtime.available ? "서버 연결됨" : "서버에 연결되지 않음"} · <code>127.0.0.1:{runtime.port}</code></p>}
          {loading && <p role="status">서버 상태 확인 중…</p>}
          {isError && <p className="error" role="alert">로컬 엔진 목록을 불러올 수 없습니다.</p>}
        </div>
        <button type="button" onClick={() => void refetch()} disabled={loading}>
          새로고침
        </button>
      </div>
      {runtime?.available && (
        <div className="runtime-server-models">
          <h3>서버가 제공하는 모델</h3>
          {runtime.models.length
            ? <ul>{runtime.models.map((model, index) => <li key={index}><code>{model}</code></li>)}</ul>
            : <p>서버에 표시할 모델이 없습니다.</p>}
        </div>
      )}
      {runtime && <p className="hint">이 탭은 모델 목록을 확인하는 용도입니다. 채팅 모델 전환은 Ollama 탭에서 할 수 있습니다.</p>}
      {!!recommendations.length && (
        <div className="model-list">
          <h3>추천 모델</h3>
          {recommendations.map((model) => (
            <article className="model-row" key={model.model_id}>
              <div>
                <ExternalLink href={model.source_url}>{model.label}</ExternalLink>
                <p><code>{model.model_id}</code></p>
              </div>
              <small>{model.format}</small>
            </article>
          ))}
        </div>
      )}
      {runtime && <ExternalLink className="runtime-doc" href={runtime.documentation}>{runtime.name} 서버 문서</ExternalLink>}
    </section>
  );
}
