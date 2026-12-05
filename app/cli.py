import argparse
from getpass import getpass

from app.core.security import api_key_store, hash_api_key
from app.infrastructure.database import database
from app.infrastructure.guest_tokens import guest_token_pool
from app.models.tenant import PLAN_MONTHLY_QUOTAS, PlanName


def create_tenant(args: argparse.Namespace) -> None:
    plan = PlanName(args.plan)
    with database.connect() as connection:
        connection.execute(
            """
            INSERT INTO tenants (tenant_id, name, plan, monthly_quota)
            VALUES (?, ?, ?, ?)
            """,
            (args.tenant_id, args.name, plan.value, PLAN_MONTHLY_QUOTAS[plan]),
        )
    print(f"Created tenant {args.tenant_id}")


def create_key(args: argparse.Namespace) -> None:
    api_key = api_key_store.create_api_key(args.tenant_id, args.label)
    print(api_key)


def list_tenants(_: argparse.Namespace) -> None:
    with database.connect() as connection:
        rows = connection.execute(
            """
            SELECT tenant_id, name, plan, monthly_quota, created_at
            FROM tenants
            ORDER BY created_at DESC
            """
        ).fetchall()
    for row in rows:
        print(f"{row['tenant_id']}\t{row['plan']}\t{row['monthly_quota']}\t{row['name']}")


def rotate_dev_key(_: argparse.Namespace) -> None:
    plaintext = getpass("New dev API key value: ")
    with database.connect() as connection:
        connection.execute(
            "UPDATE api_keys SET key_hash = ? WHERE api_key_id = ?",
            (hash_api_key(plaintext), "key_dev"),
        )
    print("Updated key_dev")


def add_guest_token(args: argparse.Namespace) -> None:
    token_id = guest_token_pool.add(args.token, args.expires_at)
    print(token_id)


def list_guest_tokens(_: argparse.Namespace) -> None:
    for token in guest_token_pool.list():
        print(
            f"{token['token_id']}\t{token['status']}\t"
            f"failures={token['failure_count']}\trequests={token['request_count']}\t"
            f"last_used={token['last_used_at']}"
        )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Operate the local social API system.")
    subparsers = parser.add_subparsers(required=True)

    create_tenant_parser = subparsers.add_parser("create-tenant")
    create_tenant_parser.add_argument("--tenant-id", required=True)
    create_tenant_parser.add_argument("--name", required=True)
    create_tenant_parser.add_argument("--plan", choices=[plan.value for plan in PlanName], required=True)
    create_tenant_parser.set_defaults(func=create_tenant)

    create_key_parser = subparsers.add_parser("create-key")
    create_key_parser.add_argument("--tenant-id", required=True)
    create_key_parser.add_argument("--label", default="API key")
    create_key_parser.set_defaults(func=create_key)

    list_tenants_parser = subparsers.add_parser("list-tenants")
    list_tenants_parser.set_defaults(func=list_tenants)

    rotate_dev_key_parser = subparsers.add_parser("rotate-dev-key")
    rotate_dev_key_parser.set_defaults(func=rotate_dev_key)

    add_guest_token_parser = subparsers.add_parser("add-guest-token")
    add_guest_token_parser.add_argument("--token", required=True)
    add_guest_token_parser.add_argument("--expires-at")
    add_guest_token_parser.set_defaults(func=add_guest_token)

    list_guest_tokens_parser = subparsers.add_parser("list-guest-tokens")
    list_guest_tokens_parser.set_defaults(func=list_guest_tokens)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
