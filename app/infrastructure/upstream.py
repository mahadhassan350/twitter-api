from typing import Any, Protocol

import httpx

from app.core.config import settings
from app.infrastructure.guest_tokens import NoGuestTokenAvailable, guest_token_pool


class UpstreamProvider(Protocol):
    async def fetch(self, domain: str, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        ...


class HttpUpstreamProvider:
    """Provider interface for licensed or first-party upstream data sources."""

    async def fetch(self, domain: str, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=settings.upstream_timeout_seconds) as client:
            response = await client.get(
                f"{settings.upstream_base_url.rstrip('/')}/{domain}/{endpoint}",
                params=params,
            )
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                return {"items": data}
            return data


class GraphQLGuestProvider:
    """Generic GraphQL provider for authorized guest-token upstreams."""

    OPERATION_MAP = {
        ("user", "info"): "UserInfo",
        ("user", "timeline"): "UserTimeline",
        ("user", "following"): "UserFollowing",
        ("user", "followers"): "UserFollowers",
        ("user", "about"): "UserAbout",
        ("user", "profile-by-rest-id"): "UserByRestId",
        ("user", "check-follow"): "CheckFollow",
        ("user", "check-retweet"): "CheckRetweet",
        ("tweet", "info"): "TweetInfo",
        ("tweet", "thread"): "TweetThread",
        ("tweet", "replies-latest"): "TweetRepliesLatest",
        ("tweet", "replies-user"): "TweetRepliesUser",
        ("tweet", "media"): "TweetMedia",
        ("tweet", "retweets"): "TweetRetweets",
        ("tweet", "affiliates"): "TweetAffiliates",
        ("interaction", "retweets"): "InteractionRetweets",
        ("interaction", "check-retweet"): "InteractionCheckRetweet",
        ("interaction", "check-follow"): "InteractionCheckFollow",
        ("interaction", "engagement-summary"): "EngagementSummary",
        ("discovery", "search"): "Search",
        ("discovery", "trends"): "Trends",
        ("discovery", "inspiration-posts"): "InspirationPosts",
        ("discovery", "communities-search"): "CommunitiesSearch",
        ("discovery", "communities-posts-search-latest"): "CommunityPostsSearchLatest",
        ("discovery", "communities-posts-search-top"): "CommunityPostsSearchTop",
        ("community", "info"): "CommunityInfo",
        ("community", "members"): "CommunityMembers",
        ("community", "posts"): "CommunityPosts",
        ("community", "list-timeline"): "ListTimeline",
        ("community", "list-followers"): "ListFollowers",
        ("community", "list-members"): "ListMembers",
        ("realtime", "user-live"): "UserLive",
        ("realtime", "spaces-info"): "SpacesInfo",
        ("jobs", "search"): "JobsSearch",
    }

    async def fetch(self, domain: str, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        last_error: Exception | None = None
        for _ in range(2):
            try:
                token = guest_token_pool.lease()
            except NoGuestTokenAvailable:
                raise RuntimeError("GraphQL provider requires at least one active guest token") from None

            try:
                payload = await self._request(token.token, domain, endpoint, params)
                guest_token_pool.mark_success(token.token_id)
                return payload
            except httpx.HTTPStatusError as exc:
                last_error = exc
                if exc.response.status_code in {401, 403, 429}:
                    guest_token_pool.mark_failure(token.token_id)
                    continue
                raise
            except Exception as exc:
                last_error = exc
                guest_token_pool.mark_failure(token.token_id)
                continue

        raise RuntimeError(f"GraphQL upstream failed after token retry: {last_error}")

    async def _request(self, guest_token: str, domain: str, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        operation_name = self.OPERATION_MAP.get((domain, endpoint), f"{domain}_{endpoint}".replace("-", "_"))
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Guest-Token": guest_token,
        }
        if settings.graphql_bearer_token:
            headers["Authorization"] = f"Bearer {settings.graphql_bearer_token}"

        async with httpx.AsyncClient(timeout=settings.upstream_timeout_seconds) as client:
            response = await client.post(
                settings.graphql_base_url,
                headers=headers,
                json={
                    "operationName": operation_name,
                    "variables": params,
                    "query": self._query_for(operation_name),
                },
            )
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                return {"items": data}
            return data

    def _query_for(self, operation_name: str) -> str:
        return f"query {operation_name}($input: JSON) {{ {operation_name}(input: $input) }}"


class DemoSocialProvider:
    async def fetch(self, domain: str, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        username = params.get("username") or "demo_user"
        user_id = params.get("user_id") or params.get("rest_id") or f"user_{abs(hash(username)) % 100000}"
        tweet_id = params.get("tweet_id") or "tweet_demo"

        if domain == "user":
            return {
                "normalized": {
                    "user": {
                        "id": user_id,
                        "username": username,
                        "name": username.replace("_", " ").title(),
                        "followers_count": 12840,
                        "following_count": 420,
                        "raw_signals": {"demo": True, "endpoint": endpoint},
                    },
                    "items": self._demo_posts(user_id) if endpoint == "timeline" else [],
                }
            }

        if domain == "tweet":
            return {
                "normalized": {
                    "tweet": {
                        "id": tweet_id,
                        "author_id": user_id,
                        "text": f"Demo normalized content for {tweet_id}",
                        "created_at": "2026-04-28T00:00:00+00:00",
                        "metrics": {
                            "likes": 142,
                            "retweets": 31,
                            "replies": 12,
                            "endpoint": endpoint,
                        },
                    },
                    "items": self._demo_posts(user_id) if endpoint in {"thread", "replies-latest", "retweets"} else [],
                }
            }

        if domain == "interaction":
            return {
                "normalized": {
                    "edge": {
                        "source_id": params.get("source_user_id") or user_id,
                        "target_id": params.get("target_user_id") or tweet_id,
                        "edge_type": endpoint,
                        "observed_at": "2026-04-28T00:00:00+00:00",
                    },
                    "summary": {
                        "likes": 142,
                        "retweets": 31,
                        "replies": 12,
                        "score": 0.71,
                    },
                }
            }

        if domain == "discovery":
            q = params.get("q") or params.get("topic") or "demo"
            return {
                "normalized": {
                    "items": [
                        {"id": "result_1", "type": "post", "title": f"Top result for {q}", "score": 0.92},
                        {"id": "result_2", "type": "user", "title": f"Influential account about {q}", "score": 0.81},
                    ],
                    "signals": {"query": q, "endpoint": endpoint},
                }
            }

        if domain == "community":
            community_id = params.get("community_id") or params.get("list_id") or "community_demo"
            return {
                "normalized": {
                    "community": {
                        "id": community_id,
                        "name": "Demo Community",
                        "member_count": 2048,
                    },
                    "items": self._demo_posts(user_id) if endpoint in {"posts", "list-timeline"} else [],
                }
            }

        if domain == "realtime":
            return {
                "normalized": {
                    "status": "active",
                    "signals": {"live": True, "endpoint": endpoint, "sampled": True},
                }
            }

        if domain == "jobs":
            return {
                "normalized": {
                    "items": [
                        {"id": "job_1", "title": f"Social data analyst: {params.get('q')}", "location": params.get("location")}
                    ]
                }
            }

        return {
            "source": "demo",
            "domain": domain,
            "endpoint": endpoint,
            "params": params,
        }

    def _demo_posts(self, user_id: str) -> list[dict[str, Any]]:
        return [
            {
                "id": "tweet_demo_1",
                "author_id": user_id,
                "text": "Demo post returned through the normalized content pipeline.",
                "created_at": "2026-04-28T00:00:00+00:00",
                "metrics": {"likes": 42, "retweets": 7, "replies": 3},
            },
            {
                "id": "tweet_demo_2",
                "author_id": user_id,
                "text": "Second demo post for pagination and cache testing.",
                "created_at": "2026-04-27T00:00:00+00:00",
                "metrics": {"likes": 18, "retweets": 2, "replies": 1},
            },
        ]


def build_upstream_provider() -> UpstreamProvider:
    provider = settings.upstream_provider.lower()
    if provider == "http":
        return HttpUpstreamProvider()
    if provider == "graphql":
        return GraphQLGuestProvider()
    return DemoSocialProvider()


upstream_provider: UpstreamProvider = build_upstream_provider()
