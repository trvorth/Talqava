"""Tests for the restore tools, against a stand-in for S3 (moto) and a fake Appwrite.

    pip install boto3 'moto[s3]' && python3 -m unittest test_restore.py
"""
import argparse
import datetime as dt
import gzip
import io
import json
import os
import tempfile
import time
import unittest
from contextlib import redirect_stdout

import boto3
from moto import mock_aws

import appwrite_restore as ar
import tqrestore as tr

REGION = "us-east-2"


def ns(**kw):
    return argparse.Namespace(**kw)


class Replicating:
    """The real S3 copies new objects to the vault by itself; this stand-in does the same."""

    def __init__(self, s3):
        self.s3 = s3

    def __getattr__(self, name):
        return getattr(self.s3, name)

    def put_object(self, **kw):
        out = self.s3.put_object(**kw)
        if kw["Bucket"] == tr.MAIN:
            self.s3.put_object(**{**kw, "Bucket": tr.VAULT})
        return out


@mock_aws
class S3Restore(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("AWS_DEFAULT_REGION", REGION)
        self.s3 = boto3.client("s3", region_name=REGION)
        where = {"CreateBucketConfiguration": {"LocationConstraint": REGION}}
        self.s3.create_bucket(Bucket=tr.MAIN, **where)
        self.s3.put_bucket_versioning(Bucket=tr.MAIN, VersioningConfiguration={"Status": "Enabled"})
        self.s3.create_bucket(Bucket=tr.VAULT, ObjectLockEnabledForBucket=True, **where)
        self.s3.put_object_lock_configuration(Bucket=tr.VAULT, ObjectLockConfiguration={"ObjectLockEnabled": "Enabled", "Rule": {"DefaultRetention": {"Mode": "COMPLIANCE", "Days": 30}}})

    def put(self, key, body=b"sealed piece", vault=False):
        self.s3.put_object(Bucket=tr.MAIN, Key=key, Body=body)
        if vault:
            self.s3.put_object(Bucket=tr.VAULT, Key=key, Body=body)

    def moment(self):
        time.sleep(1.1)
        at = dt.datetime.now(dt.timezone.utc)
        time.sleep(1.1)
        return at

    def body(self, key):
        return self.s3.get_object(Bucket=tr.MAIN, Key=key)["Body"].read()

    def test_dry_run_changes_nothing_and_apply_brings_a_deleted_piece_back(self):
        self.put("u/abc/aaaaaaaaaaaaaaaaaaaaaaaa", b"one")
        self.put("u/abc/bbbbbbbbbbbbbbbbbbbbbbbb", b"two")
        at = self.moment()
        self.s3.delete_object(Bucket=tr.MAIN, Key="u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")
        self.put("u/abc/cccccccccccccccccccccccc", b"made later")

        with redirect_stdout(io.StringIO()):
            tr.cmd_space(self.s3, ns(prefix="u/abc/", at=at.isoformat(), apply=False, no_vault=False, ids_out=None, show=0))
        with self.assertRaises(Exception):
            self.body("u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")

        with tempfile.NamedTemporaryFile("r", suffix=".json") as ids, redirect_stdout(io.StringIO()):
            tr.cmd_space(self.s3, ns(prefix="u/abc/", at=at.isoformat(), apply=True, no_vault=False, ids_out=ids.name, show=0))
            pieces = json.load(open(ids.name))
        self.assertEqual(self.body("u/abc/aaaaaaaaaaaaaaaaaaaaaaaa"), b"one")
        self.assertEqual(self.body("u/abc/cccccccccccccccccccccccc"), b"made later")  # a restore never removes
        self.assertEqual(pieces, {"space": "u-abc", "pieces": [{"id": "aaaaaaaaaaaaaaaaaaaaaaaa", "bytes": 3}]})

    def test_a_second_restore_finds_nothing_left_to_do(self):
        self.put("u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")
        at = self.moment()
        self.s3.delete_object(Bucket=tr.MAIN, Key="u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")
        steps = tr.plan(tr.history(self.s3, tr.MAIN, "u/abc/"), {}, at)
        tr.apply(self.s3, steps, tr.MAIN)
        self.assertEqual(tr.plan(tr.history(self.s3, tr.MAIN, "u/abc/"), {}, at), [])

    def test_falls_back_to_the_vault_when_the_main_history_is_gone(self):
        self.put("o/team1/aaaaaaaaaaaaaaaaaaaaaaaa", b"org piece", vault=True)
        at = self.moment()
        for v in self.s3.list_object_versions(Bucket=tr.MAIN)["Versions"]:
            self.s3.delete_object(Bucket=tr.MAIN, Key=v["Key"], VersionId=v["VersionId"])
        steps = tr.plan(tr.history(self.s3, tr.MAIN, "o/team1/"), tr.history(self.s3, tr.VAULT, "o/team1/"), at)
        self.assertEqual([(s["from"], s["was"]) for s in steps], [(tr.VAULT, "deleted")])
        tr.apply(self.s3, steps, tr.MAIN)
        self.assertEqual(self.body("o/team1/aaaaaaaaaaaaaaaaaaaaaaaa"), b"org piece")

    def test_a_piece_made_after_the_moment_is_not_touched(self):
        at = self.moment()
        self.put("u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")
        self.s3.delete_object(Bucket=tr.MAIN, Key="u/abc/aaaaaaaaaaaaaaaaaaaaaaaa")
        self.assertEqual(tr.plan(tr.history(self.s3, tr.MAIN, "u/abc/"), {}, at), [])

    def test_space_refuses_anything_but_one_folder(self):
        for bad in ("u/", "", "u/abc", "x/abc/", "u/../"):
            with self.assertRaises(SystemExit):
                tr.cmd_space(self.s3, ns(prefix=bad, at="now", apply=True, no_vault=False, ids_out=None, show=0))

    def test_full_restore_rebuilds_people_folders_only_and_never_into_the_vault(self):
        self.s3.put_object(Bucket=tr.VAULT, Key="u/abc/aaaaaaaaaaaaaaaaaaaaaaaa", Body=b"x")
        self.s3.put_object(Bucket=tr.VAULT, Key="appwrite-exports/daily/2026-12-01.json.gz", Body=b"{}")
        self.s3.create_bucket(Bucket="talqava-user-data-restore", CreateBucketConfiguration={"LocationConstraint": REGION})
        at = self.moment()
        with redirect_stdout(io.StringIO()):
            tr.cmd_full(self.s3, ns(at=at.isoformat(), to="talqava-user-data-restore", apply=True))
        keys = [o["Key"] for o in self.s3.list_objects_v2(Bucket="talqava-user-data-restore").get("Contents", [])]
        self.assertEqual(keys, ["u/abc/aaaaaaaaaaaaaaaaaaaaaaaa"])
        with self.assertRaises(SystemExit):
            tr.cmd_full(self.s3, ns(at="now", to=tr.VAULT, apply=True))

    def test_the_drill_passes_when_everything_works(self):
        self.s3.put_object(Bucket=tr.VAULT, Key=f"appwrite-exports/daily/{dt.date.today()}.json.gz", Body=b"{}")
        out = io.StringIO()
        with redirect_stdout(out):
            code = tr.cmd_drill(Replicating(self.s3), ns(no_vault=False, wait_minutes=1, log=None), wait=lambda s: time.sleep(min(s, 2)))
        self.assertEqual(code, 0, out.getvalue())
        self.assertNotIn("FAIL", out.getvalue())

    def test_the_drill_fails_loudly_without_an_export_or_a_vault_copy(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = tr.cmd_drill(self.s3, ns(no_vault=False, wait_minutes=0, log=None), wait=lambda s: time.sleep(min(s, 2)))
        self.assertEqual(code, 1)
        self.assertIn("FAIL  It reaches the vault", out.getvalue())
        self.assertIn("FAIL  Last night's account export", out.getvalue())


EXPORT = {
    "takenAt": "2026-12-01T08:00:00+00:00",
    "project": "p",
    "counts": {"users": 2},
    "users": [
        {"$id": "u1", "email": "a@example.com", "name": "A", "labels": ["plus"], "prefs": {"x": 1}, "emailVerification": True, "status": True},
        {"$id": "u2", "email": "b@example.com", "name": "B", "labels": [], "prefs": {}, "status": True},
    ],
    "teams": [{"$id": "t1", "name": "Org", "memberships": [{"userId": "u1", "roles": ["owner"]}, {"userId": "u2", "roles": []}]}],
    "databases": [{"$id": "talqava", "tables": [
        {"$id": "objects", "rows": [
            {"$id": "aaaaaaaaaaaaaaaaaaaaaaaa", "space": "u-u1", "bytes": 10, "state": "stored", "kind": "files", "$permissions": []},
            {"$id": "bbbbbbbbbbbbbbbbbbbbbbbb", "space": "u-u1", "bytes": 20, "state": "stored", "kind": "files", "$permissions": []},
            {"$id": "cccccccccccccccccccccccc", "space": "u-u2", "bytes": 30, "state": "stored", "kind": "files", "$permissions": []},
        ]},
        {"$id": "spaces", "rows": [{"$id": "u-u1", "used": 30, "$permissions": []}]},
    ]}],
}


class FakeAppwrite:
    def __init__(self, there=()):
        self.calls, self.there = [], set(there)

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if method == "GET":
            return (200 if path in self.there else 404), {}
        return 201, {}


class AppwriteRestore(unittest.TestCase):
    def run_cmd(self, argv, api):
        with tempfile.NamedTemporaryFile("wb", suffix=".json.gz", delete=False) as f:
            f.write(gzip.compress(json.dumps(EXPORT).encode()))
        with redirect_stdout(io.StringIO()) as out:
            ar.main([argv[0], f.name, *argv[1:]], api=api)
        os.unlink(f.name)
        return out.getvalue()

    def test_one_account_comes_back_with_its_plan_its_organizations_and_its_rows(self):
        api = FakeAppwrite()
        self.run_cmd(["user", "--user", "u1", "--apply"], api)
        paths = [(m, p) for m, p, _ in api.calls]
        self.assertEqual(api.calls[0], ("POST", "/users", {"userId": "u1", "name": "A", "email": "a@example.com"}))
        self.assertIn(("PUT", "/users/u1/labels"), paths)
        self.assertIn(("PATCH", "/users/u1/verification"), paths)
        self.assertIn(("POST", "/teams/t1/memberships"), paths)
        rows = [p for m, p in paths if "/rows/" in p]
        self.assertEqual(rows, ["/tablesdb/talqava/tables/objects/rows/aaaaaaaaaaaaaaaaaaaaaaaa", "/tablesdb/talqava/tables/objects/rows/bbbbbbbbbbbbbbbbbbbbbbbb", "/tablesdb/talqava/tables/spaces/rows/u-u1"])
        self.assertNotIn("u2", json.dumps(api.calls))

    def test_dry_run_sends_nothing(self):
        api = FakeAppwrite()
        out = self.run_cmd(["user", "--user", "u1"], api)
        self.assertEqual(api.calls, [])
        self.assertIn("Nothing changed", out)

    def test_rows_puts_back_only_missing_pieces_and_counts_their_room_once(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as p:
            json.dump({"space": "u-u1", "pieces": [{"id": "aaaaaaaaaaaaaaaaaaaaaaaa", "bytes": 10}, {"id": "bbbbbbbbbbbbbbbbbbbbbbbb", "bytes": 20}, {"id": "cccccccccccccccccccccccc", "bytes": 30}]}, p)
        api = FakeAppwrite(there={"/tablesdb/talqava/tables/objects/rows/bbbbbbbbbbbbbbbbbbbbbbbb"})
        self.run_cmd(["rows", "--pieces", p.name, "--apply"], api)
        os.unlink(p.name)
        writes = [(m, path, body) for m, path, body in api.calls if m != "GET"]
        self.assertEqual([w[1] for w in writes], ["/tablesdb/talqava/tables/objects/rows/aaaaaaaaaaaaaaaaaaaaaaaa", "/tablesdb/talqava/tables/spaces/rows/u-u1/used/increment"])
        self.assertEqual(writes[1][2], {"value": 10})  # c belongs to another space and is never touched

    def test_full_restores_everyone_and_every_row(self):
        api = FakeAppwrite(there={"/tablesdb/talqava/tables/objects", "/tablesdb/talqava/tables/spaces"})
        self.run_cmd(["full", "--apply"], api)
        writes = [(m, p) for m, p, _ in api.calls if m != "GET"]
        self.assertEqual(sum(1 for m, p in writes if p == "/users"), 2)
        self.assertEqual(sum(1 for m, p in writes if "/rows/" in p), 4)

    def test_full_stops_before_writing_if_a_table_is_missing(self):
        api = FakeAppwrite(there={"/tablesdb/talqava/tables/objects"})
        with self.assertRaises(SystemExit):
            self.run_cmd(["full", "--apply"], api)
        self.assertTrue(all(m == "GET" for m, _, _ in api.calls))


if __name__ == "__main__":
    unittest.main()
