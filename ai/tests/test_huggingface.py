import json
import threading

import httpx
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fastapi import HTTPException

from app.core.config import Settings
from app.datasets.hub import Hub, safe_file
from app.datasets.preprocess import Mapping, convert
from app.datasets.service import write_version_files
from app.main import create_app

KEY = "fixture-key-" + "a" * 32
REVISION = "a" * 40


def test_four_formats_dedup_filter_and_tool_normalization(tmp_path):
    def example(name, group="keep"):
        return {"instruction": "Question " + name, "output": "Answer " + name, "group": group}

    json_file = tmp_path / "data.json"
    json_file.write_text(json.dumps([example("json"), example("ignored", "other")]))
    jsonl = tmp_path / "data.jsonl"
    jsonl.write_text(json.dumps(example("json")) + "\ninvalid JSON\n" + json.dumps(example("jsonl")) + "\n")
    csv_file = tmp_path / "data.csv"
    csv_file.write_text("instruction,output,group\nQuestion csv,Answer csv,keep\n")
    parquet = tmp_path / "data.parquet"
    pq.write_table(pa.Table.from_pylist([example("parquet"), example("last")]), parquet)

    result, stats = convert(
        [json_file, jsonl, csv_file, parquet],
        Mapping(filter_column="group", contains="keep"),
        "instruction_tuning",
        4,
        threading.Event(),
    )
    assert [entry["messages"][0]["content"] for entry in result] == [
        "Question json",
        "Question jsonl",
        "Question csv",
        "Question parquet",
    ]
    assert (stats["invalid"], stats["duplicates"], stats["filtered"]) == (1, 1, 1)

    call = {
        "messages": [
            {"role": "user", "content": "Read the test note"},
            {
                "role": "assistant",
                "content": None,
                "tool_calls": [{"function": {"name": "lookup", "arguments": '{"note":"fixture"}'}}],
            },
            {"role": "tool", "name": "lookup", "content": "fixture text"},
            {"role": "assistant", "content": "The note was read."},
        ],
        "tools": [{"name": "lookup"}],
    }
    jsonl.write_text(json.dumps(call) + "\n")
    result, stats = convert([jsonl], Mapping(), "agent_trajectory", 3, threading.Event())
    assert stats["accepted"] == 1
    assert [message["role"] for message in result[0]["messages"]] == [
        "system",
        "user",
        "assistant",
        "user",
        "assistant",
    ]
    assert json.loads(result[0]["messages"][2]["content"])["tool_calls"][0]["arguments"] == {"note": "fixture"}


def test_atomic_version_write_is_reusable(tmp_path):
    folder = tmp_path / "example" / "1"
    sample = {"messages": [{"role": "user", "content": "hello"}, {"role": "assistant", "content": "hi"}]}
    data = {name: [sample] for name in ("train", "valid", "test")}
    assert write_version_files(folder, data) == write_version_files(folder, data)
    assert sorted(path.name for path in folder.iterdir()) == ["test.jsonl", "train.jsonl", "valid.jsonl"]
    with pytest.raises(ValueError, match="conflicts"):
        write_version_files(folder, data | {"test": []})


@pytest.mark.asyncio
async def test_hub_uses_revision_and_does_not_forward_token_to_cdn():
    token = "fake-hf-token"
    calls = []

    def transport(request):
        host = request.url.host
        auth = request.headers.get("authorization")
        calls.append((host, auth))
        if host == "huggingface.co":
            assert REVISION in request.url.path
            return httpx.Response(302, headers={"Location": "https://cas-bridge.xethub.hf.co/mock"})
        return httpx.Response(200, content=b"fixture bytes")

    hub = Hub(Settings(ai_api_key=KEY, huggingface_api_key=token), httpx.MockTransport(transport))
    try:
        assert (
            b"".join([chunk async for chunk in hub.chunks("fixture/demo", REVISION, "data/sample.jsonl")])
            == b"fixture bytes"
        )
        assert calls == [("huggingface.co", "Bearer " + token), ("cas-bridge.xethub.hf.co", None)]
        with pytest.raises(ValueError):
            safe_file("../secret.jsonl")
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_hf_routes_protect_token_and_require_local_auth(tmp_path):
    token = "fake-hf-token"
    app = create_app(Settings(ai_api_key=KEY, huggingface_api_key=token, ai_data_dir=tmp_path))
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get("/api/huggingface/status")).status_code == 401
            client.headers["Authorization"] = "Bearer " + KEY
            status = await client.get("/api/huggingface/status")
            assert status.json()["token_configured"] and token not in status.text
            valid = {
                "repo": "fixture/demo",
                "revision": REVISION,
                "files": ["data.jsonl"],
                "name": "Fixture",
                "license_confirmed": False,
            }
            result = await client.post("/api/huggingface/jobs", json=valid)
            assert result.status_code == 409

        transport = httpx.ASGITransport(app=app, client=("192.0.2.10", 1234))
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test", headers={"Authorization": "Bearer " + KEY}
        ) as client:
            assert (await client.get("/api/huggingface/status")).status_code == 403


@pytest.mark.asyncio
async def test_gated_viewer_failure_uses_fixed_message():
    def transport(request):
        return httpx.Response(403, text="should not be forwarded")

    hub = Hub(Settings(ai_api_key=KEY), httpx.MockTransport(transport))
    try:
        with pytest.raises(HTTPException) as error:
            await hub.viewer("splits", {"dataset": "fixture/gated"})
        assert error.value.status_code == 403
        assert "should not be forwarded" not in error.value.detail
    finally:
        await hub.close()


def test_large_xlam_json_auto_mapping(tmp_path):
    path = tmp_path / "data.json"
    sample = {
        "tools": json.dumps([{"name": "demo", "parameters": {}}]),
        "answers": json.dumps([{"name": "demo", "arguments": {"n": 1}}]),
    }
    path.write_text(json.dumps([{**sample, "query": f"test {i}"} for i in range(3)]))
    with path.open("a") as file:
        file.write(" " * (17 * 1024**2))
    progress = {}
    result, stats = convert([path], Mapping(), "instruction_tuning", 4, threading.Event(), progress)
    assert stats["accepted"] == 3
    messages = result[0]["messages"]
    assert json.loads(messages[0]["content"])["tools"][0]["name"] == "demo"
    assert messages[1]["content"] == "test 0"
    assert json.loads(messages[2]["content"])["tool_calls"][0]["arguments"] == {"n": 1}


def test_streaming_json_boundaries_and_safe_errors():
    from io import StringIO

    from app.datasets.import_jobs import failure_reason
    from app.datasets.preprocess import ConversionError, large_array

    rows = [{"query": "한" * 70000}, {"answers": [1, 2]}]
    assert list(large_array(StringIO(json.dumps(rows, ensure_ascii=False)))) == rows
    for text in ("[{},]", "[{} {}", "[{}", "[] extra", "[private-data"):
        with pytest.raises(ConversionError) as exc:
            list(large_array(StringIO(text)))
        assert "private-data" not in failure_reason(exc.value)
    assert "private-data" not in failure_reason(ValueError("private-data"))
