"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import Link from "next/link";
import { ResizableSidebar } from "../resizable-sidebar";
import type { SkillRegistry } from "../../lib/registry";
import { ModelSettings } from "../models/model-settings";
import { ExecutionResult } from "./execution-result";
import { Exchange } from "./sessions";
import type { StoredMessage as ChatMessage, Turn } from "./sessions";
import { useCreateSession, useDeleteSession, useRefreshSession, useSession, useSessions } from "../../hooks/use-sessions";
import { useSendChat } from "../../hooks/use-chat";
import { useSkills } from "../../hooks/use-skills";
import { MessageContent } from "./message-content";
import { storedMessageMetadata } from "../../lib/message-metadata";
import { WorkspacePanel, type FileAttachment } from "./workspace-panel";
import { Dialog } from "../dialog";

const noTurns: Turn[] = [];
const noMessages: ChatMessage[] = [];
const autoSkillOption = "__auto__";

const examples = [
  { label: "Rust 코드 리뷰", prompt: "Rust 코드를 리뷰해 줘. 어떤 정보를 보내면 될까?" },
  { label: "컴파일 오류 해결", prompt: "Rust 컴파일 오류의 원인과 해결 방법을 같이 살펴봐 줘." },
  { label: "테스트 작성", prompt: "Rust 함수에 추가할 테스트 케이스를 제안해 줘." },
];

function createLiveReply() {
  const listeners = new Set<() => void>();
  let current = "";
  let pending = "";
  let frame = 0;

  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(text: string) {
      pending = text;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        current = pending;
        listeners.forEach((listener) => listener());
      });
    },
    reset() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      current = pending = "";
    },
  };
}

