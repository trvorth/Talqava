#!/usr/bin/env python3
"""Bring Appwrite's account records back from a nightly export.

The export (lambda/appwrite_export.py) holds users, teams, memberships and every table row. This puts them back
into an Appwrite project: one person, the pieces of one storage folder, or everything.

Nothing changes unless you add --apply. It needs an Appwrite key that can write, made only for the restore and
deleted afterwards, given as APPWRITE_RESTORE_KEY or typed when asked. Never use the nightly export's read-only key.

    python3 appwrite_restore.py inspect export.json.gz
    python3 appwrite_restore.py user export.json.gz --user <id>       one deleted or damaged account
    python3 appwrite_restore.py rows export.json.gz --pieces pieces.json   rows for pieces tqrestore.py brought back
    python3 appwrite_restore.py full export.json.gz --project <new project id>   everything, into an empty project

Tables are made from the repo first (appwrite/appwrite.config.json, "appwrite push tables"); this fills them.
Sign-in is by emailed code, so there are no passwords to restore: people sign in again as usual.
"""
import argparse
import getpass
import gzip
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

ENDPOINT = os.environ.get("APPWRITE_ENDPOINT", "https://nyc.cloud.appwrite.io/v1")
PROJECT = os.environ.get("APPWRITE_PROJECT", "6b0c9eb9003662dc21cf")
q = lambda value: urllib.parse.quote(str(value), safe="")


def load(path):
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        return json.load(f)


class Appwrite:
    def __init__(self, endpoint, project, key, opener=urllib.request.urlopen):
        self.endpoint = endpoint.rstrip("/")
        self.headers = {"X-Appwrite-Project": project, "X-Appwrite-Key": key, "X-Appwrite-Response-Format": "1.8.0", "Content-Type": "application/json", "User-Agent": "talqava-restore"}
        self.opener = opener

    def call(self, method, path, body=None):
        """Returns (status, answer). 404 and 409 come back as answers, other errors stop the restore."""
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"{self.endpoint}{path}", data=data, headers=self.headers, method=method)
        try:
            with self.opener(request, timeout=60) as response:
                text = response.read()
                return response.status, json.loads(text) if text else {}
        except urllib.error.HTTPError as error:
            if error.code in (404, 409):
                return error.code, {}
            raise RuntimeError(f"Appwrite answered {error.code} to {method} {path}") from None


def tables(data):
    for database in data["databases"]:
        for table in database["tables"]:
            yield database["$id"], table


def row_body(row):
    return {"data": {k: v for k, v in row.items() if not k.startswith("$")}, "permissions": row.get("$permissions", [])}


class Restore:
    """Collects what it would do; with apply=True, also does it."""

    def __init__(self, api, apply):
        self.api, self.apply, self.done = api, apply, []

    def step(self, what, method, path, body=None, ok_if_exists=False):
        self.done.append(what)
        if not self.apply:
            return 0
        status, _ = self.api.call(method, path, body)
        if status == 409 and not ok_if_exists:
            print(f"  already there, left as it is: {what}")
        if status == 404:
            raise RuntimeError(f"Not found while doing: {what}. Make the tables first (appwrite push tables).")
        return status

    def user(self, u):
        body = {"userId": u["$id"], "name": u.get("name") or None}
        if u.get("email"):
            body["email"] = u["email"]
        if u.get("phone"):
            body["phone"] = u["phone"]
        self.step(f"account {u['$id']} ({u.get('email') or 'no email'})", "POST", "/users", body)
        if u.get("labels"):
            self.step(f"  labels {', '.join(u['labels'])}", "PUT", f"/users/{q(u['$id'])}/labels", {"labels": u["labels"]})
        if u.get("prefs"):
            self.step("  preferences", "PATCH", f"/users/{q(u['$id'])}/prefs", {"prefs": u["prefs"]})
        if u.get("emailVerification"):
            self.step("  email marked as checked", "PATCH", f"/users/{q(u['$id'])}/verification", {"emailVerification": True})
        if u.get("status") is False:
            self.step("  account kept blocked, as it was", "PATCH", f"/users/{q(u['$id'])}/status", {"status": False})

    def team(self, t):
        self.step(f"organization {t['$id']} ({t.get('name', '')})", "POST", "/teams", {"teamId": t["$id"], "name": t.get("name") or t["$id"]}, ok_if_exists=True)

    def membership(self, team_id, m):
        self.step(f"  member {m['userId']} of {team_id} as {', '.join(m.get('roles', [])) or 'member'}", "POST", f"/teams/{q(team_id)}/memberships", {"userId": m["userId"], "roles": m.get("roles", [])}, ok_if_exists=True)

    def row(self, database, table, row):
        # PUT makes the row, or puts it back as it was in the export if it is there.
        self.step(f"row {table}/{row['$id']}", "PUT", f"/tablesdb/{q(database)}/tables/{q(table)}/rows/{q(row['$id'])}", row_body(row))


