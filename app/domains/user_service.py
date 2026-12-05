from app.domains.base import DomainService


class UserService(DomainService):
    domain = "user"
    ttl_seconds = 600


user_service = UserService()
