"""Synthetic local checks for disclosure through release archives and gate logs."""
from contextlib import redirect_stderr
import io
import json
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest

guard = runpy.run_path(str(Path(__file__).with_name("privacy-check.py")))
MARKER = b"private-test-marker"


def archive(files, mode="w"):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode=mode) as tar:
        for name, contents in files.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(contents)
            tar.addfile(entry, io.BytesIO(contents))
    return output.getvalue()


class Privacy(unittest.TestCase):
    def setUp(self):
        self.scan = guard["Scan"]("fixture-owner", "sample", [MARKER], True)
        self.log = io.StringIO()
        capture = redirect_stderr(self.log)
        capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def test_owner_context(self):
        url = b"https://github.com/fixture-owner/sample"
        self.scan.check("readme", url)
        self.assertFalse(self.scan.failed)
        self.scan.check("readme", url + b"-another-project")
        self.assertTrue(self.scan.failed)
        pending = guard["Scan"]("fixture-owner", "sample", [], False)
        pending.check("readme", url)
        self.assertTrue(pending.failed)

    def test_owner_policy(self):
        line = b'[git]\npublish_allow = ["fixture-owner"]\n'
        self.scan.check(".kit.toml", line)
        self.assertFalse(self.scan.failed)
        for name, data in [
            ("nested/.kit.toml", line),
            (".kit.toml", line + b"# fixture-owner\n"),
            (".kit.toml", line.replace(b"owner", b"owner-two")),
        ]:
            scan = guard["Scan"]("fixture-owner", "sample", [], True)
            scan.check(name, data)
            self.assertTrue(scan.failed)

    def test_highlighter_keyword(self):
        path = "assets/chunks/emacs-lisp-abcdefgh.abcdefgh.js"
        # Public grammar excerpt, split to keep this source subject to the normal scan.
        grammar = (
            b'sb|erilog-sk-prompt-msb|erilog-sk-prompt-name|erilog-sk-prompt-output|erilog-sk-prompt-reset|erilog-sk'
            b'-prompt-state-selector|erilog-sk-prompt-width|er'
            b'ilog-sk-reg|erilog-sk-repeat|erilog-sk-specify|erilog-sk-state-machine|eri'
        )
        self.scan.check(path, grammar)
        self.assertFalse(self.scan.failed)
        token = b"ghp" + b"_" + b"q" * 36
        for name, data in [
            ("assets/chunks/unrelated.js", grammar),
            (path, grammar[:-1] + b"!"),
            (path, grammar + b"|" + token),
            (path, token + b"|" + grammar),
            (path, grammar + MARKER),
        ]:
            scan = guard["Scan"]("fixture-owner", "sample", [MARKER], True)
            scan.check(name, data)
            self.assertTrue(scan.failed)
        self.assertNotIn(token.decode(), self.log.getvalue())

    def test_package(self):
        path = self.dir / "labebal-app-1.0.0.tgz"
        secret = b"ghp" + b"_" + b"q" * 36
        path.write_bytes(archive({
            "package/package.json": b'{"name":"@labebal/app","version":"1.0.0"}',
            "package/dist/main.js": secret,
            "package/dist/backup/records.json": b"[]",
        }, "w:gz"))
        guard["package"](self.scan, path)
        self.assertIn("[private-file]", self.log.getvalue())
        self.assertIn("[token]", self.log.getvalue())
        self.assertNotIn(secret.decode(), self.log.getvalue())

    def test_pages(self):
        path = self.dir / "pages.tar"
        path.write_bytes(archive({"index.html": b"", "guide/start.html": b"", MARKER.decode(): MARKER}))
        guard["pages"](self.scan, path)
        self.assertIn("[private-term]", self.log.getvalue())
        self.assertNotIn(MARKER.decode(), self.log.getvalue())
        path.write_bytes(archive({"../outside": b""}))
        with self.assertRaisesRegex(guard["Block"], "unsafe"):
            guard["pages"](self.scan, path)

    def test_image(self):
        path = self.dir / "image.tar"
        files = {
            "app/apps/web/server.js": b"",
            "app/apps/web/.next/static/main.js": b"",
            "app/packages/app/drizzle/schema.sql": b"",
            "app/packages/app/assets/font": b"",
            "app/packages/app/packs/items": b"",
        }
        path.write_bytes(archive({
            "manifest.json": json.dumps([{"Config": "config", "Layers": ["first", "second"]}]).encode(),
            "config": b'{"rootfs":{"diff_ids":["a","b"]}}',
            "first": archive({"app/apps/web/server.js": MARKER, "app/node_modules/.pnpm/item/bundle": MARKER}),
            "second": archive(files),
        }))
        guard["image"](self.scan, path)
        self.assertEqual(self.log.getvalue().count("[private-term]"), 2)
        self.assertNotIn(MARKER.decode(), self.log.getvalue())


if __name__ == "__main__":
    unittest.main()
