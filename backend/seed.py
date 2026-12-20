
from database import get_connection, init_db


def seed_data():
    init_db()
    conn = get_connection()

    try:
        cursor = conn.cursor()

        # Create sample users
        users = [
            ("Project Manager", "manager", "Management"),
            ("Elif", "member", "Frontend"),
            ("Mert", "member", "Backend"),
            ("Zeynep", "member", "Data")
        ]

        for name, role, department in users:
            cursor.execute("""
                INSERT INTO users (name, role, department)
                SELECT ?, ?, ?
                WHERE NOT EXISTS (
                    SELECT 1 FROM users WHERE name = ?
                )
            """, (name, role, department, name))

        # Get user IDs
        cursor.execute("SELECT id, name FROM users")
        user_ids = {
            row["name"]: row["id"]
            for row in cursor.fetchall()
        }

        # Create sample tasks
        tasks = [
            (
                "Design login page",
                "Create the login page interface.",
                user_ids["Elif"],
                "2026-12-07",
                "In Progress"
            ),
            (
                "Develop login API",
                "Develop the backend login endpoint.",
                user_ids["Mert"],
                "2026-12-09",
                "To Do"
            ),
            (
                "Prepare database tables",
                "Create the required database tables.",
                user_ids["Zeynep"],
                "2026-12-05",
                "Done"
            )
        ]

        for task in tasks:
            cursor.execute("""
                INSERT INTO tasks (
                    title,
                    description,
                    assigned_to,
                    deadline,
                    status
                )
                SELECT ?, ?, ?, ?, ?
                WHERE NOT EXISTS (
                    SELECT 1 FROM tasks WHERE title = ?
                )
            """, (*task, task[0]))

        conn.commit()

        cursor.execute("SELECT COUNT(*) FROM users")
        user_count = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM tasks")
        task_count = cursor.fetchone()[0]

        print("Sample data added successfully.")
        print(f"Total users: {user_count}")
        print(f"Total tasks: {task_count}")

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


if __name__ == "__main__":
    seed_data()
