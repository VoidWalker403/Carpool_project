"""Exercise two real browser sessions on a disposable CI database."""

import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from time import monotonic

import requests
from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:8321"
if (
    os.getenv("GITHUB_ACTIONS") != "true"
    or os.getenv("POSTGRES_DB") != "carpool"
    or os.getenv("DJANGO_DEBUG") != "1"
):
    raise SystemExit("Run on a fresh CI service database only.")
seed = subprocess.check_output([sys.executable, "manage.py", "seed_demo"], text=True)
creds = dict(re.findall(r"Development login: (\S+) / (\S+)", seed))
assert len(creds) == 2
errors = []


def signed_in(browser, role, width):
    page = browser.new_page(viewport={"width": width, "height": 865})
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(BASE + "/login/")
    page.locator("#id_username").fill(role)
    page.locator("#id_password").fill(creds[role])
    page.get_by_role("button", name="Sign in", exact=True).click()
    expect(page.locator("h1")).to_contain_text(
        "Driver dashboard" if role == "demo-driver" else "Find your next ride"
    )
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    return page


def probe(cookie):
    t = monotonic()
    response = requests.get(
        BASE + "/passenger/",
        cookies={"sessionid": cookie},
        allow_redirects=False,
        timeout=12,
    )
    assert response.status_code == 200 and "My ride requests" in response.text
    return round((monotonic() - t) * 1000)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    passenger = signed_in(browser, "demo-passenger", 375)
    driver = signed_in(browser, "demo-driver", 1366)
    passenger.get_by_role("button", name="Confirm seat").click()
    expect(passenger.get_by_text("Booking confirmed.", exact=True)).to_be_visible()
    passenger.get_by_text("Trip details & messages").click()
    passenger.locator("#id_body").fill("Meet by the library")
    passenger.get_by_role("button", name="Send message").click()
    expect(passenger.get_by_text("Meet by the library")).to_be_visible()
    driver.get_by_text("Manage trip").click()
    driver.get_by_text("Trip details & messages").click()
    expect(driver.get_by_text("Meet by the library")).to_be_visible()
    driver.go_back()
    driver.get_by_role("button", name="Start trip").click()
    for name in ("Demo Market Square", "Demo Library", "Demo Central Station"):
        driver.get_by_role("button", name="Reached " + name).click()
    expect(driver.get_by_text("Completed", exact=True)).to_be_visible()
    passenger.goto(BASE + "/contributions/")
    expect(passenger.get_by_text("Demo Market Square → Demo Library")).to_be_visible()
    cookie = next(
        c["value"] for c in passenger.context.cookies() if c["name"] == "sessionid"
    )
    with ThreadPoolExecutor(max_workers=8) as pool:
        samples = sorted(pool.map(probe, [cookie] * 80))
    print(
        "Dashboard smoke under eight clients: 80 successful responses. P95",
        samples[75],
        "ms",
    )
    assert not errors, errors
    browser.close()
