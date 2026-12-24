import Link from "next/link";
import { Logout } from "./logout";

const paths = {
  studio: "M4 12v1m4-6v10m4-14v18m4-15v12m4-8v4",
  dashboard: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  training: "m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5",
  database: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  terminal: "m4 6 6 6-6 6m9 0h7",
  check: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm3 8 3 3 5-6",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  edit: "M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M10 14l1-4 8-8 3 3-8 8z",
  chat: "M4 4h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6 4V5z",
  send: "M12 20V4m-7 7 7-7 7 7",
  folder: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
};

export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === "studio" ? 2.6 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

export function Brand() {
  return <Link className="studio-brand" href="/admin" prefetch={false}>
    <span><Icon name="studio" size={23} /></span>Mac AI
  </Link>;
}

export function Ribbon() {
  return <svg className="studio-ribbon" aria-hidden="true" viewBox="0 0 480 150" fill="none">
    {Array.from({ length: 32 }, (_, i) => (
      <path key={i} stroke={`hsl(${198 + i * 2.2} 88% 63%)`} strokeOpacity=".67" strokeWidth="1.4"
        d={`M0 83 C100 ${130-i*3} 132 ${-74+i*6} 235 79 S365 ${140-i*7} 480 68`} />
    ))}
  </svg>;
}

const sections = [
  ["/admin", "대시보드"], ["/training", "모델 학습"],
  ["/admin/database", "데이터베이스"], ["/admin/mcp", "MCP 도구"],
] as const;

export function StudioNav({ current }: { current: typeof sections[number][0] }) {
  return <nav className="studio-nav" aria-label="Mac AI">
    <Brand />
    <div>{sections.map(([href, label]) => <Link key={href} href={href} prefetch={false}
      aria-current={href === current ? "page" : undefined}>{label}</Link>)}</div>
    <Link href="/" className="studio-return" prefetch={false}><Icon name="studio" />AI Studio</Link>
    <Logout />
  </nav>;
}
