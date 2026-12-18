"""Add playground_conversations table

Revision ID: 0003_playground_conversations
Revises: 0002_ollama_model_configs
Create Date: 2026-12-17
"""

from alembic import op
import sqlalchemy as sa

revision = "0003_playground_conversations"
down_revision = "0002_ollama_model_configs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "playground_conversations",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=160), nullable=False, server_default="New Conversation"),
        sa.Column("mode", sa.String(length=16), nullable=False, server_default="single"),
        sa.Column("model_a", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("model_b", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("system_prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("temperature", sa.Float(), nullable=False, server_default="0.2"),
        sa.Column("max_tokens", sa.Integer(), nullable=False, server_default="2048"),
        sa.Column("top_p", sa.Float(), nullable=False, server_default="0.9"),
        sa.Column("num_ctx", sa.Integer(), nullable=False, server_default="8192"),
        sa.Column("messages", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_playground_conversations_user_id", "playground_conversations", ["user_id"])
    op.create_index("ix_playground_conversations_updated_at", "playground_conversations", ["updated_at"])


def downgrade() -> None:
    op.drop_index("ix_playground_conversations_updated_at", table_name="playground_conversations")
    op.drop_index("ix_playground_conversations_user_id", table_name="playground_conversations")
    op.drop_table("playground_conversations")
