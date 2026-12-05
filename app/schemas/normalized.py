from typing import Any

from pydantic import BaseModel, Field


class UserObject(BaseModel):
    id: str | None = None
    username: str | None = None
    name: str | None = None
    followers_count: int | None = None
    following_count: int | None = None
    raw_signals: dict[str, Any] = Field(default_factory=dict)


class TweetObject(BaseModel):
    id: str | None = None
    author_id: str | None = None
    text: str | None = None
    created_at: str | None = None
    metrics: dict[str, Any] = Field(default_factory=dict)


class GraphEdgeObject(BaseModel):
    source_id: str | None = None
    target_id: str | None = None
    edge_type: str
    observed_at: str | None = None


class CommunityObject(BaseModel):
    id: str | None = None
    name: str | None = None
    member_count: int | None = None


class MediaObject(BaseModel):
    id: str | None = None
    media_type: str | None = None
    url: str | None = None
    width: int | None = None
    height: int | None = None


class ApiEnvelope(BaseModel):
    data: dict[str, Any]
    meta: dict[str, Any]
