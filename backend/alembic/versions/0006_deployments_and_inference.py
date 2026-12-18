"""deployments and inference gateway tables

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-18
"""

from typing import Sequence, Union
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: Union[str, None] = "0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "model_deployments",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("slug", sa.String(length=80), nullable=False, unique=True),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("model_id", sa.Uuid(as_uuid=True), sa.ForeignKey("models.id", ondelete="SET NULL"), nullable=True),
        sa.Column("model_repo_ref", sa.String(length=160), nullable=False),
        sa.Column("active_revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("engine", sa.String(length=24), nullable=False, server_default="ollama"),
        sa.Column("visibility", sa.String(length=24), nullable=False, server_default="private"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="healthy"),
        sa.Column("rate_limit_rpm", sa.Integer(), nullable=False, server_default="120"),
        sa.Column("daily_token_quota", sa.BigInteger(), nullable=False, server_default="500000"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_model_deployments_slug", "model_deployments", ["slug"])
    op.create_index("ix_model_deployments_owner_id", "model_deployments", ["owner_id"])

    op.create_table(
        "deployment_versions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("deployment_id", sa.Uuid(as_uuid=True), sa.ForeignKey("model_deployments.id", ondelete="CASCADE"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("model_version_tag", sa.String(length=64), nullable=False),
        sa.Column("engine", sa.String(length=24), nullable=False),
        sa.Column("container_image", sa.String(length=255), nullable=False),
        sa.Column("resource_limits", postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"), nullable=False),
        sa.Column("release_notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("deployment_id", "revision", name="uq_deployment_revision"),
    )

    op.create_table(
        "tenant_usage_quotas",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("daily_request_limit", sa.Integer(), nullable=False, server_default="2000"),
        sa.Column("daily_token_limit", sa.BigInteger(), nullable=False, server_default="500000"),
        sa.Column("monthly_token_limit", sa.BigInteger(), nullable=False, server_default="10000000"),
        sa.Column("max_concurrent_requests", sa.Integer(), nullable=False, server_default="8"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "inference_request_logs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("deployment_id", sa.Uuid(as_uuid=True), sa.ForeignKey("model_deployments.id", ondelete="SET NULL"), nullable=True),
        sa.Column("deployment_slug", sa.String(length=80), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("api_key_id", sa.Uuid(as_uuid=True), sa.ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True),
        sa.Column("api_key_prefix", sa.String(length=24), nullable=False, server_default=""),
        sa.Column("endpoint", sa.String(length=128), nullable=False),
        sa.Column("stream", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status_code", sa.Integer(), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("completion_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ttft_ms", sa.Integer(), nullable=True),
        sa.Column("tokens_per_sec", sa.Float(), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_inference_request_logs_created_at", "inference_request_logs", ["created_at"])


def downgrade() -> None:
    op.drop_table("inference_request_logs")
    op.drop_table("tenant_usage_quotas")
    op.drop_table("deployment_versions")
    op.drop_table("model_deployments")
