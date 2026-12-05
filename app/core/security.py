import hashlib
import hmac
import secrets

from app.core.config import settings
from app.infrastructure.database import database
from app.models.tenant import PLAN_MONTHLY_QUOTAS, PlanName, Tenant


def hash_api_key(api_key: str) -> str:
    return hashlib.sha256(f"{settings.api_key_hash_salt}:{api_key}".encode("utf-8")).hexdigest()


class ApiKeyStore:
    def __init__(self) -> None:
        self.ensure_dev_key()

    def authenticate(self, api_key: str) -> Tenant | None:
        incoming_hash = hash_api_key(api_key)
        with database.connect() as connection:
            rows = connection.execute(
                """
                SELECT
                    k.api_key_id,
                    k.key_hash,
                    t.tenant_id,
                    t.plan,
                    t.monthly_quota
                FROM api_keys k
                JOIN tenants t ON t.tenant_id = k.tenant_id
                WHERE k.active = 1
                """
            ).fetchall()

        for row in rows:
            if hmac.compare_digest(incoming_hash, row["key_hash"]):
                return Tenant(
                    tenant_id=row["tenant_id"],
                    api_key_id=row["api_key_id"],
                    plan=PlanName(row["plan"]),
                    monthly_quota=row["monthly_quota"],
                )
        return None

    def create_api_key(self, tenant_id: str, label: str) -> str:
        plaintext = f"sk_{secrets.token_urlsafe(32)}"
        with database.connect() as connection:
            connection.execute(
                """
                INSERT INTO api_keys (api_key_id, tenant_id, key_hash, label)
                VALUES (?, ?, ?, ?)
                """,
                (f"key_{secrets.token_hex(8)}", tenant_id, hash_api_key(plaintext), label),
            )
        return plaintext

    def ensure_dev_key(self) -> None:
        with database.connect() as connection:
            connection.execute(
                """
                INSERT OR IGNORE INTO tenants (tenant_id, name, plan, monthly_quota)
                VALUES (?, ?, ?, ?)
                """,
                ("tenant_dev", "Development Tenant", PlanName.PRO.value, PLAN_MONTHLY_QUOTAS[PlanName.PRO]),
            )
            connection.execute(
                """
                INSERT OR IGNORE INTO api_keys (api_key_id, tenant_id, key_hash, label)
                VALUES (?, ?, ?, ?)
                """,
                ("key_dev", "tenant_dev", hash_api_key("dev-api-key"), "Local development key"),
            )


api_key_store = ApiKeyStore()
