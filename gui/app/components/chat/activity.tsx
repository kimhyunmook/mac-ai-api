import { useEffect, useState } from "react";
import type { Activity } from "../../lib/activity";
import styles from "./css/activity.module.css";

const tools: Record<string, string> = {
  list_directory: "폴더 목록 조회", search_files: "파일 검색", read_file: "파일 읽기",
  create_directory: "폴더 생성", create_file: "파일 생성", edit_file: "파일 수정",
  append_file: "내용 추가", move_file: "파일 이동", delete_file: "파일 삭제",
  restore_file: "파일 복원", get_system_info: "환경 확인", read_skill_reference: "스킬 자료 읽기",
  finish_exploration: "탐색 결과 검증", review_completion: "변경 사항 검토",
};

function label({ name }: Activity) {
  return name && Object.hasOwn(tools, name) ? tools[name] : name || "도구 실행";
}

function phase(event?: Activity) {
  switch (event?.stage) {
    case "session": return "새 대화 여는 중";
    case "permission": return "프로젝트 접근 권한 확인 중";
    case "model_lookup": return "선택 모델 확인 중";
    case "history": return "이전 대화 불러오는 중";
    case "memory": return "세션에 기억할 내용 확인 중";
    case "knowledge": return `지식 임베딩 · 문서 ${event.count}건 참조`;
    case "rag": return event.failed ? "이전 대화 검색을 건너뛰었습니다" : event.count == null
      ? "RAG · 관련 대화 검색 중" : `RAG · 이전 대화 ${event.count}건 참조`;
    case "summary": return `이전 대화 요약 중 · ${event.count}턴 남음`;
    case "record": return "대화 요청 저장 중";
    case "dispatch": return "에이전트 연결 중";
    case "planning": return "작업 목표와 필요한 도구 확인 중";
    case "plan": return event.kind === "collect" ? "자료 수집 준비 중"
      : event.kind === "replan" ? "수집한 자료로 다음 작업 준비 중" : "사용 가능한 도구 확인 중";
    case "skill": return `스킬 불러오는 중 · ${event.name}`;
    case "tool": return [label(event) + " 중", event.name, event.path, event.query].filter(Boolean).join(" · ");
    case "result": return "결과 정리 중";
    case "model": return event.round && event.round > 1
      ? `도구 결과를 바탕으로 다음 작업 검토 중 · ${event.round}차` : "모델이 실행할 도구를 선택하는 중";
    case "answer": return "답변 작성 중";
    default: return "요청 전송 중";
  }
}

function outcome(item: Activity) {
  if (item.failed) return item.name === "review_completion" ? "추가 작업 필요" : "실패";
  if (item.reused) return "이전 결과 사용";
  if (item.verified) return "검증 완료";
  if (item.outcome === "not_found") return "찾지 못함";
  if (item.outcome === "needs_clarification") return "추가 확인 필요";
  if (item.count != null) return `${item.count}건`;
  if (item.total_lines === 0) return "빈 파일";
  if (item.start_line != null && item.end_line != null) return `${item.start_line}–${item.end_line}행`;
  return "완료";
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className={styles.time}>{seconds >= 60 && Math.floor(seconds / 60) + "분 "}{seconds % 60}초</span>;
}

export function ActivityLog({ items, live = false, latest = false, current, status, onExpand }: {
  items: Activity[];
  live?: boolean;
  latest?: boolean;
  current?: Activity;
  status?: string;
  onExpand?: () => void;
}) {
  const knowledge = items.find(item => item.stage === "knowledge");
  const retrieval = items.find(item => item.stage === "rag");
  const plan = items.find(item => item.stage === "plan");
  const objective = plan?.objective?.replace(/^(create_directory|create_file|append_file): /, (_, key) => tools[key] + " · ");
  const results = items.filter(item => item.stage === "result");
  const timeline = items.filter(item => item.stage === "result" || (item.stage === "plan" && item !== plan));
  const [expanded, setExpanded] = useState(live || (latest && results.length > 0));
  if (!live && !plan && !results.length && !retrieval) return null;
  const showIntro = live || (latest && results.length > 0);
  const title = status === "cancelled" ? "작업 중지" : status === "failed" ? "작업 미완료" : "작업 기록";
  return <section className={styles.log} aria-label="AI 작업 현황">
    {knowledge && current?.stage !== "knowledge" && <div>{phase(knowledge)}</div>}
    {retrieval && current?.stage !== "rag" && <div>{phase(retrieval)}</div>}
    {showIntro && objective && <div className={styles.intro}>
      <div className="message-author">Ollama</div>
      <p>{objective}</p>
    </div>}
    {((!live && plan) || results.length > 0) && <details open={expanded} onToggle={event => {
      setExpanded(event.currentTarget.open);
      if (!expanded && event.currentTarget.open) onExpand?.();
    }}>
      <summary>
        <span>{live ? "작업 진행" : title}</span>
        {!!results.length && <span className={styles.count}>도구 {results.length}건</span>}
        {!showIntro && objective && !expanded && <span className={styles.preview}>{objective}</span>}
      </summary>
      {!showIntro && objective && <div className={styles.plan}><strong>계획</strong>{objective}</div>}
      {expanded && !!results.length && <ol>
        {timeline.map((item, index) => item.stage === "plan" ? <li key={index}>
          <span className={styles.icon} aria-hidden="true">→</span>
          <div className={styles.action}>
            <strong>{item.kind === "replan" ? "수집 후 계획" : "수집 계획"}</strong>
            <span>{item.objective}</span>
            {item.paths?.map(path => <code key={path}>{path}</code>)}
          </div>
        </li> : <li key={index} className={item.failed ? styles.failed : undefined}>
          <span className={styles.icon} aria-hidden="true">{item.failed ? "!" : "✓"}</span>
          <div className={styles.action}>
            <span>{label(item)}</span>
            {item.name && item.name !== label(item) && <code className={styles.tool}>{item.name}</code>}
            {item.query && <code>“{item.query}”</code>}
            {item.path && <code>{item.path}{item.destination && " → " + item.destination}</code>}
            <span className={styles.outcome}>{outcome(item)}{item.code && " · " + item.code}</span>
          </div>
          {item.output && <details className={styles.output}>
            <summary>변경 내용 보기</summary>
            <pre>{item.output}</pre>
          </details>}
          {!!item.paths?.length && <details className={styles.output}>
            <summary>결과 보기{item.paths.length < (item.count ?? 0) && ` · 상위 ${item.paths.length}건`}</summary>
            <pre>{item.paths.join("\n")}</pre>
          </details>}
        </li>)}
      </ol>}
    </details>}
    {live && <div className={styles.current}>
      <span className={styles.pulse} aria-hidden="true" />
      <span role="status">{phase(current)}</span>
      {current?.chunks && <span className={styles.receiving}>응답 수신 중</span>}
      <Elapsed />
    </div>}
  </section>;
}
