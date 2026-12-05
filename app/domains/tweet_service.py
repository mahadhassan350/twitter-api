from app.domains.base import DomainService


class TweetService(DomainService):
    domain = "tweet"
    ttl_seconds = 180


tweet_service = TweetService()
