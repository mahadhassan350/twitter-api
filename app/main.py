from fastapi import FastAPI

from app.api.routes import account, community, discovery, health, interactions, jobs, realtime, tweets, users
from app.core.config import settings


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="Domain-based social data API platform with cache-first delivery.",
    )

    app.include_router(health.router)
    app.include_router(account.router)
    app.include_router(users.router, prefix="/user", tags=["user-graph"])
    app.include_router(tweets.router, prefix="/tweet", tags=["content"])
    app.include_router(interactions.router, prefix="/interaction", tags=["social-interactions"])
    app.include_router(discovery.router, tags=["discovery"])
    app.include_router(community.router, tags=["community"])
    app.include_router(realtime.router, tags=["real-time"])
    app.include_router(jobs.router, prefix="/jobs", tags=["jobs"])
    return app


app = create_app()
