#!/usr/bin/env python3
"""How many bytes a token has, by a provider's own count, for texts of many kinds.

    tokens.py --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE     asks, and costs well under a cent
    tokens.py report FILE

The harness guesses at one place how many tokens some bytes are: what a call has cost that was cut off, of which no provider says it."""
import argparse, base64, json, pathlib, random, string, sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / "iq")]
import forward

SIZE = 6_000
BEFORE = "Answer with the word ok and nothing else, whatever this says:\n"


def texts():
    """Each of about SIZE bytes, and the same every time."""
    r = random.Random(20261227); some = lambda letters: "".join(r.choice(letters) for _ in range(SIZE)); span = lambda a, b: [chr(c) for c in range(a, b)]
    of = {
        "English": (HERE.parent / "docs" / "journal.md").read_text()[2_000:2_000 + SIZE],
        "code": (HERE.parent / "agent" / "live.blood").read_text()[4_000:4_000 + SIZE],
        "German": "Der Vermieter kommt am Donnerstag wegen der Heizungsrohre, und die Nebenkostenabrechnung liegt noch ungeöffnet auf dem Küchentisch. " * 60,
        "Chinese": "房东星期四上午来修理暖气管道，请提前把厨房的桌子搬开，并且记得把上个月的账单和合同放在信封里交给他。" * 60,
        "Japanese": "大家さんは木曜日の午前中に暖房の配管を修理しに来ますので、台所のテーブルを片付けておいてください。" * 60,
        "Arabic": "سيأتي المالك يوم الخميس صباحا لإصلاح أنابيب التدفئة، لذلك أبعد الطاولة عن الجدار قبل وصوله. " * 60,
        "Hindi": "मकान मालिक गुरुवार की सुबह हीटर की पाइप ठीक करने आएंगे, इसलिए रसोई की मेज़ पहले से हटा दें। " * 60,
        "a listing": "".join(f"-rw-r--r-- 1 ada ada {r.randrange(10 ** 7):>8} Dec {r.randrange(1, 28):>2} {r.randrange(24):02}:{r.randrange(60):02} report-{r.randrange(10 ** 4)}.pdf\n" for _ in range(100)),
        "JSON": json.dumps([{"id": r.randrange(10 ** 9), "open": r.random() < .5, "price": round(r.random() * 100, 2), "name": f"item {i}"} for i in range(120)]),
        "checksums": some("0123456789abcdef"), "base64": base64.b64encode(r.randbytes(SIZE)).decode(), "digits": some(string.digits),
        "ids": " ".join("%08x-%04x-%04x-%04x-%012x" % tuple(r.getrandbits(n) for n in (32, 16, 16, 16, 48)) for _ in range(200)),
        "any ASCII": some(string.punctuation + string.ascii_letters + string.digits), "marks": some(string.punctuation),
        "faces": some(span(0x1F600, 0x1F645)), "seldom letters": some(span(0x12000, 0x12300)), "any Chinese": some(span(0x4E00, 0x9FA0)),
    }
    return {k: v.encode()[:SIZE].decode(errors="ignore") for k, v in of.items()}


def ask(way, model, text):
    body = {"model": model, "messages": [{"role": "user", "content": BEFORE + text}], "max_completion_tokens": 200, "reasoning_effort": "low"}
    status, _, answer = way.pass_on(json.dumps(body, ensure_ascii=False).encode())
    if status != 200: sys.exit(f"HTTP {status}: {answer[:300]}")
    return json.loads(answer)["usage"]["prompt_tokens"]


def report(rows):
    print("| | bytes a token |\n| --- | --- |")
    for r in sorted(rows, key=lambda r: -r["bytes"] / r["tokens"]): print(f"| {r['kind']} | {r['bytes'] / r['tokens']:.2f} |")


def main():
    if sys.argv[1:2] == ["report"]: return report([json.loads(l) for l in open(sys.argv[2])])
    p = argparse.ArgumentParser(); [p.add_argument(f"--{x}", required=True) for x in ("web", "price", "most", "raw")]; o = p.parse_args(); address = "https://api.openai.com/v1/chat/completions"
    way = forward.Forward(address, forward.Purse(float(o.most), forward.prices(o.price, address), pathlib.Path(o.raw).with_suffix(".spent.json")), model=o.web)
    try:
        empty = ask(way, o.web, ""); rows = [{"kind": k, "bytes": len(t.encode()), "tokens": ask(way, o.web, t) - empty} for k, t in texts().items()]
    finally: way.close()
    pathlib.Path(o.raw).write_text("".join(json.dumps(r) + "\n" for r in rows)); report(rows)


if __name__ == "__main__": main()
