import datetime
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import mailstore
import mail_views
from test_mail_actions import record
from test_mail_categories import Mailbox


class CompanyViews(unittest.TestCase):
    def setUp(self):
        self.folders = [dict(name=name, id=mailstore.folder_id(name), role=role)
                        for name, role in [("INBOX", "inbox"), ("Arkiv", "archive"), ("Spam", "junk"), ("Trash", "trash")]]
        self.session = SimpleNamespace(email="synthetic@example.invalid", view_pages={},
                                       cached_folders=lambda _: self.folders)
        self.client = MagicMock()
        self.client.capabilities.return_value = ()
        self.client.select_folder.side_effect = self.select
        self.client.fetch.side_effect = self.fetch

    def select(self, folder, readonly):
        self.assertTrue(readonly)
        self.assertIn(folder, ("INBOX", "Arkiv"))
        self.folder = folder
        return {b"UIDVALIDITY": 99, b"EXISTS": 34, b"FLAGS": ()}

    def fetch(self, uids, fields):
        self.assertFalse(any(item.startswith("BODY[") for item in fields))
        out = {}
        for uid in uids:
            row = record(uid)
            row[b"INTERNALDATE"] = datetime.datetime.fromtimestamp(2*uid + int(self.folder == "INBOX"), datetime.timezone.utc)
            out[uid] = row
        return out

    def page(self, view="all", cursor=None, label=""):
        return mail_views.list_page(self.client, self.session, view, cursor, "", label, "")

    def test_pagination_returns_physical_ids_and_complete_retryable_pages(self):
        full = []
        first = self.page()
        page = first
        while True:
            full += [(r["folder"], r["id"]) for r in page["messages"]]
            self.assertFalse(any("_after" in row or "_arrival" in row for row in page["messages"]))
            if not page["nextCursor"]:
                break
            page = self.page(cursor=page["nextCursor"])
        expected = [(f["id"], f"99.{uid}") for uid in range(34, 0, -1) for f in self.folders[:2]]
        self.assertEqual(full, expected)
        again = self.page(cursor=first["nextCursor"])
        self.assertEqual(again["messages"][0]["id"], "99.19")
        with self.assertRaises(mailstore.MailError):
            self.page(view="important", cursor=first["nextCursor"])
        self.session.view_pages = {}
        with self.assertRaises(mailstore.MailError):
            self.page(cursor=first["nextCursor"])

    def test_named_views_use_imap_flags(self):
        for view, label, expected in [("labels", "Kunder", ["KEYWORD", mailstore.label_flag("Kunder")]),
                                       ("starred", "", ["FLAGGED"])]:
            self.client.search.return_value = [5]
            page = self.page(view=view, label=label)
            self.client.search.assert_called_with(expected, charset="UTF-8")
            self.assertEqual(len(page["messages"]), 2)
        self.client.add_flags.assert_not_called()

    def test_flags_and_categories_survive_a_second_read(self):
        flags = set()
        row = record(5)
        def store(uids, update, add):
            (flags.update if add else flags.difference_update)(update)
            row[b"FLAGS"] = tuple(flags)
            return {5: tuple(flags)}
        self.client.add_flags.side_effect = lambda ids, f: store(ids, f, True)
        self.client.remove_flags.side_effect = lambda ids, f: store(ids, f, False)
        with patch.object(mailstore, "lookup", return_value=(99, 5, row)):
            for action in ("star", "important", "unstar", "unimportant"):
                mailstore.message_action(self.client, "INBOX", "99.5", {"action": action}, [])
                result = mailstore.message_summary(row, 99)
                self.assertEqual(result["starred" if "star" in action else "important"], not action.startswith("un"))
            for category in ("purchases", "forums", "primary"):
                mailstore.message_action(self.client, "INBOX", "99.5", {"action": "category", "category":category}, [])
                self.assertEqual(mailstore.message_summary(row, 99)["category"], category)


