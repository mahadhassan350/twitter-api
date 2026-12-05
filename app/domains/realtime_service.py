from app.domains.base import DomainService


class RealtimeService(DomainService):
    domain = "realtime"
    ttl_seconds = 30


realtime_service = RealtimeService()
