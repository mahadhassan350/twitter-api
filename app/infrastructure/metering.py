from datetime import UTC, datetime

from app.infrastructure.database import database
from app.models.tenant import Tenant


class MeteringService:
    async def record_request(self, tenant: Tenant, endpoint: str) -> bool:
        month = datetime.now(UTC).strftime("%Y-%m")
        with database.connect() as connection:
            connection.execute(
                """
                INSERT OR IGNORE INTO monthly_usage (tenant_id, month, used)
                VALUES (?, ?, 0)
                """,
                (tenant.tenant_id, month),
            )
            row = connection.execute(
                "SELECT used FROM monthly_usage WHERE tenant_id = ? AND month = ?",
                (tenant.tenant_id, month),
            ).fetchone()
            current = int(row["used"])
            if current >= tenant.monthly_quota:
                return False

            connection.execute(
                "UPDATE monthly_usage SET used = used + 1 WHERE tenant_id = ? AND month = ?",
                (tenant.tenant_id, month),
            )
            connection.execute(
                """
                INSERT INTO usage_events (tenant_id, api_key_id, endpoint)
                VALUES (?, ?, ?)
                """,
                (tenant.tenant_id, tenant.api_key_id, endpoint),
            )
        return True

    async def usage_snapshot(self, tenant: Tenant) -> dict[str, int | str]:
        month = datetime.now(UTC).strftime("%Y-%m")
        with database.connect() as connection:
            row = connection.execute(
                "SELECT used FROM monthly_usage WHERE tenant_id = ? AND month = ?",
                (tenant.tenant_id, month),
            ).fetchone()
        used = int(row["used"]) if row else 0
        return {
            "tenant_id": tenant.tenant_id,
            "plan": tenant.plan.value,
            "month": month,
            "used": used,
            "quota": tenant.monthly_quota,
            "remaining": max(tenant.monthly_quota - used, 0),
        }


metering = MeteringService()
