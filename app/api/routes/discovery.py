from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.search_service import search_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/search")
async def search(tenant: Annotated[Tenant, Depends(enforce_usage)], q: str, cursor: str | None = None):
    return await search_service.get(tenant, "search", {"q": q, "cursor": cursor})


@router.get("/trends")
async def trends(tenant: Annotated[Tenant, Depends(enforce_usage)], location: str | None = None):
    return await search_service.get(tenant, "trends", {"location": location})


@router.get("/inspiration-posts")
async def inspiration_posts(tenant: Annotated[Tenant, Depends(enforce_usage)], topic: str | None = None):
    return await search_service.get(tenant, "inspiration-posts", {"topic": topic})


@router.get("/communities/search")
async def communities_search(tenant: Annotated[Tenant, Depends(enforce_usage)], q: str):
    return await search_service.get(tenant, "communities-search", {"q": q})


@router.get("/communities/posts/search/latest")
async def community_posts_latest(tenant: Annotated[Tenant, Depends(enforce_usage)], q: str, community_id: str | None = None):
    return await search_service.get(tenant, "communities-posts-search-latest", {"q": q, "community_id": community_id})


@router.get("/communities/posts/search/top")
async def community_posts_top(tenant: Annotated[Tenant, Depends(enforce_usage)], q: str, community_id: str | None = None):
    return await search_service.get(tenant, "communities-posts-search-top", {"q": q, "community_id": community_id})
