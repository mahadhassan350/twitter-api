from collections import defaultdict, deque
from time import time

from app.models.tenant import PlanName, Tenant


PLAN_REQUESTS_PER_MINUTE = {
    PlanName.FREE: 60,
    PlanName.PRO: 600,
    PlanName.ULTRA: 3_000,
    PlanName.MEGA: 10_000,
}


class RateLimiter:
    def __init__(self) -> None:
        self._windows: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    async def allow(self, tenant: Tenant, endpoint: str) -> bool:
        limit = PLAN_REQUESTS_PER_MINUTE[tenant.plan]
        now = time()
        key = (tenant.tenant_id, endpoint)
        window = self._windows[key]
        while window and window[0] <= now - 60:
            window.popleft()
        if len(window) >= limit:
            return False
        window.append(now)
        return True


rate_limiter = RateLimiter()
