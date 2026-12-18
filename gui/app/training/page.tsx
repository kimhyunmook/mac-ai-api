import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { TrainingDashboard } from "./training-dashboard";
import styles from "./training.module.css";

export const metadata: Metadata = { title: "모델 학습 | Mac AI" };

export default async function TrainingPage() {
  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  return (
    <div className={styles.page}>
      <nav className={styles.navigation} aria-label="Mac AI">
        <Link href="/admin" className={styles.brand} prefetch={false}>Mac AI</Link>
        <Link href="/admin/database" prefetch={false}>데이터베이스</Link>
        <Link href="/training" aria-current="page" prefetch={false}>모델 학습</Link>
      </nav>
      <TrainingDashboard />
    </div>
  );
}
