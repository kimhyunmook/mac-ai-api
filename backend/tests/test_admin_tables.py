import re
from pathlib import Path

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.repositories.admin import PROTECTED, CreateTable, DropTable, change_table


def test_protected_migrations():
    for path in (Path(__file__).resolve().parents[2] / "migrations").glob("*.sql"):
        names = re.findall(r"CREATE TABLE (?:IF NOT EXISTS )?mac_ai\.(\w+)", path.read_text(), re.I)
        assert set(names) <= PROTECTED


@pytest.mark.parametrize("name", ["a.b", 'abc"', "x; DROP TABLE y", "1bad", "가" * 22, ""])
def test_validate_identifier(name):
    with pytest.raises(ValidationError):
        CreateTable(name=name, columns=[])


def test_column_contract():
    CreateTable(name="메모_2026", columns=[{"name": "내용", "type": "text"}])
    for cols in ([], [{"name": "x", "type": "text);"}], [{"name": "x", "type": "text"}] * 2):
        with pytest.raises(ValidationError):
            CreateTable(name="notes", columns=cols, auto_id=False)
    with pytest.raises(ValidationError):
        CreateTable(name="notes", columns=[{"name": "id", "type": "text"}])


async def test_protection_before_connection():
    with pytest.raises(HTTPException) as err:
        await change_table(None, DropTable(name="chat_sessions", relation_id=1, confirmation="mac_ai.chat_sessions"))
    assert err.value.status_code == 403


def test_descending_order():
    from app.repositories.admin import descending_order

    keys = [{"name": "id", "data_type": "bigint"}]
    order, names = descending_order([*keys, {"name": "created_at", "data_type": "timestamp with time zone"}], keys)
    assert names == ["created_at", "id"] and order.count("DESC NULLS LAST") == 2
    assert descending_order([], [])[1] == ["xmin", "tableoid", "ctid"]


async def test_protected_rows_and_rename():
    from app.repositories.admin import InsertRecord, RenameTable

    with pytest.raises(HTTPException) as err:
        await change_table(None, InsertRecord(name="model_settings", relation_id=1, values={}))
    assert err.value.status_code == 403
    with pytest.raises(ValidationError):
        RenameTable(name="notes", relation_id=1, new_name="chat_sessions")
