"""In-app task assignment messages. A reminder resurfaces the original card."""
from contextlib import closing
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from database import get_connection

router = APIRouter(prefix="/assignment-messages")


def notify(conn, task_id, member_id):
    conn.execute("""
        INSERT INTO assignment_messages(task_id, recipient_id, member_id, kind, sent_on)
        VALUES (?, ?, ?, 'assigned', ?)
    """, (task_id, member_id, member_id, date.today().isoformat()))


def remind():
    today = date.today().isoformat()
    with closing(get_connection()) as conn, conn:
        return conn.execute("""
            UPDATE assignment_messages SET reminder_on=?, read_at=NULL
            WHERE kind='assigned' AND answer IS NULL AND sent_on<?
              AND (reminder_on IS NULL OR reminder_on<?)
              AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=assignment_messages.task_id
                  AND t.assigned_to=assignment_messages.member_id AND t.status!='Done')
        """, (today, today, today)).rowcount


@router.get("")
def inbox(user_id: int):
    with closing(get_connection()) as conn:
        rows = conn.execute("""
            SELECT a.*, t.title, t.status, t.description, u.name AS member,
                   s.name AS sprint, COALESCE(NULLIF(t.deadline,''),s.end_date) AS deadline
            FROM assignment_messages a
            JOIN tasks t ON t.id=a.task_id
            JOIN users u ON u.id=a.member_id
            LEFT JOIN task_sprints ts ON ts.task_id=t.id
            LEFT JOIN sprints s ON s.id=ts.sprint_id
            WHERE a.recipient_id=? AND (a.kind!='assigned' OR
                (t.assigned_to=a.member_id AND (a.answer IS NOT NULL OR t.status!='Done')))
            ORDER BY a.read_at IS NULL DESC, COALESCE(a.reminder_on,a.sent_on) DESC, a.id DESC
        """, (user_id,)).fetchall()
        return [dict(row) for row in rows]


class Reply(BaseModel):
    member_id: int
    answer: Literal["accepted", "problem"]
    note: str = Field(default="", max_length=2000)


@router.post("/{message_id}/reply")
def reply(message_id: int, data: Reply):
    note = data.note.strip() if data.answer == "problem" else ""
    if data.answer == "problem" and not note:
        raise HTTPException(422, "Sorunu kısaca açıkla.")
    with closing(get_connection()) as conn, conn:
        row = conn.execute("""
            UPDATE assignment_messages SET answer=?, note=?, read_at=CURRENT_TIMESTAMP
            WHERE id=? AND kind='assigned' AND recipient_id=? AND answer IS NULL
              AND EXISTS (SELECT 1 FROM tasks t WHERE t.id=assignment_messages.task_id
                          AND t.assigned_to=? AND t.status!='Done')
            RETURNING task_id
        """, (data.answer, note, message_id, data.member_id, data.member_id)).fetchone()
        if not row:
            raise HTTPException(409, "Bu görev için bekleyen bir yanıt yok.")
        if data.answer == "accepted":
            conn.execute("UPDATE tasks SET status='In Progress' WHERE id=? AND status='To Do'", (row[0],))
        conn.execute("""
            INSERT INTO assignment_messages(task_id, recipient_id, member_id, kind, sent_on, note)
            SELECT ?, id, ?, ?, ?, ? FROM users WHERE role='manager'
        """, (row[0], data.member_id, data.answer, date.today().isoformat(), note))
        return {"answer": data.answer}


@router.patch("/{message_id}/read")
def mark_read(message_id: int, user_id: int):
    with closing(get_connection()) as conn, conn:
        result = conn.execute("""
            UPDATE assignment_messages SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP)
            WHERE id=? AND recipient_id=?
        """, (message_id, user_id))
        if not result.rowcount:
            raise HTTPException(404, "Bildirim bulunamadı.")
        return {"read": True}
