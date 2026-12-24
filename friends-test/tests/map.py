"""Exercise the 2D map locally without contacting an external map provider."""
import os
from base64 import b64decode
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE"))
    page = browser.new_page(viewport={"width": 360, "height": 780})
    page.set_default_timeout(7000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # A 1-pixel PNG verifies browser decoding without relying on external map services.
    sample = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    simulated_outage = False

    def tile(route):
        requests.append(route.request)
        if simulated_outage:
            route.abort()
        else:
            route.fulfill(status=200, body=sample, content_type="image/png",
                          headers={"Access-Control-Allow-Origin": "*"})

    page.route("https://tile.openstreetmap.org/**", tile)
    page.goto("http://localhost:8787/")
    page.locator("#plan input[name=from]").fill("Jaipur Junction")
    page.locator("#plan input[name=to]").fill("Hawa Mahal")
    page.get_by_role("button", name="Estimate cost", exact=True).click()
    page.get_by_role("button", name="Compare costs").click()
    page.get_by_text("Automatic estimate", exact=False).wait_for()
    assert not requests
    page.get_by_role("button", name="Preview stops on street map").click()
    frame = page.frame_locator("#street")
    frame.get_by_text("Landmark route", exact=False).wait_for()
    assert len(requests) in range(1, 10)
    assert all(r.headers.get("referer") == "http://localhost:8787/" for r in requests), [
        r.headers.get("referer") for r in requests]
    assert all("?" not in r.url and "cookie" not in r.headers for r in requests)
    assert frame.locator(".pin").all_text_contents() == ["A", "B"]
    line = frame.locator("polyline").first
    initial = line.get_attribute("points")
    frame.get_by_role("button", name="Zoom in").click()
    zoomed = line.get_attribute("points")
    assert initial != zoomed
    frame.locator("#map").press("ArrowRight")
    assert zoomed != line.get_attribute("points")
    frame.get_by_role("button", name="Recenter map").click()
    assert line.get_attribute("points") == initial
    simulated_outage = True
    frame.get_by_role("button", name="Zoom out").click()
    frame.get_by_text("Street tiles unavailable", exact=False).wait_for()
    assert frame.locator(".pin").all_text_contents() == ["A", "B"]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    print("Map opt-in, referrer, zoom, pan, recenter and offline markers passed")
    browser.close()
