#!/usr/bin/env python3
"""Offline, read-only publication checks. Never extract an archive or print a match."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tarfile


class Block(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Block(reason)


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)


def repository():
    url = json.loads(Path("package.json").read_bytes())["repository"]["url"]
    match = re.fullmatch(r"(?:git\+)?https://github\.com/([\w-]+)/([\w-]+)\.git", url)
    require(match, "invalid public repository")
    return match.groups()


# Avoid leaking the private dictionary or matched values, even in a CI log.
RULES = {
    "private-key": rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|AGE-SECRET-KEY-1[A-Z0-9]{30,}",
    "token": rb"npm_[A-Za-z0-9]{20,}|(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-|(?<![a-zA-Z0-9])sk-(?:proj-)?)[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}",
    "inline-secret": rb"(?i)(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)[\"']?\s*[:=]\s*[\"'][A-Za-z0-9_+./=-]{24,}[\"']",
    "home-path": rb"(?i)(?:/(?:home|Users)/[\w.-]{2,}/|[a-z]:\\+Users\\+[\w.-]+\\+)",
    "attribution": rb"(?i)(?:co-authored-by|claude-session)\s*:|generated with \[?(?:claude|codex|chatgpt|openai)\b",
    "email": rb"(?i)\b[\w.+-]+@(?:gmail|outlook|icloud|hotmail|yahoo|protonmail?)\.[a-z]{2,}\b",
    "live-archive": rb'(?i)"format"\s*:\s*"labebal[.]backup"',
    "internal-address": rb"(?<![\w.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.(?!0\b)\d{1,3}(?![\w.])",
}
RULES = {name: re.compile(pattern) for name, pattern in RULES.items()}
PRIVATE_FILE = re.compile(
    r"(?i)(?:^|/)(?:\.git|\.data|\.state|\.ssh|private|pglite|pg_wal|backups?|\.env(?:\..*)?|"
    r"\.npmrc|\.netrc|id_(?:rsa|ed25519)|labebal-backup-[^/]+)(?:/|$)|"
    r"\.(?:env|age|pem|p12|pfx|key|sqlite3?|dump|bak|log|zip|tgz|tar(?:\.gz)?)$"
)


class Scan:
    def __init__(self, owner, repo, terms, approved):
        self.count = 0
        self.failed = False
        self.owner = owner.lower().encode()
        self.terms = [term for term in terms if term != self.owner]
        self.approved = approved
        user, project = re.escape(self.owner), re.escape(repo.lower().encode())
        # Exact repository boundaries. No other projects, mirrors or look-alike domains.
        self.public = re.compile(
            rb"(?i)(?<![\w./-])(?:https://(?:(?:github\.com|raw\.githubusercontent\.com)/" + user +
            rb"|" + user + rb"\.github\.io)|(?:https://)?ghcr\.io/" + user +
            rb")/" + project + rb"(?:\.git)?(?=$|[/#:?\s\"'\\<>)\]&`])"
        )

    def finding(self, name, rule, data=b"", pos=0):
        self.failed = True
        # A path can itself contain the matched name, key or a terminal control.
        raw = name.encode()
        if any(term in raw.lower() for term in [self.owner, *self.terms]) or any(r.search(raw) for r in RULES.values()):
            name = "path-" + hashlib.sha256(raw).hexdigest()[:12]
        line = data.count(b"\n", 0, pos) + 1
        print(f"BLOCK {ascii(name)}:{line} [{rule}]", file=sys.stderr)

    def check(self, name, data, *, filename=True, vendor=False):
        self.count += 1
        # The actual backup API handlers ship as source and compiled package files.
        handler = re.fullmatch(r"(?:app/)?(?:packages/app/(?:src|dist)|package/dist)/api/backup/(?:restore/|files/(?:\[name\]|_name_)/)?route\.(?:ts|js|d\.ts)", name)
        # A bundled database driver is code. Its extension archives get scanned recursively.
        pathname = name.replace("/node_modules/@electric-sql/pglite/", "/node_modules/@electric-sql/driver/")
        if filename and PRIVATE_FILE.search(pathname) and not handler:
            self.finding(name, "private-file")
        for rule, pattern in RULES.items():
            # Network policy unit tests intentionally exercise non-public address ranges.
            if rule == "internal-address" and name.endswith((".test.ts", ".test.tsx")):
                continue
            match = pattern.search(data)
            # Shiki's public Emacs Lisp grammar contains a token-shaped keyword.
            # Pin its exact bytes and 100 bytes on both sides. Keep scanning the chunk.
            if (rule == "token" and match and re.fullmatch(r"assets/chunks/emacs-lisp-[\w-]{8}\.[\w-]{8}\.js", name)
                    and hashlib.sha256(data[match.start() - 100:match.end() + 100]).hexdigest()
                    == "5f7660e0197f611ab1f0fe372485a950052b205263b157d88152cb2373da16d0"):
                match = pattern.search(data, match.end())
            # Published dependency credits and compiler paths can match these heuristics.
            # Check against a frozen install, including architecture and version.
            if match and vendor and rule in ("email", "home-path") and same_dependency(name, data):
                match = None
            if match:
                self.finding(name, rule, data, match.start())
            if filename and pattern.search(name.encode()):
                self.finding(name, rule)
        lower = data.lower()
        for term in self.terms:
            pos = lower.find(term)
            if pos >= 0 or term in name.lower().encode():
                self.finding(name, "private-term", data, max(pos, 0))
                break
        if self.owner in name.lower().encode():
            self.finding(name, "owner-in-path")
        if self.owner not in lower:
            return
        masked = self.public.sub(b"", lower)
        user = re.escape(self.owner)
        if PurePosixPath(name).name == "package.json":
            masked = re.sub(rb'"author"\s*:\s*"' + user + rb'"', b"", masked)
        if PurePosixPath(name).name == "LICENSE":
            masked = re.sub(rb"(?m)^copyright \(c\) \d{4} " + user + rb"$", b"", masked)
        if name == ".kit.toml":
            # Only the repository policy's single approved name, never a nested copy.
            masked = re.sub(rb'(?m)^publish_allow *= *\[ *"' + user + rb'" *\] *$', b"", masked)
        if re.fullmatch(r"assets/chunks/@localSearchIndex[\w.-]+\.js", name):
            # VitePress indexes individual words from the approved repository links.
            masked = re.sub(rb'\["' + user + rb'",\{"\d+":\{[\d":,]+\}', b"", masked)
        if self.owner in masked or not self.approved:
            self.finding(name, "owner-outside-public-context" if self.owner in masked else "public-link-approval-required",
                         data, lower.find(self.owner))


def safe_name(member):
    path = PurePosixPath(member.name)
    require(not path.is_absolute() and ".." not in path.parts, "unsafe archive path")
    return str(path)


def read_entry(archive, member):
    require(member.isfile() and member.size <= 128 * 1024 * 1024, "unexpected archive entry")
    return archive.extractfile(member).read()


def package(scan, path):
    found = set()
    with tarfile.open(path, "r:gz") as archive:
        for entry in archive:
            name = safe_name(entry)
            if entry.isdir():
                continue
            require(name.startswith("package/") and name not in found, "invalid package layout")
            data = read_entry(archive, entry)
            scan.check(name, data)
            found.add(name)
            if name == "package/package.json":
                meta = json.loads(data)
                require(meta["name"] in ("@labebal/core", "@labebal/app"), "unexpected package name")
                require(path.name == meta["name"][1:].replace("/", "-") + "-" + meta["version"] + ".tgz", "package filename mismatch")
    require("package/package.json" in found and any(n.startswith("package/dist/") for n in found), "missing package output")


def pages(scan, path):
    found = set()
    if path.is_dir():
        for file in path.rglob("*"):
            require(not file.is_symlink(), "linked Pages file")
            if file.is_dir():
                continue
            require(file.is_file(), "unexpected Pages entry")
            name = file.relative_to(path).as_posix()
            found.add(name)
            scan.check(name, file.read_bytes())
    else:
        with tarfile.open(path) as archive:
            for entry in archive:
                name = safe_name(entry)
                if entry.isdir():
                    continue
                require(name not in found, "duplicate Pages entry")
                found.add(name)
                scan.check(name, read_entry(archive, entry))
    require({"index.html", "guide/start.html"} <= found, "incomplete Pages output")


def same_dependency(name, data):
    if not name.startswith("app/node_modules/.pnpm/"):
        return False
    root = Path("node_modules/.pnpm").resolve()
    file = (root / name.removeprefix("app/node_modules/.pnpm/")).resolve()
    return file.is_relative_to(root) and file.is_file() and file.read_bytes() == data


def image_file(scan, name, data):
    if "/node_modules/@electric-sql/pglite/dist/" in name and name.endswith(".tar.gz"):
        scan.check(name.removesuffix(".tar.gz"), data)
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as ext:
            for entry in ext:
                if not entry.isdir():
                    scan.check(name.removesuffix(".tar.gz") + "/" + safe_name(entry), read_entry(ext, entry))
    else:
        scan.check(name, data, vendor=True)


def image(scan, path):
    # Read every application layer from docker save, including overwritten files.
    with tarfile.open(path) as image_tar:
        manifest, = json.loads(read_entry(image_tar, image_tar.getmember("manifest.json")))
        config = read_entry(image_tar, image_tar.getmember(manifest["Config"]))
        scan.check("image-config.json", config)
        require(len(manifest["Layers"]) == len(json.loads(config)["rootfs"]["diff_ids"]), "incomplete image")
        found = set()
        for layer in manifest["Layers"]:
            blob = image_tar.getmember(layer)
            require(blob.isfile(), "missing layer")
            with tarfile.open(fileobj=image_tar.extractfile(blob), mode="r|*") as archive:
                for entry in archive:
                    name = safe_name(entry)
                    if not name.startswith("app/") or entry.isdir():
                        continue
                    if entry.issym() or entry.islnk():
                        scan.check(name, entry.linkname.encode())
                        continue
                    found.add(name)
                    image_file(scan, name, read_entry(archive, entry))
        require("app/apps/web/server.js" in found, "missing app server")
        for prefix in ("apps/web/.next/static/", "packages/app/drizzle/", "packages/app/assets/", "packages/app/packs/"):
            require(any(p.startswith("app/" + prefix) for p in found), "incomplete application layer")


def source(scan, revision):
    with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", revision))) as archive:
        for entry in archive:
            if not entry.isdir():
                scan.check(safe_name(entry), read_entry(archive, entry))


def history(scan, base, head, owner):
    # Each outgoing commit, including intermediate leaks removed before HEAD.
    series = git("rev-list", base + ".." + head).decode().splitlines()
    require(series, "empty outgoing range")
    for commit in series:
        author, committer, message = git("show", "-s", "--format=%ae%x00%ce%x00%B", commit).split(b"\0", 2)
        expected = rb"(?:\d+\+)?" + re.escape(owner.encode()) + rb"@users\.noreply\.github\.com"
        if not all(re.fullmatch(expected, value, re.I) for value in (author, committer)):
            scan.finding(commit, "identity")
        scan.check(commit, message, filename=False)
        if commit != head:
            source(scan, commit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ci", action="store_true", help="Public rules on the hosted runner, never supply private patterns")
    parser.add_argument("--public-links-for", metavar="FULL_SHA", help="Acknowledge this revision's public repository identity only")
    parser.add_argument("--outgoing-from", metavar="BASE", help="Also check every outgoing revision and confirm public remote visibility")
    parser.add_argument("--npm", type=Path, nargs="+")
    parser.add_argument("--pages", type=Path)
    parser.add_argument("--image", type=Path)
    args = parser.parse_args()
    head = git("rev-parse", "HEAD").decode().strip()
    owner, repo = repository()
    if args.ci:
        require(os.getenv("GITHUB_ACTIONS") == "true" and not args.outgoing_from, "CI mode requires the hosted workflow")
        terms = []
    else:
        deny = Path.home() / ".config/publish-gate/denylist.txt"
        terms = [x.strip().lower() for x in deny.read_bytes().splitlines() if x.strip() and not x.lstrip().startswith(b"#")]
        require(terms, "missing private check terms")
    if args.public_links_for:
        require(args.public_links_for == head and not args.ci, "approval must match HEAD")
    scan = Scan(owner, repo, terms, args.ci or args.public_links_for == head)
    source(scan, head)
    scan.check("commit-message", git("show", "-s", "--format=%B", head), filename=False)
    if args.outgoing_from:
        base = git("rev-parse", "--verify", "--end-of-options", args.outgoing_from + "^{commit}").decode().strip()
        history(scan, base, head, owner)
        remote = git("remote", "get-url", "--push", "origin").decode().strip().removesuffix(".git")
        slug = owner + "/" + repo
        require(remote in ("https://github.com/" + slug, "git@github.com:" + slug), "unexpected public remote")
        visibility = subprocess.check_output(["gh", "repo", "view", slug, "--json", "visibility"], stderr=subprocess.DEVNULL)
        require(json.loads(visibility)["visibility"] == "PUBLIC", "remote visibility mismatch")
    if args.npm:
        for path in args.npm:
            package(scan, path)
    if args.pages:
        pages(scan, args.pages)
    if args.image:
        image(scan, args.image)
    require(not scan.failed, "review findings before publishing")
    print(f"Checked {scan.count} entries for {head[:12]}")


if __name__ == "__main__":
    try:
        main()
    except Block as error:
        # Only report our controlled messages, never malformed private file contents.
        print("BLOCK:", error, file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        print("BLOCK: incomplete scan", type(error).__name__, file=sys.stderr)
        sys.exit(1)
