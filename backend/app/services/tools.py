STRING = {"type": "string"}
READ_ONLY = {"get_system_info", "list_directory", "read_file", "search_files"}
MUTATIONS = {"create_directory", "create_file", "edit_file", "append_file", "move_file", "delete_file", "restore_file"}


def definitions():
    specs = [
        ("get_system_info", "Inspect this PC and workspace access", {}, []),
        ("list_directory", "List files and folders; root is empty string or .", {"path": STRING}, ["path"]),
        (
            "read_file",
            "Read exact raw text without line numbers, range metadata and whole-file revision. Copy old_text verbatim. Paginate with next_start_line.",
            {
                "path": STRING,
                "start_line": {"type": "integer", "minimum": 1},
                "max_lines": {"type": "integer", "minimum": 1, "maximum": 120},
            },
            ["path"],
        ),
        (
            "search_files",
            "Find implementation by approximate filename, literal content, or bounded regex. Derive alternate words/symbols from the goal. Optional path is a subfolder; content/regex defaults to case-insensitive. Read candidates to verify.",
            {
                "query": STRING,
                "mode": {"type": "string", "enum": ["name", "content", "regex"]},
                "path": STRING,
                "case_sensitive": {"type": "boolean"},
            },
            ["query"],
        ),
        ("create_directory", "Create a directory; parent must exist", {"path": STRING}, ["path"]),
        (
            "create_file",
            "Create a UTF-8 file without overwriting",
            {"path": STRING, "content": STRING},
            ["path", "content"],
        ),
        (
            "edit_file",
            "Read first. Replace exactly one raw block with latest revision",
            {"path": STRING, "expected_revision": STRING, "old_text": STRING, "new_text": STRING},
            ["path", "expected_revision", "old_text", "new_text"],
        ),
        (
            "append_file",
            "Read first. Append exact content at EOF using revision. Markdown comments use <!-- comment -->, never # headings",
            {"path": STRING, "expected_revision": STRING, "content": STRING},
            ["path", "expected_revision", "content"],
        ),
        (
            "move_file",
            "Read first. Move/rename without overwrite",
            {"path": STRING, "destination": STRING, "expected_revision": STRING},
            ["path", "destination", "expected_revision"],
        ),
        (
            "delete_file",
            "Read first. Recoverable deletion with backup",
            {"path": STRING, "expected_revision": STRING},
            ["path", "expected_revision"],
        ),
        (
            "restore_file",
            "Restore backup. Empty expected_current_revision only when the target must be absent; otherwise read the current file",
            {"change_id": STRING, "expected_current_revision": STRING},
            ["change_id", "expected_current_revision"],
        ),
    ]
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": {
                    "type": "object",
                    "properties": properties,
                    "required": required,
                    "additionalProperties": False,
                },
            },
        }
        for name, description, properties, required in specs
    ]