class AutomaticImportantView(unittest.TestCase):
    address = "reader@example.test"

    def setUp(self):
        self.imap = Mailbox()

    def important(self, cursor=None):
        return mailstore.list_messages(self.imap, "INBOX", cursor, "", view="important", address=self.address)

    def test_existing_and_incoming_mail_share_badges_view_and_explicit_overrides(self):
        cases = (
            (True, "Security alert", "security@service.test", ""),
            (True, "Ny engangskode", "login@bank.test", ""),
            (True, "Til underskrift", "client@work.test", "X-Priority: 1 (Highest)\r\n"),
            (True, "Ordreændring", "client@work.test", "Importance: high\r\n"),
            (True, "Sv: Mødet", "alex@work.test", "In-Reply-To: <x@test>\r\nTo: Reader <reader@example.test>\r\n"),
            (True, "Haster: godkend tegningen", "alex@work.test", ""),
            (False, "Blot til orientering", "alex@work.test", "Priority: non-urgent\r\n"),
            (False, "Udsalg: action required", "shop@news.test", "List-Unsubscribe: <mailto:list@test>\r\nImportance: high\r\n"),
            (False, "Action required", self.address, ""),
            (False, "Sv: nyhed", "alex@work.test", "In-Reply-To: <x@test>\r\nTo: other@example.test\r\n"),
            (False, "Kvittering nr. 495", "order@shop.test", ""),
            (False, "No action required", "client@work.test", ""),
        )
        for uid, (_, subject, sender, extra) in enumerate(cases, 1):
            self.imap.add(uid, subject, sender, extra)
        self.imap.add(13, "Historisk markering", flags=(mailstore.IMPORTANT,))
        expected = [13, *reversed([i for i, (hit, *_) in enumerate(cases, 1) if hit])]
        results = self.important()["messages"]
        self.assertEqual([r["id"] for r in results], [f"17.{i}" for i in expected])
        for uid, row in self.imap.rows.items():
            self.assertEqual(mailstore.message_summary(row, 17, self.address, inbox=True)["important"], uid in expected)
        self.assertEqual(self.imap.writes, [])
        self.assertTrue(all(r["unread"] and r["important"] for r in results))
        self.assertEqual(self.imap.full_fetches, expected)
        self.imap.add(14, "Payment failed", "service@shop.test")
        self.assertEqual(self.important()["messages"][0]["id"], "17.14")
        for action in ("unimportant", "unimportant", "important", "important", "unimportant"):
            mailstore.message_action(self.imap, "INBOX", "17.14", {"action":action}, [])
            self.assertEqual("17.14" in (r["id"] for r in self.important()["messages"]), action == "important")
        self.assertEqual(self.imap.rows[14][b"FLAGS"], (mailstore.mail_categories.UNIMPORTANT,))

    def test_important_aggregate_keeps_archived_mail_and_omits_spam_trash_and_self_mail(self):
        folders = [dict(name=name, role=role, id=mailstore.folder_id(name)) for name, role in
                   (("INBOX", "inbox"), ("Arkiv", "archive"), ("Sendt", "sent"), ("Spam", "junk"), ("Trash", "trash"))]
        session = SimpleNamespace(email=self.address, cached_folders=lambda _: folders, view_pages={})
        def select(name, readonly=True):
            self.assertTrue(readonly)
            self.assertIn(name, ("INBOX", "Arkiv", "Sendt"))
            self.imap.rows.clear()
            self.imap.add(1, "=?utf-8?q?Betalingsp=C3=A5mindelse?=", self.address if name == "Sendt" else "invoice@work.test")
            return {b"UIDVALIDITY":17, b"EXISTS":1}
        self.imap.select_folder = select
        page = mail_views.list_page(self.imap, session, "important", None, "", "", "")
        self.assertEqual({row["folder"] for row in page["messages"]}, {mailstore.folder_id("INBOX"), mailstore.folder_id("Arkiv")})
        self.assertTrue(all(row["important"] and row["unread"] and row["category"] != "important" for row in page["messages"]))
        self.assertEqual(self.imap.writes, [])

    def test_filtered_page_keeps_uid_fence_and_cheap_search_with_danish_subjects(self):
        from imapclient.imapclient import _normalise_search_criteria
        import mail_categories as categories
        for name in (*categories.NAMES, "important"):
            criteria = (categories.important_candidates(self.address) if name == "important" else categories.candidates(name, True))
            wire = b" ".join(_normalise_search_criteria(criteria, "UTF-8"))
            self.assertTrue(wire.isascii())
            self.assertLess(len(wire), 4096)
            self.assertNotIn(b" ALL", wire)
        for uid in range(1, 142):
            self.imap.add(uid, "Handling påkrævet" if uid % 11 == 0 else "Ingen handling påkrævet", "test@example.test")
        with patch.object(mailstore, "PAGE", 3):
            first = self.important()
            self.assertEqual([r["id"] for r in first["messages"]], ["17.132", "17.121", "17.110"])
            self.assertEqual(self.imap.full_fetches, [132,121,110,99])
            self.imap.add(142, "Handling påkrævet", "test@example.test")
            second = self.important(first["nextCursor"])
            self.assertEqual([r["id"] for r in second["messages"]], ["17.99", "17.88", "17.77"])
