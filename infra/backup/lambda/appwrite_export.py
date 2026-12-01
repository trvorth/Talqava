"""Nightly copy of Talqava's Appwrite accounts and tables into the backup vault.

Reads users, teams, memberships and every table row with a read-only key, and
writes one gzipped JSON file. Fails loudly rather than writing a partial file.
"""
import datetime
import gzip
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

PAGE = 100
# Never copied: a backup must not become a place to steal sign-in details from.
USER_SECRETS = ("password", "hash", "hashOptions")


class Appwrite:
    def __init__(self, endpoint, project, key, opener=urllib.request.urlopen):
        self.endpoint = endpoint.rstrip("/")
        self.headers = {
            "X-Appwrite-Project": project,
            "X-Appwrite-Key": key,
            "X-Appwrite-Response-Format": "1.8.0",
            "User-Agent": "talqava-backup",
        }
        self.opener = opener

    def get(self, path, queries):
        params = [("queries[]", json.dumps(q)) for q in queries]
        url = f"{self.endpoint}{path}?{urllib.parse.urlencode(params)}"
        request = urllib.request.Request(url, headers=self.headers)
        for attempt in range(5):
            try:
                with self.opener(request, timeout=30) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                if error.code != 429 and error.code < 500 or attempt == 4:
                    # The body can quote data, so only the status is logged.
                    raise RuntimeError(f"Appwrite answered {error.code} for {path}") from None
            except urllib.error.URLError:
                if attempt == 4:
                    raise
            time.sleep(2**attempt)

    def every(self, path, field):
        """All items of a list, one page after another."""
        items, cursor = [], None
        while True:
            queries = [{"method": "limit", "values": [PAGE]}]
            if cursor:
                queries.append({"method": "cursorAfter", "values": [cursor]})
            page = self.get(path, queries)[field]
            items += page
            if len(page) < PAGE:
                return items
            cursor = page[-1]["$id"]


def collect(api):
    quote = lambda value: urllib.parse.quote(value, safe="")
    users = [
        {k: v for k, v in user.items() if k not in USER_SECRETS}
        for user in api.every("/users", "users")
    ]
    teams = api.every("/teams", "teams")
    for team in teams:
        team["memberships"] = api.every(f"/teams/{quote(team['$id'])}/memberships", "memberships")
    databases = api.every("/tablesdb", "databases")
    for database in databases:
        base = f"/tablesdb/{quote(database['$id'])}/tables"
        database["tables"] = api.every(base, "tables")
        for table in database["tables"]:
            table["rows"] = api.every(f"{base}/{quote(table['$id'])}/rows", "rows")
    return {"users": users, "teams": teams, "databases": databases}


def counts(data):
    tables = [t for d in data["databases"] for t in d["tables"]]
    return {
        "users": len(data["users"]),
        "teams": len(data["teams"]),
        "memberships": sum(len(t["memberships"]) for t in data["teams"]),
        "databases": len(data["databases"]),
        "tables": len(tables),
        "rows": sum(len(t["rows"]) for t in tables),
    }


def export_keys(day):
    keys = [f"appwrite-exports/daily/{day:%Y-%m-%d}.json.gz"]
    if day.day == 1:
        keys.append(f"appwrite-exports/monthly/{day:%Y-%m}.json.gz")
    return keys


def handler(event, context):
    import boto3  # supplied by Lambda; imported here so the rest runs without it

    key = boto3.client("secretsmanager").get_secret_value(
        SecretId=os.environ["SECRET_ID"]
    )["SecretString"].strip()
    if not key or key == "PLACEHOLDER":
        raise RuntimeError("The Appwrite export key has not been stored yet.")

    day = datetime.datetime.now(ZoneInfo("America/New_York")).date()
    project = os.environ["APPWRITE_PROJECT"]
    data = collect(Appwrite(os.environ["APPWRITE_ENDPOINT"], project, key))
    data = {
        "takenAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "project": project,
        "counts": counts(data),
        **data,
    }
    body = gzip.compress(json.dumps(data, ensure_ascii=False).encode())

    s3 = boto3.client("s3", region_name=os.environ["VAULT_REGION"])
    keys = export_keys(day)
    for name in keys:
        s3.put_object(
            Bucket=os.environ["VAULT"],
            Key=name,
            Body=body,
            ContentType="application/gzip",
            ChecksumAlgorithm="SHA256",
            # Bucket names are global: refuse to write to anyone else's bucket.
            ExpectedBucketOwner=os.environ["VAULT_OWNER"],
        )
    return {"written": keys, "bytes": len(body), "counts": data["counts"]}
