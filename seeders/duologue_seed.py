"""Duologue AI seeder — generates real episodes with the app's own pipeline, headless.

The workflow checks out the duologue-ai repo and points DUOLOGUE_SRC at it; this script imports
its pure-logic modules (no Streamlit) and runs exactly what the "Generate" button runs:
  source text → Groq script → TTS (Edge, falling back to gTTS) → pydub stitch → Supabase.

So seeded episodes have real titles, transcripts and playable audio. One episode per run
(sometimes two), 5-minute length, random tone and host preset, topics that haven't been used yet.

Environment:
  DUOLOGUE_SRC     path to the duologue-ai checkout (default ./duologue-ai)
  GROQ_API_KEY     Groq key (free tier is plenty for ~2 episodes/day)
  SUPABASE_URL     Duologue's Supabase project URL
  SUPABASE_KEY     service_role key (same one the app uses)
  DUOLOGUE_EPISODES_PER_RUN   default "1-2"
"""

from __future__ import annotations

import os
import random
import sys
import uuid

from common import DRY_RUN, Recorder, Tally, chance, log, run_seeder

SRC = os.path.abspath(os.getenv("DUOLOGUE_SRC", "duologue-ai"))

TOPICS = [
    "How noise-cancelling headphones actually work",
    "The economics of airline overbooking",
    "Why sourdough starters are tiny ecosystems",
    "The history of the shipping container",
    "How GPS knows where you are",
    "Is remote work good for cities?",
    "The science of why we procrastinate",
    "How vaccines train the immune system",
    "What makes a programming language popular",
    "The rise and fall of the shopping mall",
    "How credit scores are calculated",
    "Why the ocean is salty",
    "The psychology of habit formation",
    "How electric car batteries degrade",
    "What a CDN does when you load a website",
    "The surprising history of coffee",
    "How weather forecasts are made",
    "Should we bring back extinct species?",
    "Why bridges sway and how engineers stop it",
    "How recommendation algorithms shape what we watch",
    "The mathematics of voting systems",
    "How sleep consolidates memory",
    "Why some languages have no word for 'blue'",
    "How the stock market's circuit breakers work",
    "The engineering behind skyscraper elevators",
    "Is nuclear power making a comeback?",
    "How spam filters learn",
    "The life cycle of a star",
    "Why cats knock things off tables",
    "How databases keep your data safe in a crash",
    "Daylight saving time: worth it?",
    "How noise affects our health",
    "The story behind the QWERTY keyboard",
    "How desalination plants make drinking water",
    "Microplastics: how worried should we be?",
    "How video game physics engines fake reality",
    "The four-day work week experiments",
    "How password managers keep secrets",
    "Why we dream",
    "How the immune system tells friend from foe",
]

# Stable, scrape-friendly articles for the occasional "URL" episode.
URLS = [
    "https://en.wikipedia.org/wiki/Bioluminescence",
    "https://en.wikipedia.org/wiki/Tardigrade",
    "https://en.wikipedia.org/wiki/Byzantine_fault",
    "https://en.wikipedia.org/wiki/Great_Pacific_garbage_patch",
    "https://en.wikipedia.org/wiki/Dunning%E2%80%93Kruger_effect",
    "https://en.wikipedia.org/wiki/Voyager_1",
    "https://en.wikipedia.org/wiki/Placebo",
    "https://en.wikipedia.org/wiki/Bitcoin",
    "https://en.wikipedia.org/wiki/Coral_reef",
    "https://en.wikipedia.org/wiki/Mount_Everest",
]


def episodes_this_run() -> int:
    spec = os.getenv("DUOLOGUE_EPISODES_PER_RUN", "1-2")
    lo, _, hi = spec.partition("-")
    lo_n, hi_n = int(lo), int(hi or lo)
    return lo_n if lo_n == hi_n else (hi_n if chance(0.3) else lo_n)


def body(rec: Recorder, tally: Tally) -> None:
    for var in ("GROQ_API_KEY", "SUPABASE_URL", "SUPABASE_KEY"):
        if not os.getenv(var):
            raise RuntimeError(f"{var} is not set")
    if not os.path.isdir(SRC):
        raise RuntimeError(f"duologue-ai source not found at {SRC} (set DUOLOGUE_SRC)")
    sys.path.insert(0, SRC)

    # The app's own modules — imported, not copied, so the seeder tracks app changes.
    from audio import stitch_audio  # type: ignore
    from config import HOST_PRESETS, LENGTHS, MAX_SOURCE_CHARS, TONES  # type: ignore
    from db import get_client, save_episode  # type: ignore
    from ingestion import extract_url_text  # type: ignore
    from script import generate_script, research_topic  # type: ignore
    from tts import synthesize_turns  # type: ignore

    groq_key = os.environ["GROQ_API_KEY"]
    client = get_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    used = {e["meta"].get("source") for e in rec.find("episode", ["published", "purged"], limit=1000)}

    for n in range(episodes_this_run()):
        use_url = chance(0.25)
        pool = [u for u in URLS if u not in used] if use_url else [t for t in TOPICS if t not in used]
        if not pool:  # everything used once — start over
            pool = URLS if use_url else TOPICS
        source = random.choice(pool)
        used.add(source)
        source_type = "URL" if use_url else "Topic"
        tone = random.choice(list(TONES))
        preset = random.choice(list(HOST_PRESETS))
        length = LENGTHS["5 min"]
        log.info("episode %d: %s %r · %s · %s", n + 1, source_type, source, tone, preset)

        try:
            text = extract_url_text(source).strip() if use_url else research_topic(source, groq_key).strip()
            if not text:
                tally.error(f"no source text for {source}")
                continue
            title, turns = generate_script(text[:MAX_SOURCE_CHARS], tone, TONES[tone], length, HOST_PRESETS[preset], groq_key)
            log.info("script ready: %r (%d turns)", title, len(turns))
            if DRY_RUN:
                log.info("[dry-run] skipping TTS + upload")
                tally.add("episodes_scripted")
                continue
            paths, provider = synthesize_turns(turns, preset)
            mp3, seconds = stitch_audio(paths)
            episode_id = str(uuid.uuid4())
            save_episode(client, episode_id, mp3, {
                "title": title,
                "duration_seconds": seconds,
                "source_type": source_type,
                "tone": tone,
                "host_preset": preset,
                "transcript": turns,
            })
            rec.record("episode", episode_id, "published", {"title": title, "source": source, "tts": provider, "seconds": seconds})
            tally.add("episodes_published")
            log.info("published %s (%ss, %s)", episode_id, seconds, provider)
        except Exception as e:  # noqa: BLE001 — one bad episode shouldn't stop the next
            tally.error(f"{source}: {type(e).__name__}: {e}")


if __name__ == "__main__":
    run_seeder("duologue", "Duologue AI seed", body)
