"""Add ollama_model_configs table

Revision ID: 0002_ollama_model_configs
Revises: 0001_initial_schema
Create Date: 2026-12-17 01:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_ollama_model_configs"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "ollama_model_configs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("model_name", sa.String(160), nullable=False, unique=True),
        sa.Column("system_prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("temperature", sa.Float(), nullable=False, server_default="0.2"),
        sa.Column("top_p", sa.Float(), nullable=False, server_default="0.9"),
        sa.Column("num_ctx", sa.Integer(), nullable=False, server_default="8192"),
        sa.Column("num_predict", sa.Integer(), nullable=False, server_default="2048"),
        sa.Column("keep_alive", sa.String(32), nullable=False, server_default="5m"),
        sa.Column("updated_by", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ollama_model_configs_model_name", "ollama_model_configs", ["model_name"])


def downgrade() -> None:
    op.drop_index("ix_ollama_model_configs_model_name", table_name="ollama_model_configs")
    op.drop_table("ollama_model_configs")