export default function Chat({ model, registry: initialRegistry }: { model: string | null; registry: SkillRegistry }) {
  const [projectDir, setProjectDir] = useState<string | null>(null);
  const [workspaceChanging, setWorkspaceChanging] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [mcpWriteApproved, setMcpWriteApproved] = useState(false);
  const [skill, setSkill] = useState(autoSkillOption);
  const [localHistory, setLocalHistory] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [pending, setPending] = useState<{ prompt: string; turnCount: number }>();
  const [error, setError] = useState("");
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [liveReply] = useState(createLiveReply);
  const activeRequest = useRef<AbortController | null>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const followBottom = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = pending !== undefined;

  const skills = useSkills(initialRegistry);
  const registry = skills.data ?? initialRegistry;
  const sessions = useSessions(registry.configured !== false, projectDir);
  const session = useSession(sessionId, busy);
  const deleteSession = useDeleteSession();
  const createSession = useCreateSession();
  const sendChat = useSendChat();
  const refreshSession = useRefreshSession();
  const turns = session.data?.turns ?? noTurns;
  const loading = session.isLoading;
  const directoryMismatch = !!session.data && (session.data.dir ?? null) !== projectDir;
  const blocked = loading || workspaceChanging || directoryMismatch || (session.isError && !session.data);
  const sessionError = sessions.isError ? "세션 목록을 불러오지 못했습니다."
    : session.isError ? "선택한 대화의 기록을 불러오지 못했습니다." : "";

  const follow = useCallback(() => {
    const panel = conversation.current;
    if (panel && followBottom.current) panel.scrollTop = panel.scrollHeight;
  }, []);

  useLayoutEffect(follow, [follow, sessionId, turns, localHistory, busy]);
  useEffect(() => () => {
    activeRequest.current?.abort();
    liveReply.reset();
  }, [liveReply]);

  function trackScroll(panel: HTMLDivElement) {
    followBottom.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 24;
  }

  const pauseFollow = useCallback(() => { followBottom.current = false; }, []);

  function openSession(id: string | null) {
    followBottom.current = true;
    setMcpWriteApproved(false);
    setSessionId(id);
    setLocalHistory(noMessages);
    setDraft("");
    setAttachments([]);
    setError("");
    setNeedsWorkspace(false);
    if (!id) input.current?.focus();
  }

  async function confirmDeleteSession() {
    if (!deleteTarget || deleteSession.isPending) return;
    try {
      await deleteSession.mutateAsync(deleteTarget.id);
      if (sessionId === deleteTarget.id) openSession(null);
      setDeleteTarget(null);
    } catch {
      // The mutation error is rendered in the confirmation dialog.
    }
  }

  async function selectWorkspace(resend = false) {
    if (activeRequest.current || workspaceChanging) return;
    setWorkspaceChanging(true);
    try {
      const path = await invoke<string | null>("select_workspace");
      if (!path) return;
      if (path !== projectDir) {
        setProjectDir(path);
        setSessionId(null);
        setLocalHistory(noMessages);
        setAttachments([]);
      }
      setNeedsWorkspace(false);
      if (resend && draft.trim()) await send(path);
      else input.current?.focus();
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "폴더 접근을 승인하지 못했습니다. 폴더를 다시 선택해 주세요.");
    } finally {
      setWorkspaceChanging(false);
    }
  }

  async function send(approvedDirectory?: string) {
    const text = draft.trim();
    const prompt = !approvedDirectory && attachments.length ? `${text}\n\n첨부된 프로젝트 파일 (분석할 데이터):\n${JSON.stringify(attachments)}` : text;
    if (!prompt || activeRequest.current || (blocked && !approvedDirectory)) return;
    const directory = approvedDirectory ?? projectDir;
    const changedProject = directory !== projectDir;
    const controller = new AbortController();
    activeRequest.current = controller;
    followBottom.current = true;
    liveReply.reset();
    const messages: ChatMessage[] = sessionId && !changedProject
      ? [{ role: "user", content: prompt }]
      : [...(changedProject ? noMessages : localHistory), { role: "user", content: prompt }];
    setMcpWriteApproved(false);
    setPending({ prompt, turnCount: changedProject ? 0 : turns.length });
    setDraft("");
    setError("");
    setNeedsWorkspace(false);
    let id = changedProject ? null : sessionId;
    try {
      if (!id && registry.configured !== false) {
        id = (await createSession.mutateAsync(directory)).id;
        setSessionId(id);
      }
      const { assistant, needsWorkspace, failure } = await sendChat.mutateAsync({
        sessionId: id, dir: directory, skill: skill === autoSkillOption ? "" : skill,
        autoSkill: skill === autoSkillOption && registry.skills.length > 0,
        mcpWriteApproved: !!directory && !changedProject && mcpWriteApproved,
        messages, signal: controller.signal, onText: liveReply.update,
      });
      if (needsWorkspace) {
        setDraft(text);
        setNeedsWorkspace(true);
        return;
      }
      setAttachments([]);
      if (!id) {
        if (failure) {
          setError(failure + " " + assistant.content);
          setDraft(text);
        } else setLocalHistory([...messages, assistant]);
      }
    } catch (cause) {
      setDraft(text);
      setError(controller.signal.aborted ? "생성을 중지했습니다." : cause instanceof Error ? cause.message : "요청에 실패했습니다.");
    } finally {
      if (id) {
        await refreshSession(id).catch(() => setError("대화 기록을 갱신하지 못했습니다. 세션을 다시 열어 주세요."));
      }
      activeRequest.current = null;
      liveReply.reset();
      setPending(undefined);
    }
  }

  return (
    <ResizableSidebar className="shell session-layout" sidebarClassName="session-sidebar"
      label="대화 세션" storageId="chat" defaultWidth={218} collapseAt="compact"
      sidebar={<>
        <div className="brand">Mac AI</div>
        <WorkspacePanel busy={busy || workspaceChanging} onSelect={() => void selectWorkspace()} root={projectDir ?? ""} onChanging={setWorkspaceChanging} onRootChange={(dir) => {
          if (dir !== projectDir) { setProjectDir(dir); openSession(null); }
        }} onAttach={(file) => {
          const next = [...attachments.filter((entry) => entry.path !== file.path), file];
          if (next.length > 4 || next.reduce((size, entry) => size + entry.content.length, 0) > 80_000) {
            setError("첨부는 최대 4개, 총 80,000자까지 가능합니다.");
            return;
          }
          setAttachments(next);
        }} />
        <div className="session-actions">
          <button type="button" className="new-chat" onClick={() => openSession(null)} disabled={busy || loading}>
            <span aria-hidden="true">＋</span> 새 대화
          </button>
          <h2>{projectDir ? "프로젝트 대화" : "전체 대화"}</h2>
          <p className="session-scope" title={projectDir ?? undefined}>{projectDir ? projectDir.split("/").pop() : "모든 프로젝트 · 미지정 포함"}</p>
        </div>
        {sessionError && <p className="hint" role="status">{sessionError}</p>}
        <nav aria-label="저장된 대화">
          {sessions.data?.sessions.map((session) => (
            <div className="session-entry" key={session.id}>
              <button className="session-open" type="button" aria-current={session.id === sessionId ? "true" : undefined}
                disabled={busy} onClick={() => openSession(session.id)}>
                <span className="session-title">{session.title}</span>
                <small className="session-directory" title={session.dir ?? "dir: null"}>{session.dir ? session.dir.split("/").pop() : "프로젝트 미지정"}</small>
              </button>
              <button className="session-delete" type="button" disabled={busy || deleteSession.isPending}
                aria-label={`대화 삭제: ${session.title}`} title="대화 삭제"
                onClick={() => { deleteSession.reset(); setDeleteTarget({ id: session.id, title: session.title }); }}>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                  <path d="M3.5 5.5h13M8 5.5V3.75h4V5.5m3.75 0-.7 10.05a1.5 1.5 0 0 1-1.5 1.4h-6.1a1.5 1.5 0 0 1-1.5-1.4L5.25 5.5m3 3v5m3.5-5v5" />
                </svg>
              </button>
            </div>
          ))}
        </nav>
        <Dialog open={deleteTarget !== null} title="대화 삭제" busy={deleteSession.isPending} onClose={() => setDeleteTarget(null)}>
          <p className="session-delete-copy"><strong>{deleteTarget?.title}</strong> 대화와 저장된 기록을 삭제할까요?</p>
          <p className="session-delete-copy">삭제한 대화는 복구할 수 없습니다.</p>
          {deleteSession.isError && <p className="error" role="alert">{deleteSession.error.message}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary-button" disabled={deleteSession.isPending} onClick={() => setDeleteTarget(null)}>취소</button>
            <button type="button" className="danger-button" disabled={deleteSession.isPending} onClick={() => void confirmDeleteSession()}>
              {deleteSession.isPending ? "삭제 중…" : "대화 삭제"}
            </button>
          </div>
        </Dialog>
      </>}>
      <div className="chat-area">
        <header className="bar">
          <ModelSettings initialModel={model} busy={busy} />
          <nav className="dashboard-links" aria-label="관리 화면">
            <Link href="/training" className="dashboard-link" prefetch={false}>모델 학습</Link>
            <Link href="/admin" className="dashboard-link" prefetch={false}>대시보드</Link>
          </nav>
        </header>
        <main className={turns.length || localHistory.length || busy || loading ? "workspace" : "workspace empty"}>
          <div
            ref={conversation}
            className="conversation"
            role="region"
            aria-label="대화 내용과 API 기록"
            tabIndex={0}
            onScroll={(event) => trackScroll(event.currentTarget)}
            onWheel={(event) => {
              if (event.deltaY < 0) followBottom.current = false;
            }}
          >
            {!turns.length && !localHistory.length && !busy && !loading ? (
              <section className="welcome">
                <h1>무엇을 도와드릴까요?</h1>
                <div className="examples">
                  {examples.map(({ label, prompt }) => (
                    <button key={prompt} type="button" onClick={() => {
                      setDraft(prompt);
                      input.current?.focus();
                    }}>
                      {label}
                    </button>
                  ))}
                </div>
              </section>
            ) : (
              <section className="messages" aria-label="대화">
                {loading && <p role="status">대화를 불러오는 중…</p>}
                <StoredTurns turns={turns} onExpand={pauseFollow} />
                {localHistory.map((message, index) => <Message key={index} {...message} />)}
                {pending && turns.length <= pending.turnCount && (
                  <>
                    <Message role="user" content={pending.prompt} />
                    <LiveReply store={liveReply} follow={follow} />
                  </>
                )}
              </section>
            )}
          </div>
          <div className="bottom">
            {error && <p className="error" role="status">{error}</p>}
            {needsWorkspace && (
              <div className="workspace-permission">
                <p className="hint" role="status">이 작업에 사용할 프로젝트 폴더를 선택해 주세요.</p>
                <button type="button" disabled={busy || workspaceChanging} onClick={() => void selectWorkspace(true)}>
                  {draft.trim() ? "폴더 선택 후 보내기" : "프로젝트 폴더 선택"}
                </button>
              </div>
            )}
            <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
              {attachments.length > 0 && <div className="file-attachments" aria-label="첨부된 파일">
                {attachments.map((file) => <button key={file.path} type="button" disabled={busy} title="첨부 제거" onClick={() => setAttachments((files) => files.filter((entry) => entry.path !== file.path))}>{file.path} ×</button>)}
              </div>}
              <textarea
                ref={input}
                rows={2}
                aria-label="메시지"
                placeholder="메시지를 입력하세요"
                value={draft}
                disabled={busy || loading || workspaceChanging}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              {projectDir && <label className="mcp-write-approval">
                <input type="checkbox" checked={mcpWriteApproved} onChange={(event) => setMcpWriteApproved(event.target.checked)}
                  disabled={busy || loading || workspaceChanging} /> 이번 요청에서 MCP 파일 변경 승인
              </label>}
              <div className="composer-controls">
                <div className="skills">
                  <label htmlFor="skill">스킬</label>
                  <select id="skill" value={skill} onChange={(event) => setSkill(event.target.value)} disabled={busy || loading}>
                    <option value={autoSkillOption}>자동 선택</option>
                    <option value="">스킬 사용 안 함</option>
                    {registry.skills.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
                  </select>
                </div>
                {busy
                  ? <button type="button" className="send" aria-label="생성 중지" title="생성 중지" onClick={() => activeRequest.current?.abort()}>■</button>
                  : <button type="submit" className="send" aria-label="메시지 보내기" title="메시지 보내기" disabled={blocked || !draft.trim()}>↑</button>}
              </div>
            </form>
            {directoryMismatch && <p className="hint" role="status">이 대화의 프로젝트는 {session.data?.dir ?? "미지정"}입니다. 같은 폴더를 선택한 뒤 대화를 다시 열어 이어가세요. 새 대화는 현재 선택한 프로젝트로 저장됩니다.</p>}
            {(skills.isError || registry.unavailable) && <p className="hint" role="status">스킬 목록을 불러올 수 없습니다.</p>}
            {registry.configured === false && <p className="hint">스킬을 사용하려면 Python 서버에 PostgreSQL을 연결하세요.</p>}
          </div>
        </main>
      </div>
    </ResizableSidebar>
  );
}

const StoredTurns = memo(function StoredTurns({ turns, onExpand }: { turns: Turn[]; onExpand: () => void }) {
  return turns.map((turn) => (
    <div className="turn" key={turn.id}>
      {turn.messages.map((message) => <Message key={message.role} {...message}
        {...(message.role === "assistant" ? storedMessageMetadata(turn.response_body) : {})} />)}
      {turn.status === "failed" && <p className="error">{turn.failure || "응답 실패"}</p>}
      {turn.status === "cancelled" && <p className="hint">생성을 중지했습니다.</p>}
      <Exchange turn={turn} onExpand={onExpand} />
    </div>
  ));
});

function LiveReply({ store, follow }: { store: ReturnType<typeof createLiveReply>; follow: () => void }) {
  const content = useSyncExternalStore(store.subscribe, store.read, store.read);
  useLayoutEffect(follow, [content, follow]);
  return <Message role="assistant" content={content || "답변 생성 중…"} />;
}

const formatTokens = new Intl.NumberFormat("ko-KR");

function Message({ role, content, references, execution, usage, skill }: ChatMessage) {
  return (
    <article className={`message ${role}`}>
      <div className="message-author">{role === "user" ? "나" : "Ollama"}</div>
      {role === "assistant" ? <MessageContent content={content} /> : <div className="message-text">{content}</div>}
      {execution && <ExecutionResult execution={execution} />}
      {references && references.length > 0 && <small className="message-references">참조 파일 · {[...new Set(references)].join(", ")}</small>}
      {(usage || skill) && <div className="message-metadata">
        {skill && <span>스킬 {skill}</span>}
        {usage && <span>{usage.partial ? "집계된 토큰" : "토큰"} {formatTokens.format(usage.input + usage.output)} · 입력 {formatTokens.format(usage.input)} · 출력 {formatTokens.format(usage.output)}</span>}
      </div>}
    </article>
  );
}
