"""Poll only the INBOX metadata of an opted-in mailbox, without fetching message content."""
MAX_UID = 2 ** 32 - 1
INTERVAL = 45


def cursor(metadata):
    validity = metadata.get(b"UIDVALIDITY")
    following = metadata.get(b"UIDNEXT")
    if type(validity) is not int or type(following) is not int or not (1 <= validity <= MAX_UID and 1 <= following <= MAX_UID):
        raise ValueError("Invalid INBOX cursor")
    return validity, following - 1


def baseline(client):
    return cursor(client.select_folder("INBOX", readonly=True))


def check(client, row, store, still_active):
    metadata = client.select_folder("INBOX", readonly=True)
    validity, uid = cursor(metadata)
    if validity == row["validity"] and uid > row["uid"] and metadata[b"EXISTS"]:
        # UIDNEXT can jump or an arriving message may have been expunged. The
        # highest existing UID is enough to confirm arrival with a bounded FETCH.
        latest = max(client.fetch("*", ["UID"]), default=0)
        if latest > row["uid"]:
            if not still_active():
                store.remove(row)
                return
            status = store.deliver(row)
            if status in (404, 410):
                store.remove(row)
                return
            if not 200 <= status < 300:
                store.defer(row, 120)
                return
            uid = max(uid, latest)
    store.update(row, validity=validity, uid=uid, delay=INTERVAL)
