"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { TableData } from "../../admin/data";
import { json, post } from "../../hooks/api";
import { Dialog } from "../dialog";
import db from "./css/database.module.css";

export type RowAction = { type: "insert" } | { type: "update" | "delete"; index: number };

export function RecordDialog({ data, relationId, action, onClose, onSaved }: {
  data: TableData; relationId: number; action: RowAction; onClose: () => void; onSaved: () => void;
}) {
  const row = action.type === "insert" ? undefined : data.rows[action.index];
  const revision = action.type === "insert" ? undefined : data.revisions?.[action.index];
  const [values, setValues] = useState<Record<string, string | null>>({});
  const title = { insert: "행 추가", update: "행 수정", delete: "행 삭제" }[action.type];
  const mutation = useMutation({
    mutationFn: () => json("/api/admin/database/records", {
      ...post({ name: data.id.slice("mac_ai.".length), relation_id: relationId, revision,
        values: action.type === "delete" ? undefined : values }),
      method: { insert: "POST", update: "PATCH", delete: "DELETE" }[action.type],
    }),
    onSuccess: onSaved,
  });
  function change(name: string, value: string | null | undefined) {
    setValues(previous => {
      const next = { ...previous };
      if (value === undefined) delete next[name];
      else next[name] = value;
      return next;
    });
  }
  const missing = action.type === "insert" && data.columns.some(c =>
    c.editable && c.required && !c.hasDefault && !Object.hasOwn(values, c.name));
  return <Dialog open title={title} onClose={onClose} busy={mutation.isPending}>
    <form className={db.form} onSubmit={event => {
      event.preventDefault();
      if (!missing && !mutation.isPending) mutation.mutate();
    }}>
      <strong>{data.id}</strong>
      {action.type === "delete" && <p>아래 행을 영구 삭제합니다. 이 작업은 되돌릴 수 없습니다.</p>}
      {action.type === "insert" && <small>입력하지 않은 컬럼은 DB 기본값 또는 NULL을 사용합니다.</small>}
      <fieldset disabled={mutation.isPending}>
        {data.columns.map((col, index) => {
          const original = row?.[index];
          const edited = Object.hasOwn(values, col.name);
          const value = edited ? values[col.name] : original;
          const truncated = typeof original === "string" && Array.from(original).length > data.valueLimit;
          const readOnly = action.type === "delete" || !col.editable || truncated;
          return <div className={db.cell} key={col.name}>
            <label>{col.name} · {col.type}{col.primary && " · PK"}{col.required && " · 필수"}
              {readOnly ? <code>{truncated ? original?.slice(0, 120) + "… (일부 표시)" : original === null ? "NULL" : original ?? "자동 또는 읽기 전용"}</code>
                : <textarea rows={col.type === "text" || col.type === "jsonb" ? 3 : 1}
                    value={value ?? ""} disabled={value === null}
                    placeholder={value === null ? "NULL" : col.hasDefault ? "기본값" : col.type}
                    onChange={event => change(col.name, event.target.value)} />}
            </label>
            {!readOnly && <div className={db.actions}>
              {!col.required && <label className={db.check}><input type="checkbox" checked={value === null}
                onChange={e => change(col.name, e.target.checked ? null : original ?? "")} />NULL</label>}
              {edited && <button className={db.cancel} type="button" onClick={() => change(col.name, undefined)}>되돌리기</button>}
            </div>}
          </div>;
        })}
      </fieldset>
      {mutation.error && <p className="error" role="alert">{mutation.error.message}</p>}
      <div className={db.actions}>
        <button type="button" className={db.cancel} disabled={mutation.isPending} onClick={onClose}>취소</button>
        <button type="submit" className={action.type === "delete" ? db.danger : db.primary}
          disabled={mutation.isPending || missing || (action.type === "update" && !Object.keys(values).length)}>
          {mutation.isPending ? "처리 중…" : title}
        </button>
      </div>
    </form>
  </Dialog>;
}
