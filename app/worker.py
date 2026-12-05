import asyncio


async def run_refresh_scheduler() -> None:
    """Placeholder for hot-entity scheduled refresh jobs."""
    while True:
        await asyncio.sleep(60)


if __name__ == "__main__":
    asyncio.run(run_refresh_scheduler())
