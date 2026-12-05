from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.tweet_service import tweet_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/info")
async def tweet_info(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str):
    return await tweet_service.get(tenant, "info", {"tweet_id": tweet_id})


@router.get("/thread")
async def tweet_thread(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str):
    return await tweet_service.get(tenant, "thread", {"tweet_id": tweet_id})


@router.get("/replies/latest")
async def tweet_replies_latest(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str, cursor: str | None = None):
    return await tweet_service.get(tenant, "replies-latest", {"tweet_id": tweet_id, "cursor": cursor})


@router.get("/replies/user")
async def tweet_replies_user(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str, user_id: str):
    return await tweet_service.get(tenant, "replies-user", {"tweet_id": tweet_id, "user_id": user_id})


@router.get("/media")
async def tweet_media(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str):
    return await tweet_service.get(tenant, "media", {"tweet_id": tweet_id})


@router.get("/retweets")
async def tweet_retweets(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str, cursor: str | None = None):
    return await tweet_service.get(tenant, "retweets", {"tweet_id": tweet_id, "cursor": cursor})


@router.get("/affiliates")
async def tweet_affiliates(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str):
    return await tweet_service.get(tenant, "affiliates", {"tweet_id": tweet_id})
