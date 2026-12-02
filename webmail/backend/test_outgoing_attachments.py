"""Outbound MIME and queue integration with synthetic mailboxes and a fake SMTP server."""
import base64
import email.policy
import os
from email.parser import BytesParser
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

from cryptography.fernet import Fernet
import company_organizer
import mailstore as mail
import message_view

os.environ.setdefault("WEBMAIL_ORIGIN", "https://mail.veyro.dk")
os.environ.setdefault("WEBMAIL_STAFF", "sender@example.test")
import app as webmail


def upload(name, raw):
    return {"filename":name, "content":base64.b64encode(raw).decode("ascii")}


def parts(raw):
    message = BytesParser(policy=email.policy.default).parsebytes(raw)
    return [(part.get_filename(), part.get_content_type(), part.get_payload(decode=True))
            for part in message.iter_attachments()]


class OutgoingScanner(unittest.TestCase):
    def test_scans_only_mime_bytes_from_the_encrypted_queue_envelope(self):
        body = b"Subject: fixture\r\n\r\n" + b"x"*70_000
        prefix = b'{"address":"sender@example.test","password":"synthetic"}\n'
        envelope = prefix + body
        with patch.dict(os.environ, {"WEBMAIL_CLAMD_HOST":"127.0.0.1", "WEBMAIL_CLAMD_PORT":"13310"}), \
                patch.object(message_view.socket, "create_connection") as connect:
            socket = connect.return_value.__enter__.return_value
            socket.recv.return_value = b"stream: OK\0"
            mail.scan_outgoing(memoryview(envelope)[len(prefix):])
        packets = [call.args[0] for call in socket.sendall.call_args_list]
        self.assertEqual(packets[0], b"zINSTREAM\0")
        self.assertEqual(packets[-1], bytes(4))
        self.assertEqual(b"".join(packet[4:] for packet in packets[1:-1]), body)


