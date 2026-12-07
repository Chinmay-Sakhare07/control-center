"""Keep Duologue's Streamlit Community Cloud app awake.

An HTTP ping is not enough: Streamlit Cloud only counts real browser sessions, and a sleeping
app shows a "get this app back up" button that has to be clicked. This opens the app in headless
Chromium, clicks that button if it's there, and waits for the app UI to render.

It also prints the undocumented /api/v2/app/status code before and after, so the dashboard's
"Streamlit status code N" can be mapped to awake/asleep over time.
"""

from __future__ import annotations

import os
import sys

from playwright.sync_api import TimeoutError as PWTimeout
from playwright.sync_api import sync_playwright

URL = (os.getenv("DUOLOGUE_WEB_URL") or "https://duologue-ai.streamlit.app").rstrip("/")


def status_code(page) -> str:
    try:
        r = page.request.get(f"{URL}/api/v2/app/status", timeout=15_000)
        return str(r.json().get("status"))
    except Exception as e:  # noqa: BLE001
        return f"n/a ({type(e).__name__})"


def main() -> None:
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(URL + "/", wait_until="domcontentloaded", timeout=90_000)
        before = status_code(page)

        woke = False
        try:
            button = page.get_by_role("button", name="get this app back up", exact=False)
            button.wait_for(timeout=12_000)
            button.click()
            woke = True
            print("app was asleep — clicked the wake button")
        except PWTimeout:
            print("no wake button — app was awake")

        # The app renders inside an iframe; wait for Streamlit's main block to appear.
        ok = False
        try:
            frame = page.frame_locator("iframe[title='streamlitApp']")
            frame.locator("[data-testid='stApp']").wait_for(timeout=180_000 if woke else 60_000)
            ok = True
        except PWTimeout:
            print("app UI did not render in time")
        after = status_code(page)
        browser.close()

    line = f"Streamlit wake: asleep={woke} rendered={ok} status_before={before} status_after={after}"
    print(line)
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(f"### {line}\n")
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
