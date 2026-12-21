import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HuggingFaceDatasets } from "../../components/training/hugging-face-datasets";
import styles from "../../components/training/hugging-face.module.css";

export const metadata: Metadata = { title: "Hugging Face 데이터셋 | Mac AI" };

export default async function HuggingFacePage() {
  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  return (
    <main className={styles.page}>
      <nav className={styles.navigation} aria-label="데이터셋 탐색">
        <Link href="/training" prefetch={false}>← 모델 학습</Link>
      </nav>
      <h1>Hugging Face 데이터셋</h1>
      <HuggingFaceDatasets />
    </main>
  );
}
