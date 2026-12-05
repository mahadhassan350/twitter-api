from app.domains.base import DomainService


class GraphService(DomainService):
    domain = "interaction"
    ttl_seconds = 300


graph_service = GraphService()
