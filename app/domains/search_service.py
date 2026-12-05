from app.domains.base import DomainService


class SearchService(DomainService):
    domain = "discovery"
    ttl_seconds = 120


search_service = SearchService()
