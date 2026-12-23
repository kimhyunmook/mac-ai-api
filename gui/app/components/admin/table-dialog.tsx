"use client";

import { useRef, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Table } from "../../admin/data";
import { json, post } from "../../hooks/api";
import { Dialog } from "../dialog";
import { Select } from "../select";
import db from "./css/database.module.css";

const types = ["text", "integer", "bigint", "numeric", "boolean", "date", "timestamptz", "jsonb", "uuid"]
  .map(value => ({ label: value, value }));
const column = (key: number) => ({ key, name: "", type: "text", required: false });

function validName(name: string) {
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && new TextEncoder().encode(name).length <= 63;
}

export function TableDialog({ target, rename, onClose, onChanged }: {
  target: Table | "create"; rename?: boolean; onClose: () => void; onChanged: (id: string) => void;
}) {
  const [name, setName] = useState(rename && target !== "create" ? target.name : "");
  const [autoId, setAutoId] = useState(true);
  const [columns, setColumns] = useState([column(0)]);
  const nextKey = useRef(1);
  const names = [...(autoId ? ["id"] : []), ...columns.map(item => item.name)];
  const issue = !validName(name) || names.some(item => !validName(item)) ? "테이블명과 컬럼명을 입력하세요. 문자 또는 밑줄로 시작하고 문자, 숫자, 밑줄만 사용하세요. 최대 63바이트입니다."
    : !names.length ? "컬럼을 하나 이상 추가하세요."
    : new Set(names).size !== names.length ? "같은 이름의 컬럼을 두 번 사용할 수 없습니다." : "";
  const change = useMutation({
    mutationFn: () => {
      const body = target === "create"
        ? { name, auto_id: autoId, columns: columns.map(({ name, type, required }) => ({ name, type, required })) }
        : rename ? { name: target.name, relation_id: target.dropId, new_name: name }
        : { name: target.name, relation_id: target.dropId, confirmation: name };
      return json<{ id: string }>("/api/admin/database/tables", {
        ...post(body), method: target === "create" ? "POST" : rename ? "PATCH" : "DELETE",
      });
    },
    onSuccess: result => onChanged(result.id),
  });
  const canSubmit = !change.isPending && (target === "create" ? !issue : !!target.dropId && (rename ? validName(name) && name !== target.name : name === target.id));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSubmit) change.mutate();
  }

  return <Dialog open title={target === "create" ? "테이블 생성" : rename ? "테이블 이름 변경" : "테이블 삭제"} busy={change.isPending} onClose={onClose}>
    <form onSubmit={submit} className={db.form}>
      <fieldset disabled={change.isPending}>
        {target === "create" ? <>
          <label>테이블명 · mac_ai
            <input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={63} placeholder="예: notes" required />
          </label>
          <label className={db.check}><input type="checkbox" checked={autoId} onChange={event => setAutoId(event.target.checked)} />
            id 컬럼 자동 생성 · bigint 기본 키</label>
          {columns.map((item, index) => {
            const update = (patch: Partial<typeof item>) => setColumns(list => list.map(c => c.key === item.key ? { ...c, ...patch } : c));
            return <div className={db.column} key={item.key}>
              <label>컬럼명 {index + 1}
                <input required maxLength={63} placeholder="예: content" value={item.name} onChange={event => update({ name: event.target.value })} />
              </label>
              <label>데이터 타입<Select label={`컬럼 ${index + 1} 데이터 타입`} options={types}
                value={item.type} onValueChange={type => update({ type })} /></label>
              <label className={db.check}><input type="checkbox" checked={item.required}
                onChange={event => update({ required: event.target.checked })} />필수 값</label>
              <button type="button" className={db.remove} aria-label={`컬럼 ${index + 1} 제거`}
                onClick={() => setColumns(list => list.filter(c => c.key !== item.key))}>제거</button>
            </div>;
          })}
          <button type="button" className={db.add} disabled={columns.length >= 64}
            onClick={() => setColumns([...columns, column(nextKey.current++)])}>＋ 컬럼 추가</button>
          {issue && <small>{issue}</small>}
        </> : rename ? <>
          <p>현재 이름 · {target.id}</p>
          <label>새 테이블명 · mac_ai
            <input autoFocus maxLength={63} value={name} onChange={event => setName(event.target.value)} required />
          </label>
          {!validName(name) && <small>문자 또는 밑줄로 시작하는 63바이트 이하의 이름을 입력하세요.</small>}
        </> : <>
          <p><strong>{target.id}</strong> 테이블의 모든 행과 컬럼을 영구 삭제합니다. 이 작업은 되돌릴 수 없습니다.</p>
          <label>확인을 위해 {target.id} 입력
            <input autoFocus autoComplete="off" spellCheck={false} value={name} onChange={event => setName(event.target.value)} required />
          </label>
        </>}
      </fieldset>
      {change.error && <p role="alert" className="error">{change.error.message}</p>}
      <div className={db.actions}>
        <button className={db.cancel} disabled={change.isPending} type="button" onClick={onClose}>취소</button>
        <button className={target === "create" || rename ? db.primary : db.danger} disabled={!canSubmit} type="submit">
          {change.isPending ? "처리 중…" : target === "create" ? "테이블 생성" : rename ? "이름 변경" : "영구 삭제"}
        </button>
      </div>
    </form>
  </Dialog>;
}
