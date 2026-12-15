import { forwardSessions } from "../sessions/store";

export function GET() {
  return forwardSessions("/api/skills");
}
