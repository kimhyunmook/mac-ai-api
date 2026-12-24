"""Opt-in tests against a backed-up local database; only uniquely tagged test rows are removed."""

import os
import uuid

import httpx
import pytest

pytestmark = pytest.mark.skipif(os.getenv("MAC_AI_LIVE_TEST") != "1", reason="Explicit local DB opt-in required")


@pytest.mark.asyncio
async def test_existing_database_and_session_contract(tmp_path):
    # Run only against a disposable service, discarded together with its dataset files.
    url = "http://127.0.0.1:" + str(int(os.environ["AI_API_PORT"]))
    identifiers = []
    async with httpx.AsyncClient(
        base_url=url, timeout=60, trust_env=False, headers={"Authorization": "Bearer " + os.environ["AI_API_KEY"]}
    ) as client:
        active = (await client.get("/api/model-settings/active")).json()["active"]
        try:
            for directory in (None, "/tmp/migration-" + str(uuid.uuid4())):
                response = await client.post("/api/sessions", json={"dir": directory})
                assert response.status_code == 200, response.text
                session = response.json()["id"]
                identifiers.append(int(session))
                payload = {
                    "dir": directory,
                    "endpoint": "/api/agent/chat",
                    "request_body": {
                        "messages": [{"role": "user", "content": "Migration compatibility test"}],
                        "model": active,
                    },
                }
                turn = await client.post(f"/api/sessions/{session}/turns", json=payload)
                assert turn.status_code == 200, turn.text
                turn = turn.json()["id"]
                assert (await client.post(f"/api/sessions/{session}/turns", json=payload)).status_code == 409
                finished = await client.put(
                    f"/api/sessions/{session}/turns/{turn}",
                    json={
                        "status": "completed",
                        "assistant": "Verified response",
                        "references": ["test.md"],
                        "http_status": 200,
                        "content_type": "application/json",
                        "response_body": "{}",
                    },
                )
                assert finished.status_code == 200, finished.text
                detail = await client.get(f"/api/sessions/{session}")
                assert detail.status_code == 200, detail.text
                result = detail.json()
                assert result["dir"] == directory
                assert result["turns"][0]["messages"][0]["role"] == "user"
                assert result["turns"][0]["messages"][1]["references"] == ["test.md"]
                assert (await client.get(f"/api/sessions/{session}/context")).status_code == 200
                composed = await client.post(
                    f"/api/sessions/{session}/compose", json={"prompt": "next", "dir": directory, "model": active}
                )
                assert composed.status_code == 200, composed.text
                assert len(composed.json()["messages"]) == 2
                assert (
                    await client.post(
                        f"/api/sessions/{session}/summary",
                        json={"through_turn_id": turn, "summary": "verified summary"},
                    )
                ).status_code == 200
            rows = [
                {
                    "messages": [
                        {"role": "user", "content": f"Unique migration prompt {i}"},
                        {"role": "assistant", "content": f"Unique answer {i}"},
                    ]
                }
                for i in range(3)
            ]
            response = await client.post("/api/datasets", json={"rows": rows, "name": "migration-test"})
            assert response.status_code == 201, response.text
            dataset = response.json()["id"]
            assert (await client.post(f"/api/datasets/{dataset}/validate")).status_code == 200
            duplicate = await client.post(f"/api/datasets/{dataset}/versions", json={"rows": rows})
            assert duplicate.json()["duplicate_version"]
            disabled = await client.post(
                "/api/training/jobs", json={"dataset_id": dataset, "dataset_version": 1, "confirmed": True}
            )
            assert disabled.status_code == 409
            assert (await client.get("/api/model-settings/active")).json()["active"] == active
        finally:
            for identifier in identifiers:
                await client.delete(f"/api/sessions/{identifier}")
