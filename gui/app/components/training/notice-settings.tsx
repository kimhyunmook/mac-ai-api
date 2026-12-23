"use client";

import { setTrainingNotice, trainingNotices, useTrainingNotices } from "../../training/notice-preferences";
import styles from "./css/training.module.css";

export function TrainingNoticeSettings() {
  const hidden = useTrainingNotices();
  return (
    <section id="training-notices" className={styles.panel} aria-labelledby="training-notices-heading">
      <header><h2 id="training-notices-heading">학습 주의사항 표시 설정</h2></header>
      <div className={styles.noticeSettings}>
        <p className={styles.muted}>학습 화면에 표시할 항목을 선택하세요. 실제 학습 가능 여부는 서버 설정과 실행 조건에 따라 결정됩니다.</p>
        {trainingNotices.map((notice) => {
          const visible = !hidden.has(notice.id);
          return (
            <label key={notice.id} className={styles.noticeSetting}>
              <span><strong>{notice.title}</strong><small>{notice.message}</small></span>
              <span className={styles.noticeSwitch}>
                <input type="checkbox" checked={visible} aria-label={`${notice.title} 주의사항 표시`}
                  onChange={(event) => setTrainingNotice(notice.id, event.target.checked)} />
                <span aria-hidden="true">{visible ? "표시" : "숨김"}</span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