def mentions(row, ids):
    return row["$id"] in ids or any(isinstance(v, str) and v in ids for k, v in row.items() if not k.startswith("$"))


def cmd_inspect(data, args, api=None):
    print(f"Taken {data.get('takenAt')} from project {data.get('project')}")
    for name, n in data.get("counts", {}).items():
        print(f"  {name}: {n}")


def cmd_user(data, args, api):
    user = next((u for u in data["users"] if u["$id"] == args.user), None)
    if not user:
        sys.exit("That account is not in this export. Try an older export.")
    r = Restore(api, args.apply)
    r.user(user)
    for t in data["teams"]:
        for m in t.get("memberships", []):
            if m["userId"] == args.user:
                r.membership(t["$id"], m)
    ids = {args.user, f"u-{args.user}"}
    for database, table in tables(data):
        for row in table["rows"]:
            if mentions(row, ids):
                r.row(database, table["$id"], row)
    return r


def cmd_rows(data, args, api):
    with open(args.pieces) as f:
        pieces = json.load(f)
    want = {p["id"] for p in pieces["pieces"]}
    r = Restore(api, args.apply)
    found, restored = 0, 0
    for database, table in tables(data):
        if table["$id"] != "objects":
            continue
        for row in table["rows"]:
            if row["$id"] in want and row.get("space") == pieces["space"]:
                found += 1
                path = f"/tablesdb/{q(database)}/tables/objects/rows/{q(row['$id'])}"
                # A row still there already counts towards the space's room; only missing rows are put back.
                if args.apply and api.call("GET", path)[0] != 404:
                    continue
                r.row(database, "objects", {**row, "state": "stored"})
                restored += int(row.get("bytes") or 0)
        missing = len(want) - found
        if missing:
            print(f"{missing} pieces are not in this export (made after it was taken). Use a newer export for those.")
        if restored:
            r.step(f"room used by {pieces['space']} grows by {restored} bytes", "PATCH", f"/tablesdb/{q(database)}/tables/spaces/rows/{q(pieces['space'])}/used/increment", {"value": restored})
    return r


def cmd_full(data, args, api):
    r = Restore(api, args.apply)
    if args.apply:
        for database, table in tables(data):
            status, _ = api.call("GET", f"/tablesdb/{q(database)}/tables/{q(table['$id'])}")
            if status == 404:
                sys.exit(f"Table {database}/{table['$id']} is missing. Run 'appwrite push tables' from the repo first.")
    for u in data["users"]:
        r.user(u)
    for t in data["teams"]:
        r.team(t)
        for m in t.get("memberships", []):
            r.membership(t["$id"], m)
    for database, table in tables(data):
        for row in table["rows"]:
            r.row(database, table["$id"], row)
    return r


def main(argv=None, api=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("inspect", "user", "rows", "full"):
        c = sub.add_parser(name)
        c.add_argument("export")
        if name != "inspect":
            c.add_argument("--apply", action="store_true")
            c.add_argument("--project", default=PROJECT)
            c.add_argument("--endpoint", default=ENDPOINT)
        if name == "user":
            c.add_argument("--user", required=True)
        if name == "rows":
            c.add_argument("--pieces", required=True, help="the --ids-out file from tqrestore.py space")
    args = p.parse_args(argv)
    data = load(args.export)
    if args.cmd == "inspect":
        return cmd_inspect(data, args)
    if api is None and args.apply:
        key = os.environ.get("APPWRITE_RESTORE_KEY") or getpass.getpass("Appwrite restore key (not shown): ")
        api = Appwrite(args.endpoint, args.project, key.strip())
    r = {"user": cmd_user, "rows": cmd_rows, "full": cmd_full}[args.cmd](data, args, api)
    for line in r.done:
        print(("did:  " if args.apply else "would: ") + line)
    print(f"{len(r.done)} steps {'done' if args.apply else 'to do. Nothing changed. Add --apply to do them'}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
