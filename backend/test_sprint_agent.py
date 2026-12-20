import io
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

from docx import Document
from fastapi import HTTPException
import database
import assignments
import sprint_agent as agent


class SprintTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        db = patch.object(database, "DB_PATH", Path(tmp.name) / "demo.db")
        db.start()
        self.addCleanup(db.stop)
        import main
        self.main = main
        database.init_db()
        self.conn = database.get_connection()
        self.addCleanup(self.conn.close)
        agent.setup(self.conn)
        self.conn.executescript("""
            INSERT INTO users(name,role,department) VALUES
            ('Manager','manager','Management'),('Elif','member','Frontend'),('Mert','member','Backend');
        """)
        self.today = date.today()
        self.conn.execute("INSERT INTO sprints(name,start_date,end_date) VALUES (?,?,?)",
                          ("Demo", self.today.isoformat(), (self.today + timedelta(days=2)).isoformat()))
        self.conn.commit()
        text = "Karar: Mobil öncelikli.\nElif: Form | Arayüz, mobil test\nMert: API | Log, doğrulama"
        draft = agent.preview(agent.PlanText(text=text))
        self.plan = agent.Publish(sprint_id=1, text=text, **draft)

    def test_workflow(self):
        self.assertEqual(agent.publish(self.plan)["count"], 2)
        self.assertEqual(len(assignments.inbox(2)), 1)
        self.assertEqual(assignments.inbox(3)[0]["sprint"], "Demo")
        self.assertEqual(assignments.inbox(2)[0]["deadline"], (self.today + timedelta(days=2)).isoformat())
        self.assertIn("Mobil", agent.plans()[0]["decisions"])
        self.assertEqual(len(agent.questions(2)), 1)
        self.assertTrue(agent.questions(2)[0]["needs_reply"])
        self.assertIsNone(agent.briefings()["entries"][0]["percent"])
        with self.assertRaises(HTTPException):
            self.main.update_task_status(1, self.main.TaskStatus(status="Done"))
        reply = self.main.DailyUpdateCreate(user_id=2, task_id=1, completed_work="Arayüzü tamamladım.",
            planned_work="Mobil testi yapacağım.", status="Blocked", blockers="Test cihazı yok.", checked=[0])
        self.main.create_daily_update(reply)
        report = agent.briefings()["entries"]
        self.assertEqual(report[0]["percent"], 50)
        self.assertEqual(report[0]["missing"], ["mobil test"])
        self.assertEqual(report[0]["blockers"], "Test cihazı yok.")
        self.assertEqual(report[0]["completed_work"], "Arayüzü tamamladım.")
        self.assertTrue(report[1]["needs_reply"])
        self.assertFalse(agent.questions(2)[0]["needs_reply"])
        self.assertEqual(len(self.main.get_blocker_analysis(2)["blockers"]), 1)
        tomorrow = self.today + timedelta(days=1)
        with patch.object(agent, "date") as clock, patch.object(self.main, "date") as main_clock:
            clock.today.return_value = main_clock.today.return_value = tomorrow
            self.assertTrue(agent.questions(2)[0]["needs_reply"])
            self.main.create_daily_update(reply.model_copy(update={
                "checked":[0,1], "status":"On Track", "blockers":"", "completed_work":"Test done"}))
            result = agent.briefings()["entries"][0]
            self.assertEqual((result["percent"],result["delta"],result["task_status"]), (100,1,"Done"))
            self.assertEqual(agent.briefings(self.today)["entries"][0]["percent"], 50)
            self.assertFalse(self.main.get_blocker_analysis(2)["blockers"])

    def test_rollback(self):
        self.plan.tasks[-1].owner = 1
        with self.assertRaises(HTTPException):
            agent.publish(self.plan)
        self.assertEqual(self.main.get_tasks(), [])
        self.assertFalse(assignments.inbox(2))
        self.plan.tasks[-1].owner = 3
        agent.publish(self.plan)
        with self.assertRaises(HTTPException):
            agent.publish(self.plan)
        self.assertEqual(len(self.main.get_tasks()), 2)

    def test_assignment_accept(self):
        self.main.create_task(self.main.TaskCreate(title="Design", assigned_to=2, deadline="2030-02-01"))
        card = assignments.inbox(2)[0]
        self.assertEqual(card["deadline"], "2030-02-01")
        self.assertFalse(assignments.inbox(3))
        self.assertFalse(assignments.inbox(1))
        with self.assertRaises(HTTPException):
            assignments.reply(card["id"], assignments.Reply(member_id=3, answer="accepted"))
        response = assignments.Reply(member_id=2, answer="accepted")
        assignments.reply(card["id"], response)
        with self.assertRaises(HTTPException):
            assignments.reply(card["id"], response)
        self.assertEqual(self.main.get_tasks(2)[0]["status"], "In Progress")
        self.assertEqual([m["kind"] for m in assignments.inbox(1)], ["accepted"])
        with patch.object(assignments, "date") as clock:
            clock.today.return_value = self.today + timedelta(days=1)
            self.assertEqual(assignments.remind(), 0)

    def test_assignment_problem_and_reminder(self):
        self.main.create_task(self.main.TaskCreate(title="Test", assigned_to=2))
        card = assignments.inbox(2)[0]
        assignments.mark_read(card["id"], 2)
        self.assertEqual(assignments.remind(), 0)
        with patch.object(assignments, "date") as clock:
            clock.today.return_value = self.today + timedelta(days=1)
            self.assertEqual(assignments.remind(), 1)
            self.assertEqual(assignments.remind(), 0)
            self.assertIsNone(assignments.inbox(2)[0]["read_at"])
            with self.assertRaises(HTTPException):
                assignments.reply(card["id"], assignments.Reply(member_id=2, answer="problem", note=" "))
            assignments.reply(card["id"], assignments.Reply(member_id=2, answer="problem", note="Need device"))
            self.assertEqual(assignments.inbox(1)[0]["note"], "Need device")
            self.assertEqual(assignments.inbox(1)[0]["kind"], "problem")
            clock.today.return_value = self.today + timedelta(days=2)
            self.assertEqual(assignments.remind(), 0)

    def test_free_text(self):
        result = agent.preview(agent.PlanText(text="Elif frontend tasarımını yapacak, Mert API yazacak."))
        self.assertEqual([task['owner'] for task in result['tasks']], [2, 3])

    def test_files(self):
        stream = io.BytesIO()
        document = Document()
        document.add_paragraph(self.plan.text)
        document.save(stream)
        self.assertEqual(agent.extract_text("a.docx", stream.getvalue())["text"], self.plan.text)
        self.assertEqual(agent.extract_text("a.md", self.plan.text.encode())["text"], self.plan.text)
        with self.assertRaises(HTTPException):
            agent.extract_text("empty.pdf", b"")
