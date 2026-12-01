#!/usr/bin/env python3
"""Bring stored files back: one file, one person's or organization's folder, or everything.

Talqava stores each file as sealed pieces under u/<account id>/ or o/<team id>/ in the main bucket. A piece is
written once and never changed, so "bringing back" means making a piece that was deleted current again. Two
places hold old pieces: the main bucket's version history (30 days) and the locked vault (31 days, nobody can
delete early). This tool reads both and copies back what was there at the moment you name.

Nothing changes unless you add --apply. Without it, the tool only says what it would do.

    python3 tqrestore.py versions u/<id>/                     what is and was in a folder
    python3 tqrestore.py space u/<id>/ --at 2026-12-01T09:00  bring a folder back to how it was then
    python3 tqrestore.py full --at 2026-12-01T09:00 --to <new bucket>   rebuild every folder from the vault
    python3 tqrestore.py drill                                the quarterly test, on a throwaway file

Restoring a folder copies pieces back into the main bucket. The app only reads a piece that also has a row in
Appwrite's "objects" table, so after a folder restore run appwrite_restore.py rows with the --ids-out file.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
import uuid

MAIN = os.environ.get("TALQAVA_MAIN", "talqava-user-data")
VAULT = os.environ.get("TALQAVA_VAULT", "talqava-user-data-vault")
REGION = os.environ.get("TALQAVA_REGION", "us-east-2")
SPACE = re.compile(r"^(u|o)/(?!\.+/)[A-Za-z0-9._-]{1,36}/$")
# Folders in the vault that are not people's files, so a full restore leaves them where they are.
NOT_FILES = ("appwrite-exports/", "_drills/", "code-mirror/", "releases/", "website/")


def when(text):
    """A moment, as ISO 8601. A time with no zone is taken as UTC, and is said back so there is no doubt."""
    if text == "now":
        return dt.datetime.now(dt.timezone.utc)
    moment = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)


def history(s3, bucket, prefix):
    """Every version and delete marker under a prefix, per key, oldest first."""
    out = {}
    for page in s3.get_paginator("list_object_versions").paginate(Bucket=bucket, Prefix=prefix):
        for v in page.get("Versions", []):
            out.setdefault(v["Key"], []).append({"version": v["VersionId"], "at": v["LastModified"], "deleted": False, "size": v["Size"], "etag": v.get("ETag"), "latest": v.get("IsLatest", False), "bucket": bucket})
        for m in page.get("DeleteMarkers", []):
            out.setdefault(m["Key"], []).append({"version": m["VersionId"], "at": m["LastModified"], "deleted": True, "size": 0, "etag": None, "latest": m.get("IsLatest", False), "bucket": bucket})
    # Oldest first. Times are to the second, so within one second S3's own "latest" mark decides the order.
    for entries in out.values():
        entries.sort(key=lambda e: (e["at"], e["latest"]))
    return out


def state_at(entries, moment):
    """What a key was at a moment: the newest entry at or before it, or None if it did not exist yet."""
    before = [e for e in entries if e["at"] <= moment]
    return before[-1] if before else None


def plan(main, vault, moment):
    """
    What to copy back so every piece that existed at `moment` is current again. Pieces made since are left alone:
    a restore only ever adds back, it never removes. Replication keeps version ids, so the same piece has the same
    id in both buckets; the main bucket's copy is used when it still has one.
    """
    steps = []
    for key in sorted(set(main) | set(vault)):
        candidates = [e for e in (state_at(main.get(key, []), moment), state_at(vault.get(key, []), moment)) if e]
        if not candidates:
            continue
        want = max(candidates, key=lambda e: (e["at"], e["bucket"] == MAIN))
        if want["deleted"]:
            continue
        current = main[key][-1] if main.get(key) else None
        # Already current: the same version, or a copy of it made by an earlier restore (same content, same tag).
        if current and not current["deleted"] and (current["version"] == want["version"] or current["etag"] == want["etag"]):
            continue
        in_main = any(e["version"] == want["version"] and not e["deleted"] for e in main.get(key, []))
        steps.append({"key": key, "version": want["version"], "from": MAIN if in_main else VAULT, "size": want["size"], "was": "deleted" if not current or current["deleted"] else "changed"})
    return steps


def apply(s3, steps, target, owner=None):
    extra = {"ExpectedBucketOwner": owner, "ExpectedSourceBucketOwner": owner} if owner else {}
    for n, step in enumerate(steps, 1):
        s3.copy_object(Bucket=target, Key=step["key"], CopySource={"Bucket": step["from"], "Key": step["key"], "VersionId": step["version"]}, **extra)
        if n % 100 == 0:
            print(f"  {n} of {len(steps)} copied", file=sys.stderr)


def summary(steps):
    total = sum(s["size"] for s in steps)
    from_vault = sum(1 for s in steps if s["from"] == VAULT)
    return f"{len(steps)} pieces ({total / 1e6:.1f} MB), {from_vault} of them from the vault"


def pieces_file(path, prefix, steps):
    """The restored pieces, for appwrite_restore.py rows: the space's key in Appwrite, and each piece's id and size."""
    kind, owner = prefix.strip("/").split("/", 1)
    data = {"space": f"{kind}-{owner}", "pieces": [{"id": s["key"][len(prefix):], "bytes": s["size"]} for s in steps if "/" not in s["key"][len(prefix):]]}
    with open(path, "w") as f:
        json.dump(data, f, indent=2)


def client():
    import boto3

    return boto3.client("s3", region_name=REGION)


def owner_of(s3):
    try:
        import boto3

        return boto3.client("sts", region_name=REGION).get_caller_identity()["Account"]
    except Exception:
        return None


def cmd_versions(s3, args):
    found = history(s3, MAIN, args.prefix)
    vault = history(s3, VAULT, args.prefix) if args.vault else {}
    for key in sorted(set(found) | set(vault)):
        print(key)
        for e in sorted(found.get(key, []) + vault.get(key, []), key=lambda e: e["at"]):
            what = "deleted" if e["deleted"] else f"{e['size']} bytes"
            print(f"  {e['at'].isoformat()}  {e['bucket']:<28} {what:<16} {e['version']}")
    if not found and not vault:
        print("Nothing stored under that folder, now or in the last 30 days.")


def cmd_space(s3, args):
    if not SPACE.match(args.prefix):
        sys.exit("Name one folder, such as u/<account id>/ or o/<team id>/, with the slash at the end.")
    moment = when(args.at)
    print(f"Bringing {args.prefix} back to how it was at {moment.isoformat()} (UTC).")
    steps = plan(history(s3, MAIN, args.prefix), history(s3, VAULT, args.prefix) if not args.no_vault else {}, moment)
    print(f"To copy back: {summary(steps)}.")
    for s in steps[: args.show]:
        print(f"  {s['key']}  {s['was']}, from {s['from']}")
    if args.ids_out:
        pieces_file(args.ids_out, args.prefix, steps)
        print(f"Wrote the list of pieces to {args.ids_out} for appwrite_restore.py rows.")
    if not args.apply:
        print("Nothing changed. Add --apply to copy them back.")
        return
    apply(s3, steps, MAIN, owner_of(s3))
    print(f"Done: {len(steps)} pieces are current again in {MAIN}.")


def cmd_full(s3, args):
    if args.to == VAULT:
        sys.exit("The vault is never a restore target.")
    moment = when(args.at)
    vault = history(s3, VAULT, "")
    vault = {k: v for k, v in vault.items() if not k.startswith(NOT_FILES)}
    # A full restore rebuilds from the vault alone: it is for when the main bucket is lost or not trusted.
    steps = [dict(s, **{"from": VAULT}) for s in plan({}, vault, moment)]
    folders = sorted({"/".join(s["key"].split("/")[:2]) for s in steps})
    print(f"Rebuilding {len(folders)} folders into {args.to} as of {moment.isoformat()} (UTC): {summary(steps)}.")
    if not args.apply:
        print("Nothing changed. Add --apply to copy them.")
        return
    owner = owner_of(s3)
    s3.head_bucket(Bucket=args.to, **({"ExpectedBucketOwner": owner} if owner else {}))
    apply(s3, steps, args.to, owner)
    print(f"Done. Point the support function's TALQAVA_S3_BUCKET at {args.to} once the drill checks pass.")


def cmd_drill(s3, args, wait=time.sleep, now=lambda: dt.datetime.now(dt.timezone.utc)):
    """
    The quarterly test, on one throwaway file under _drills/. Each line says what was checked and whether it held.
    Exits with 1 if anything failed, so a failure can't go unnoticed.
    """
    results = []

    def check(name, ok, detail=""):
        results.append({"check": name, "ok": bool(ok), "detail": detail})
        print(f"{'PASS' if ok else 'FAIL'}  {name}{'  ' + detail if detail else ''}")
        return ok

    key = f"_drills/{now():%Y-%m-%dT%H%M%S}-{uuid.uuid4().hex[:8]}"
    body = os.urandom(2048)
    digest = hashlib.sha256(body).hexdigest()
    put = s3.put_object(Bucket=MAIN, Key=key, Body=body)
    check("A test file is stored in the main bucket", put.get("VersionId"), key)

    replicated = False
    if not args.no_vault:
        for _ in range(args.wait_minutes * 4):
            try:
                s3.head_object(Bucket=VAULT, Key=key)
                replicated = True
                break
            except Exception:
                wait(15)
        check(f"It reaches the vault within {args.wait_minutes} minutes", replicated)

    # S3 times are to the second, so leave two between "when it was there" and the delete.
    stored_at = now()
    wait(2)
    s3.delete_object(Bucket=MAIN, Key=key)
    gone = False
    try:
        s3.head_object(Bucket=MAIN, Key=key)
    except Exception:
        gone = True
    check("Deleting it hides it, as a user's delete would", gone)

    steps = plan(history(s3, MAIN, key), history(s3, VAULT, key) if not args.no_vault else {}, stored_at)
    apply(s3, steps, MAIN)
    try:
        back = s3.get_object(Bucket=MAIN, Key=key)["Body"].read()
    except Exception:
        back = b""
    check("The restore tool brings it back, byte for byte", hashlib.sha256(back).hexdigest() == digest)

    if not args.no_vault and replicated:
        version = s3.head_object(Bucket=VAULT, Key=key)["VersionId"]
        refused = False
        try:
            s3.delete_object(Bucket=VAULT, Key=key, VersionId=version)
        except Exception as err:
            refused = "AccessDenied" in str(err) or "locked" in str(err).lower() or "retention" in str(err).lower()
        check("The vault refuses to delete its copy (30-day lock)", refused)

    if not args.no_vault:
        exports = []
        for page in s3.get_paginator("list_objects_v2").paginate(Bucket=VAULT, Prefix="appwrite-exports/daily/"):
            exports += page.get("Contents", [])
        newest = max(exports, key=lambda o: o["LastModified"], default=None)
        age = (now() - newest["LastModified"]).total_seconds() / 3600 if newest else None
        check("Last night's account export is in the vault", newest and age < 26, f"{newest['Key']}, {age:.0f} hours old" if newest else "none found")

    s3.delete_object(Bucket=MAIN, Key=key)
    failed = [r for r in results if not r["ok"]]
    line = {"date": f"{now():%Y-%m-%d}", "drill": "storage", "passed": not failed, "checks": len(results), "failed": [r["check"] for r in failed]}
    print(json.dumps(line))
    if args.log:
        with open(args.log, "a") as f:
            f.write(json.dumps(line) + "\n")
    return 0 if not failed else 1


def main(argv=None, s3=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("versions", help="what is and was in a folder")
    v.add_argument("prefix")
    v.add_argument("--vault", action="store_true", help="also show the vault's copies")
    s = sub.add_parser("space", help="bring one folder back to a moment")
    s.add_argument("prefix")
    s.add_argument("--at", required=True, help="ISO time, UTC unless a zone is given")
    s.add_argument("--apply", action="store_true")
    s.add_argument("--no-vault", action="store_true", help="use only the main bucket's history")
    s.add_argument("--ids-out", help="write the restored pieces here, for appwrite_restore.py rows")
    s.add_argument("--show", type=int, default=20)
    f = sub.add_parser("full", help="rebuild every folder from the vault into a bucket")
    f.add_argument("--at", required=True)
    f.add_argument("--to", required=True, help="an empty bucket of ours, in Ohio")
    f.add_argument("--apply", action="store_true")
    d = sub.add_parser("drill", help="the quarterly test, on a throwaway file")
    d.add_argument("--no-vault", action="store_true", help="skip the vault checks")
    d.add_argument("--wait-minutes", type=int, default=15)
    d.add_argument("--log", help="add the result line to this file")
    args = p.parse_args(argv)
    s3 = s3 or client()
    return {"versions": cmd_versions, "space": cmd_space, "full": cmd_full, "drill": cmd_drill}[args.cmd](s3, args) or 0


if __name__ == "__main__":
    sys.exit(main())
