#!/usr/bin/env python3
"""Writes two small made-up books for the browser check: .local-stack/sample-book.pdf (text PDF, 3 pages) and sample-book.txt (same text).
Standard library only. The text is invented here (a short note on how people learn) and is not from any real book."""
import os, sys, textwrap

OUT = sys.argv[1] if len(sys.argv) > 1 else ".local-stack"
os.makedirs(OUT, exist_ok=True)
CHAPTERS = [
    ("Chapter 1. Remembering and forgetting", [
        "People forget most of what they read within a few days unless they use it. The loss is fastest right after learning and slows down later.",
        "Reading a page again feels productive, but it often fools the reader. The text looks familiar, so the mind reports that it knows it.",
        "Trying to recall the idea without looking is harder and works much better. The effort of pulling something out of memory strengthens it.",
        "Spacing helps too. A reminder a day later, then a week later, then a month later keeps an idea alive with far less total effort than one long session.",
        "A good test of understanding is to explain an idea in your own words to someone who has not read the book. Gaps show up quickly.",
        "Mixing different kinds of problems in one session feels messier than doing one kind at a time, yet people who mix them solve new problems better later."]),
    ("Chapter 2. Making ideas stick", [
        "An idea that is tied to a concrete example is easier to hold. If you read about a rule, write down one situation where it applies.",
        "Questions beat summaries. Turning a paragraph into a question makes the reader decide what matters before looking at the answer.",
        "Sleep matters. Facts studied in the evening and reviewed after a night of sleep are usually remembered better than facts studied twice in one day.",
        "Confidence can mislead. People who feel sure they know something are wrong more often than they expect, so checking confidence against results is useful.",
        "Short daily sessions beat rare marathon sessions. Ten focused minutes every day add up to more than three hours once a month.",
        "Notes are best when they are written after the reading, from memory, and then compared with the book."]),
    ("Chapter 3. Using what you learned", [
        "Learning is not finished when the book is closed. It is finished when the idea changes a decision, a plan, or a habit.",
        "Pick one idea per week and use it on purpose. Write down what you tried and what happened.",
        "Teach it. Explaining an idea to a friend, or even to an empty chair, shows what you really understand and what you only recognize.",
        "Review the failures. A card you keep getting wrong is pointing at a gap worth fixing, not at a lack of talent.",
        "Keep the cycle small: read a little, recall it, check it, space it, use it."]),
]

def esc(s): return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

def page_stream(title, paras):
    lines = [(18, title), (0, "")]
    for p in paras:
        for l in textwrap.wrap(p, 88):
            lines.append((11, l))
        lines.append((0, ""))
    ops, y = [], 790
    for size, text in lines:
        if size == 0:
            y -= 8
            continue
        ops.append(f"BT /F1 {size} Tf 50 {y} Td ({esc(text)}) Tj ET")
        y -= size + 5
    return "\n".join(ops).encode("latin-1")

objs = []
def add(body): objs.append(body); return len(objs)
catalog = add(b"")            # 1, filled later
pages_id = add(b"")           # 2, filled later
font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
page_ids = []
for title, paras in CHAPTERS:
    stream = page_stream(title, paras)
    content = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    page_ids.append(add(f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 842] /Contents {content} 0 R /Resources << /Font << /F1 {font} 0 R >> >> >>".encode()))
objs[catalog - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode()
objs[pages_id - 1] = f"<< /Type /Pages /Kids [{' '.join(f'{i} 0 R' for i in page_ids)}] /Count {len(page_ids)} >>".encode()
pdf = bytearray(b"%PDF-1.4\n")
offsets = []
for i, body in enumerate(objs, 1):
    offsets.append(len(pdf))
    pdf += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
xref = len(pdf)
pdf += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
for off in offsets: pdf += f"{off:010d} 00000 n \n".encode()
pdf += f"trailer\n<< /Size {len(objs) + 1} /Root {catalog} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
open(os.path.join(OUT, "sample-book.pdf"), "wb").write(pdf)
open(os.path.join(OUT, "sample-book.txt"), "w").write("\n\n".join(t + "\n\n" + "\n\n".join(p) for t, p in CHAPTERS) + "\n")
print(f"wrote {OUT}/sample-book.pdf and {OUT}/sample-book.txt")
