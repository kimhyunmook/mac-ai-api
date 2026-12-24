"""Stream per-request progress while owning the producer through cancellation."""

import asyncio
import json
import logging

from fastapi import HTTPException

from app.api.compat import OwnedStream
from app.runtime import activity


def progress_stream(operation, *, cleanup=None, context=False):
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()

    async def produce():
        # Direct reads also report from worker threads.
        token = activity.sink.set(lambda event: loop.call_soon_threadsafe(queue.put_nowait, event))
        try:
            return await operation()
        finally:
            activity.sink.reset(token)
            loop.call_soon(queue.put_nowait, None)

    work = asyncio.create_task(produce())

    async def frames():
        history = []
        while (event := await queue.get()) is not None:
            if event["stage"] in ("plan", "result"):
                history.append(event)
            yield json.dumps({"activity": event}, ensure_ascii=False) + "\n"
        try:
            result = await work
            final = {"context": result} if context else {**result, "activities": history}
        except HTTPException as error:
            final = {"error": str(error.detail), "status": error.status_code}
        except Exception:
            logging.getLogger(__name__).exception("Progress stream failed")
            final = {"error": "요청 처리 중 오류가 발생했습니다.", "status": 500}
        yield json.dumps(final, ensure_ascii=False) + "\n"

    async def close():
        try:
            if not work.done():
                work.cancel()
            await asyncio.gather(work, return_exceptions=True)
        finally:
            if cleanup:
                cleanup()

    return OwnedStream(
        frames(), media_type="application/x-ndjson", cleanup=close,
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )
