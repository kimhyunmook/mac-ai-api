export const databaseUrl = "/admin/database";

export function tableUrl(table: string, page = 1) {
  const query = new URLSearchParams({ table });
  if (page !== 1) query.set("page", String(page));
  return databaseUrl + "?" + query;
}

export function recordUrl(table: string, page: number, key: string[]) {
  const query = new URLSearchParams({ table, page: String(page), key: JSON.stringify(key) });
  return "/admin/record?" + query;
}
