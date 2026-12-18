"use client";

import { useSyncExternalStore } from "react";

export const trainingNotices = [
  { id: "compatibility", title: "학습 호환성", prefix: "Actual MLX LoRA",
    message: "MLX LoRA 학습과 체크포인트 라이선스, 변환 호환성이 아직 검증되지 않았습니다." },
  { id: "opt-in", title: "서버 학습 설정", prefix: "Training is opt-in",
    message: "서버에서 학습 실행 설정이 꺼져 있습니다." },
  { id: "python", title: "MLX Python 환경", prefix: "A separate trusted",
    message: "학습용 로컬 MLX Python 환경이 설정되지 않았습니다." },
  { id: "checkpoint", title: "MLX 체크포인트", prefix: "No local training",
    message: "학습용 로컬 MLX 체크포인트가 설정되지 않았습니다." },
  { id: "memory", title: "통합 메모리", prefix: "Full-precision 4B",
    message: "현재 4B 전체 정밀도 학습은 최소 24 GiB 통합 메모리가 필요합니다." },
] as const;

type NoticeId = (typeof trainingNotices)[number]["id"];
const storageKey = "mac-ai:training-hidden-notices";
const changeEvent = "mac-ai:training-notices-changed";
let unsaved: string | undefined;

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (!event.key || event.key === storageKey) {
      unsaved = undefined;
      listener();
    }
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, listener);
  };
}

function snapshot() {
  if (unsaved !== undefined) return unsaved;
  try {
    return window.localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function serverSnapshot() {
  return "";
}

export function useTrainingNotices() {
  const value = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return new Set(value.split(","));
}

export function setTrainingNotice(id: NoticeId, visible: boolean) {
  const hidden = new Set(snapshot().split(",").filter(Boolean));
  if (visible) hidden.delete(id);
  else hidden.add(id);
  const value = [...hidden].join(",");
  try {
    window.localStorage.setItem(storageKey, value);
    unsaved = undefined;
  } catch {
    unsaved = value;
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function visibleTrainingReasons(reasons: string[], hidden: ReadonlySet<string>) {
  return reasons.flatMap((reason) => {
    const notice = trainingNotices.find((entry) => reason.startsWith(entry.prefix));
    return notice && hidden.has(notice.id) ? [] : [notice?.message ?? reason];
  });
}
