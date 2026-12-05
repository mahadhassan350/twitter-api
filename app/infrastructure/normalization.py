from datetime import UTC, datetime
from typing import Any


def normalize_payload(domain: str, endpoint: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Converts provider output into stable public objects without leaking raw responses."""
    if "normalized" in payload and isinstance(payload["normalized"], dict):
        return payload["normalized"]

    observed_at = datetime.now(UTC).isoformat()
    params = payload.get("params", {})

    if domain == "user":
        return {
            "user": {
                "id": params.get("user_id") or params.get("rest_id"),
                "username": params.get("username"),
                "name": None,
                "followers_count": None,
                "following_count": None,
                "raw_signals": {"endpoint": endpoint},
            }
        }

    if domain in {"tweet", "content"}:
        return {
            "tweet": {
                "id": params.get("tweet_id"),
                "author_id": params.get("user_id"),
                "text": None,
                "created_at": None,
                "metrics": {"endpoint": endpoint},
            }
        }

    if domain in {"interaction", "graph"}:
        return {
            "edge": {
                "source_id": params.get("source_user_id") or params.get("user_id"),
                "target_id": params.get("target_user_id") or params.get("tweet_id"),
                "edge_type": endpoint,
                "observed_at": observed_at,
            }
        }

    if domain == "community":
        return {
            "community": {
                "id": params.get("community_id") or params.get("list_id"),
                "name": None,
                "member_count": None,
            }
        }

    if endpoint == "media":
        return {"media": []}

    return {"items": payload.get("items", []), "signals": {"endpoint": endpoint}}
