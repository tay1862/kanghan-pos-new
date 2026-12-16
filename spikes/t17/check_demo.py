"""Run offline against the exact one-file build. Arguments: demo HTML, screenshot directory."""
from pathlib import Path
import shutil
import sys

from playwright.sync_api import sync_playwright

source, target = map(Path, sys.argv[1:])
target.mkdir(parents=True, exist_ok=True)
html = source.read_text()
errors, requests = [], []

with sync_playwright() as tools:
    browser = tools.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
    page = browser.new_page(viewport={'width':390, 'height':844}, offline=True)
    page.set_default_timeout(5000)
    page.on('pageerror', lambda e: errors.append(str(e)[:140]))
    page.on('console', lambda e: errors.append(e.text[:140]) if e.type=='error' else None)
    page.on('request', lambda r: requests.append(r.url.split(':')[0]) if r.url.startswith(('http','ws')) else None)
    page.set_content(html)
    field = page.get_by_test_id
    field('sign-in').wait_for()
    def settle():
        page.evaluate('document.fonts.ready')
        page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')

    def click(name):
        field(name).click()
        settle()

    def check():
        settle()
        bad = page.evaluate("""[...document.querySelectorAll('[role=button],[data-testid],div[dir=auto]')]
            .filter(node=>node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 2)
            .map(node=>node.getAttribute('data-testid') || node.textContent.slice(0,20))""")
        assert not bad, (page.viewport_size,bad)
        assert not page.locator('input, textarea, [contenteditable=true]').count()
        assert not requests and not errors, (requests, errors)

    def size(width,height):
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(90)
        check()

    def picture(name):
        check()
        page.screenshot(path=target/(name+'.png'))

    for w,h,name in [(390,844,'mobile'),(1280,810,'desktop'),(320,680,'small')]:
        size(w,h)
        rect=field('sign-in').bounding_box()
        assert rect['y']+rect['height']<=h, rect
        picture(name)
    print('PASS: primary action fully visible on 320x680, 390x844 and 1280x810')
    click('reveal')
    assert field('password').inner_text()=='demo only'
    click('reveal')
    click('notices')
    assert 'SIL OPEN FONT LICENSE' in page.locator('body').inner_text()
    click('back')
    print('PASS: no editable credentials, masked synthetic value and font notices')
    heights={320:680,360:740,390:844,540:760,768:1024,880:720,1280:810}
    for n,(width,height) in enumerate(heights.items()):
        size(width,height)
        for j,lang in enumerate(['lo','th','en']):
            click('lang-'+lang)
            assert page.locator('html').get_attribute('lang')==lang
            assert ['ເຂົ້າລະບົບ','เข้าสู่ระบบ','Sign in'][j] in field('sign-in').inner_text()
            check()
            role=['OWNER','STAFF','PRODUCTION'][(n+j)%3]
            click('role-'+role)
            assert field('username').inner_text()==dict(OWNER='owner.demo',STAFF='staff.demo',PRODUCTION='kitchen.demo')[role]
            click('sign-in')
            field('greeting').wait_for()
            check()
            assert field('row').count()==(2 if role=='PRODUCTION' else 4)
            assert ('#0042' in field('items').inner_text())==(role!='PRODUCTION')
            if role=='PRODUCTION':
                assert 'ຄົວຫຼັກ' in field('items').inner_text()
            click('logout')
            assert field('greeting').count()==0
    print('PASS: 21 localized account flows, 7 widths, 3 roles and 3 languages without horizontal overflow')
    size(390,844)
    click('lang-lo')
    click('role-OWNER')
    click('sign-in')
    picture('owner')
    assert '3' in field('stat-PRODUCTION').inner_text()
    click('scope')
    click('scope-garden-STAFF')
    assert field('stat-PRODUCTION').count()==0
    click('scope')
    click('scope-river-OWNER')
    assert field('row').count()==0 and 'ບໍ່ມີລາຍການຄ້າງ' in field('items').inner_text()
    click('refresh')
    assert 'ລິມຂອງ' in field('scope').inner_text() and field('row').count()==0
    click('logout')
    print('PASS: assigned workspaces, empty second location, role-specific work and refresh')
    page.emulate_media(color_scheme='dark')
    click('lang-th')
    click('role-PRODUCTION')
    picture('dark')
    click('sign-in')
    picture('kitchen')
    assert field('scope').get_attribute('role') != 'button'
    field('scope').dispatch_event('click')
    assert field('scope-garden-OWNER').count()==0
    click('logout')
    click('lang-en')
    click('role-STAFF')
    field('sign-in').focus()
    page.keyboard.press('Enter')
    field('greeting').wait_for()
    check()
    click('logout')
    print('PASS: dark mode, kitchen station only and keyboard sign-in')
    assert not errors and not requests,(errors,requests)
    print('PASS: no HTTP requests, WebSockets or console errors')
    browser.close()
