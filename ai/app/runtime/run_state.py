from dataclasses import dataclass, field
from uuid import uuid4

from app.services.agent_task import Task
from app.services.tools import MUTATIONS


def execution(task_id, events, interrupted=False):
    actions = {}
    for e in events:
        if e["name"] not in MUTATIONS or e["result"].get("reused") or e.get("source") == "timeout":
            continue
        result = e["result"]
        path = result.get("path") or e["arguments"].get("path", "")
        if not isinstance(path, str):
            path = ""
        verified = result.get("verified") is True
        actions[path] = {
            "operation_id": e.get("operation_id"),
            "tool": e["name"],
            "path": path,
            "status": "completed" if verified else "failed",
            "verified": verified,
            "code": result.get("code"),
            "backup_id": result.get("backup_id"),
            **{key: result[key] for key in ("provider", "diff", "destination") if key in result},
        }
    completed = sum(a["verified"] for a in actions.values())
    failed = len(actions) - completed
    status = (
        "partial"
        if completed and (failed or interrupted)
        else "failed"
        if failed or interrupted
        else "completed"
        if completed
        else "no_change"
    )
    return {
        "task_id": task_id,
        "status": status,
        "attempted": len(actions),
        "completed": completed,
        "failed": failed,
        "actions": list(actions.values()),
    }


@dataclass
class RunState:
    model: str
    workspace: dict
    skill: str | None
    id: str = field(default_factory=lambda: str(uuid4()))
    events: list[dict] = field(default_factory=list)
    references: list[str] = field(default_factory=list)
    task: Task | None = None

    def result(self, content, discovery=None, interrupted=False, *, stop_reason=None):
        output = {
            "done": True,
            "model": self.model,
            "workspace": self.workspace,
            "message": {"role": "assistant", "content": content},
            "tool_events": self.events,
            "references_read": list(dict.fromkeys(self.references)),
            "execution": execution(self.id, self.events, interrupted),
            "skill": self.skill,
        }
        if self.task:
            output["task"] = self.task.model_dump()
        if discovery is not None:
            output["discovery"] = discovery
        elif interrupted and self.task and self.task.explores:
            output["discovery"] = self.task.failed(self.events, content)
        if stop_reason:
            output["stop_reason"] = stop_reason
        if interrupted:
            output["partial"] = output["execution"]["completed"] > 0
        return output

    def request_workspace(self):
        return self.result("이 작업을 계속하려면 프로젝트 폴더를 선택해 주세요.", interrupted=True) | {
            "workspace_permission": "select_folder"
        }