class OutgoingAttachments(unittest.TestCase):
    def test_authenticated_capability_and_versioned_send_and_schedule_envelopes(self):
        self.mock(webmail, "administration_scope", return_value=("none", None))
        state = self.http.get("/api/session", headers=self.headers, base_url=webmail.ORIGIN)
        self.assertIs(state.json["capabilities"]["sendAttachments"], True)
        message = {**self.data, "attachments":[upload("hello.txt", b"hello")]}
        self.assertEqual(self.post("/api/send", {"attachmentSubmission":message}).status_code, 200)
        self.smtp.sendmail.assert_called_once()
        scheduled = {"at":int(time.time())+600,"message":message}
        with patch.object(webmail.SCHEDULED, "add", return_value={"id":"test"}) as add:
            self.assertEqual(self.post("/api/scheduled", {"attachmentSubmission":scheduled}).status_code, 200)
            self.assertEqual(add.call_args.args[4:6], (scheduled["at"],message))
        for malformed in ({"attachmentSubmission":False}, {"attachmentSubmission":message,"to":"other@example.test"}):
            self.assertEqual(self.post("/api/send",malformed).status_code,400)
        self.smtp.sendmail.assert_called_once()

    def setUp(self):
        self.sender = "sender@example.test"
        self.data = {"to":"first@example.test", "cc":"copy@example.test", "subject":"Filer", "text":""}
        self.smtp = self.mock(mail.smtplib, "SMTP_SSL").return_value
        self.smtp.send_message.return_value = {}
        self.smtp.sendmail.return_value = {}
        self.mock(mail, "verified_tls")
        self.scanner = self.mock(message_view, "scan_content", return_value=("clean",None))
        self.imap = MagicMock()
        self.mock(mail, "connect", return_value=self.imap)
        self.mock(mail, "folder_list", return_value=[{"id":mail.folder_id("Sent"), "role":"sent"}])
        session = webmail.Session(self.sender, "fixture-password", self.imap, "a"*64)
        self.mock(webmail, "SESSIONS", {"fixture-session":session})
        self.mock(webmail, "LIMITS", {})
        self.mock(webmail, "DELIVERIES", {})
        self.mock(webmail, "credential_version", return_value=session.generation)
        self.token = "o"*80
        original = Path.read_text
        self.mock(Path, "read_text", autospec=True, side_effect=lambda path,*a,**kw:
                  self.token if path.name == "origin-token" else original(path,*a,**kw))
        self.http = webmail.app.test_client()
        self.http.set_cookie(webmail.COOKIE, "fixture-session", domain="mail.veyro.dk", secure=True, httponly=True)
        self.headers = {"Origin":webmail.ORIGIN, "X-CSRF-Token":session.csrf, "X-Veyro-Origin-Token":self.token,
                        "X-Veyro-Client-IP":"192.0.2.1", "Idempotency-Key":"fixture-outgoing-0001"}

    def mock(self, obj, attr, *args, **kwargs):
        patcher = patch.object(obj, attr, *args, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def post(self, path, body):
        return self.http.post(path, base_url=webmail.ORIGIN, json=body, headers=self.headers)

    def test_attachment_only_keeps_mime_bytes_names_sent_copy_and_idempotency(self):
        pdf = b"%PDF-1.7\n" + bytes(range(256))*950
        data = {**self.data, "attachments":[upload("årsrapport.pdf", pdf), upload("empty.txt", b"")]}
        scanned = []
        def scan(read, size):
            raw = read()
            self.assertEqual(len(raw), size)
            scanned.append(raw)
            return "clean", None
        self.scanner.side_effect = scan
        self.assertEqual(self.post("/api/send", data).json, {"sent":True, "savedCopy":True})
        self.assertEqual(self.post("/api/send", data).status_code, 200)
        self.assertEqual(self.post("/api/send", {**data, "attachments":[upload("ændret.txt", b"new")]}).status_code, 409)
        self.smtp.sendmail.assert_called_once()
        sender, recipients, raw = self.smtp.sendmail.call_args.args
        self.assertEqual((sender,recipients), (self.sender,["first@example.test", "copy@example.test"]))
        self.assertEqual(scanned, [raw])
        self.assertEqual(self.imap.append.call_args.args[1], raw)
        self.assertEqual(parts(raw), [("årsrapport.pdf","application/pdf",pdf), ("empty.txt","text/plain",b"")])

    def test_scheduled_large_attachment_survives_queue_and_is_submitted_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            key = Path(tmp)/"key"
            key.write_bytes(Fernet.generate_key())
            now = int(time.time())
            queue = company_organizer.Schedule(Path(tmp)/"schedule.sqlite3", key, clock=lambda:now)
            self.mock(webmail, "SCHEDULED", queue)
            binary = b"private fixture content"*12000
            body = {"at":now+120, "message":{**self.data, "attachments":[upload("fixture.bin", binary)]}}
            first = self.post("/api/scheduled", body)
            self.assertEqual(first.status_code, 200, first.json)
            self.assertEqual(self.post("/api/scheduled", body).json, first.json)
            self.assertEqual(self.post("/api/scheduled", {**body,"message":{**body["message"],"text":"changed"}}).status_code, 409)
            self.smtp.send_message.assert_not_called()
            self.smtp.sendmail.assert_not_called()
            self.assertNotIn(binary[:60], (Path(tmp)/"schedule.sqlite3").read_bytes())
            now += 121
            self.assertTrue(queue.deliver_one(webmail.submit_scheduled))
            self.assertFalse(queue.deliver_one(webmail.submit_scheduled))
            self.scanner.assert_called_once()
            self.assertEqual(parts(self.smtp.sendmail.call_args.args[2]), [("fixture.bin","application/octet-stream",binary)])

    def test_rejects_malformed_files_and_strictly_bounds_total_before_submission(self):
        invalid = [
            None, {}, ["str"], [{"filename":"x","content":"AA==","path":"/tmp/ignored"}],
            [upload("../test",b"x")], [upload("file\\name",b"x")], [upload("x\r\ny",b"x")],
            [upload(" ",b"x")], [upload(".",b"x")], [upload("a"*256,b"x")],
            [],  # attachment-only mail must contain a file
        ]
        for encoded in ["AB==", "AAA", "AAAA====", "AA==\n", "AA%=", "data:text/plain;base64,YQ==", None]:
            invalid.append([{"filename":"fixture", "content":encoded}])
        for files in invalid:
            with self.subTest(files=files):
                self.assertEqual(self.post("/api/send", {**self.data,"attachments":files}).status_code,400)
        with patch.object(mail,"MAX_FORWARD", 3):
            for files in [[upload("x", b"12"),upload("y",b"34")], [upload("x",b"1234")], [upload("x",b"")]*31]:
                self.assertEqual(self.post("/api/send", {**self.data,"attachments":files}).status_code,413)
        self.scanner.assert_not_called()
        self.smtp.send_message.assert_not_called()
        self.smtp.sendmail.assert_not_called()

    def test_uploaded_and_forwarded_original_share_one_byte_budget(self):
        email_bytes = b"Subject: Original\r\n\r\nbody"
        upload_bytes = b"new"
        data = {**self.data,"attachments":[upload("new.bin",upload_bytes)], "forwardAttachment":{"id":"99.5","folder":mail.folder_id("INBOX")}}
        self.mock(mail,"lookup",return_value=(99,5,{b"BODY[HEADER.FIELDS (SUBJECT)]<0>":b"Subject: Original\r\n\r\n"}))
        self.imap.fetch.side_effect = [{5:{b"RFC822.SIZE":len(email_bytes)}}, {5:{b"BODY[]<0>":email_bytes}}]
        with patch.object(mail,"MAX_FORWARD",len(email_bytes)+len(upload_bytes)):
            msg, _ = mail.prepare_message(self.imap,self.sender,data)
            self.assertEqual([data for _,_,data in parts(msg.as_bytes())], [upload_bytes,email_bytes])
        self.imap.fetch.side_effect = [{5:{b"RFC822.SIZE":len(email_bytes)}}]
        with patch.object(mail,"MAX_FORWARD",len(email_bytes)+len(upload_bytes)-1):
            with self.assertRaises(mail.MailError) as error:
                mail.prepare_message(self.imap,self.sender,data)
            self.assertEqual(error.exception.status,413)

    def test_failed_scan_does_not_send_or_consume_the_retry_key(self):
        data = {**self.data,"attachments":[upload("fixture.txt",b"synthetic clean text")]}
        for verdict, status in [(("unknown",message_view.SCANNER_UNAVAILABLE),503), (("dangerous",message_view.MALWARE),422)]:
            self.scanner.return_value = verdict
            self.assertEqual(self.post("/api/send", data).status_code,status)
            self.smtp.send_message.assert_not_called()
            self.smtp.sendmail.assert_not_called()
        self.scanner.return_value = ("clean",None)
        self.assertEqual(self.post("/api/send",data).status_code,200)
        self.smtp.sendmail.assert_called_once()

    def test_large_request_admission_does_not_block_small_sends_or_other_route_limits(self):
        gate = threading.BoundedSemaphore(1)
        self.mock(webmail,"LARGE_OUTGOING",gate)
        data = {**self.data,"attachments":[upload("large.bin",b"x"*(220*1024))]}
        with gate:
            self.assertEqual(self.post("/api/send", data).status_code,503)
            self.assertEqual(self.post("/api/scheduled", {"message":data}).status_code,503)
            for kind in ("forwardAttachment", "forwardFiles"):
                forwarded = {**self.data,kind:{"id":"99.5","folder":mail.folder_id("INBOX")}}
                self.assertEqual(self.post("/api/send", forwarded).status_code,503)
                self.assertEqual(self.post("/api/scheduled", {"message":forwarded}).status_code,503)
            self.assertEqual(self.post("/api/send", {**self.data,"text":"small"}).status_code,200)
        with patch.object(mail,"MAX_OUTGOING_BYTES",275*1024):
            self.assertEqual(self.post("/api/send",data).status_code,413)
        self.assertTrue(gate.acquire(blocking=False), "a rejected upload releases its slot")
        gate.release()
        self.assertEqual(self.post("/api/ai/authorize", {"action":"x"*(300*1024)}).status_code,413)


if __name__ == "__main__":
    unittest.main()
