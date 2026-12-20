import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import database


class ProfileTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = patch.object(database, "DB_PATH", Path(temp.name) / "test.db")
        path.start()
        self.addCleanup(path.stop)
        import main
        self.api = main
        database.init_db()
        conn = database.get_connection()
        self.addCleanup(conn.close)
        self.conn = conn
        conn.executescript("""
            INSERT INTO users (name, role) VALUES
                ('PM','manager'), ('A','member'), ('B','member'), ('C','member');
            INSERT INTO tasks (title, assigned_to) VALUES ('A task',2), ('B task',3), ('C task',4);
            INSERT INTO task_dependencies VALUES (1,2);
            INSERT INTO daily_updates (user_id,task_id,status,update_date) VALUES
                (2,1,'Blocked','2024-01-01'), (4,3,'At Risk','2024-01-01');
        """)

    def test_scoped_follow_up(self):
        api = self.api
        self.assertEqual([t['id'] for t in api.get_tasks(3)], [2])
        self.assertEqual(api.get_daily_updates(3), [])
        self.assertEqual(len(api.get_daily_updates()), 2)
        self.assertEqual(len(api.get_blocker_analysis(4)['risks']), 1)
        self.assertFalse(api.get_blocker_analysis(4)['blockers'])
        for member in (2, 3):
            result = api.get_blocker_analysis(member)
            self.assertFalse(result['risks'])
            self.assertTrue(result['blockers'][0]['needs_reply'])
            self.assertNotIn('tracking', result['blockers'][0])
        self.assertEqual(api.create_follow_up_notifications(), 2)
        self.assertEqual(api.create_follow_up_notifications(), 0)
        self.assertFalse(api.get_follow_up_notifications(4))
        self.conn.execute("INSERT INTO blocker_responses VALUES (1,'Team can resolve','Plan','2099-01-01')")
        self.conn.commit()
        self.assertFalse(api.get_blocker_analysis(2)['blockers'][0]['needs_reply'])
        self.assertTrue(api.get_blocker_analysis(3)['blockers'][0]['needs_reply'])
        self.conn.execute("UPDATE blocker_responses SET check_in_date='2024-01-02'")
        self.conn.commit()
        self.assertTrue(api.get_blocker_analysis(2)['blockers'][0]['needs_reply'])
        self.conn.execute("INSERT INTO daily_updates (user_id,task_id,status) VALUES (2,1,'On Track')")
        self.conn.commit()
        self.assertFalse(api.get_blocker_analysis(3)['blockers'])
        self.assertFalse(api.create_follow_up_notifications())

    def test_direct_messages(self):
        api = self.api
        msg = api.send_message(api.MessageInput(sender_id=2, recipient_id=1, body='Hello'))
        self.assertEqual(api.get_messages(1), api.get_messages(2))
        self.assertFalse(api.get_messages(3))
        self.assertEqual(api.mark_messages_read(3, 2, msg['id'])['updated'], 0)
        self.assertEqual(api.mark_messages_read(1, 2, msg['id'])['updated'], 1)
        self.assertTrue(api.get_messages(2)[0]['read_at'])
        with self.assertRaises(api.HTTPException):
            api.send_message(api.MessageInput(sender_id=2, recipient_id=2, body='Hello'))
