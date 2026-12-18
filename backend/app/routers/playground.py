import uuid

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.exceptions import NotFoundError
from app.db.session import get_db
from app.models.entities import PlaygroundConversation, User
from app.schemas.playground import PlaygroundConversationOut, PlaygroundConversationUpsert

router = APIRouter(prefix="/playground", tags=["AI Playground"])


@router.get("/conversations", response_model=list[PlaygroundConversationOut])
async def list_conversations(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(PlaygroundConversation)
        .where(PlaygroundConversation.user_id == user.id)
        .order_by(PlaygroundConversation.updated_at.desc())
        .limit(100)
    )
    rows = (await db.execute(stmt)).scalars().all()
    return [PlaygroundConversationOut.model_validate(r) for r in rows]


@router.post(
    "/conversations",
    response_model=PlaygroundConversationOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_conversation(
    payload: PlaygroundConversationUpsert,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    conv = PlaygroundConversation(
        user_id=user.id,
        title=payload.title,
        mode=payload.mode,
        model_a=payload.model_a,
        model_b=payload.model_b,
        system_prompt=payload.system_prompt,
        temperature=payload.temperature,
        max_tokens=payload.max_tokens,
        top_p=payload.top_p,
        num_ctx=payload.num_ctx,
        messages=payload.messages,
    )
    db.add(conv)
    await db.commit()
    await db.refresh(conv)
    return PlaygroundConversationOut.model_validate(conv)


@router.put("/conversations/{conversation_id}", response_model=PlaygroundConversationOut)
async def update_conversation(
    conversation_id: uuid.UUID,
    payload: PlaygroundConversationUpsert,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(PlaygroundConversation).where(
        PlaygroundConversation.id == conversation_id,
        PlaygroundConversation.user_id == user.id,
    )
    conv = (await db.execute(stmt)).scalar_one_or_none()
    if conv is None:
        raise NotFoundError("Conversation not found")

    conv.title = payload.title
    conv.mode = payload.mode
    conv.model_a = payload.model_a
    conv.model_b = payload.model_b
    conv.system_prompt = payload.system_prompt
    conv.temperature = payload.temperature
    conv.max_tokens = payload.max_tokens
    conv.top_p = payload.top_p
    conv.num_ctx = payload.num_ctx
    conv.messages = payload.messages
    await db.commit()
    await db.refresh(conv)
    return PlaygroundConversationOut.model_validate(conv)


@router.delete(
    "/conversations/{conversation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_conversation(
    conversation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(PlaygroundConversation).where(
        PlaygroundConversation.id == conversation_id,
        PlaygroundConversation.user_id == user.id,
    )
    conv = (await db.execute(stmt)).scalar_one_or_none()
    if conv is None:
        raise NotFoundError("Conversation not found")
    await db.delete(conv)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
