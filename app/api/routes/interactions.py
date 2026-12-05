from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.graph_service import graph_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/retweets")
async def interaction_retweets(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str, cursor: str | None = None):
    return await graph_service.get(tenant, "retweets", {"tweet_id": tweet_id, "cursor": cursor})


@router.get("/check-retweet")
async def interaction_check_retweet(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str, tweet_id: str):
    return await graph_service.get(tenant, "check-retweet", {"user_id": user_id, "tweet_id": tweet_id})


@router.get("/check-follow")
async def interaction_check_follow(
    tenant: Annotated[Tenant, Depends(enforce_usage)],
    source_user_id: str,
    target_user_id: str,
):
    return await graph_service.get(
        tenant,
        "check-follow",
        {"source_user_id": source_user_id, "target_user_id": target_user_id},
    )


@router.get("/engagement-summary")
async def engagement_summary(tenant: Annotated[Tenant, Depends(enforce_usage)], tweet_id: str):
    return await graph_service.get(tenant, "engagement-summary", {"tweet_id": tweet_id})
