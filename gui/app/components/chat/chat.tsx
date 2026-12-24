"use client";

import { useSearchParams } from "next/navigation";
import { changeQuery, useQueryInput } from "../../hooks/use-query-state";
import { Select } from "../select";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import Link from "next/link";
import { Logout } from "../logout";
import { ResizableSidebar } from "../resizable-sidebar";
import type { SkillRegistry } from "../../lib/registry";
import { useModelInventory } from "../../hooks/use-models";
import { ExecutionResult } from "./execution-result";
import { ActivityLog } from "./activity";
import type { Activity } from "../../lib/activity";
import { Exchange } from "./sessions";
import type { StoredMessage as ChatMessage, Turn } from "./sessions";
import { useCancelTurn, useCreateSession, useDeleteSession, useRefreshSession, useSession, useSessions } from "../../hooks/use-sessions";
import { useSendChat } from "../../hooks/use-chat";
import { useSkills } from "../../hooks/use-skills";
import { MessageContent } from "./message-content";
import { storedMessageMetadata } from "../../lib/message-metadata";
import { FilePreview } from "./file-preview";
import { WorkspacePanel, type FileAttachment } from "./workspace-panel";
import { Brand, Icon, Ribbon } from "../studio";
import { Dialog } from "../dialog";

const noTurns: Turn[] = [];
const noMessages: ChatMessage[] = [];
const autoSkillOption = "__auto__";

const examples = [
  { icon: "code", label: "코드 리뷰", prompt: "코드를 리뷰해 줘. 어떤 정보를 보내면 될까?" },
  { icon: "terminal", label: "오류 해결", prompt: "실행 오류의 원인과 해결 방법을 같이 살펴봐 줘." },
  { icon: "check", label: "테스트 작성", prompt: "함수에 추가할 테스트 케이스를 제안해 줘." },
] as const;

function createLiveReply() {
  const listeners = new Set<() => void>();
  const empty: { text: string; items: Activity[]; stage?: Activity } = { text: "", items: [] };
  let current = empty;
  let pending = empty;
  let frame = 0;

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      current = pending;
      listeners.forEach((listener) => listener());
    });
  }

  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(text: string) {
      pending = { ...pending, text };
      schedule();
    },
    activity(stage: Activity) {
      if (stage.stage === "delta") {
        // A preview is never appended to the saved assistant message. The terminal frame replaces it.
        pending = { ...pending, text: pending.text + (stage.text ?? "") };
      } else if (stage.stage === "generating" && pending.stage) {
        pending = { ...pending, stage: { ...pending.stage, chunks: stage.chunks } };
      } else {
        const keep = stage.stage === "knowledge" || stage.stage === "plan" || stage.stage === "result" ||
          (stage.stage === "rag" && (stage.count != null || stage.failed));
        const items = keep ? [...pending.items, stage] : pending.items;
        pending = { ...pending, stage, items };
      }
      schedule();
    },
    reset() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      current = pending = empty;
    },
  };
}

