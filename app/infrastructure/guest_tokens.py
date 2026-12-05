import secrets
from dataclasses import dataclass

from app.infrastructure.database import database


@dataclass(frozen=True)
class GuestToken:
    token_id: str
    token: str
    failure_count: int
    request_count: int


class NoGuestTokenAvailable(RuntimeError):
    pass


class GuestTokenPool:
    def add(self, token: str, expires_at: str | None = None) -> str:
        token_id = f"guest_{secrets.token_hex(8)}"
        with database.connect() as connection:
            connection.execute(
                """
                INSERT INTO guest_tokens (token_id, token, expires_at)
                VALUES (?, ?, ?)
                """,
                (token_id, token, expires_at),
            )
        return token_id

    def lease(self) -> GuestToken:
        with database.connect() as connection:
            row = connection.execute(
                """
                SELECT token_id, token, failure_count, request_count
                FROM guest_tokens
                WHERE status = 'active'
                  AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
                ORDER BY failure_count ASC, COALESCE(last_used_at, '1970-01-01') ASC
                LIMIT 1
                """
            ).fetchone()
            if row is None:
                raise NoGuestTokenAvailable("No active guest tokens available")

            connection.execute(
                """
                UPDATE guest_tokens
                SET request_count = request_count + 1,
                    last_used_at = CURRENT_TIMESTAMP
                WHERE token_id = ?
                """,
                (row["token_id"],),
            )

        return GuestToken(
            token_id=row["token_id"],
            token=row["token"],
            failure_count=row["failure_count"],
            request_count=row["request_count"] + 1,
        )

    def mark_success(self, token_id: str) -> None:
        with database.connect() as connection:
            connection.execute(
                """
                UPDATE guest_tokens
                SET failure_count = 0,
                    status = 'active',
                    last_used_at = CURRENT_TIMESTAMP
                WHERE token_id = ?
                """,
                (token_id,),
            )

    def mark_failure(self, token_id: str, disable_after: int = 3) -> None:
        with database.connect() as connection:
            connection.execute(
                """
                UPDATE guest_tokens
                SET failure_count = failure_count + 1,
                    last_used_at = CURRENT_TIMESTAMP
                WHERE token_id = ?
                """,
                (token_id,),
            )
            connection.execute(
                """
                UPDATE guest_tokens
                SET status = 'disabled'
                WHERE token_id = ? AND failure_count >= ?
                """,
                (token_id, disable_after),
            )

    def list(self) -> list[dict[str, str | int | None]]:
        with database.connect() as connection:
            rows = connection.execute(
                """
                SELECT token_id, status, failure_count, request_count, created_at, last_used_at, expires_at
                FROM guest_tokens
                ORDER BY created_at DESC
                """
            ).fetchall()
        return [dict(row) for row in rows]


guest_token_pool = GuestTokenPool()
