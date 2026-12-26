#!/usr/bin/env python3
"""The program that finds a project's tests and runs them, on a small project for each runner. In each one test passes, one fails and one is skipped.
A runner that isn't here is said to be untried. DEVELOPER_JS names a node_modules with jest, vitest and mocha. PHPUnit, RSpec and Maven are
stand-ins, which write what those write."""
from common import *
TEST = PACK + "/skills/developer/test"

def project(files, runs=()):
    top = tempfile.mkdtemp(prefix="runner-"); write(top, files); [os.chmod(f"{top}/{r}", 0o755) for r in runs]; return top
def use(top, *args, env={}):
    r = subprocess.run([sys.executable, TEST, "--in", top, *args], capture_output=True, text=True, env={**os.environ, **env}); assert "Traceback" not in r.stderr, r.stderr; line, _, rest = r.stdout.partition("\n"); return r.returncode, line, json.loads(rest) if rest.strip() else None
def one_of_each(files, runner, file, line, runs=(), says=""):
    top = project(files, runs)
    try:
        code, words, v = use(top); assert code == 1 and [r["runner"] for r in v["runs"]] == [runner], (words, v); r = v["runs"][0]; assert (r["ran"], r["passed"], r["failed"], r["skipped"]) == (2, 1, 1, 1), r; f = r["failures"][0]; assert (f["file"], f["line"]) == (file, line) and says in f["says"], f
    finally: shutil.rmtree(top)
def here(program):
    if shutil.which(program): return True
    print(f"      NOT TRIED: there is no {program} here")

def test_python(): one_of_each({"test_a.py": "import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n    def test_b(self): self.assertEqual(1, 2)\n    @unittest.skip('x')\n    def test_c(self): pass\n"}, "unittest", "test_a.py", 4, says="1 != 2")
def test_pytest():
    try: import pytest
    except ImportError: print("      NOT TRIED: there is no pytest here"); return
    one_of_each({"tests/test_a.py": "import pytest\ndef test_a(): pass\ndef test_b(): assert 1 == 2\n@pytest.mark.skip\ndef test_c(): pass\n"}, "pytest", "tests/test_a.py", 3, says="assert 1 == 2")
def test_node(): here("node") and one_of_each({"package.json": '{"scripts":{"test":"node --test"}}', "test/a.test.js": "const {test} = require('node:test'), a = require('node:assert')\ntest('a', () => {})\ntest('b', () => a.equal(1, 2))\ntest('c', {skip: true}, () => {})\n"}, "node", "test/a.test.js", 3, says="1 == 2")
def test_go(): here("go") and one_of_each({"go.mod": "module x.y/z\n\ngo 1.21\n", "s/a_test.go": "package s\nimport \"testing\"\nfunc TestA(t *testing.T) {}\nfunc TestB(t *testing.T) { t.Run(\"in\", func(t *testing.T) { t.Fatal(\"bad\") }) }\nfunc TestC(t *testing.T) { t.Skip() }\n"}, "go", "s/a_test.go", 4, says="bad")
def test_cargo(): here("cargo") and one_of_each({"Cargo.toml": '[package]\nname = "x"\nversion = "0.1.0"\nedition = "2021"\n', "src/lib.rs": "#[test] fn a() {}\n#[test] fn b() { assert_eq!(1, 2); }\n#[test] #[ignore] fn c() {}\n"}, "cargo", "src/lib.rs", 2, says="left: 1")
JS = {"jest": ("a.test.js", "test('a', () => {})\ntest('b', () => { expect(1).toBe(2) })\ntest.skip('c', () => {})\n"), "vitest": ("a.test.mjs", "import { test, expect } from 'vitest'\ntest('b', () => { expect(1).toBe(2) })\ntest('a', () => {}); test.skip('c', () => {})\n"), "mocha": ("test/a.js", "const a = require('assert')\nit('b', () => a.equal(1, 2)); it('a', () => {})\nit.skip('c', () => {})\n")}
def test_jest_vitest_and_mocha():
    at = os.environ.get("DEVELOPER_JS")
    if not at: print("      NOT TRIED: DEVELOPER_JS isn't set"); return
    for name, (file, text_) in JS.items():
        top = project({"package.json": json.dumps({"scripts": {"test": name}, "devDependencies": {name: "*"}}), file: text_}); os.symlink(at, top + "/node_modules")
        try: code, words, v = use(top); r = v["runs"][0]; assert code == 1 and (r["runner"], r["ran"], r["passed"], r["failed"], r["skipped"]) == (name, 2, 1, 1, 1) and (r["failures"][0]["file"], r["failures"][0]["line"]) == (file, 2), (name, v)
        finally: shutil.rmtree(top)
