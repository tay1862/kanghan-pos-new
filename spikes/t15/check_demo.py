"""Exercise the standalone synthetic demo in memory. Optional Python Playwright check."""

from pathlib import Path
from shutil import which
from sys import argv

from playwright.sync_api import sync_playwright


def run(html: Path, output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=which("chromium"), headless=True)
        page = browser.new_page(viewport={"width": 1200, "height": 850})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        page.on("request", lambda req: errors.append(f"Network request: {req.method}"))
        page.set_content(html.read_text(encoding="utf-8"))
        page.wait_for_selector("#pick-0-0", timeout=5000)
        page.screenshot(path=output / "desktop.png", full_page=True)
        page.set_viewport_size({"width": 390, "height": 840})
        page.screenshot(path=output / "mobile.png", full_page=True)

        def amounts():
            values = page.locator(".amount").all_text_contents()
            return [int(value.split(" ")[0].replace(",", "")) for value in values]

        def fits():
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert page.evaluate("""Array.from(document.querySelectorAll('button,select')).every(
                el => el.clientWidth >= el.scrollWidth - 1 && el.getBoundingClientRect().height >= 44
            )""")

        for width in (320, 360, 390, 540, 768, 880, 1200):
            page.set_viewport_size({"width": width, "height": 860})
            for locale in ("lo", "th", "en"):
                page.select_option("#language", locale)
                assert page.locator("html").get_attribute("lang") == locale
                assert amounts() == [50000, 50000]
                fits()
                page.click("#pick-0-1")
                assert amounts() == [25000, 75000]
                page.click("#pick-1-1")
                assert amounts() == [0, 100000] and page.is_disabled("#action")
                page.click("#pick-0-0")
                page.click("#plus")
                assert sum(amounts()) == 100000 and len(amounts()) == 3
                page.click("#plus")
                assert amounts() == [25000] * 4 and page.is_disabled("#plus")
                fits()
                page.click("#minus")
                assert len(amounts()) == 3
                page.click("#action")
                assert page.is_disabled("#pick-0-0") and page.is_disabled("#example")
                fits()
                page.click("#action")
                assert amounts() == [100000]
                page.click("#action")
                assert amounts() == [50000, 50000]
                page.select_option("#example", "1")
                assert amounts() == [50000, 40000]
                page.select_option("#example", "2")
                assert amounts() == [50002, 40003]
                page.select_option("#example", "0")
                assert not errors, errors
            print("PASS: offline split, empty, 3-4 bills, confirm, reopen, repeat, non-round LAK in lo/th/en at", width, "px")
        page.locator("#pick-2-0").press("Enter")
        assert amounts() == [75000, 25000]
        assert page.locator("#pick-2-0").evaluate("el => el === document.activeElement")
        assert not errors, errors
        print("PASS: keyboard activation, focus and zero network requests")
        browser.close()


if __name__ == "__main__":
    if len(argv) != 3:
        raise SystemExit("Usage: python3 spikes/t15/check_demo.py DEMO.html OUTPUT_DIR")
    run(Path(argv[1]), Path(argv[2]))
