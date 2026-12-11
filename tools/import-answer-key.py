#!/usr/bin/env python3
"""Turn the Physio answer key's decks.json into a class file for Study with Gabi.

Usage: python3 tools/import-answer-key.py decks.json courses/winter-2026-physio-unit.json

Groups every question by lecture (the Happy Hour questions join the Canvas quiz for
the same lecture), keeps the explanation and slide source, and makes one flashcard
per question (stem on the front, answer and why on the back). Matching and
select-all questions, which the quiz can't show, become flashcards only. Topic ids are fixed
per lecture, so re-running after adding questions keeps her progress.
"""
import json, re, sys
from collections import Counter

# Lecture key -> (topic id, block, fallback title), in study order.
LECTURES = [
    ("40", "phy40-gi-overview", "GI", "GI tract overview (PHY 40)"),
    ("41", "phy41", "GI", "PHY 41"),
    ("42", "phy42", "GI", "PHY 42"),
    ("43", "phy43-secretions", "GI", "Pancreatic and bile secretions (PHY 43)"),
    ("44", "phy44-digestion", "GI", "Digestion and absorption (PHY 44)"),
    ("45", "phy45", "GI", "PHY 45"),
    ("endo", "endocrine-overview", "Endocrine", "Endocrine overview"),
    ("pit", "phy48-pituitary", "Endocrine", "Pituitary (PHY 48)"),
    ("thy", "thyroid", "Endocrine", "Thyroid"),
    ("ca", "phy47-calcium", "Endocrine", "Calcium (PHY 47)"),
    ("adr", "phy49-adrenal", "Endocrine", "Adrenal (PHY 49)"),
    ("panc", "phy50-endocrine-pancreas", "Endocrine", "Endocrine pancreas (PHY 50)"),
    ("male", "phy52-male-repro", "Reproduction", "Male reproduction (PHY 52)"),
    ("female", "phy53-female-repro", "Reproduction", "Female reproduction (PHY 53)"),
]
# Canvas deck id -> lecture key. Lectures with no slides supplied get a "check against notes" flag.
DECKS = {"c0": "43", "c1": "44", "c2": "endo", "c3": "pit", "c4": "thy", "c5": "ca",
         "c6": "adr", "c7": "panc", "c8": "male", "c9": "female"}
HH = {"Endo overview": "endo", "Pituitary": "pit", "Thyroid": "thy", "Calcium": "ca",
      "Adrenal": "adr", "Pancreas": "panc", "Male": "male", "Female": "female", "44/45": "44"}
NO_SLIDES = {"thy", "adr", "panc"}

def lecture_of(deck_id, tag):
    if deck_id != "hh":
        return DECKS[deck_id]
    after = tag.split("·")[-1].strip()          # "HH 12 · 42" -> "42"
    return HH.get(after, after)

def main(src, dst):
    decks = json.load(open(src))
    by_lec = {key: [] for key, *_ in LECTURES}
    for deck in decks:
        for q in deck["qs"]:
            key = lecture_of(deck["id"], q.get("t", ""))
            if key not in by_lec:
                sys.exit(f"Don't know which lecture '{q.get('t')}' belongs to. Add it to HH or DECKS.")
            by_lec[key].append(q)

    topics = []
    for key, tid, block, fallback in LECTURES:
        qs = by_lec[key]
        if not qs:
            continue
        # Name the lecture from its most common slide source, e.g. "PHY 40 GI tract overview".
        srcs = Counter(re.sub(r",\s*slide.*$", "", q.get("s", "")) for q in qs if q.get("s", "").startswith("PHY"))
        title = fallback
        if srcs and fallback.startswith("PHY"):
            num, name = re.match(r"(PHY \d+)\s*(.*)", srcs.most_common(1)[0][0]).groups()
            title = f"{name[:1].upper() + name[1:]} ({num})" if name else fallback
        questions, cards = [], []
        for q in qs:
            why = q.get("x", "").strip()
            if key in NO_SLIDES:
                why += " (No slides for this lecture yet: check against her notes.)"
            options, answer = list(q.get("c") or []), int(q.get("k", -1))
            if 0 <= answer < len(options):
                # Single-answer multiple choice: a quiz question and a flashcard.
                questions.append({"q": q["q"], "options": options, "answer": answer, "explanation": why})
                cards.append({"front": q["q"], "back": f"{options[answer]}\n\n{why}"})
                continue
            # The app's quiz is single-answer only, so matching and select-all become flashcards.
            m2 = q.get("m2") or {}
            if m2.get("type") == "match":
                ask = re.sub(r"^Please,\s*", "", q["q"].split(" (")[0]).rstrip(".")
                ask = ask[:1].upper() + ask[1:]
                for left, right in m2["pairs"]:
                    cards.append({"front": f"{ask}:\n\n{left}", "back": right})
            elif m2.get("type") == "multi":
                cards.append({"front": q["q"], "back": "\n".join("- " + c for c in m2["correct"]) + (f"\n\n{why}" if why else "")})
            else:
                cards.append({"front": q["q"], "back": f"{q.get('a', '')}\n\n{why}".strip()})
        topics.append({
            "id": tid, "block": block, "title": title,
            "source": "Happy Hour and Canvas practice quizzes",
            "points": [], "cards": cards, "questions": questions,
        })
    json.dump({"topics": topics}, open(dst, "w"), indent=1, ensure_ascii=False)
    print(f"{dst}: {len(topics)} topics, {sum(len(t['questions']) for t in topics)} quiz questions, {sum(len(t['cards']) for t in topics)} cards")
    for t in topics:
        print(f"  {t['block']:<13} {t['title']:<45} {len(t['questions']):>3} q {len(t['cards']):>3} cards")

if __name__ == "__main__":
    main(*sys.argv[1:3])
