import type { Metadata } from "next";
import { StudioNav } from "../components/studio";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { TrainingDashboard } from "../components/training/training-dashboard";
import styles from "../components/training/css/training.module.css";

export const metadata: Metadata = { title: "모델 학습 | Mac AI" };

export default async function TrainingPage() {
  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  return (
    <>
      <StudioNav current="/training" />
      <div className={styles.page}>
        <TrainingDashboard />
      </div>
    </>
  );
}
