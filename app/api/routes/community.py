from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.community_service import community_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/community/info")
async def community_info(tenant: Annotated[Tenant, Depends(enforce_usage)], community_id: str):
    return await community_service.get(tenant, "info", {"community_id": community_id})


@router.get("/community/members")
async def community_members(tenant: Annotated[Tenant, Depends(enforce_usage)], community_id: str, cursor: str | None = None):
    return await community_service.get(tenant, "members", {"community_id": community_id, "cursor": cursor})


@router.get("/community/posts")
async def community_posts(tenant: Annotated[Tenant, Depends(enforce_usage)], community_id: str, cursor: str | None = None):
    return await community_service.get(tenant, "posts", {"community_id": community_id, "cursor": cursor})


@router.get("/list/timeline")
async def list_timeline(tenant: Annotated[Tenant, Depends(enforce_usage)], list_id: str, cursor: str | None = None):
    return await community_service.get(tenant, "list-timeline", {"list_id": list_id, "cursor": cursor})


@router.get("/list/followers")
async def list_followers(tenant: Annotated[Tenant, Depends(enforce_usage)], list_id: str, cursor: str | None = None):
    return await community_service.get(tenant, "list-followers", {"list_id": list_id, "cursor": cursor})


@router.get("/list/members")
async def list_members(tenant: Annotated[Tenant, Depends(enforce_usage)], list_id: str, cursor: str | None = None):
    return await community_service.get(tenant, "list-members", {"list_id": list_id, "cursor": cursor})
