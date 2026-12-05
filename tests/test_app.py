from fastapi.testclient import TestClient

from app.infrastructure.cache import public_cache_key
from app.main import app


client = TestClient(app)


def test_health() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_auth_required() -> None:
    response = client.get("/user/info?username=openai")
    assert response.status_code == 401


def test_user_info() -> None:
    response = client.get("/user/info?username=openai", headers={"X-API-Key": "dev-api-key"})
    assert response.status_code == 200
    body = response.json()
    assert body["meta"]["domain"] == "user"
    assert body["data"]["user"]["username"] == "openai"


def test_public_cache_key_does_not_include_tenant() -> None:
    first = public_cache_key("tweet", "info", {"tweet_id": "1"})
    second = public_cache_key("tweet", "info", {"tweet_id": "1"})
    assert first == second
    assert first.startswith("public:tweet:info:")
