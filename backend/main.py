
import asyncio
import logging
import re
from contextlib import asynccontextmanager, closing, suppress
from datetime import date

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Literal
from database import get_connection, init_db
from blocker_agent import analyze_dependency
import sprint_agent
import assignments


logger = logging.getLogger(__name__)
FOLLOW_UP_INTERVAL_SECONDS = 15 * 60


async def run_follow_up_loop():
    while True:
        try:
            await asyncio.to_thread(assignments.remind)
        except Exception:
            logger.exception("Could not refresh assignment reminders")
        try:
            await asyncio.to_thread(create_follow_up_notifications)
        except Exception:
            logger.exception("Could not run scheduled blocker follow-up")
        try:
            await asyncio.to_thread(sprint_agent.daily_briefing)
        except Exception:
            logger.exception("Could not prepare sprint briefing")
        await asyncio.sleep(FOLLOW_UP_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    worker = asyncio.create_task(run_follow_up_loop())
    try:
        yield
    finally:
        worker.cancel()
        with suppress(asyncio.CancelledError):
            await worker


app = FastAPI(title="AI Project Assistant", lifespan=lifespan)


init_db()
with closing(get_connection()) as db, db:
    sprint_agent.setup(db)
app.include_router(sprint_agent.router)
app.include_router(assignments.router)

# Allow frontend to communicate with backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TaskStatus(BaseModel):
    status: Literal["To Do", "In Progress", "Done"]


@app.get("/")
def home():
    return {
        "message": "AI Project Assistant API is running",
        "status": "success"
    }


# Get all users
@app.get("/users")
def get_users():
    conn = get_connection()

    try:
        users = conn.execute(
            "SELECT * FROM users ORDER BY id"
        ).fetchall()

        return [dict(user) for user in users]

    finally:
        conn.close()


# Get all tasks
@app.get("/tasks")
def get_tasks(member_id: int | None = None):
    conn = get_connection()

    try:
        tasks = conn.execute("""
            SELECT tasks.*,
                   task_dependencies.depends_on_id,
                   task_sprints.sprint_id,
                   sprints.name AS sprint_name,
                   users.name AS assigned_name,
                   users.department
            FROM tasks
            LEFT JOIN users
            ON tasks.assigned_to = users.id
            LEFT JOIN task_dependencies ON task_dependencies.task_id = tasks.id
            LEFT JOIN task_sprints ON task_sprints.task_id = tasks.id
            LEFT JOIN sprints ON sprints.id = task_sprints.sprint_id
            WHERE ? IS NULL OR tasks.assigned_to = ?
            ORDER BY tasks.id
        """, (member_id, member_id)).fetchall()

        return [dict(task) for task in tasks]

    finally:
        conn.close()


# Update task status
@app.patch("/tasks/{task_id}/status")
def update_task_status(task_id: int, data: TaskStatus):
    conn = get_connection()

    try:
        if data.status == "Done":
            sprint_agent.check_completion(conn, task_id)
        cursor = conn.execute("""
            UPDATE tasks
            SET status = ?
            WHERE id = ?
        """, (data.status, task_id))

        if cursor.rowcount == 0:
            raise HTTPException(
                status_code=404,
                detail="Task not found"
            )

        conn.commit()

        return {
            "message": "Task status updated",
            "task_id": task_id,
            "status": data.status
        }

    finally:
        conn.close()


# Dashboard statistics
@app.get("/dashboard")
def get_dashboard():
    conn = get_connection()

    try:
        total = conn.execute(
            "SELECT COUNT(*) FROM tasks"
        ).fetchone()[0]

        completed = conn.execute("""
            SELECT COUNT(*) FROM tasks
            WHERE status = 'Done'
        """).fetchone()[0]

        blocked = conn.execute("""
            SELECT COUNT(*) FROM daily_updates
            WHERE LOWER(status) = 'blocked'
        """).fetchone()[0]

        completion = round(
            completed / total * 100
        ) if total else 0

        return {
            "total_tasks": total,
            "completed_tasks": completed,
            "blocked_updates": blocked,
            "sprint_completion": completion
        }

    finally:
        conn.close()

class TaskCreate(BaseModel):
    title: str
    assigned_to: int
    description: str = ""
    deadline: str | None = None


@app.post("/tasks", status_code=201)
def create_task(data: TaskCreate):
    conn = get_connection()

    try:
        if not data.title.strip():
            raise HTTPException(
                status_code=400,
                detail="Task title cannot be empty"
            )

        user = conn.execute(
            "SELECT id FROM users WHERE id = ? AND role = 'member'",
            (data.assigned_to,)
        ).fetchone()

        if user is None:
            raise HTTPException(
                status_code=404,
                detail="Team member not found"
            )

        cursor = conn.execute("""
            INSERT INTO tasks (
                title,
                description,
                assigned_to,
                deadline,
                status
            )
            VALUES (?, ?, ?, ?, 'To Do')
        """, (
            data.title.strip(),
            data.description,
            data.assigned_to,
            data.deadline
        ))

        assignments.notify(conn, cursor.lastrowid, data.assigned_to)
        conn.commit()

        return {
            "message": "Task created successfully",
            "task_id": cursor.lastrowid
        }

    finally:
        conn.close()

# Daily update model
class DailyUpdateCreate(BaseModel):
    checked: list[int] | None = None
    user_id: int
    task_id: int
    completed_work: str
    planned_work: str
    blockers: str = ""
    status: Literal["On Track", "At Risk", "Blocked"]


# Create daily update
@app.post("/daily-updates", status_code=201)
def create_daily_update(data: DailyUpdateCreate):
    conn = get_connection()

    try:
        user = conn.execute("""
            SELECT id FROM users
            WHERE id = ? AND role = 'member'
        """, (data.user_id,)).fetchone()

        if user is None:
            raise HTTPException(
                status_code=404,
                detail="Team member not found"
            )

        task = conn.execute("""
            SELECT id FROM tasks
            WHERE id = ? AND assigned_to = ?
        """, (data.task_id, data.user_id)).fetchone()

        if task is None:
            raise HTTPException(
                status_code=400,
                detail="Task is not assigned to this member"
            )

        cursor = conn.execute("""
            INSERT INTO daily_updates (
                user_id,
                task_id,
                completed_work,
                planned_work,
                blockers,
                status,
                update_date
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            data.user_id,
            data.task_id,
            data.completed_work,
            data.planned_work,
            data.blockers,
            data.status,
            date.today().isoformat(),
        ))

        conn.execute("""
            INSERT INTO daily_update_sprints (update_id, sprint_id)
            SELECT ?, sprint_id FROM task_sprints WHERE task_id = ?
        """, (cursor.lastrowid, data.task_id))
        sprint_agent.record_answer(conn, data.task_id, cursor.lastrowid, data.checked, data.status, data.blockers)
        conn.commit()

        return {
            "message": "Daily update created successfully",
            "update_id": cursor.lastrowid
        }

    finally:
        conn.close()


# Get all daily updates
@app.get("/daily-updates")
def get_daily_updates(member_id: int | None = None):
    conn = get_connection()

    try:
        updates = conn.execute("""
            SELECT daily_updates.*,
                   users.name AS member_name,
                   users.department,
                   tasks.title AS task_title,
                   dependency_task.title AS dependency_title,
                   dependency_owner.name AS dependency_owner,
                   daily_update_sprints.sprint_id,
                   sprints.name AS sprint_name
            FROM daily_updates
            JOIN users
                ON daily_updates.user_id = users.id
            LEFT JOIN tasks
                ON daily_updates.task_id = tasks.id
            LEFT JOIN task_dependencies ON task_dependencies.task_id = tasks.id
            LEFT JOIN tasks AS dependency_task ON dependency_task.id = task_dependencies.depends_on_id
            LEFT JOIN users AS dependency_owner ON dependency_owner.id = dependency_task.assigned_to

            LEFT JOIN daily_update_sprints ON daily_update_sprints.update_id = daily_updates.id
            LEFT JOIN sprints ON sprints.id = daily_update_sprints.sprint_id
            WHERE ? IS NULL OR daily_updates.user_id = ?
            ORDER BY daily_updates.id DESC
        """, (member_id, member_id)).fetchall()

        return [dict(update) for update in updates]

    finally:
        conn.close()




def blocker_follow_up(blocker, owner, members):
    dependency = re.search(
        r"\bwaiting\s+for\s+([^.!?\n]+?)\s+from\s+([^.!?\n,;]+)",
        blocker,
        re.IGNORECASE,
    )
    if dependency:
        deliverable, reported_name = dependency.groups()
        matches = [
            name for name in members
            if name.casefold() == reported_name.strip().casefold()
        ]
        if len(matches) == 1:
            contact = matches[0]
            return contact, f"Ask {contact} when they can provide {deliverable.strip()}."

    if blocker:
        return owner, f"Ask {owner} what would resolve this blocker and when to check back."
    return owner, f"Ask {owner} what is blocking the work and what help is needed."



@app.get("/agent/blocker-analysis")
def get_blocker_analysis(member_id: int | None = None):
    members = [user["name"] for user in get_users() if user["role"] == "member"]
    updates = get_daily_updates()
    tasks = {task["id"]: task for task in get_tasks()}
    episode_ids = {}
    update_dates = {update["id"]: update["update_date"] for update in updates}
    for update in reversed(updates):
        key = (update["user_id"], update["task_id"])
        if update["task_id"] is None:
            continue
        if is_blocked_update(update):
            episode_ids.setdefault(key, update["id"])
        else:
            episode_ids.pop(key, None)

    conn = get_connection()
    try:
        resolutions = dict(conn.execute("SELECT blocker_id, resolved_update_id FROM blocker_resolutions").fetchall())

        tracking = {
            row["blocker_id"]: dict(row)
            for row in conn.execute("SELECT blocker_id, note, target_date, status FROM blocker_tracking")
        }
        responses = {
            row["blocker_id"]: dict(row)
            for row in conn.execute("SELECT blocker_id, decision, note, check_in_date FROM blocker_responses")
        }

        dependency_replies = {
            (row["blocker_id"], row["dependency_task_id"], row["user_id"]): dict(row)
            for row in conn.execute("SELECT * FROM dependency_replies")
        }

        questions = {
            (row["blocker_id"], row["dependency_task_id"]): row["question"]
            for row in conn.execute("SELECT blocker_id, dependency_task_id, question FROM dependency_questions")
        }

    finally:
        conn.close()


    today = date.today().isoformat()
    blockers = []
    risks = []
    reviewed = set()
    for update in updates:  # Newest first
        assignment = (update["user_id"], update["task_id"])
        if update["task_id"] is not None:
            if assignment in reviewed:
                continue
            reviewed.add(assignment)

        if tasks.get(update["task_id"], {}).get("status") == "Done":
            continue


        if (update["status"] or "").strip().lower() == "at risk":
            if member_id is not None and update["user_id"] != member_id:
                continue
            risks.append({
                "update_id": update["id"],
                "task_id": update["task_id"],
                "task_title": update["task_title"],
                "member_name": update["member_name"],
                "blocker": update["blockers"],
                "planned_work": update["planned_work"],
                "update_date": update["update_date"],
                "dependency_title": update["dependency_title"],
                "dependency_owner": update["dependency_owner"],
            })
            continue


        if not is_blocked_update(update):
            continue

        member = update["member_name"]
        blocker = (update["blockers"] or "").strip()
        contact, next_step = blocker_follow_up(blocker, member, members)
        blocker_id = episode_ids.get(assignment, update["id"])
        tracking_entry = tracking.get(blocker_id)
        if tracking_entry and tracking_entry["status"] == "Resolved":
            resolved_update = resolutions.get(blocker_id)
            if resolved_update is None or update["id"] <= resolved_update:
                continue
            tracking_entry = {**tracking_entry, "status": "Open"}

        response = responses.get(blocker_id)
        escalation_reason = None
        if response:
            if response["decision"] == "Manager support needed":
                escalation_reason = "The task owner requested manager support."
            elif response["check_in_date"] and response["check_in_date"] < today:
                escalation_reason = "The team check-in date has passed and the blocker is still open."
            else:
                deadline = tasks.get(update["task_id"], {}).get("deadline")
                if deadline and re.fullmatch(r"\d{4}-\d{2}-\d{2}", deadline):
                    if deadline < today or (response["check_in_date"] and deadline < response["check_in_date"]):
                        escalation_reason = "The task deadline is at risk while the blocker remains open."

        task = tasks.get(update["task_id"])
        dependency_task = tasks.get(task["depends_on_id"]) if task else None
        dependency = None
        if dependency_task:
            dependency_id = dependency_task["id"]
            owner_id = dependency_task["assigned_to"]
            reply = dependency_replies.get((blocker_id, dependency_id, owner_id))
            dependency = {
                "task_id": dependency_id,
                "task_title": dependency_task["title"],
                "owner_id": owner_id,
                "owner_name": dependency_task["assigned_name"],
                "reply": reply,
                "question": questions.get((blocker_id, dependency_id)),
            }
            if reply and not escalation_reason:
                expected = reply["expected_date"]
                deadline = task["deadline"]
                if reply["needs_manager"]:
                    escalation_reason = "The dependency owner requested manager support."
                elif expected and expected < today:
                    escalation_reason = "The dependency's expected completion date has passed."
                elif expected and deadline and re.fullmatch(r"\d{4}-\d{2}-\d{2}", deadline) and expected > deadline:
                    escalation_reason = "The dependency is expected after the blocked task's deadline."


        if member_id is not None:
            own = member_id == update["user_id"]
            linked = dependency and dependency["owner_id"] == member_id
            if not own and not linked:
                continue
            # Only expose the question and reply for the participant's role.
            reply = dependency["reply"] if linked else None
            blockers.append({
                "blocker_id": blocker_id,
                "user_id": update["user_id"],
                "task_title": update["task_title"],
                "member_name": member,
                "blocker": blocker,
                "response": response if own else None,
                "dependency": dependency if linked else None,
                "needs_reply": bool(
                    (own and (not response or (response["check_in_date"] and response["check_in_date"] <= today)))
                    or (linked and (not reply or (reply["expected_date"] and reply["expected_date"] <= today)))
                ),
            })
            continue

        blockers.append({
            "update_id": update["id"],
            "blocker_id": blocker_id,
            "opened_date": update_dates.get(blocker_id),
            "task_id": update["task_id"],
            "tracking": tracking_entry,
            "user_id": update["user_id"],
            "response": response,
            "escalation_reason": escalation_reason,
            "dependency": dependency,

            "task_title": update["task_title"],
            "member_name": member,
            "blocker": blocker,
            "update_date": update["update_date"],
            "follow_up_with": contact,
            "next_step": next_step,
        })

    return {"blockers": blockers, "risks": risks}


def is_blocked_update(update):
    return (update["status"] or "").strip().lower() == "blocked"


class BlockerTrackingInput(BaseModel):
    update_id: int | None = None
    note: str = Field(default="", max_length=2000)
    target_date: date | None = None
    status: Literal["Open", "In Progress", "Resolved"] = "Open"


@app.put("/agent/blocker-tracking/{blocker_id}")
def save_blocker_tracking(blocker_id: int, data: BlockerTrackingInput):
    conn = get_connection()
    try:
        with conn:
            result = conn.execute("""
                INSERT INTO blocker_tracking (blocker_id, note, target_date, status)
                SELECT id, ?, ?, ? FROM daily_updates
                WHERE id = ? AND LOWER(TRIM(status)) = 'blocked'
                ON CONFLICT(blocker_id) DO UPDATE SET
                    note = excluded.note,
                    target_date = excluded.target_date,
                    status = excluded.status
                RETURNING blocker_id, note, target_date, status
            """, (
                data.note.strip(),
                data.target_date.isoformat() if data.target_date else None,
                data.status,
                blocker_id,
            )).fetchone()
            if result is None:
                raise HTTPException(status_code=404, detail="Blocked update not found")
            if data.status == "Resolved":
                anchor = conn.execute("SELECT user_id, task_id FROM daily_updates WHERE id = ?", (blocker_id,)).fetchone()
                latest = conn.execute("""
                    SELECT id FROM daily_updates
                    WHERE user_id = ? AND task_id = ? ORDER BY id DESC LIMIT 1
                """, (anchor["user_id"], anchor["task_id"])).fetchone()
                if data.update_id is not None and (latest is None or latest["id"] != data.update_id):
                    raise HTTPException(status_code=409, detail="A newer report exists. Refresh the analysis before resolving")
                conn.execute("""
                    INSERT INTO blocker_resolutions (blocker_id, resolved_update_id) VALUES (?, ?)
                    ON CONFLICT(blocker_id) DO UPDATE SET resolved_update_id = excluded.resolved_update_id
                """, (blocker_id, latest["id"] if latest else blocker_id))

            return dict(result)
    finally:
        conn.close()


class BlockerResponseInput(BaseModel):
    user_id: int
    decision: Literal["Team can resolve", "Manager support needed"]
    note: str = Field(min_length=1, max_length=2000)
    check_in_date: date | None = None


@app.put("/agent/blockers/{blocker_id}/response")
def save_blocker_response(blocker_id: int, data: BlockerResponseInput):
    blocker = next(
        (item for item in get_blocker_analysis()["blockers"] if item["blocker_id"] == blocker_id),
        None,
    )
    if blocker is None:
        raise HTTPException(status_code=404, detail="Open blocker not found")
    if data.user_id != blocker["user_id"]:
        raise HTTPException(status_code=403, detail="Response must come from the task owner")

    note = data.note.strip()
    if not note or (data.decision == "Team can resolve" and data.check_in_date is None):
        raise HTTPException(status_code=422, detail="A response and a check-in date for team follow-up are required")

    conn = get_connection()
    try:
        with conn:
            conn.execute("""
                INSERT INTO blocker_responses (blocker_id, decision, note, check_in_date)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(blocker_id) DO UPDATE SET
                    decision = excluded.decision,
                    note = excluded.note,
                    check_in_date = excluded.check_in_date
            """, (
                blocker_id, data.decision, note,
                data.check_in_date.isoformat() if data.check_in_date else None,
            ))
    finally:
        conn.close()

    return {"blocker_id": blocker_id}


class ProjectDocumentationNote(BaseModel):
    category: Literal["Scope", "Decision", "Milestone", "Risk", "Lesson"]
    title: str = Field(min_length=1, max_length=160)
    details: str = Field(min_length=1, max_length=4000)


@app.post("/project-documentation/notes", status_code=201)
def create_documentation_note(data: ProjectDocumentationNote):
    title, details = data.title.strip(), data.details.strip()
    if not title or not details:
        raise HTTPException(status_code=422, detail="Title and details are required")
    conn = get_connection()
    try:
        with conn:
            cursor = conn.execute(
                "INSERT INTO project_documentation_notes (category, title, details, created_at) VALUES (?, ?, ?, ?)",
                (data.category, title, details, date.today().isoformat()),
            )
            return {"id": cursor.lastrowid}
    finally:
        conn.close()


def markdown_text(value, fallback="—"):
    value = " ".join(str(value or "").split())
    if not value:
        return fallback
    return re.sub(r"([\\`*_{}\[\]()#+.!<>|~-])", lambda match: chr(92) + match[0], value)


def get_documentation_notes():
    conn = get_connection()
    try:
        return [dict(row) for row in conn.execute("""
            SELECT id, category, title, details, created_at
            FROM project_documentation_notes ORDER BY id
        """)]
    finally:
        conn.close()


@app.get("/project-documentation")
def get_project_documentation():
    notes = get_documentation_notes()

    tasks = get_tasks()
    updates = get_daily_updates()
    blockers = get_blocker_analysis()["blockers"]
    done = sum(task["status"] == "Done" for task in tasks)
    lines = [
        "# Scrum Project | Project Documentation",
        "",
        f"Generated on {date.today().isoformat()}",
        "",
        "## Project overview",
        "",
        f"- Tasks completed: {done}/{len(tasks)}",
        f"- Daily updates recorded: {len(updates)}",
        f"- Open blockers: {len(blockers)}",
        "",
        "## Scope, decisions, milestones, risks and lessons",
        "",
    ]
    for category in ("Scope", "Decision", "Milestone", "Risk", "Lesson"):
        lines.extend([f"### {category}", ""])
        entries = [note for note in notes if note["category"] == category]
        for note in entries:
            lines.append(f"- **{markdown_text(note['title'])}** ({note['created_at']}): {markdown_text(note['details'])}")
        if not entries:
            lines.append("No entries recorded.")
        lines.append("")

    lines.extend(["## Task status", ""])
    for task in tasks:
        lines.append(
            f"- **{markdown_text(task['title'])}** — {markdown_text(task['status'])} "
            f"| Owner: {markdown_text(task['assigned_name'], 'Unassigned')} "
            f"| Deadline: {markdown_text(task['deadline'], 'Not set')}"
        )
    if not tasks:
        lines.append("No tasks recorded.")

    lines.extend(["", "## Open blockers and follow-up", ""])
    for item in blockers:
        lines.append(
            f"- **{markdown_text(item['task_title'], 'Task unavailable')}** "
            f"({markdown_text(item['member_name'])}): {markdown_text(item['blocker'], 'No details provided')}"
        )
        response = item["response"]
        if response:
            lines.append(f"  - Owner response: {markdown_text(response['decision'])} — {markdown_text(response['note'])}")
            if response["check_in_date"]:
                lines.append(f"  - Check-in: {response['check_in_date']}")
        else:
            lines.append("  - Awaiting the task owner's response.")
        if item["escalation_reason"]:
            lines.append(f"  - Escalation: {markdown_text(item['escalation_reason'])}")
        dependency = item["dependency"]
        if dependency:
            lines.append(
                f"  - Waiting on: {markdown_text(dependency['task_title'])} "
                f"({markdown_text(dependency['owner_name'], 'Unassigned')})"
            )
            if dependency["reply"]:
                reply = dependency["reply"]
                lines.append(f"  - Dependency reply: {markdown_text(reply['note'])}")
                if reply["expected_date"]:
                    lines.append(f"  - Expected completion: {reply['expected_date']}")
        tracking = item["tracking"]
        if tracking:
            lines.append(
                f"  - Tracking: {markdown_text(tracking['status'])} "
                f"| Target: {markdown_text(tracking['target_date'], 'Not set')} "
                f"| Note: {markdown_text(tracking['note'])}"
            )
    if not blockers:
        lines.append("No open blockers.")

    lines.extend(["", "## Scrum diary", ""])
    if not updates:
        lines.append("No daily updates recorded.")
    grouped = {}
    for update in updates:
        grouped.setdefault(update["update_date"] or "", []).append(update)
    for day, entries in sorted(grouped.items(), reverse=True):
        lines.extend([f"### {markdown_text(day, 'Date unavailable')}", ""])
        for update in entries:
            lines.extend([
                f"- **{markdown_text(update['member_name'])}** · {markdown_text(update['task_title'], 'Task unavailable')} · {markdown_text(update['status'])}",
                f"  - Completed: {markdown_text(update['completed_work'])}",
                f"  - Planned: {markdown_text(update['planned_work'])}",
                f"  - Blockers: {markdown_text(update['blockers'], 'None reported')}",
            ])
        lines.append("")
    archive = {}
    for update in updates:
        day = update["update_date"] or ""
        archive.setdefault(day, {"date": day, "updates": [], "notes": []})["updates"].append(update)
    for note in notes:
        day = note["created_at"]
        archive.setdefault(day, {"date": day, "updates": [], "notes": []})["notes"].append(note)

    return {
        "markdown": "\n".join(lines).rstrip() + "\n",
        "archive": [archive[day] for day in sorted(archive, reverse=True)],
    }


@app.get("/project-documentation/report")
def get_documentation_report(
    kind: Literal["sprint", "project"],
    start: date | None = None,
    end: date | None = None,
    sprint_id: int | None = None,
):
    sprint = next((item for item in get_sprints() if item["id"] == sprint_id), None) if sprint_id is not None else None
    if sprint_id is not None and (kind != "sprint" or sprint is None):
        raise HTTPException(status_code=404, detail="Sprint not found")
    if sprint:
        start = date.fromisoformat(sprint["start_date"])
        end = min(date.fromisoformat(sprint["end_date"]), date.today())

    if kind == "sprint" and (start is None or end is None or start > end or end > date.today()):
        raise HTTPException(status_code=422, detail="Select a sprint date range ending today or earlier")

    notes = get_documentation_notes()
    updates = get_daily_updates()
    lines = ["# Sprint-end report" if kind == "sprint" else "# Project closeout report", ""]
    if kind == "sprint":
        first, last = start.isoformat(), end.isoformat()
        if sprint:
            lines.extend([f"Sprint: {markdown_text(sprint['name'])}", f"Goal: {markdown_text(sprint['goal'], 'Not recorded')}", ""])
        lines.extend([f"Period: {first} to {last} (inclusive)", ""])
        if sprint:
            lines.extend(["Daily updates are scoped to this sprint. Project notes are shared and filtered by date.", ""])
        notes = [note for note in notes if first <= note["created_at"] <= last]
        through_end = [
            update for update in updates
            if update["update_date"] and update["update_date"] <= last
            and (sprint is None or update["sprint_id"] == sprint["id"])
        ]
        updates = [update for update in through_end if first <= update["update_date"]]

    else:
        through_end = updates
        tasks = get_tasks()
        done = sum(task["status"] == "Done" for task in tasks)
        lines.extend([f"Snapshot: {date.today().isoformat()} · Tasks marked Done: {done}/{len(tasks)}", ""])

    latest = {}
    open_since = {}
    resolved = {}
    for update in reversed(through_end):
        key = (update["user_id"], update["task_id"]) if update["task_id"] is not None else ("update", update["id"])
        latest[key] = update
        if is_blocked_update(update):
            open_since[key] = update
            resolved.pop(key, None)
        elif key in open_since:
            resolved[key] = update
            del open_since[key]

    def source(update):
        title = markdown_text(update["task_title"], "Task unavailable")
        member = markdown_text(update["member_name"])
        return f"**{title}** ({member}, {update['update_date'] or 'date unavailable'})"

    if kind == "project":
        current_alerts = get_blocker_analysis()
        open_ids = {item["update_id"] for item in current_alerts["blockers"]}
        risk_ids = {item["update_id"] for item in current_alerts["risks"]}
    else:
        open_ids = {update["id"] for update in open_since.values()}
        risk_ids = {update["id"] for update in latest.values() if (update["status"] or "").strip().lower() == "at risk"}

    decisions = [note for note in notes if note["category"] == "Decision"]
    lines.extend([
        "## Executive summary", "",
        f"- Daily updates in scope: {len(updates)}",
        f"- Recorded decisions in scope: {len(decisions)}",
        f"- Open blockers at period end: {len(open_ids)}",
    ])
    if kind == "sprint":
        lines.extend(["", "Status at sprint end reflects the latest dated team reports. Task-board status history is unavailable."])

    def section(title, entries):
        lines.extend(["", f"## {title}", ""])
        lines.extend(f"- {entry}" for entry in entries)
        if not entries:
            lines.append("No records in this section.")

    section("Completed work reported", list(dict.fromkeys(
        f"{source(update)}: {markdown_text(update['completed_work'])}"
        for update in updates if (update["completed_work"] or "").strip()
    )))
    section("Decisions and rationale", [
        f"**{markdown_text(note['title'])}** ({note['created_at']}): {markdown_text(note['details'])}"
        for note in decisions
    ])
    for category, title in (("Scope", "Scope"), ("Milestone", "Milestones"), ("Risk", "Recorded risks"), ("Lesson", "Lessons learned")):
        section(title, [
            f"**{markdown_text(note['title'])}** ({note['created_at']}): {markdown_text(note['details'])}"
            for note in notes if note["category"] == category
        ])

    section("Open blockers and risks reported", [
        f"{source(update)}: {markdown_text(update['blockers'], 'No details provided')}"
        for update in latest.values()
        if update["id"] in open_ids or update["id"] in risk_ids
    ])
    section("Blockers cleared in scope", [
        f"{source(update)}: Latest report changed to {markdown_text(update['status'], 'status unavailable')}."
        for update in resolved.values()
        if kind == "project" or first <= (update["update_date"] or "") <= last
    ])
    if kind == "project":
        section("Final task status", [
            f"**{markdown_text(task['title'])}** — {markdown_text(task['status'])}"
            for task in tasks
        ])
    section("Next steps from latest reports in scope", [
        f"{source(update)}: {markdown_text(update['planned_work'])}"
        for update in latest.values()
        if (update["planned_work"] or "").strip()
        and (kind == "project" or first <= (update["update_date"] or "") <= last)
    ])
    return {"markdown": "\n".join(lines) + "\n"}


class TaskDependencyInput(BaseModel):
    depends_on_id: int | None = None


@app.put("/tasks/{task_id}/dependency")
def set_task_dependency(task_id: int, data: TaskDependencyInput):
    conn = get_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            return write_task_dependency(conn, task_id, data.depends_on_id)
    finally:
        conn.close()


def write_task_dependency(conn, task_id, depends_on_id):
    if conn.execute("SELECT id FROM tasks WHERE id = ?", (task_id,)).fetchone() is None:
        raise HTTPException(status_code=404, detail="Task not found")
    parent = depends_on_id
    if parent is None:
        conn.execute("DELETE FROM task_dependencies WHERE task_id = ?", (task_id,))
        return {"depends_on_id": None}
    if conn.execute("SELECT id FROM tasks WHERE id = ?", (parent,)).fetchone() is None:
        raise HTTPException(status_code=404, detail="Dependency task not found")
    links = dict(conn.execute("SELECT task_id, depends_on_id FROM task_dependencies").fetchall())
    visited = {task_id}
    while parent is not None:
        if parent in visited:
            raise HTTPException(status_code=400, detail="This dependency would create a cycle")
        visited.add(parent)
        parent = links.get(parent)
    conn.execute("""
        INSERT INTO task_dependencies (task_id, depends_on_id) VALUES (?, ?)
        ON CONFLICT(task_id) DO UPDATE SET depends_on_id = excluded.depends_on_id
    """, (task_id, depends_on_id))
    return {"depends_on_id": depends_on_id}


class DependencyReplyInput(BaseModel):
    user_id: int
    dependency_task_id: int
    note: str = Field(min_length=1, max_length=2000)
    expected_date: date | None = None
    needs_manager: bool = False


@app.put("/agent/blockers/{blocker_id}/dependency-reply")
def save_dependency_reply(blocker_id: int, data: DependencyReplyInput):
    item = next((item for item in get_blocker_analysis()["blockers"] if item["blocker_id"] == blocker_id), None)
    dependency = item["dependency"] if item else None
    if not dependency or dependency["task_id"] != data.dependency_task_id:
        raise HTTPException(status_code=404, detail="Active dependency question not found")
    if dependency["owner_id"] != data.user_id:
        raise HTTPException(status_code=403, detail="The dependency owner must answer this question")
    note = data.note.strip()
    if not note or (data.expected_date is None and not data.needs_manager):
        raise HTTPException(status_code=422, detail="Enter an update and an expected date, or request manager support")

    conn = get_connection()
    try:
        with conn:
            conn.execute("""
                INSERT INTO dependency_replies
                    (blocker_id, dependency_task_id, user_id, note, expected_date, needs_manager)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(blocker_id, dependency_task_id, user_id) DO UPDATE SET
                    note = excluded.note,
                    expected_date = excluded.expected_date,
                    needs_manager = excluded.needs_manager
            """, (
                blocker_id, data.dependency_task_id, data.user_id, note,
                data.expected_date.isoformat() if data.expected_date else None, data.needs_manager,
            ))
    finally:
        conn.close()
    return {"blocker_id": blocker_id}


class SprintInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    goal: str = Field(default="", max_length=1000)
    start_date: date
    end_date: date


class SprintAssignment(BaseModel):
    sprint_id: int | None = None


@app.get("/sprints")
def get_sprints():
    conn = get_connection()
    try:
        rows = conn.execute("""
            SELECT sprints.*, COUNT(task_sprints.task_id) AS task_count
            FROM sprints LEFT JOIN task_sprints ON task_sprints.sprint_id = sprints.id
            GROUP BY sprints.id ORDER BY start_date DESC, sprints.id DESC
        """).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.post("/sprints", status_code=201)
def create_sprint(data: SprintInput):
    name = data.name.strip()
    if not name or data.start_date > data.end_date:
        raise HTTPException(status_code=422, detail="Enter a name and a valid date range")
    conn = get_connection()
    try:
        with conn:
            row = conn.execute("""
                INSERT INTO sprints (name, goal, start_date, end_date)
                VALUES (?, ?, ?, ?) RETURNING *
            """, (name, data.goal.strip(), data.start_date.isoformat(), data.end_date.isoformat())).fetchone()
            return dict(row)
    finally:
        conn.close()


@app.put("/tasks/{task_id}/sprint")
def assign_task_sprint(task_id: int, data: SprintAssignment):
    conn = get_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT id FROM tasks WHERE id = ?", (task_id,)).fetchone() is None:
                raise HTTPException(status_code=404, detail="Task not found")
            if data.sprint_id is None:
                conn.execute("DELETE FROM task_sprints WHERE task_id = ?", (task_id,))
            else:
                if conn.execute("SELECT id FROM sprints WHERE id = ?", (data.sprint_id,)).fetchone() is None:
                    raise HTTPException(status_code=404, detail="Sprint not found")
                conn.execute("""
                    INSERT INTO task_sprints (task_id, sprint_id) VALUES (?, ?)
                    ON CONFLICT(task_id) DO UPDATE SET sprint_id = excluded.sprint_id
                """, (task_id, data.sprint_id))
            return {"sprint_id": data.sprint_id}
    finally:
        conn.close()


def create_follow_up_notifications():
    today = date.today().isoformat()
    blockers = get_blocker_analysis()["blockers"]
    if not blockers:
        return 0
    managers = [user["id"] for user in get_users() if user["role"] == "manager"]
    events = []

    for item in blockers:
        blocker_id = item["blocker_id"]
        task = item["task_title"] or "Task unavailable"
        opened = item["opened_date"]
        owner_reply = item["response"]
        if not owner_reply and opened and opened < today:
            events.append((blocker_id, item["user_id"], "owner-response", today, task, "Please reply to the open blocker question."))
        elif owner_reply and owner_reply["check_in_date"] and owner_reply["check_in_date"] <= today:
            events.append((blocker_id, item["user_id"], "team-check-in", today, task, "The team check-in is due. Please confirm the blocker status."))

        dependency = item["dependency"]
        if dependency and dependency["owner_id"]:
            reply = dependency["reply"]
            if not reply and opened and opened < today:
                events.append((blocker_id, dependency["owner_id"], f"dependency-response:{dependency['task_id']}", today, task,
                               f"Please respond with a status and expected completion date for {dependency['task_title']}."))
            elif reply and reply["expected_date"] and reply["expected_date"] <= today:
                events.append((blocker_id, dependency["owner_id"], f"dependency-check-in:{dependency['task_id']}", today, task,
                               f"Please confirm whether {dependency['task_title']} is ready."))

        if item["escalation_reason"]:
            events.extend(
                (blocker_id, manager, "manager-escalation", today, task, item["escalation_reason"])
                for manager in managers
            )

    if not events:
        return 0
    conn = get_connection()
    try:
        with conn:
            inserted = conn.executemany("""
                INSERT INTO follow_up_notifications
                    (blocker_id, recipient_id, kind, notification_date, task_title, message)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(blocker_id, recipient_id, kind, notification_date) DO NOTHING
            """, events)
            return inserted.rowcount
    finally:
        conn.close()


class MessageInput(BaseModel):
    sender_id: int
    recipient_id: int
    body: str = Field(min_length=1, max_length=2000)


@app.get("/messages")
def get_messages(user_id: int):
    conn = get_connection()
    try:
        rows = conn.execute("""
            SELECT * FROM direct_messages
            WHERE sender_id = ? OR recipient_id = ? ORDER BY id
        """, (user_id, user_id)).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.post("/messages", status_code=201)
def send_message(data: MessageInput):
    body = data.body.strip()
    if not body or data.sender_id == data.recipient_id:
        raise HTTPException(400, "Choose another person and enter a message.")
    conn = get_connection()
    try:
        with conn:
            if conn.execute("SELECT COUNT(*) FROM users WHERE id IN (?, ?)",
                            (data.sender_id, data.recipient_id)).fetchone()[0] != 2:
                raise HTTPException(404, "Unknown participant")
            row = conn.execute("""
                INSERT INTO direct_messages (sender_id, recipient_id, body)
                VALUES (?, ?, ?) RETURNING *
            """, (data.sender_id, data.recipient_id, body)).fetchone()
            return dict(row)
    finally:
        conn.close()


@app.patch("/messages/read")
def mark_messages_read(recipient_id: int, sender_id: int, through_id: int):
    conn = get_connection()
    try:
        with conn:
            result = conn.execute("""
                UPDATE direct_messages SET read_at = CURRENT_TIMESTAMP
                WHERE recipient_id = ? AND sender_id = ? AND id <= ? AND read_at IS NULL
            """, (recipient_id, sender_id, through_id))
            return {"updated": result.rowcount}
    finally:
        conn.close()


@app.get("/follow-up/notifications")
def get_follow_up_notifications(recipient_id: int):
    conn = get_connection()
    try:
        rows = conn.execute("""
            SELECT id, task_title, message, kind, notification_date, read_at
            FROM follow_up_notifications WHERE recipient_id = ?
            ORDER BY id DESC
        """, (recipient_id,)).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.patch("/follow-up/notifications/{notification_id}/read")
def read_follow_up_notification(notification_id: int, recipient_id: int):
    conn = get_connection()
    try:
        with conn:
            row = conn.execute("""
                UPDATE follow_up_notifications
                SET read_at = COALESCE(read_at, datetime('now', 'localtime'))
                WHERE id = ? AND recipient_id = ? RETURNING read_at
            """, (notification_id, recipient_id)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Notification not found")
            return dict(row)
    finally:
        conn.close()


def current_blocker(blocker_id):
    item = next((item for item in get_blocker_analysis()["blockers"] if item["blocker_id"] == blocker_id), None)
    if item is None or item["task_id"] is None:
        raise HTTPException(status_code=404, detail="Active task blocker not found")
    return item


@app.post("/agent/blockers/{blocker_id}/suggest-dependency")
def suggest_dependency(blocker_id: int):
    item = current_blocker(blocker_id)
    tasks = get_tasks()
    task = next((task for task in tasks if task["id"] == item["task_id"]), None)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    linked = item["dependency"]
    candidates = [
        entry for entry in tasks
        if entry["id"] != task["id"] and entry["assigned_to"] is not None
        and (linked is None or entry["id"] == linked["task_id"])
    ]
    candidates.sort(key=lambda entry: (entry["sprint_id"] != task["sprint_id"], entry["status"] == "Done"))
    public_candidates = [{"id": entry["id"], "title": entry["title"][:160]} for entry in candidates[:18]]
    fallback = {
        "source": "rules",
        "task_id": linked["task_id"] if linked and linked["owner_id"] else None,
        "task_title": linked["task_title"] if linked and linked["owner_id"] else None,
        "reason": "Using the recorded dependency." if linked and linked["owner_id"] else "No assigned dependency could be verified from local rules.",
        "question": (
            "What is still needed for this task and when can it be ready?"
            if linked and linked["owner_id"]
            else "Which task or deliverable are you waiting for?"
        ),
    }
    result = analyze_dependency(
        {"title": task["title"][:160], "description": item["blocker"][:1200], "linked_task_id": linked["task_id"] if linked else None},
        public_candidates,
        fallback,
    )
    return {**result, "update_id": item["update_id"]}


class DependencyApproval(BaseModel):
    update_id: int
    task_id: int
    question: str = Field(min_length=1, max_length=500)


@app.put("/agent/blockers/{blocker_id}/dependency-question")
def approve_dependency_question(blocker_id: int, data: DependencyApproval):
    item = current_blocker(blocker_id)
    if item["update_id"] != data.update_id:
        raise HTTPException(status_code=409, detail="A newer report exists. Run the analysis again")
    question = data.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Enter a follow-up question")
    conn = get_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            latest = conn.execute("""
                SELECT id FROM daily_updates WHERE user_id = ? AND task_id = ? ORDER BY id DESC LIMIT 1
            """, (item["user_id"], item["task_id"])).fetchone()
            if latest is None or latest["id"] != data.update_id:
                raise HTTPException(status_code=409, detail="A newer report exists. Run the analysis again")
            existing = conn.execute("SELECT depends_on_id FROM task_dependencies WHERE task_id = ?", (item["task_id"],)).fetchone()
            if existing and existing["depends_on_id"] != data.task_id:
                raise HTTPException(status_code=409, detail="The task already has a different dependency")
            owner = conn.execute("SELECT assigned_to FROM tasks WHERE id = ?", (data.task_id,)).fetchone()
            if owner is None or owner["assigned_to"] is None:
                raise HTTPException(status_code=422, detail="Choose a dependency with an assigned owner")
            write_task_dependency(conn, item["task_id"], data.task_id)
            conn.execute("""
                INSERT INTO dependency_questions (blocker_id, dependency_task_id, question)
                VALUES (?, ?, ?)
                ON CONFLICT(blocker_id, dependency_task_id) DO UPDATE SET question = excluded.question
            """, (blocker_id, data.task_id, question))
    finally:
        conn.close()
    return {"question": question}

