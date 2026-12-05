from app.domains.base import DomainService


class CommunityService(DomainService):
    domain = "community"
    ttl_seconds = 900


community_service = CommunityService()
