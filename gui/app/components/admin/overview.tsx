"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useModelInventory } from "../../hooks/use-models";
import { activeJob, statusLabels, trainingGet, type Job, type Dataset } from "../../training/data";
import { Icon, Ribbon } from "../studio";
import styles from "./css/dashboard.module.css";

const dates = new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function Overview() {
  const model = useModelInventory();
  const embedding = model.data?.embedding;
  const datasets = useQuery({ queryKey: ["training", "datasets"], queryFn: ({ signal }) =>
    trainingGet<{ datasets: Dataset[] }>("datasets", signal) });
  const jobs = useQuery({ queryKey: ["training", "jobs"], queryFn: ({ signal }) =>
    trainingGet<{ jobs: Job[] }>("jobs", signal),
    refetchInterval: (query) => query.state.data?.jobs.some((job) => activeJob(job.status)) ? 3000 : false });
  const queries = [model, datasets, jobs];
  const loading = queries.some((q) => q.isFetching);
  return <>
    <header className={styles.overviewHeader}>
      <div><p className={styles.eyebrow}>MAC AI / WORKSPACE</p><h1>대시보드</h1></div>
      <button className={styles.button} disabled={loading} onClick={() => queries.forEach(q => void q.refetch())}>
        {loading ? "업데이트 중…" : "새로고침"}
      </button>
    </header>
    <section className={styles.modelCard}>
      <Ribbon />
      <div><h2>채팅 모델 · Ollama</h2>
        <strong>{model.data?.active ?? (model.isPending ? "불러오는 중…" : "모델 확인 불가")}</strong>
        <Link href="/admin/models" prefetch={false}>채팅 모델 설정 <Icon name="arrow" /></Link>
        <Link href="/" prefetch={false}>AI Studio 열기 <Icon name="arrow" /></Link>
      </div>
    </section>
    <Link href="/admin/models?kind=embedding" prefetch={false} className={styles.embeddingCard}>
      <div><h2>채팅 RAG · 임베딩 모델</h2>
        <strong>{embedding?.active ?? (model.isPending ? "확인 중…" : "설정 확인 필요")}</strong>
        {embedding?.dimensions && <span> · {embedding.dimensions.toLocaleString("ko-KR")}차원</span>}
      </div>
      <div><b>{!embedding?.active ? "연결 확인" : !embedding.enabled ? "꺼짐" : embedding.error || !model.data?.installed.includes(embedding.active) ? "연결 대기" :
        embedding.indexed !== embedding.total ? "색인 중" : "사용 중"}</b>
        {embedding?.total != null && <span> · 메시지 {embedding.indexed} / {embedding.total}</span>}
      </div>
      <span>임베딩 설정 <Icon name="arrow" /></span>
    </Link>
    <dl className={styles.metrics}>
      <div><dt>설치한 모델</dt><dd>{model.data?.installed.length ?? "—"}</dd></div>
      <div><dt>학습 데이터셋</dt><dd>{datasets.data?.datasets.length ?? "—"}</dd></div>
      <div><dt>진행 중인 학습</dt><dd>{jobs.data?.jobs.filter(job => activeJob(job.status)).length ?? "—"}</dd></div>
    </dl>
    {queries.some(q => q.isError) && <p className="error" role="alert">일부 정보를 갱신하지 못했습니다. 서버 연결을 확인해 주세요.</p>}
    <nav className={styles.menu} aria-label="관리 메뉴">
      <Link href="/admin/knowledge" prefetch={false}>
        <span><Icon name="studio" size={22} /></span>
        <div><h2>지식 임베딩 · RAG</h2><p>파일 업로드와 직접 작성 · 지식 관리</p></div>
        <Icon name="arrow" />
      </Link>
      <Link href="/training" prefetch={false}>
        <span><Icon name="training" size={22} /></span>
        <div><h2>모델 학습</h2><p>데이터셋 등록과 학습 설정</p></div>
        <Icon name="arrow" />
      </Link>
      <Link href="/admin/database" prefetch={false}>
        <span><Icon name="database" size={22} /></span>
        <div><h2>데이터베이스</h2><p>테이블 검색·관리와 레코드 조회</p></div>
        <Icon name="arrow" />
      </Link>
    </nav>
    <section className={styles.panel}>
      <header className={styles.recentHeading}><h2>최근 학습 작업</h2>
        <Link href="/admin/knowledge" prefetch={false}>
        <span><Icon name="studio" size={22} /></span>
        <div><h2>지식 임베딩 · RAG</h2><p>파일 업로드와 직접 작성 · 지식 관리</p></div>
        <Icon name="arrow" />
      </Link>
      <Link href="/training" prefetch={false}>전체 보기 <Icon name="arrow" size={15} /></Link>
      </header>
      {jobs.data?.jobs.slice(0, 5).map(job => <div className={styles.job} key={job.id}>
        <strong>{datasets.data?.datasets.find(d => d.id === job.dataset_id)?.name ?? job.model_id} · v{job.dataset_version}</strong>
        <time dateTime={job.created_at}>{dates.format(new Date(job.created_at))}</time>
        <span data-status={job.status}>{statusLabels[job.status]}</span>
      </div>)}
      {!jobs.data?.jobs.length && <div className={styles.noJobs}>
        <p>{jobs.isPending ? "학습 기록을 불러오는 중…" : jobs.isError ? "학습 기록을 불러올 수 없습니다." : "아직 학습 작업이 없습니다."}</p>
        <Link href="/training?mode=dataset&source=hub" prefetch={false}>Hugging Face 데이터셋 찾기 <Icon name="arrow" size={15} /></Link>
      </div>}
    </section>
  </>;
}
