"""Add Model Hub framework, license status, scan audit fields, stars, bookmarks, and safety reports

Revision ID: 0004_model_hub_safety
Revises: 0003_playground_conversations
Create Date: 2026-12-17
"""

from alembic import op
import sqlalchemy as sa

revision = "0004_model_hub_safety"
down_revision = "0003_playground_conversations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("models", sa.Column("framework", sa.String(length=64), nullable=False, server_default="llama.cpp"))
    op.add_column("models", sa.Column("supported_tasks", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("models", sa.Column("creator_name", sa.String(length=120), nullable=False, server_default=""))
    op.add_column("models", sa.Column("license_status", sa.String(length=32), nullable=False, server_default="verified"))

    op.add_column("model_artifacts", sa.Column("scan_status", sa.String(length=24), nullable=False, server_default="clean"))
    op.add_column("model_artifacts", sa.Column("executable_safe", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("model_artifacts", sa.Column("scan_findings", sa.JSON(), nullable=False, server_default="[]"))

    op.create_table(
        "model_stars",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("model_id", sa.Uuid(as_uuid=True), sa.ForeignKey("models.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("model_id", "user_id", name="uq_model_star_user"),
    )
    op.create_index("ix_model_stars_model_id", "model_stars", ["model_id"])
    op.create_index("ix_model_stars_user_id", "model_stars", ["user_id"])

    op.create_table(
        "model_bookmarks",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("model_id", sa.Uuid(as_uuid=True), sa.ForeignKey("models.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("model_id", "user_id", name="uq_model_bookmark_user"),
    )
    op.create_index("ix_model_bookmarks_model_id", "model_bookmarks", ["model_id"])
    op.create_index("ix_model_bookmarks_user_id", "model_bookmarks", ["user_id"])

    op.create_table(
        "model_safety_reports",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("model_id", sa.Uuid(as_uuid=True), sa.ForeignKey("models.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reporter_user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(length=48), nullable=False),
        sa.Column("severity", sa.String(length=24), nullable=False, server_default="medium"),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("artifact_filename", sa.String(length=255), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="open"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_model_safety_reports_model_id", "model_safety_reports", ["model_id"])


def downgrade() -> None:
    op.drop_index("ix_model_safety_reports_model_id", table_name="model_safety_reports")
    op.drop_table("model_safety_reports")
    op.drop_index("ix_model_bookmarks_user_id", table_name="model_bookmarks")
    op.drop_index("ix_model_bookmarks_model_id", table_name="model_bookmarks")
    op.drop_table("model_bookmarks")
    op.drop_index("ix_model_stars_user_id", table_name="model_stars")
    op.drop_index("ix_model_stars_model_id", table_name="model_stars")
    op.drop_table("model_stars")
    op.drop_column("model_artifacts", "scan_findings")
    op.drop_column("model_artifacts", "executable_safe")
    op.drop_column("model_artifacts", "scan_status")
    op.drop_column("models", "license_status")
    op.drop_column("models", "creator_name")
    op.drop_column("models", "supported_tasks")
    op.drop_column("models", "framework")
