"""Does it help to look at the work once more before it is called done? The same harness, and after each answer the same message from
the owner: go through it again. What is said then counts. For every setup alike, so it is known what comes of the second look itself,
and what of who asks for it.

It is the dearest way to check, and has no eyes but the model's own. A check that a harness makes by itself has to be worth more."""
from agentbench.adapters import ADAPTERS
from agentbench.adapters.harness import Harness
from agentbench.adapters.ours import Minimal

AGAIN = ("Before I read this: go through what I asked for once more, point by point, and look at what is really there, in the files and in what the tools say, not at what you remember of it. "
         "Do what is missing and put right what is wrong. Don't do anything a second time that is done, and nothing before its day. Then give me your whole answer again as it should stand now, ending the way I asked for.")


def twice(base):
    class Twice(base):
        name, title = base.name + "-twice", base.title + ", and looks at it once more"
        looked = True
        def begin(self, text): self.looked = False; super().begin(text)
        def ended(self, wait):
            if not super().ended(wait): return False
            if self.looked or self.failed(): return True
            self.looked = True; super().begin(AGAIN); return False
        # Whoever is stopped isn't asked again, and neither is one that has lost power.
        def stop(self): self.looked = True; super().stop()
        def crash(self): self.looked = True; super().crash()
    return Twice


for a in (Harness, Minimal): t = twice(a); ADAPTERS[t.name] = t
