
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "project.db"


def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_connection()

    try:
        cursor = conn.cursor()

        # Users table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                role TEXT NOT NULL,
                department TEXT
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS direct_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender_id INTEGER NOT NULL REFERENCES users(id),
                recipient_id INTEGER NOT NULL REFERENCES users(id),
                body TEXT NOT NULL,
                sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                read_at TEXT,
                CHECK (sender_id <> recipient_id)
            )
        """)

        # Tasks table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT,
                assigned_to INTEGER,
                deadline TEXT,
                status TEXT DEFAULT 'To Do',
                FOREIGN KEY (assigned_to) REFERENCES users(id)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS assignment_messages (
                id INTEGER PRIMARY KEY,
                task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                recipient_id INTEGER NOT NULL REFERENCES users(id),
                member_id INTEGER NOT NULL REFERENCES users(id),
                kind TEXT NOT NULL CHECK (kind IN ('assigned','accepted','problem')),
                sent_on TEXT NOT NULL,
                reminder_on TEXT,
                read_at TEXT,
                answer TEXT,
                note TEXT NOT NULL DEFAULT '',
                UNIQUE(task_id, recipient_id, kind)
            )
        """)

        # Daily updates table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS daily_updates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                task_id INTEGER,
                completed_work TEXT,
                planned_work TEXT,
                blockers TEXT,
                status TEXT,
                update_date TEXT DEFAULT CURRENT_DATE,
                FOREIGN KEY (user_id) REFERENCES users(id),
                FOREIGN KEY (task_id) REFERENCES tasks(id)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS blocker_tracking (
                blocker_id INTEGER PRIMARY KEY,
                note TEXT NOT NULL DEFAULT '',
                target_date TEXT,
                status TEXT NOT NULL CHECK (status IN ('Open', 'In Progress', 'Resolved')),
                FOREIGN KEY (blocker_id) REFERENCES daily_updates(id)
            )
        """)


        cursor.execute("""
            CREATE TABLE IF NOT EXISTS blocker_responses (
                blocker_id INTEGER PRIMARY KEY REFERENCES daily_updates(id),
                decision TEXT NOT NULL CHECK (decision IN ('Team can resolve', 'Manager support needed')),
                note TEXT NOT NULL,
                check_in_date TEXT
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS project_documentation_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                details TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_DATE
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS task_dependencies (
                task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
                depends_on_id INTEGER NOT NULL REFERENCES tasks(id),
                CHECK (task_id <> depends_on_id)
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS dependency_replies (
                blocker_id INTEGER NOT NULL REFERENCES daily_updates(id),
                dependency_task_id INTEGER NOT NULL REFERENCES tasks(id),
                user_id INTEGER NOT NULL REFERENCES users(id),
                note TEXT NOT NULL,
                expected_date TEXT,
                needs_manager INTEGER NOT NULL CHECK (needs_manager IN (0, 1)),
                PRIMARY KEY (blocker_id, dependency_task_id, user_id)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sprints (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                goal TEXT NOT NULL DEFAULT '',
                start_date TEXT NOT NULL,
                end_date TEXT NOT NULL,
                CHECK (start_date <= end_date)
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS task_sprints (
                task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
                sprint_id INTEGER NOT NULL REFERENCES sprints(id)
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS daily_update_sprints (
                update_id INTEGER PRIMARY KEY REFERENCES daily_updates(id),
                sprint_id INTEGER NOT NULL REFERENCES sprints(id)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS follow_up_notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                blocker_id INTEGER NOT NULL REFERENCES daily_updates(id),
                recipient_id INTEGER NOT NULL REFERENCES users(id),
                kind TEXT NOT NULL,
                notification_date TEXT NOT NULL,
                task_title TEXT NOT NULL,
                message TEXT NOT NULL,
                read_at TEXT,
                UNIQUE (blocker_id, recipient_id, kind, notification_date)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS dependency_questions (
                blocker_id INTEGER NOT NULL REFERENCES daily_updates(id),
                dependency_task_id INTEGER NOT NULL REFERENCES tasks(id),
                question TEXT NOT NULL,
                PRIMARY KEY (blocker_id, dependency_task_id)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS blocker_resolutions (
                blocker_id INTEGER PRIMARY KEY REFERENCES daily_updates(id),
                resolved_update_id INTEGER NOT NULL REFERENCES daily_updates(id)
            )
        """)

        cursor.execute("""
            INSERT OR IGNORE INTO blocker_resolutions (blocker_id, resolved_update_id)
            SELECT tracking.blocker_id, (
                SELECT MAX(report.id) FROM daily_updates AS report
                WHERE report.user_id = anchor.user_id AND report.task_id IS anchor.task_id
            )
            FROM blocker_tracking AS tracking
            JOIN daily_updates AS anchor ON anchor.id = tracking.blocker_id
            WHERE tracking.status = 'Resolved'
        """)
        conn.commit()
        print("Database created successfully.")

    finally:
        conn.close()


if __name__ == "__main__":
    init_db()
