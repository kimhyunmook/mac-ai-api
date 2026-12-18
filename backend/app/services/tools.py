from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

PathArg = Annotated[str, StringConstraints(max_length=4096)]
Revision = Annotated[str, StringConstraints(max_length=128)]
Text = Annotated[str, StringConstraints(max_length=262144)]


class Arguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class PathArgs(Arguments):
    path: PathArg


class PageArgs(Arguments):
    offset: int = Field(0, ge=0, le=10000)


class ListArgs(PageArgs):
    path: PathArg
    limit: int = Field(100, ge=1, le=100)


class SearchArgs(PageArgs):
    query: str = Field(min_length=1, max_length=256)
    mode: Literal["name", "content", "regex"] = "name"
    path: PathArg = ""
    case_sensitive: bool = False
    limit: int = Field(30, ge=1, le=30)


class ReadArgs(PathArgs):
    start_line: int = Field(1, ge=1)
    max_lines: int = Field(80, ge=1, le=120)


class CreateArgs(PathArgs):
    content: Text


class ChangeArgs(PathArgs):
    expected_revision: Revision


class EditArgs(ChangeArgs):
    old_text: Annotated[Text, Field(min_length=1)]
    new_text: Text


class AppendArgs(ChangeArgs):
    content: Text


class MoveArgs(ChangeArgs):
    destination: PathArg


class RestoreArgs(Arguments):
    change_id: str = Field(max_length=128)
    expected_current_revision: Revision


class ReferenceArgs(Arguments):
    path: str = Field(min_length=1, max_length=128)


class FinishArgs(Arguments):
    outcome: Literal["found", "not_found", "needs_clarification"]
    files: list[PathArg] = Field(max_length=30)
    answer: str = Field(min_length=1, max_length=20000)


@dataclass(frozen=True)
class Tool:
    arguments: type[Arguments]
    description: str
    read_only: bool = True

    def schema(self, name):
        schema = self.arguments.model_json_schema()
        schema.pop("title", None)
        for field in schema["properties"].values():
            field.pop("title", None)
        return {
            "type": "function",
            "function": {"name": name, "description": self.description, "parameters": schema},
        }


WORKSPACE_TOOLS = {
    "get_system_info": Tool(Arguments, "Inspect this PC and workspace access"),
    "list_directory": Tool(
        ListArgs, "List a directory. Use an empty path for the root and next_offset for more entries."
    ),
    "read_file": Tool(
        ReadArgs, "Read raw file lines and revision. Use next_start_line to continue. Copy old_text verbatim."
    ),
    "search_files": Tool(
        SearchArgs, "Find project files by name, literal content or bounded regex. Use next_offset for more matches."
    ),
    "create_directory": Tool(PathArgs, "Create a directory whose parent exists", False),
    "create_file": Tool(CreateArgs, "Create a UTF-8 file without overwriting", False),
    "edit_file": Tool(EditArgs, "Read first. Replace exactly one raw block with the latest revision", False),
    "append_file": Tool(AppendArgs, "Read first. Append exact content at EOF using the latest revision", False),
    "move_file": Tool(MoveArgs, "Read first. Move without overwriting with the latest revision", False),
    "delete_file": Tool(ChangeArgs, "Read first. Move a file to recoverable backup with the latest revision", False),
    "restore_file": Tool(
        RestoreArgs, "Restore a backup. Use empty expected_current_revision only for absent targets.", False
    ),
}
READ_ONLY = {name for name, tool in WORKSPACE_TOOLS.items() if tool.read_only}
MUTATIONS = set(WORKSPACE_TOOLS) - READ_ONLY
FINISH = Tool(
    FinishArgs,
    "Finish with actual evidence. Cite read paths from search or listings. Call alone. For not_found use two distinct searches.",
)
