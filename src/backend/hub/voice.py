"""Voice shopping for the Kitchen Remote: a recording (WAV, 16 kHz mono 16 bit)
becomes text (whisper.cpp on the Pi), then shopping items.

Standard library only. The transcriber is a plain function wav bytes -> text,
so the tests give a fake one and the Pi runs whisper.cpp's command-line tool.
"""
from __future__ import annotations

import os
import array
import math
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Callable, Optional

Transcriber = Callable[[bytes], str]

# Words whisper is nudged towards (its « prompt »): what a kitchen asks for.
VOCABULARY = ("Liste de courses : du lait, des œufs, du beurre, de la farine, du pain, des pâtes, du riz, "
              "des tomates, des oignons, de l'ail, du fromage, des yaourts, du café, du sucre, de l'huile d'olive, "
              "du sel, du poivre, des pommes de terre, des carottes, du jambon, du poulet, de la crème fraîche.")

WHISPER_DIR = Path(os.environ.get("KD_WHISPER_DIR", Path.home() / "whisper.cpp"))


def whisper_transcriber() -> Optional[Transcriber]:
    """whisper.cpp's whisper-cli and a model, if they are installed (KD_WHISPER_CLI,
    KD_WHISPER_MODEL, else under ~/whisper.cpp). None when missing."""
    cli = Path(os.environ.get("KD_WHISPER_CLI", WHISPER_DIR / "build" / "bin" / "whisper-cli"))
    model = os.environ.get("KD_WHISPER_MODEL")
    if not model:
        found = sorted((WHISPER_DIR / "models").glob("ggml-*.bin")) if (WHISPER_DIR / "models").is_dir() else []
        model = str(found[0]) if found else ""
    if not (cli.is_file() and os.access(cli, os.X_OK) and model and Path(model).is_file()):
        return None
    threads = str(min(4, os.cpu_count() or 1))

    def transcribe(wav: bytes) -> str:
        if is_silent(wav):   # whisper « hears » [Musique] or a subtitle credit in silence
            return ""
        # Speed on a Pi 4 (base q5_1, 3 s sentence): 10 s with the defaults, 3 s with a
        # short audio window (whisper always reads 30 s otherwise; 50 per second, at
        # least 512 ≈ 10 s), greedy decoding and flash attention.
        seconds = max(0, len(wav) - 44) / 32000
        ctx = str(min(1500, max(512, int(seconds * 50) + 100)))
        with tempfile.NamedTemporaryFile(suffix=".wav") as f:
            f.write(wav)
            f.flush()
            out = subprocess.run(
                [str(cli), "-m", model, "-f", f.name, "-l", "fr", "-t", threads,
                 "-bs", "1", "-bo", "1", "-ac", ctx, "-fa",
                 "--no-timestamps", "--no-prints", "--prompt", VOCABULARY],
                capture_output=True, text=True, timeout=30)
        return clean(out.stdout)

    return transcribe


def default_transcriber() -> Optional[Transcriber]:
    """KD_VOICE_FAKE (tests: always « hears » that sentence), else whisper.cpp if installed."""
    fake = os.environ.get("KD_VOICE_FAKE")
    if fake:
        return lambda wav: fake
    return whisper_transcriber()


# ----- text -> items -----

# What whisper writes for what is not speech: [Musique], (applaudissements), *rires*, ♪…
NON_SPEECH = re.compile(r"\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]+")


def clean(text: str) -> str:
    """Whisper's text without its non-speech annotations, on one line."""
    return " ".join(NON_SPEECH.sub(" ", text).split())

# What people say before the items: « il faut du lait », « ajoute des œufs »…
LEAD = re.compile(
    r"^(?:(?:il (?:me |nous )?faut|il manque|il n'y a plus|on n'a plus|on a plus|j'ai besoin|on a besoin|"
    r"ajoute(?:r)?|rajoute(?:r)?|mets|mettre|note|acheter|achète|prendre|prends|penser à|pense à|"
    r"(?:à la |dans la )?liste(?: de courses)?)\b[ ,:]*)+(?:de |d')?", re.I)
ARTICLE = re.compile(r"^(?:du |de la |de l'|des |d'|de |un |une |le |la |les |l')", re.I)
SPLIT = re.compile(r"\s*(?:,(?!\d)|\bet\b|\bpuis\b|\bainsi que\b)\s*", re.I)   # not « 1,5 kg »
FILLER = re.compile(r"\b(?:euh+|heu+|hum+|bon|alors|merci|voilà|c'est tout|s'il te plaît|s'il vous plaît|stp)\b", re.I)
NUMBERS = {"un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6, "sept": 7,
           "huit": 8, "neuf": 9, "dix": 10, "douze": 12}
NOISE = {"", "voilà", "c'est tout", "merci", "euh", "hum", "ok", "s'il te plaît", "stp"}


def items_from(text: str) -> list[str]:
    """« Il faut du lait, des œufs et deux baguettes. » -> ["lait", "œufs", "2 baguettes"]."""
    t = clean(text).lower().replace("’", "'")
    t = re.sub(r"[!?…;:]|\.(?!\d)", ",", t)   # a sentence ends: so does an item (not « 1.5 »)
    t = re.sub(r"[«»\"]", " ", t)
    t = FILLER.sub(" ", t)
    t = re.sub(r"\s+", " ", t).strip()
    t = LEAD.sub("", t)
    items: list[str] = []
    for part in SPLIT.split(t):
        p = LEAD.sub("", part.strip(" ,-"))
        words = p.split(" ", 1)
        if len(words) == 2 and words[0] in NUMBERS and words[0] not in ("un", "une"):
            p = f"{NUMBERS[words[0]]} {words[1]}"          # « deux baguettes » -> « 2 baguettes »
        else:
            p = ARTICLE.sub("", p)
        p = p.strip(" ,-")
        if p in NOISE or len(p) > 60:
            continue
        if p not in items:
            items.append(p)
    return items[:10]


def is_silent(wav: bytes, threshold: float = 100.0) -> bool:
    """True when the recording's level (RMS of its 16-bit samples) is below ~-50 dBFS."""
    pcm = wav[44:]
    samples = array.array("h", pcm[: len(pcm) // 2 * 2])
    if not samples:
        return True
    return math.sqrt(sum(s * s for s in samples) / len(samples)) < threshold


def is_wav(data: bytes) -> bool:
    return len(data) > 44 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"
