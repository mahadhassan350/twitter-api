from app.domains.base import DomainService


class JobsService(DomainService):
    domain = "jobs"
    ttl_seconds = 3600


jobs_service = JobsService()
