import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { TrainingDashboard } from "../components/training/training-dashboard";
import styles from "../components/training/training.module.css";

export const metadata: Metadata = { title: "모델 학습 | Mac AI" };

export default async function TrainingPage({ searchParams }: {
  searchParams: Promise<{ dataset?: string; version?: string }>;
}) {
  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  const { dataset, version } = await searchParams;
  const initialDataset = typeof dataset === "string" && /^[0-9a-f-]{36}$/.test(dataset)
    ? { id: dataset, version: typeof version === "string" && /^[1-9][0-9]{0,8}$/.test(version) ? Number(version) : undefined }
    : undefined;
  return (
    <div className={styles.page}>
      <nav className={styles.navigation} aria-label="Mac AI">
        <Link href="/admin" className={styles.brand} prefetch={false}>Mac AI</Link>
        <Link href="/admin/database" prefetch={false}>데이터베이스</Link>
        <Link href="/training" aria-current="page" prefetch={false}>모델 학습</Link>
        <Link href="/training/hugging-face" prefetch={false}>Hugging Face 데이터셋</Link>
      </nav>
      <TrainingDashboard initialDataset={initialDataset} />
    </div>
  );
}