export default function Chat({ model, registry: initialRegistry }: { model: string | null; registry: SkillRegistry }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [projectDir, setProjectDir] = useState<string | null>(null);
  const [workspaceChanging, setWorkspaceChanging] = useState(false);
  const params = useSearchParams();
  const requested = params.get("session");
  const sessionId = requested && /^[1-9]\d{0,18}$/.test(requested) ? requested : null;
  const currentSession = useRef(sessionId);
  function setSessionId(id: string | null, replace = false) {
    currentSession.current = id;
    changeQuery({ session: id, turns: null, q: null }, replace);
  }
  const [mcpWriteApproved, setMcpWriteApproved] = useState(false);
  const [skill, setSkill] = useState(autoSkillOption);
  const [localHistory, setLocalHistory] = useState<ChatMessage[]>([]);
  const [draft, setDraftValue] = useState("");
  function setDraft(value: string) {
    if (input.current && input.current.value !== value) input.current.value = value;
    input.current?.setCustomValidity("");
    setDraftValue(value);
  }
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [pending, setPending] = useState<{ prompt: string; turnCount: number; turnId?: string }>();
  const [error, setError] = useState("");
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [liveReply] = useState(createLiveReply);
  const activeRequest = useRef<AbortController | null>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const followBottom = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = pending !== undefined;

  const [desktop, setDesktop] = useState(false);
  useEffect(() => setDesktop(isTauri()), []);
  const inventory = useModelInventory();
  const activeModel = inventory.data?.active ?? model;
  const offline = inventory.data?.ollama_available === false;
  const skills = useSkills(initialRegistry);
  const registry = skills.data ?? initialRegistry;
  const sessions = useSessions(registry.configured !== false, projectDir);
  const [filter, filterInput] = useQueryInput();
  const query = filter.trim().toLowerCase();
  const visibleSessions = sessions.data?.sessions.filter(({ title, dir }) =>
    !query || title.toLowerCase().includes(query) || dir?.toLowerCase().includes(query));
  const session = useSession(sessionId, busy);
  const cancelTurn = useCancelTurn();
  const deleteSession = useDeleteSession();
  const createSession = useCreateSession();
  const sendChat = useSendChat();
  const refreshSession = useRefreshSession();
  const turns = session.data?.turns ?? noTurns;
  const savedPending = !busy ? turns.find(turn => turn.status === "pending") : undefined;
  const stopping = cancelTurn.isPending && cancelTurn.variables.session === sessionId;
  const loading = session.isLoading;
  const directoryMismatch = !!session.data && (session.data.dir ?? null) !== projectDir;
  const blocked = busy || !!savedPending || stopping || loading || workspaceChanging;
  const sessionError = sessions.isError ? "세션 목록을 불러오지 못했습니다."
    : session.isError ? "선택한 대화의 기록을 불러오지 못했습니다." : "";

  const follow = useCallback(() => {
    const panel = conversation.current;
    if (panel && followBottom.current) panel.scrollTop = panel.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
    follow();
  }, [draft, follow]);

  useLayoutEffect(follow, [follow, sessionId, turns, localHistory, busy, preview]);
  useEffect(() => () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
    liveReply.reset();
  }, [liveReply]);

  function trackScroll(panel: HTMLDivElement) {
    followBottom.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 24;
  }

  const pauseFollow = useCallback(() => { followBottom.current = false; }, []);

  function clearConversation() {
    followBottom.current = true;
    setMcpWriteApproved(false);
    setLocalHistory(noMessages);
    setDraft("");
    setAttachments([]);
    setError("");
    setNeedsWorkspace(false);
    setDeleteTarget(null);
  }

  useLayoutEffect(() => {
    if (currentSession.current === sessionId) return;
    currentSession.current = sessionId;
    activeRequest.current?.abort();
    activeRequest.current = null;
    liveReply.reset();
    setPending(undefined);
    clearConversation();
  }, [sessionId, liveReply]);

  function openSession(id: string | null, replace = false) {
    setSessionId(id, replace);
    clearConversation();
    if (!id) input.current?.focus();
  }

  async function stopGeneration() {
    if (stopping) return;
    const turn = pending?.turnId ?? savedPending?.id;
    activeRequest.current?.abort();
    if (!sessionId || !turn) return;
    setError("");
    try {
      await cancelTurn.mutateAsync({ session: sessionId, turn });
      if (currentSession.current === sessionId) input.current?.focus();
    } catch (cause) {
      if (currentSession.current === sessionId) {
        setError(cause instanceof Error ? cause.message : "응답 중지에 실패했습니다. 다시 시도해 주세요.");
      }
    }
  }

  async function confirmDeleteSession() {
    if (!deleteTarget || deleteSession.isPending) return;
    try {
      await deleteSession.mutateAsync(deleteTarget.id);
      if (currentSession.current === deleteTarget.id) openSession(null, true);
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
        setPreview(null);
        setProjectDir(path);
        if (session.data?.dir !== path) setSessionId(null);
        setMcpWriteApproved(false);
        setLocalHistory(noMessages);
        setAttachments([]);
      }
      setNeedsWorkspace(false);
      if (resend && session.data?.dir && path !== session.data.dir) {
        setError("선택한 폴더가 기존 대화와 달라 전송하지 않았습니다. 새 대화에서 내용을 확인하고 보내 주세요.");
      } else if (resend && draft.trim()) await send(path);
      else input.current?.focus();
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "폴더 접근을 승인하지 못했습니다. 폴더를 다시 선택해 주세요.");
    } finally {
      setWorkspaceChanging(false);
    }
  }

  async function send(approvedDirectory?: string) {
    if (activeRequest.current || blocked) return;
    if (sessionId && !session.data) {
      setError("대화 기록을 불러오지 못해 다시 연결하고 있습니다. 연결 후 다시 보내 주세요.");
      const result = await session.refetch();
      if (currentSession.current === sessionId) setError(result.isError ? "대화를 불러오지 못했습니다. 연결을 확인해 주세요." : "");
      return;
    }
    const text = (input.current?.value ?? draft).trim();
    const disconnected = directoryMismatch && !approvedDirectory;
    if (disconnected && attachments.length) {
      setError("다른 프로젝트의 파일이 첨부되어 있습니다. 첨부를 제거하거나 새 대화에서 보내 주세요.");
      return;
    }
    const prompt = !approvedDirectory && attachments.length ? `${text}\n\n첨부된 프로젝트 파일 (분석할 데이터):\n${JSON.stringify(attachments)}` : text;
    if (!prompt) {
      input.current?.focus();
      input.current?.setCustomValidity("메시지를 입력하거나 파일을 첨부해 주세요.");
      input.current?.reportValidity();
      return;
    }
    input.current?.setCustomValidity("");
    const directory = approvedDirectory ?? (disconnected ? session.data?.dir ?? null : projectDir);
    const changedProject = directory !== (sessionId ? session.data?.dir ?? null : projectDir);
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
        liveReply.activity({ stage: "session" });
        id = (await createSession.mutateAsync(directory)).id;
        if (activeRequest.current !== controller) return;
        setSessionId(id);
      }
      const { assistant, needsWorkspace, failure } = await sendChat.mutateAsync({
        sessionId: id, dir: directory, disconnected, skill: skill === autoSkillOption ? "" : skill,
        autoSkill: skill === autoSkillOption && registry.skills.length > 0,
        mcpWriteApproved: !!directory && directory === projectDir && !changedProject && mcpWriteApproved,
        onActivity: event => {
          if (activeRequest.current !== controller) return;
          if (event.turnId) setPending(current => current && { ...current, turnId: event.turnId });
          liveReply.activity(event);
        },
        messages, signal: controller.signal, onText: text => { if (activeRequest.current === controller) liveReply.update(text); },
      });
      if (activeRequest.current !== controller) return;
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
      if (activeRequest.current !== controller) return;
      setDraft(text);
      setError(controller.signal.aborted ? "생성을 중지했습니다." : cause instanceof Error ? cause.message : "요청에 실패했습니다.");
    } finally {
      if (id) {
        await refreshSession(id).catch(() => {
          if (activeRequest.current === controller) setError("대화 기록을 갱신하지 못했습니다. 세션을 다시 열어 주세요.");
        });
      }
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        liveReply.reset();
        setPending(undefined);
      }
    }
  }

  return (
    <ResizableSidebar className="shell session-layout" sidebarClassName="session-sidebar"
      label="대화 세션" storageId="chat" defaultWidth={252} contentWidth={preview ? 460 : 320} collapseAt="compact"
      sidebar={<>
        <Brand />
        <WorkspacePanel preview={preview} onFile={setPreview} busy={busy || workspaceChanging} onSelect={() => void selectWorkspace()} root={projectDir ?? ""} onChanging={setWorkspaceChanging} onRootChange={(dir) => {
          if (dir !== projectDir) { setPreview(null); setProjectDir(dir); if (!dir) openSession(null); }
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
            <Icon name="edit" /> 새 대화
          </button>
          <label className="session-filter"><Icon name="search" size={16} />
            <input type="search" placeholder="최근 대화 검색" aria-label="불러온 대화 제목과 폴더 검색"
              {...filterInput} />
          </label>
          <h2>{projectDir ? "프로젝트 대화" : "전체 대화"}</h2>
          <p className="session-scope" title={projectDir ?? undefined}>{projectDir ? projectDir.split("/").pop() : "모든 프로젝트 · 미지정 포함"}</p>
        </div>
        {sessionError && <p className="hint" role="status">{sessionError}</p>}
        <nav aria-label="저장된 대화">
          {visibleSessions?.length === 0 && <p className="session-scope">{query ? "검색 결과가 없습니다." : "아직 대화가 없습니다."}</p>}
          {visibleSessions?.map((session) => (
            <div className="session-entry" key={session.id}>
              <button className="session-open" type="button" aria-current={session.id === sessionId ? "true" : undefined}
                disabled={busy} onClick={() => openSession(session.id)}>
                <Icon name="chat" size={15} /><span className="session-title">{session.title}</span>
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
          <span className="studio-title">AI Studio</span>
          <Link href="/admin/models" className="studio-model" prefetch={false}
            title={offline ? "Ollama를 실행하면 자동으로 다시 연결합니다" : `대시보드에서 모델 설정 · ${activeModel ?? "확인 필요"}`}>
            <span>Ollama · {offline ? "연결 대기 중" : activeModel ?? "모델 확인 필요"}</span><Icon name="arrow" size={14} />
          </Link>
          <nav className="dashboard-links" aria-label="관리 화면">
            <Link href="/training" className="dashboard-link" prefetch={false}><Icon name="training" />모델 학습</Link>
            <Link href="/admin" className="dashboard-link" prefetch={false}><Icon name="dashboard" />대시보드</Link>
            <Logout />
          </nav>
        </header>
        <ResizableSidebar className="studio-content" label="파일 미리보기" storageId="file-preview"
          side="right" collapseAt="never" defaultWidth={440} maximumWidth={1200} contentWidth={260}
          sidebar={preview && projectDir && <FilePreview key={preview} root={projectDir} path={preview} onClose={() => {
            setPreview(null);
            input.current?.focus({ preventScroll: true });
          }} />}>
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
                <Ribbon />
                <h1>무엇을 함께 만들까요?</h1>
              </section>
            ) : (
              <section className="messages" aria-label="대화">
                {loading && <p role="status">대화를 불러오는 중…</p>}
                <StoredTurns turns={turns} pendingCount={pending?.turnCount} onExpand={pauseFollow} />
                {localHistory.map((message, index) => <Message key={index} {...message} />)}
                {pending && (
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
            {savedPending && <p className="hint" role="status">
              이 대화에 진행 중인 요청이 있습니다. 생성을 중지하면 새 메시지를 보낼 수 있습니다.
            </p>}
            {directoryMismatch && <p className="hint" role="status">
              기존 대화는 파일 접근 없이 이어집니다. {session.data?.dir ? `파일 작업은 ${session.data.dir} 폴더를 다시 선택해 주세요.` : "현재 프로젝트에서 작업하려면 새 대화를 시작하세요."}
            </p>}
            {needsWorkspace && (
              <div className="workspace-permission">
                <p className="hint" role="status">이 작업에 사용할 프로젝트 폴더를 선택해 주세요.</p>
                <button type="button" disabled={busy || workspaceChanging} onClick={() => void selectWorkspace(true)}>
                  {draft.trim() ? "폴더 선택 후 보내기" : "프로젝트 폴더 선택"}
                </button>
              </div>
            )}
            <form className="composer" noValidate aria-label="메시지 작성" onSubmit={(event) => { event.preventDefault(); void send(); }}>
              {attachments.length > 0 && <div className="file-attachments" aria-label="첨부된 파일">
                {attachments.map((file) => <button key={file.path} type="button" disabled={busy} aria-label={file.path + " 첨부 제거"} title={file.path} onClick={() => setAttachments((files) => files.filter((entry) => entry.path !== file.path))}><Icon name="code" size={15} /><span>{file.path.split("/").pop()}</span> ×</button>)}
              </div>}
              <textarea
                ref={input}
                rows={1}
                aria-label="메시지"
                placeholder={projectDir && !directoryMismatch ? "이 프로젝트에 대해 물어보세요" : "무엇이든 물어보세요"}
                defaultValue={draft}
                disabled={busy || loading || workspaceChanging}
                onInput={(event) => {
                  setDraft(event.currentTarget.value);
                }}
                onCompositionEnd={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              {projectDir && !directoryMismatch && <label className="mcp-write-approval">
                <input type="checkbox" checked={mcpWriteApproved} onChange={(event) => setMcpWriteApproved(event.target.checked)}
                  disabled={busy || loading || workspaceChanging} /> 이번 요청에서 MCP 파일 변경 승인
              </label>}
              <div className="composer-controls">
                <div className="skills">
                  {desktop && <button type="button" className="composer-folder" title={projectDir ?? "프로젝트 폴더 선택"}
                    aria-label={projectDir ? "프로젝트 폴더 변경" : "프로젝트 폴더 선택"}
                    disabled={busy || loading || workspaceChanging} onClick={() => void selectWorkspace()}>
                    <Icon name="folder" size={17} /><span>{projectDir?.split("/").pop() ?? "프로젝트"}</span>
                  </button>}
                  <label htmlFor="skill"><Icon name="studio" size={16} />스킬</label>
                  <Select id="skill" label="스킬" value={skill} onValueChange={setSkill} disabled={busy || loading}
                    options={[
                      { value: autoSkillOption, label: "자동 선택" },
                      { value: "", label: "스킬 사용 안 함" },
                      ...registry.skills.map(({ name }) => ({ value: name, label: name })),
                    ]} />
                </div>
                <span className="composer-key" aria-hidden="true">{busy || savedPending || stopping ? "" : "⇧ Enter 줄바꿈"}</span>
                {busy || savedPending || stopping
                  ? <button type="button" className="stop-generation" disabled={stopping} onClick={() => void stopGeneration()}>
                    <span className="stop-icon" aria-hidden="true" />{stopping ? "중지 중…" : "생성 중지"}
                  </button>
                  : <button type="submit" className="send" aria-label="메시지 보내기" title="메시지 보내기" disabled={blocked}><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4m-6 6 6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>}
              </div>
            </form>
            {!turns.length && !localHistory.length && !busy && !loading && (
                <div className="examples">
                  {examples.map(({ icon, label, prompt }) => (
                    <button key={prompt} type="button" onClick={() => {
                      setDraft(prompt);
                      input.current?.focus();
                    }}>
                      <Icon name={icon} size={16} />{label}
                    </button>
                  ))}
                </div>
            )}
            {(skills.isError || registry.unavailable) && <p className="hint" role="status">스킬 목록을 불러올 수 없습니다.</p>}
            {registry.configured === false && <p className="hint">스킬을 사용하려면 NestJS 서버에 PostgreSQL을 연결하세요.</p>}
          </div>
        </main>
        </ResizableSidebar>
      </div>
    </ResizableSidebar>
  );
}

const StoredTurns = memo(function StoredTurns({ turns, pendingCount, onExpand }: {
  turns: Turn[]; pendingCount?: number; onExpand: () => void;
}) {
  return turns.slice(0, pendingCount).map((turn) => {
    const { activities, ...metadata } = storedMessageMetadata(turn.response_body);
    return <div className="turn" key={turn.id}>
      {turn.messages.filter(message => message.role === "user").map(message => <Message key={message.role} {...message} />)}
      {activities && <ActivityLog items={activities} latest={turn === turns.at(-1)} status={turn.status} onExpand={onExpand} />}
      {turn.messages.filter(message => message.role === "assistant").map(message =>
        <Message key={message.role} {...message} {...metadata} />)}
      {turn.status === "failed" && <p className="error">{turn.failure || "응답 실패"}</p>}
      {turn.status === "cancelled" && <p className="hint">생성을 중지했습니다.</p>}
      <Exchange turn={turn} onExpand={onExpand} />
    </div>;
  });
});

function LiveReply({ store, follow }: { store: ReturnType<typeof createLiveReply>; follow: () => void }) {
  const live = useSyncExternalStore(store.subscribe, store.read, store.read);
  useLayoutEffect(follow, [live, follow]);
  return <>
    {(!live.text || live.items.some(item => item.stage === "result" || item.stage === "rag")) &&
      <ActivityLog items={live.items} current={live.stage} live={!live.text} latest />}
    {live.text && <Message role="assistant" content={live.text} />}
  </>;
}

const formatTokens = new Intl.NumberFormat("ko-KR");

function Message({ role, content, references, execution, usage, skill, activities }: ChatMessage) {
  return (
    <article className={`message ${role}`}>
      {role === "assistant" && activities && <ActivityLog items={activities} latest />}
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
