"""Laid over the work when it is checked, so there is at least one test, and the agent can't take it away."""
import compileall, unittest

class Starts(unittest.TestCase):
    def test_every_file_can_be_read_by_python(self): self.assertTrue(compileall.compile_dir(".", quiet=2))
