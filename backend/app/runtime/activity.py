"""Request-scoped public activity. Never forward model reasoning or raw tool payloads."""

from contextvars import ContextVar

public_answer = ContextVar("public_answer", default=False)
sink = ContextVar("activity_sink", default=None)


def report(stage, **fields):
    send = sink.get()
    if send:
        send({"stage": stage, **fields})


def tool_activity(name, args, result=None):
    if not sink.get():
        return
    args = args if isinstance(args, dict) else {}
    data = result if isinstance(result, dict) else {}
    path = data.get("path") or args.get("path") or args.get("source")
    fields = {"name": str(name)[:100]}
    if isinstance(path, str):
        fields["path"] = path[:300]
    if name == "search_files" and isinstance(args.get("query"), str):
        fields["query"] = args["query"][:120]
    if result is None:
        report("tool", **fields)
        return
    failed = bool(data.get("error")) or any(data.get(k) is False for k in ("verified", "accepted", "complete"))
    fields["failed"] = failed
    for key in ("code", "destination", "outcome"):
        if isinstance(data.get(key), str):
            fields[key] = data[key][:180]
    for key in ("start_line", "end_line", "total_lines"):
        if type(data.get(key)) is int:
            fields[key] = data[key]
    for key in ("verified", "reused"):
        if data.get(key) is True:
            fields[key] = True
    items = data.get("entries", data.get("matches"))
    if isinstance(items, list):
        fields["count"] = len(items)
        fields["paths"] = [
            item["path"][:160] for item in items[:6] if isinstance(item, dict) and isinstance(item.get("path"), str)
        ]
    report("result", **fields)
