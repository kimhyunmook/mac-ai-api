"use client";

import { useSearchParams } from "next/navigation";
import { changeQuery, useQueryDialog } from "../../hooks/use-query-state";
import { Select } from "../select";
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Dialog } from "../dialog";
import { datasetPayload, trainingPost, type Dataset } from "../../training/data";
import styles from "./css/training.module.css";

type Mode = "new" | "version";
type Upload = { file: File; name: string; datasetId?: string };
type Registration = { id: string; version: number; duplicate_version?: boolean };

export function DatasetImport({ datasets, selectedId, onSaved }: {
  datasets: Dataset[];
  selectedId: string;
  onSaved: (id: string, version: number) => void;
}) {
  const params = useSearchParams();
  const modal = useQueryDialog();
  const upload = params.get("upload");
  const mode = params.get("step") === "dataset" && (upload === "new" || upload === "version") ? upload : null;
  const [targetId, setTargetId] = useState("");
  const [result, setResult] = useState<string>();
  const save = useMutation({
    mutationFn: async ({ file, name, datasetId }: Upload) => {
      const payload = await datasetPayload(file);
      if (datasetId) return trainingPost<Registration>(`datasets/${datasetId}/versions`, payload);
      return trainingPost<Registration>("datasets", { ...payload, name });
    },
    onSuccess: (saved) => {
      changeQuery({ upload: null }, true);
      setResult(saved.duplicate_version ? `같은 데이터가 버전 ${saved.version}에 이미 있습니다.` : `버전 ${saved.version}을 등록했습니다.`);
      onSaved(saved.id, saved.version);
    },
  });

  function open(next: Mode) {
    save.reset();
    setResult(undefined);
    setTargetId(selectedId);
    modal.open({ upload: next, step: "dataset" });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || save.isPending) return;
    const form = new FormData(event.currentTarget);
    const file = form.get("datasetFile");
    const name = String(form.get("datasetName") ?? "").trim();
    const datasetId = mode === "version" ? String(form.get("datasetId") ?? "") : undefined;
    if (!(file instanceof File) || !file.size || (mode === "new" && !name) || (mode === "version" && !datasetId)) return;
    save.mutate({ file, name, datasetId });
  }

  return (
    <div className={styles.import}>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={() => open("new")}>데이터셋 등록</button>
        <button type="button" className={styles.button} onClick={() => open("version")}>학습 데이터 등록</button>
      </div>
      {result && <p role="status" className={styles.feedback}>{result}</p>}
      <Dialog open={mode !== null} title={mode === "version" ? "학습 데이터 등록" : "데이터셋 등록"}
        busy={save.isPending} onClose={() => modal.close({ upload: null })}>
        {mode && <form key={mode} onSubmit={submit} className={styles.stack}>
          <fieldset className={styles.formFields} disabled={save.isPending}>
            {mode === "new"
              ? <label>데이터셋 이름<input name="datasetName" required maxLength={200} placeholder="예: 한국어 질의응답"
                onChange={(event) => event.target.setCustomValidity(event.target.value && !event.target.value.trim() ? "데이터셋 이름을 입력해 주세요." : "")} /></label>
              : <label>대상 데이터셋<Select label="대상 데이터셋" name="datasetId" value={targetId}
                onValueChange={setTargetId} required options={[
                  { value: "", label: datasets.length ? "데이터셋 선택" : "먼저 데이터셋을 등록해 주세요" },
                  ...datasets.map(item => ({ value: item.id, label: item.name })),
                ]} /></label>}
            <label>대화 데이터 파일<input name="datasetFile" type="file" accept=".jsonl,.json,application/json" required /></label>
            <p className={styles.muted}>{mode === "version" ? "선택한 데이터셋의 새 버전으로 등록합니다. " : ""}
              messages JSONL 또는 대화 배열·분리 데이터를 담은 JSON을 선택하세요.</p>
          </fieldset>
          {save.error && <p role="alert" className={styles.error}>{save.error.message}</p>}
          <div className={styles.dialogActions}>
            <button type="button" className={styles.button} onClick={() => modal.close({ upload: null })} disabled={save.isPending}>취소</button>
            <button className={styles.primary} type="submit" disabled={save.isPending || (mode === "version" && !datasets.some(item => item.id === targetId))}>
              {save.isPending ? "등록 중…" : "등록"}
            </button>
          </div>
        </form>}
      </Dialog>
    </div>
  );
}
