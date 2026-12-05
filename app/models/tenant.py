from dataclasses import dataclass
from enum import StrEnum


class PlanName(StrEnum):
    FREE = "free"
    PRO = "pro"
    ULTRA = "ultra"
    MEGA = "mega"


PLAN_MONTHLY_QUOTAS = {
    PlanName.FREE: 1_000,
    PlanName.PRO: 100_000,
    PlanName.ULTRA: 1_500_000,
    PlanName.MEGA: 10_000_000,
}


@dataclass(frozen=True)
class Tenant:
    tenant_id: str
    api_key_id: str
    plan: PlanName
    monthly_quota: int
