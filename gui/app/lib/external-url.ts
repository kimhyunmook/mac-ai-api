import { invoke } from "@tauri-apps/api/core";

export async function openExternalUrl(value: string) {
  const url = new URL(value);
  if (!(["http:", "https:"].includes(url.protocol)) || !url.hostname || url.username || url.password) {
    throw new Error("Only public HTTP and HTTPS links can be opened.");
  }
  await invoke("open_external_url", { url: url.href });
}
