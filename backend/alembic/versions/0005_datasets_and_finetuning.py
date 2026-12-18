"""Add dataset_versions, fine_tune_jobs, and training_checkpoints tables

Revision ID: 0005_datasets_and_finetuning
Revises: 0004_model_hub_safety
Create Date: 2026-12-18
"""

from alembic import op
import sqlalchemy as sa

revision = "0005_datasets_and_finetuning"
down_revision = "0004_model_hub_safety"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "dataset_versions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("dataset_id", sa.Uuid(as_uuid=True), sa.ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False),
        sa.Column("tag", sa.String(length=64), nullable=False),
        sa.Column("format", sa.String(length=24), nullable=False),
        sa.Column("row_count", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("avg_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sha256", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("storage_path", sa.String(length=512), nullable=False, server_default=""),
        sa.Column("validation_status", sa.String(length=24), nullable=False, server_default="warning"),
        sa.Column("validation_checks", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("columns_schema", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("created_by", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("dataset_id", "tag", name="uq_dataset_version_tag"),
    )
    op.create_index("ix_dataset_versions_dataset_id", "dataset_versions", ["dataset_id"])

    op.create_table(
        "fine_tune_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dataset_id", sa.Uuid(as_uuid=True), sa.ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dataset_version_tag", sa.String(length=64), nullable=False, server_default="v1.0.0"),
        sa.Column("job_name", sa.String(length=120), nullable=False),
        sa.Column("base_model", sa.String(length=160), nullable=False),
        sa.Column("method", sa.String(length=24), nullable=False, server_default="LoRA"),
        sa.Column("training_config", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="configured"),
        sa.Column("progress_pct", sa.Float(), nullable=False, server_default="0"),
        sa.Column("current_step", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_steps", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("logs", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("metrics_history", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("eval_metrics", sa.JSON(), nullable=True),
        sa.Column("failure_reason", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_fine_tune_jobs_owner_id", "fine_tune_jobs", ["owner_id"])
    op.create_index("ix_fine_tune_jobs_dataset_id", "fine_tune_jobs", ["dataset_id"])
    op.create_index("ix_fine_tune_jobs_status", "fine_tune_jobs", ["status"])

    op.create_table(
        "training_checkpoints",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("job_id", sa.Uuid(as_uuid=True), sa.ForeignKey("fine_tune_jobs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("step", sa.Integer(), nullable=False),
        sa.Column("storage_dir", sa.String(length=512), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_training_checkpoints_job_id", "training_checkpoints", ["job_id"])


def downgrade() -> None:
    op.drop_index("ix_training_checkpoints_job_id", table_name="training_checkpoints")
    op.drop_table("training_checkpoints")
    op.drop_index("ix_fine_tune_jobs_status", table_name="fine_tune_jobs")
    op.drop_index("ix_fine_tune_jobs_dataset_id", table_name="fine_tune_jobs")
    op.drop_index("ix_fine_tune_jobs_owner_id", table_name="fine_tune_jobs")
    op.drop_table("fine_tune_jobs")
    op.drop_index("ix_dataset_versions_dataset_id", table_name="dataset_versions")
    op.drop_table("dataset_versions")
