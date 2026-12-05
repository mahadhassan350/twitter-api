from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    app_name: str = "Social Data API Platform"
    redis_url: str = "redis://localhost:6379/0"
    postgres_dsn: str = "postgresql://social:social@localhost:5432/social_api"
    database_path: str = "social_api.sqlite3"
    upstream_provider: str = "demo"
    upstream_base_url: str = "https://example.invalid"
    graphql_base_url: str = "https://example.invalid/graphql"
    graphql_bearer_token: str | None = None
    upstream_timeout_seconds: float = 12.0
    stale_if_error_seconds: int = 86400
    default_cache_ttl_seconds: int = 300
    api_key_hash_salt: str = Field(default="change-me-in-production")


settings = Settings()