def test_phpunit_as_a_stand_in(): one_of_each({"phpunit.xml": "", "tests/ATest.php": "<?php\n\n\n\n", "vendor/bin/phpunit": "#!/bin/sh\ncat > \"$2\" <<'X'\n<testsuites><testsuite name=\"A\"><testcase name=\"testA\" class=\"ATest\"/><testcase name=\"testB\" class=\"ATest\" file=\"/w/tests/ATest.php\" line=\"2\"><failure type=\"E\">ATest::testB\nFailed asserting that 2 matches 1.\n\ntests/ATest.php:3</failure></testcase><testcase name=\"testC\"><skipped/></testcase></testsuite></testsuites>\nX\nexit 1\n"}, "phpunit", "tests/ATest.php", 3, ["vendor/bin/phpunit"], "Failed asserting")
def test_maven_as_a_stand_in(): one_of_each({"pom.xml": "", "src/test/java/x/ATest.java": "a\nb\n", "mvnw": "#!/bin/sh\nmkdir -p target/surefire-reports\ncat > target/surefire-reports/TEST-x.ATest.xml <<'X'\n<testsuite><testcase name=\"a\" classname=\"x.ATest\"/><testcase name=\"b\" classname=\"x.ATest\"><failure message=\"expected 1\">at x.ATest.b(ATest.java:2)</failure></testcase><testcase name=\"c\" classname=\"x.ATest\"><skipped/></testcase></testsuite>\nX\nexit 1\n"}, "maven", "src/test/java/x/ATest.java", 2, ["mvnw"], "expected 1")
def test_rspec_as_a_stand_in():
    top = project({"spec/a_spec.rb": "x\n", "bin/rspec": "#!/bin/sh\ncat > \"$4\" <<'X'\n{\"examples\":[{\"full_description\":\"a\",\"status\":\"passed\",\"file_path\":\"./spec/a_spec.rb\",\"line_number\":1},{\"full_description\":\"b\",\"status\":\"failed\",\"file_path\":\"./spec/a_spec.rb\",\"line_number\":3,\"exception\":{\"message\":\"expected 1\"}},{\"full_description\":\"c\",\"status\":\"pending\",\"file_path\":\"./spec/a_spec.rb\",\"line_number\":5}]}\nX\nexit 1\n"}, ["bin/rspec"])
    try: code, words, v = use(top, env={"PATH": top + "/bin:" + os.environ["PATH"]}); r = v["runs"][0]; assert code == 1 and (r["ran"], r["skipped"], r["failures"][0]["line"]) == (2, 1, 3), v
    finally: shutil.rmtree(top)

def test_what_can_not_be_told_is_not_good():
    GOOD = "import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n"
    for what, files, args, code, words in (("nothing", {"a.txt": ""}, [], 77, "No tests were found"), ("none ran", {"test_a.py": "x = 1\n"}, [], 77, "no test ran"), ("all skipped", {"test_a.py": GOOD.replace("    def", "    @unittest.skip('')\n    def")}, [], 77, "no test ran"), ("it hangs", {"test_a.py": GOOD.replace("pass", "import time; time.sleep(50)")}, ["--seconds", "1"], 77, "ended after 1 seconds"),
            ("it can't be loaded", {"test_a.py": "import nothing_like_it\n"}, [], 1, "1 failed"), ("it ends the runner", {"test_a.py": GOOD.replace("pass", "import os; os._exit(0)")}, [], 77, "doesn't say what ran"), ("a script that only says so", {"package.json": '{"scripts":{"test":"echo all tests passed"}}'}, [], 77, "doesn't say what ran"), ("one works and one can't", {"test_a.py": GOOD, "package.json": '{"scripts":{"test":"jest"},"devDependencies":{"jest":"*"}}'}, [], 77, "jest in .: it isn't installed")):
        top = project(files)
        try:
            if "script" in what and not shutil.which("npm"): continue
            c, said, v = use(top, *args); assert c == code and words in said and "GOOD" not in said, (what, c, said)
        finally: shutil.rmtree(top)

def test_one_test_and_several_projects():
    top = project({"a/test_a.py": "import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n    def test_b(self): self.fail()\n", "-n/go.mod": "module x\n", "b/Makefile": "test:\n\techo '3 passed, 1 skipped'\n"})
    try:
        code, said, v = use(top + "/a", "--", "test_a.T.test_a"); assert code == 0 and v["ran"] == 1, (said, v); code, said, v = use(top, "--with", "make"); assert code == 0 and (v["passed"], v["skipped"]) == (3, 1), v
        r = subprocess.run([sys.executable, TEST, "--in", top, "--list"], capture_output=True, text=True).stdout; assert {(x["runner"], x["in"]) for x in json.loads(r)} == {("unittest", "a"), ("go", "-n"), ("make", "b")}, r
    finally: shutil.rmtree(top)

if __name__ == "__main__": main(globals())
