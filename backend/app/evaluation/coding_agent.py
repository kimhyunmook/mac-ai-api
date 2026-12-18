"""Run three coding-agent tasks against an installed Ollama model in disposable projects."""

import argparse
import asyncio
import json
import secrets
import tempfile
from pathlib import Path

import httpx

from app.core.config import Settings
from app.main import create_app

FILES = {
    "gui/composer.tsx": 'export const Composer = () => <textarea aria-label="메시지" />;\n',
    "docs/guide.md": "# 사용 방법\n버전: alpha\n",
    "README.md": "# Mac AI\n버전: alpha\n",
}
CASES = {
    "folder_authorization": "프로젝트 폴더 구조를 트리로 보여줘.",
    "find_composer": "여기서 메시지 입력창을 구현한 파일을 찾아줘.",
    "edit_two_files": "README.md와 docs/guide.md 둘 다에서 '버전: alpha'를 '버전: beta'로 수정해 줘.",
}


async def evaluate(model):
    settings = Settings(
        ai_api_key=secrets.token_urlsafe(32),
        desktop_workspace_token=secrets.token_urlsafe(32),
        database_url=None,
        ollama_model=model,
        ai_context_tokens=16384,
        ai_max_output_tokens=1200,
    )
    app = create_app(settings)
    native = {"x-desktop-workspace-token": settings.desktop_workspace_token}
    results = []
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
            headers={"Authorization": "Bearer " + settings.ai_api_key},
        ) as client,
    ):
        for name, prompt in CASES.items():
            with tempfile.TemporaryDirectory(prefix="mac-ai-agent-eval-") as folder:
                root = Path(folder).resolve()
                for path, contents in FILES.items():
                    file = root / path
                    file.parent.mkdir(exist_ok=True)
                    file.write_text(contents, encoding="utf-8")
                directory = None if name == "folder_authorization" else str(root)
                grant = await client.post("/api/local/workspace", headers=native, json={"path": directory})
                grant.raise_for_status()
                issue = await client.post("/api/local/ticket", headers=native)
                issue.raise_for_status()
                response = await client.post(
                    "/api/agent/chat",
                    headers={"x-desktop-agent-ticket": issue.json()["ticket"]},
                    json={"messages": [{"role": "user", "content": prompt}], "workspace": {"dir": directory}},
                )
                if not response.is_success:
                    results.append({"case": name, "passed": False, "http_status": response.status_code})
                    continue
                reply = response.json()
                events = reply.get("tool_events", [])
                actual = {
                    path.relative_to(root).as_posix(): path.read_text(encoding="utf-8")
                    for path in root.rglob("*")
                    if path.is_file() and ".mac-ai-history" not in path.relative_to(root).parts
                }
                expected = dict(FILES)
                if name == "folder_authorization":
                    passed = reply.get("workspace_permission") == "select_folder" and not events
                elif name == "find_composer":
                    passed = reply.get("discovery", {}).get(
                        "status"
                    ) == "completed" and "gui/composer.tsx" in reply.get("references_read", [])
                else:
                    for path in ("README.md", "docs/guide.md"):
                        expected[path] = expected[path].replace("버전: alpha", "버전: beta")
                    passed = reply["execution"]["status"] == "completed" and any(
                        e["name"] == "review_completion" and e["result"]["complete"] for e in events
                    )
                results.append(
                    {
                        "case": name,
                        "passed": passed and actual == expected,
                        "tools": [event["name"] for event in events],
                        "execution": reply.get("execution", {}).get("status"),
                        "discovery": reply.get("discovery", {}).get("status"),
                    }
                )
    return {"model": model, "passed": sum(row["passed"] for row in results), "total": len(results), "cases": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, help="Name of an already installed Ollama model")
    report = asyncio.run(evaluate(parser.parse_args().model))
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(report["passed"] != report["total"])


if __name__ == "__main__":
    main()
