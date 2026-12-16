"""Exercise the offline synthetic demonstration in Chromium via Python Playwright."""
from pathlib import Path
from shutil import which
from sys import argv

from playwright.sync_api import sync_playwright


def run(html: Path, output: Path):
    output.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=which("chromium"), headless=True)
        page = browser.new_page(viewport={"width": 1200, "height": 890})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: errors.append("Unexpected request " + r.method))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.set_content(html.read_text(encoding="utf-8"))
        page.set_default_timeout(4000)
        page.wait_for_selector("#mode-cash")
        page.screenshot(path=output / "desktop.png", full_page=True)
        page.set_viewport_size({"width": 390, "height": 844})
        page.screenshot(path=output / "mobile.png", full_page=True)

        def amount(selector):
            return int(page.locator("#" + selector).inner_text().split(" ")[0].replace(",", ""))

        def fits():
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            clipped = page.evaluate("""Array.from(document.querySelectorAll('button,select,.panel,dialog,.balance'))
                .filter(el => el.offsetWidth > 0 && el.scrollWidth > el.clientWidth+1)
                .map(el=>[el.id,el.className,el.scrollWidth,el.clientWidth])""")
            assert not clipped, clipped
            assert not errors, errors

        for width in (320, 360, 390, 540, 768, 880, 1200):
            page.set_viewport_size({"width": width, "height": 860})
            for locale in ("lo", "th", "en"):
                page.select_option("#language", locale)
                assert page.locator("html").get_attribute("lang") == locale
                page.select_option("#scenario", "0")
                page.click("#reset")
                assert amount("due") == 100000 and amount("change") == 20000
                fits()
                page.fill("#cashInput", "1.5")
                assert page.is_disabled("#pay")
                page.click('[data-amount="50000"]')
                assert amount("change") == 50000
                page.click("#pay")
                assert amount("due") == 50000 and page.is_disabled("#pay")
                page.click("#mode-mixed")
                page.fill("#bankInput", "50001")
                assert page.is_disabled("#pay")
                page.fill("#bankInput", "35000")
                page.fill("#cashInput", "40000")
                assert page.is_disabled("#pay")
                page.check("#verified")
                assert amount("change") == 25000
                fits()
                page.click("#pay")
                assert amount("net") == 100000 and amount("successValue") == 25000
                page.click("#next")
                assert page.is_visible("#dialog")
                page.click("#cancel")
                page.click("#next")
                page.click("#confirm")
                page.click('[data-refund="1"]')
                assert page.is_disabled("#confirm")
                page.select_option("#reason", "1")
                page.fill("#refundAmount", "15001")
                assert page.is_disabled("#confirm")
                page.fill("#refundAmount", "10000")
                fits()
                page.click("#confirm")
                assert amount("net") == 90000 and amount("count") == 3
                assert page.is_hidden("#form")
                page.click('[data-refund="1"]')
                page.select_option("#source", "transfer")
                page.select_option("#reason", "2")
                assert page.is_disabled("#confirm")
                page.check("#verifyRefund")
                assert page.is_enabled("#confirm")
                page.fill("#refundAmount", "5000")
                assert page.is_disabled("#confirm")
                page.check("#verifyRefund")
                page.click("#confirm")
                assert amount("net") == 85000
                page.select_option("#scenario", "1")
                page.click("#mode-transfer")
                page.check("#verified")
                page.click("#pay")
                page.click("#next")
                assert amount("due") == 40000
                page.click("#pay")
                page.click("#ready")
                page.click("#next")
                assert amount("successValue") == 90000 and page.is_hidden("#dialog")
                fits()
                page.select_option("#scenario", "2")
                page.click('[data-amount="100000"]')
                assert amount("change") == 24997
                page.click("#pay")
                page.click('[data-refund="0"]')
                page.select_option("#reason", "3")
                page.fill("#refundAmount", "3")
                page.click("#confirm")
                assert amount("due") == 3 and amount("net") == 75000
                fits()
            print("PASS: cash, mixed, partial, transfer, change, close, refund caps, split, odd kip, lo/th/en", width, "px")
        page.select_option("#scenario", "0")
        page.locator("#mode-transfer").press("Enter")
        assert page.locator("#mode-transfer").evaluate("el => el === document.activeElement")
        assert page.is_disabled("#pay")
        assert not errors, errors
        print("PASS: keyboard, focus, no page errors and zero network requests")
        browser.close()


if __name__ == "__main__":
    if len(argv) != 3:
        raise SystemExit("Usage: python3 spikes/t16/check_demo.py DEMO.html OUTPUT_DIR")
    run(Path(argv[1]), Path(argv[2]))
