from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import enforce_usage
from app.domains.user_service import user_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/info")
async def user_info(tenant: Annotated[Tenant, Depends(enforce_usage)], username: str | None = None, user_id: str | None = None):
    return await user_service.get(tenant, "info", {"username": username, "user_id": user_id})


@router.get("/timeline")
async def user_timeline(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str, cursor: str | None = None):
    return await user_service.get(tenant, "timeline", {"user_id": user_id, "cursor": cursor})


@router.get("/following")
async def user_following(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str, cursor: str | None = None):
    return await user_service.get(tenant, "following", {"user_id": user_id, "cursor": cursor})


@router.get("/followers")
async def user_followers(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str, cursor: str | None = None):
    return await user_service.get(tenant, "followers", {"user_id": user_id, "cursor": cursor})


@router.get("/about")
async def user_about(tenant: Annotated[Tenant, Depends(enforce_usage)], username: str):
    return await user_service.get(tenant, "about", {"username": username})


@router.get("/profile-by-rest-id")
async def profile_by_rest_id(tenant: Annotated[Tenant, Depends(enforce_usage)], rest_id: str):
    return await user_service.get(tenant, "profile-by-rest-id", {"rest_id": rest_id})


@router.get("/check-follow")
async def user_check_follow(
    tenant: Annotated[Tenant, Depends(enforce_usage)],
    source_user_id: Annotated[str, Query()],
    target_user_id: Annotated[str, Query()],
):
    return await user_service.get(
        tenant,
        "check-follow",
        {"source_user_id": source_user_id, "target_user_id": target_user_id},
    )


@router.get("/check-retweet")
async def user_check_retweet(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str, tweet_id: str):
    return await user_service.get(tenant, "check-retweet", {"user_id": user_id, "tweet_id": tweet_id})
