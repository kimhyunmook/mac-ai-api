import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { sessionBackend } from "../api/sessions/store";

type Table = { id: string; schema: string; name: string; dropId?: number | null };
export type TableData = {
  id: string;
  columns: { name: string; type: string; primary: boolean; editable?: boolean; required?: boolean; hasDefault?: boolean }[];
  rows: (string | null)[][];
  orderBy?: string[];
  revisions?: [string, string][] | null;
  rowKeys?: string[][];
  page: number;
  pageSize: number;
  hasMore: boolean;
  valueLimit: number;
};
type Inventory = { tables: Table[]; data: TableData | null };
export type DashboardQuery = { table?: string | string[]; page?: string | string[]; key?: string | string[] };
export type { Table };

export async function dashboardQuery(searchParams: Promise<DashboardQuery>) {
  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  const query = await searchParams;
  const table = typeof query.table === "string" && query.table.length <= 130 ? query.table : undefined;
  const candidate = typeof query.page === "string" ? Number(query.page) : 1;
  const page = Number.isSafeInteger(candidate) && candidate >= 1 && candidate <= 85_000_000 ? candidate : 1;
  const key = typeof query.key === "string" && query.key.length <= 8192 ? query.key : undefined;
  return { table, page, key };
}

export async function loadDatabase(table: string | undefined, page: number, key?: string) {
  const params = new URLSearchParams({ page: String(page) });
  if (table !== undefined) params.set("table", table);
  if (key !== undefined) params.set("record", key);
  const empty: Inventory = { tables: [], data: null };
  let response: Response;
  try {
    response = await sessionBackend("/api/admin/database?" + params);
  } catch {
    return { ...empty, error: "NestJS 서버에 연결하지 못했습니다. 실행 상태를 확인해 주세요." };
  }
  if (!response.ok) {
    await response.body?.cancel();
    const errors: Record<number, string> = {
      503: "NestJS 서버의 PostgreSQL 연결 및 API 키 설정을 확인해 주세요.",
      404: "관리 API를 불러오지 못했습니다. NestJS 서버를 최신 코드로 다시 실행해 주세요.",
      422: "행 주소의 형식이 올바르지 않습니다.",
    };
    return { ...empty, error: errors[response.status] ?? "데이터베이스에 연결하지 못했습니다." };
  }
  return await response.json() as Inventory & { error?: string };
}
