import asyncio


async def run_blocking(function, *args):
    # Keep the operation alive until the worker releases any workspace descriptors.
    task = asyncio.create_task(asyncio.to_thread(function, *args))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        await task
        raise
