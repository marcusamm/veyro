"""Provider submission and authentication with synthetic addresses and mocked sockets."""
import base64
import email.policy
import io
import socket
import ssl
import unittest
from email.parser import BytesParser
from unittest.mock import MagicMock, patch

from imapclient.exceptions import LoginError

import mailstore as mail


class ExternalTransport(unittest.TestCase):
    address = "person@example.test"
    password = "fixture-only"
    message = {"to": "recipient@example.test", "subject": "Test", "text": "Syntetisk mail."}
    folders = [{"id": mail.folder_id("Sendt"), "role": "sent"}]

    def setUp(self):
        self.imaps = self.patch(mail, "PublicIMAPClient")
        self.imap = self.imaps.return_value
        self.imap.select_folder.return_value = {b"UIDNEXT": 371}
        self.imap.search.return_value = []
        self.smtps = self.patch(mail, "PublicSMTP")
        self.scanner = self.patch(mail.message_view, "scan_content", return_value=("clean", None))
        self.smtps.return_value.esmtp_features = {"auth": "PLAIN XOAUTH2"}
        self.smtps.return_value.sendmail.return_value = {}
        self.patch(mail, "verified_tls", side_effect=AssertionError("external transport used private Veyro trust"))

    def patch(self, obj, key, **options):
        patcher = patch.object(obj, key, **options)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def assert_verified(self, context):
        self.assertIsInstance(context, ssl.SSLContext)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(context.check_hostname)

    def test_imap_and_smtp_use_published_endpoints_and_public_verified_tls(self):
        providers = {
            "google": ("imap.gmail.com", "smtp.gmail.com", 465),
            "microsoft": ("outlook.office365.com", "smtp.office365.com", 587),
            "icloud": ("imap.mail.me.com", "smtp.mail.me.com", 587),
            "yahoo": ("imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465),
            "fastmail": ("imap.fastmail.com", "smtp.fastmail.com", 465),
            "onecom": ("imap.one.com", "send.one.com", 465),
        }
        self.assertEqual(set(mail.EXTERNAL_PROVIDERS), set(providers))
        for provider, (imap_host, smtp_host, port) in providers.items():
            with self.subTest(provider=provider):
                oauth = provider == "microsoft"
                client = mail.external_connect(provider, self.address, self.password, oauth=oauth)
                self.assertIs(client, self.imap)
                args, options = self.imaps.call_args
                self.assertEqual(args, (imap_host,))
                self.assertEqual(options["port"], 993)
                self.assertTrue(options["ssl"])
                self.assert_verified(options["ssl_context"])
                result = mail.external_send(client, provider, self.address, self.password, self.message, self.folders, oauth=oauth)
                self.assertEqual(result, {"sent": True, "savedCopy": True})
                factory = self.smtps
                self.assertEqual(factory.call_args.args, (smtp_host,))
                self.assertEqual(factory.call_args.kwargs["port"], port)
                if port == 465:
                    self.assert_verified(factory.call_args.kwargs["context"])
                else:
                    self.assert_verified(factory.return_value.starttls.call_args.kwargs["context"])
                    calls = [c[0] for c in factory.return_value.method_calls]
                    self.assertLess(calls.index("starttls"), calls.index("auth" if oauth else "login"))
                factory.return_value.close.assert_called_once()
                factory.reset_mock()

    def test_oauth_uses_bearer_exchange_and_completes_error_challenge_without_token(self):
        self.imap.search.return_value = [366]  # Exchange already saved its SMTP copy.
        for provider, address, host in [("google", self.address, "smtp.gmail.com"),
                                        ("microsoft", "user@outlook.com", "smtp-mail.outlook.com"),
                                        ("microsoft", "user@tenant.example", "smtp.office365.com")]:
            with self.subTest(provider=provider, host=host):
                mail.external_connect(provider, address, self.password, oauth=True)
                mech, imap_response = self.imap.sasl_login.call_args.args
                expected = f"user={address}\x01auth=Bearer {self.password}\x01\x01"
                self.assertEqual(mech, "XOAUTH2")
                self.assertEqual(imap_response(b""), expected.encode())
                self.assertEqual(imap_response(b'{"status":"401"}'), b"")
                self.imap.login.assert_not_called()
                mail.external_send(self.imap, provider, address, self.password, self.message, self.folders, oauth=True)
                factory = self.smtps
                self.assertEqual(factory.call_args.args, (host,))
                mech, smtp_response = factory.return_value.auth.call_args.args
                self.assertEqual(mech, "XOAUTH2")
                self.assertEqual(smtp_response(), expected)
                self.assertEqual(smtp_response(b'{"status":"401"}'), "")
                factory.return_value.login.assert_not_called()
                self.imap.append.assert_not_called()

    def test_exchange_mailbox_without_automatic_smtp_copy_adds_one_sent_message(self):
        mail.external_send(self.imap, "microsoft", self.address, self.password, self.message, self.folders, oauth=True)
        raw = self.smtps.return_value.sendmail.call_args.args[2]
        message_id = str(BytesParser(policy=email.policy.default).parsebytes(raw)["Message-ID"])
        self.imap.search.assert_called_once_with(["UID", "271:*", "HEADER", "Message-ID", message_id])
        self.imap.append.assert_called_once_with("Sendt", raw, flags=[b"\\Seen"])

    def test_invalid_provider_mode_and_credentials_fail_before_a_connection(self):
        for provider, address, credential, oauth in [
                ("127.0.0.1", self.address, "test", False),
                ({"host": "127.0.0.1"}, self.address, "test", False),
                ("microsoft", self.address, "test", False),
                ("icloud", self.address, "test", True),
                ("google", "test\r\n@example.test", "test", False),
                ("google", self.address, "secret\x01other", True),
                ("google", self.address, "", False)]:
            with self.subTest(provider=provider, oauth=oauth):
                with self.assertRaises(mail.MailError):
                    mail.external_connect(provider, address, credential, oauth)
                with self.assertRaises(mail.MailError):
                    mail.external_send(self.imap, provider, address, credential, self.message, self.folders, oauth)
        self.imaps.assert_not_called()
        self.smtps.assert_not_called()

    def test_custom_settings_bind_the_account_to_validated_imap_and_smtp(self):
        servers = {"imap": "imap.example.org", "smtp": "smtp.example.net", "smtpPort": 465}
        mail.external_connect("custom", self.address, self.password, servers=servers)
        self.assertEqual(self.imaps.call_args.args, ("imap.example.org",))
        self.imap.login.assert_called_once_with(self.address, self.password)
        # A browser cannot override stored upstreams through its compose payload.
        data = {**self.message, "servers": {"imap": "unrelated.example.org", "smtp": "unrelated.example.org", "smtpPort": 587}}
        mail.external_send(self.imap, "custom", self.address, self.password, data, self.folders, servers=servers)
        self.assertEqual(self.smtps.call_args.args, ("smtp.example.net",))
        self.assertEqual(self.smtps.call_args.kwargs["port"], 465)
        self.assert_verified(self.smtps.call_args.kwargs["context"])
        self.imaps.reset_mock()
        self.smtps.reset_mock()
        for invalid in [None, {}, {**servers, "extra": 1}, {**servers, "smtp": "https://host.example.org"},
                        {**servers, "smtpPort": "465"}, {**servers, "smtpPort": 25}, {**servers, "imap": "172.16.0.1"}]:
            with self.subTest(invalid=invalid):
                with self.assertRaises(mail.MailError):
                    mail.external_connect("custom", self.address, self.password, servers=invalid)
                with self.assertRaises(mail.MailError):
                    mail.external_send(self.imap, "custom", self.address, self.password, self.message, self.folders, servers=invalid)
        with self.assertRaises(mail.MailError):
            mail.external_connect("google", self.address, self.password, servers=servers)
        with self.assertRaises(mail.MailError):
            mail.external_connect("custom", self.address, self.password, oauth=True, servers=servers)
        self.imaps.assert_not_called()
        self.smtps.assert_not_called()

    def test_password_login_handles_icloud_username_and_unicode_without_logging_in_elsewhere(self):
        self.imap.login.side_effect = [LoginError("fixture"), None]
        mail.external_connect("icloud", "apple@icloud.com", self.password)
        self.assertEqual([call.args for call in self.imap.login.call_args_list],
                         [("apple", self.password), ("apple@icloud.com", self.password)])
        mail.external_connect("onecom", self.address, "test-ø")
        self.imap.plain_login.assert_called_once_with(self.address, "test-ø")
        self.imap.login.side_effect = LoginError("fixture")
        with self.assertRaises(LoginError):
            mail.external_connect("google", self.address, self.password)
        self.imap.shutdown.assert_called_once()

    def test_failed_tls_or_unavailable_oauth_never_sends_or_downgrades(self):
        smtp = self.smtps.return_value
        smtp.starttls.side_effect = ssl.SSLCertVerificationError("fixture")
        with self.assertRaises(ssl.SSLCertVerificationError):
            mail.external_send(self.imap, "microsoft", self.address, self.password, self.message, self.folders, oauth=True)
        smtp.auth.assert_not_called()
        smtp.starttls.side_effect = None
        smtp.esmtp_features = {"auth": "PLAIN LOGIN"}
        with self.assertRaises(mail.MailError) as error:
            mail.external_send(self.imap, "microsoft", self.address, self.password, self.message, self.folders, oauth=True)
        self.assertEqual(error.exception.status, 403)
        smtp.login.assert_not_called()
        smtp.sendmail.assert_not_called()
        self.imap.append.assert_not_called()

    def test_external_upload_forward_and_sent_copy_share_exact_scanned_bytes(self):
        original = b"Subject: Original\r\n\r\noriginal bytes"
        self.patch(mail, "lookup", return_value=(99, 5, {}))
        self.imap.fetch.side_effect = [{5: {b"RFC822.SIZE": len(original)}}, {5: {b"BODY[]<0>": original}}]
        data = {**self.message, "from": "other@example.test",
                "forwardAttachment": {"id": "99.5", "folder": mail.folder_id("INBOX")},
                "attachments": [{"filename": "file.txt", "content": base64.b64encode(b"new").decode()}]}
        scanned = []
        def scan(read, size):
            scanned.append(read())
            self.assertEqual(len(scanned[-1]), size)
            return "clean", None
        self.scanner.side_effect = scan
        result = mail.external_send(self.imap, "onecom", self.address, self.password, data, self.folders)
        self.assertEqual(result, {"sent": True, "savedCopy": True})
        envelope, recipients, raw = self.smtps.return_value.sendmail.call_args.args
        self.assertEqual((envelope, recipients), (self.address, ["recipient@example.test"]))
        self.assertEqual(scanned, [raw])
        parsed = BytesParser(policy=email.policy.default).parsebytes(raw)
        self.assertEqual(str(parsed["From"]), self.address)
        self.assertEqual([p.get_payload(decode=True) for p in parsed.iter_attachments()], [b"new", original])
        self.imap.search.assert_called_once_with(["UID", "271:*", "HEADER", "Message-ID", str(parsed["Message-ID"])])
        self.imap.append.assert_called_once_with("Sendt", raw, flags=[b"\\Seen"])

    def test_provider_sent_copy_partial_refusal_and_saved_copy_failure_keep_one_submission(self):
        smtp = self.smtps.return_value
        smtp.sendmail.return_value = {"second@example.test": (550, b"fixture")}
        self.imap.search.return_value = [366]
        data = {**self.message, "cc": "second@example.test"}
        result = mail.external_send(self.imap, "fastmail", self.address, self.password, data, self.folders)
        self.assertEqual(result, {"sent": True, "savedCopy": True, "refused": ["second@example.test"]})
        self.imap.append.assert_not_called()
        self.imap.search.return_value = []
        self.imap.append.side_effect = OSError("fixture")
        result = mail.external_send(self.imap, "onecom", self.address, self.password, data, self.folders)
        self.assertTrue(result["sent"])
        self.assertFalse(result["savedCopy"])
        self.assertIn("warning", result)
        self.assertEqual(smtp.sendmail.call_count, 2)

    def test_outgoing_size_and_quarantine_rejections_precede_any_smtp_connection(self):
        attachment = {"filename": "file.txt", "content": "eA=="}
        with patch.object(mail, "MAX_OUTGOING_BYTES", 8):
            for unchanged in [self.message, {**self.message, "attachments": [attachment]}]:
                with self.assertRaises(mail.MailError) as error:
                    mail.external_send(self.imap, "google", self.address, self.password, unchanged, self.folders)
                self.assertEqual(error.exception.status, 413)
        self.scanner.return_value = ("dangerous", mail.message_view.MALWARE)
        with self.assertRaises(mail.MailError) as error:
            mail.external_send(self.imap, "google", self.address, self.password, {**self.message, "attachments": [attachment]}, self.folders)
        self.assertEqual(error.exception.status, 422)
        self.smtps.assert_not_called()

    def test_lost_submission_ack_does_not_retry_or_append(self):
        self.smtps.return_value.sendmail.side_effect = mail.smtplib.SMTPServerDisconnected("fixture")
        with self.assertRaises(mail.DeliveryUncertain):
            mail.external_send(self.imap, "onecom", self.address, self.password, self.message, self.folders)
        self.smtps.return_value.sendmail.assert_called_once()
        self.smtps.return_value.close.assert_called_once()
        self.imap.append.assert_not_called()


class ExternalFolders(unittest.TestCase):
    def test_gmail_archive_removes_only_inbox_label_even_without_move(self):
        client = MagicMock(spec=mail.PublicIMAPClient)
        client.capabilities.return_value = (b"X-GM-EXT-1",)
        client.list_folders.return_value = [((), "/", "INBOX"), ((b"\\All",), "/", "[Gmail]/Alle mails")]
        folders = mail.folder_list(client)
        self.assertTrue(folders[0]["gmailArchive"])
        self.assertFalse(folders[0]["canMove"])
        self.assertEqual(folders[1]["role"], "all")
        client.select_folder.return_value = {b"UIDVALIDITY": 7}
        client.fetch.return_value = {3: {b"BODYSTRUCTURE": None}}
        self.assertEqual(mail.message_action(client, "INBOX", "7.3", {"action": "archive"}, folders), {"ok": True})
        client.remove_gmail_labels.assert_called_once_with([3], ["\\Inbox"], silent=True)
        client.move.assert_not_called()
        client.capabilities.return_value = (b"MOVE",)
        ordinary = mail.folder_list(client)
        self.assertTrue(ordinary[0]["canMove"])
        self.assertNotIn("gmailArchive", ordinary[0])
        with self.assertRaises(mail.MailError):
            mail.message_action(client, "INBOX", "7.3", {"action": "archive"}, ordinary)
        self.assertEqual(client.remove_gmail_labels.call_count, 1)

    def test_external_inbox_keeps_mail_with_company_flags_and_uses_plain_ascii_search(self):
        client = MagicMock(spec=mail.PublicIMAPClient)
        flags = (mail.MUTED, mail.TASK, mail.IMPORTANT, mail.label_flag("Arbejde"), b"\\Flagged")
        client.select_folder.return_value = {b"UIDVALIDITY": 7, b"EXISTS": 1, b"FLAGS": flags}
        client.fetch.return_value = {3: {b"UID": 3, b"SEQ": 1, b"FLAGS": flags, b"BODYSTRUCTURE": None}}
        client.search.return_value = [3]
        for query, charset in [("", None), ("hello", None), ("æble", "UTF-8")]:
            with self.subTest(query=query):
                result = mail.list_messages(client, "INBOX", "", query)
                self.assertEqual(result["availableLabels"], [])
                item, = result["messages"]
                self.assertTrue(item["starred"])
                self.assertEqual([item[k] for k in ("labels", "task", "muted", "important", "category")],
                                 [[], False, False, False, None])
                if query:
                    self.assertEqual(client.search.call_args.kwargs["charset"], charset)
        detail = mail.read_message(client, "INBOX", "7.3", mark_seen=False)
        self.assertEqual([detail[k] for k in ("labels", "task", "muted", "important", "category")],
                         [[], False, False, False, None])


class PublicMailDial(unittest.TestCase):
    def setUp(self):
        self.dns = self.enterContext(patch.object(socket, "getaddrinfo"))
        self.sockets = self.enterContext(patch.object(socket, "socket"))

    @staticmethod
    def record(ip, port=993):
        family = socket.AF_INET6 if ":" in ip else socket.AF_INET
        sockaddr = (ip, port, 0, 0) if family == socket.AF_INET6 else (ip, port)
        return family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", sockaddr

    def test_requires_fqdn_and_mail_ports_before_dns(self):
        for host in ["localhost", "localhost.", "server.local", "host.home.arpa", "host.internal", "[::1]", "1.1.1.1",
                     "127.1", "2130706433", "0x7f.0x1", "user@host.com", "host.com:993", "-host.com", "a..com", "h.com/path"]:
            with self.subTest(host=host), self.assertRaises(mail.MailError):
                mail.public_mail_socket(host, 993, 12)
        with self.assertRaises(mail.MailError):
            mail.public_mail_socket("imap.example.org", 80, 12)
        self.dns.assert_not_called()
        self.sockets.assert_not_called()

    def test_all_answers_must_be_public_before_any_dial_including_ipv6_transitions(self):
        for ip in ["127.0.0.1", "169.254.169.254", "168.63.129.16", "10.0.0.12", "100.64.0.10", "224.1.1.1",
                   "0.0.0.0", "192.88.99.17", "::1", "fd00::12", "fe80::1", "ff0e::1", "::ffff:7f00:1",
                   "64:ff9b::7f00:1", "2002:7f00:1::1", "2001:0000::1", "2001:db8::17"]:
            with self.subTest(ip=ip):
                self.dns.return_value = [self.record("93.184.216.34"), self.record(ip)]
                with self.assertRaises(mail.MailError):
                    mail.public_mail_socket("imap.example.org", 993, 12)
        self.sockets.assert_not_called()

    def test_imap_dials_numeric_record_preserves_sni_and_revalidates_on_reconnect(self):
        self.dns.side_effect = [[self.record("2606:4700:4700::1111")], [self.record("127.0.0.1")]]
        context = MagicMock()
        with patch.object(mail.imaplib.IMAP4, "_connect"), patch.object(mail.PublicIMAPClient, "login"), \
                patch.object(mail.ssl, "create_default_context", return_value=context):
            args = {"servers": {"imap": "imap.example.org", "smtp": "smtp.example.org", "smtpPort": 465}}
            mail.external_connect("custom", "person@example.org", "fixture", **args)
            self.dns.assert_called_once_with("imap.example.org.", 993, socket.AF_UNSPEC, socket.SOCK_STREAM, socket.IPPROTO_TCP)
            self.sockets.return_value.connect.assert_called_once_with(("2606:4700:4700::1111", 993))
            context.wrap_socket.assert_called_once_with(self.sockets.return_value, server_hostname="imap.example.org")
            with self.assertRaises(mail.MailError):
                mail.external_connect("custom", "person@example.org", "fixture", **args)
        self.assertEqual(self.dns.call_count, 2)
        self.assertEqual(self.sockets.call_count, 1)

    def test_smtp_implicit_and_starttls_keep_original_hostname_on_the_pinned_socket(self):
        self.dns.return_value = [self.record("93.184.216.34")]
        context = MagicMock()
        for port in (465, 587):
            with self.subTest(port=port), patch.object(mail.smtplib.SMTP, "getreply", return_value=(220, b"fixture")), \
                    patch.object(socket, "getfqdn", return_value="fixture.example.org"):
                smtp = mail.PublicSMTP("smtp.example.org", port, timeout=12, context=context if port == 465 else None)
                if port == 587:
                    self.assertIs(smtp.sock, self.sockets.return_value)
                    context.wrap_socket.assert_not_called()
                    smtp.ehlo_resp, smtp.esmtp_features = b"fixture", {"starttls": ""}
                    smtp.starttls(context=context)
                self.sockets.return_value.connect.assert_called_once_with(("93.184.216.34", port))
                context.wrap_socket.assert_called_once_with(self.sockets.return_value, server_hostname="smtp.example.org")
                self.dns.assert_called_once()
                self.sockets.reset_mock()
                context.reset_mock()
                self.dns.reset_mock()

    def test_certificate_failure_closes_socket_without_trying_another_destination(self):
        self.dns.return_value = [self.record("93.184.216.34"), self.record("1.1.1.1")]
        context = MagicMock()
        context.wrap_socket.side_effect = ssl.SSLCertVerificationError("fixture")
        with self.assertRaises(ssl.SSLCertVerificationError):
            mail.public_mail_socket("smtp.example.org", 465, 12, context)
        self.sockets.assert_called_once()
        self.sockets.return_value.close.assert_called_once()

    def test_external_protocol_replies_have_byte_and_line_budgets(self):
        imap = mail.PublicIMAP4.__new__(mail.PublicIMAP4)
        imap.file = io.BytesIO(b"x" * 10)
        imap.remaining = 5
        self.assertEqual(imap.read(3), b"xxx")
        with self.assertRaises(OSError):
            imap.read(3)
        self.assertEqual(imap.file.tell(), 3)
        imap.file = io.BytesIO(b"* OK\r\n" * 3)
        imap.remaining, imap.lines_left = 100, 1
        self.assertEqual(imap.readline(), b"* OK\r\n")
        with self.assertRaises(OSError):
            imap.readline()
        smtp = mail.PublicSMTP.__new__(mail.PublicSMTP)
        smtp.file, smtp.sock = None, MagicMock()
        smtp.sock.makefile.return_value = io.BytesIO(b"250-more data\r\n" * 129 + b"250 OK\r\n")
        with self.assertRaises(mail.smtplib.SMTPServerDisconnected):
            smtp.getreply()
        self.assertIsNone(smtp.sock)

    def test_external_folders_respect_special_use_and_bound_unread_roundtrips(self):
        client = MagicMock(spec=mail.PublicIMAPClient)
        client.list_folders.return_value = [
            ((), b".", "INBOX"), ((), b".", "Sent"), ((b"\\Sent",), b".", "Messages envoyés"),
            ((), b".", "INBOX.Trash"), ((), b".", "Personal.Drafts"), ((), b".", "Kladder"),
        ] + [((), b".", f"Personal.Label{i}") for i in range(250)]
        client.folder_status.return_value = {b"UNSEEN": 2}
        folders = mail.folder_list(client)
        self.assertEqual(len(folders), 256)
        self.assertEqual({f["name"]: f["role"] for f in folders[:6]}, {
            "INBOX": "inbox", "Messages envoyés": "sent", "Sent": "other", "INBOX.Trash": "trash",
            "Personal.Drafts": "other", "Kladder": "drafts",
        })
        self.assertEqual(client.folder_status.call_count, 4)
        self.assertEqual(folders[0]["unread"], 2)
        self.assertIsNone(folders[-1]["unread"])


if __name__ == "__main__":
    unittest.main()
