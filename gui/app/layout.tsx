import { SessionWatch } from "./components/session-watch";
import { HistoryShortcuts } from "./components/history-shortcuts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./css/globals.css";
import { QueryProvider } from "./components/query-provider";

export const metadata: Metadata = {
  title: "Ollama 채팅 | Mac AI",
  description: "맥북에서 실행 중인 Ollama 모델 테스트",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body><QueryProvider><SessionWatch /><HistoryShortcuts />{children}</QueryProvider></body>
    </html>
  );
}
