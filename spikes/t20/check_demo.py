"""Check the offline notification inbox. Pass the HTML file and an output folder."""
from pathlib import Path
import shutil
import sys
from playwright.sync_api import sync_playwright

html, folder = map(Path, sys.argv[1:])
folder.mkdir(parents=True, exist_ok=True)
errors, requests = [], []

with sync_playwright() as tools:
    browser = tools.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
    p = browser.new_page(viewport={'width':390,'height':844}, offline=True)
    p.set_default_timeout(4500)
    p.on('pageerror',lambda e: errors.append(str(e)[:140]))
    p.on('console',lambda e: errors.append(e.text[:140]) if e.type=='error' else None)
    p.on('request',lambda r: requests.append(r.url.split(':')[0]) if r.url.startswith(('http','ws')) else None)
    p.on('websocket',lambda _: requests.append('ws'))
    p.set_content(html.read_text())
    by = p.get_by_test_id
    def check():
        p.evaluate('document.fonts.ready')
        p.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
        bad = p.evaluate("""[...document.querySelectorAll('[role=button],input,div[dir=auto]')].filter(node=>
          node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 3 && !node.value)
          .map(node=>[node.getAttribute('data-testid')||node.textContent.slice(0,30),node.scrollWidth,node.clientWidth])""")
        if bad or errors:
            p.screenshot(path=folder/'issue.png')
        assert not bad,(p.viewport_size,bad)
        assert not errors and not requests,(errors,requests)

    def click(name):
        by(name).click()
        p.wait_for_timeout(32)

    def pic(name):
        check()
        p.screenshot(path=folder/(name+'.png'))

    def size(w,h):
        p.set_viewport_size({'width':w,'height':h})
        p.wait_for_timeout(120)
        check()

    def fill(name,text):
        by(name).fill(text)

    def search(text):
        fill('search',text)
        by('search').press('Enter')
        p.wait_for_timeout(90)

    def login(role):
        click('role-'+role)
        click('sign-in')
        by('greeting').wait_for()

    def batch(text):
        return by('batch').filter(has_text=text).first

    def action(text, name):
        batch(text).get_by_test_id(name).first.click()
        p.wait_for_timeout(70)


    def notice(index):
        by('notice-row').nth(index).click()
        by('notice-detail').wait_for()
        check()

    def unread(n):
        assert by('inbox-count').inner_text()==str(n),by('inbox-count').inner_text()

    login('OWNER')
    click('stat-bell')
    unread(2)
    assert by('notice-row').count()==3
    notice(0)
    assert '#0042' in by('notice-detail').inner_text()
    pic('mobile')
    for width,height in [(320,680),(360,740),(390,844),(540,810),(768,1024),(940,780),(1280,880)]:
        size(width,height)
        for lang in ['lo','th','en']:
            click('lang-'+lang)
            assert p.locator('html').get_attribute('lang')==lang
            assert by('notice-ticket').count() and by('mark-read').count()
            check()
    print('PASS: 21 size and language combinations for notification list and bill detail')
    click('lang-lo')
    pic('desktop')
    p.emulate_media(color_scheme='dark')
    click('lang-th')
    pic('dark')
    p.emulate_media(color_scheme='light')
    click('mark-read')
    by('notice-read').wait_for()
    unread(1)
    click('unread-only')
    assert by('notice-row').count()==1
    notice(0)
    assert '#0044' in by('notice-detail').inner_text()
    click('mark-read')
    by('inbox-empty').wait_for()
    unread(0)
    click('all-notices')
    notice(0)
    click('notice-ticket')
    by('subtotal').wait_for()
    click('home')
    click('scope')
    click('scope-garden-STAFF')
    click('stat-bell')
    unread(0)
    assert by('notice-row').count()==1
    click('inbox-back')
    click('scope')
    click('scope-river-OWNER')
    click('stat-bell')
    by('inbox-empty').wait_for()
    unread(0)
    click('inbox-back')
    click('logout')
    print('PASS: explicit read, unread filter, ticket link, shared account receipt and role/branch isolation')
    size(390,844)
    click('lang-lo')
    login('STAFF')
    click('stat-bell')
    unread(1)
    click('inbox-back')
    click('new')
    fill('position','ສາລາ 20')
    click('save')
    click('follow')
    for name in ['rice','rice','tea']:
        click('add-'+name)
    click('cart')
    click('review')
    click('confirm')
    click('follow')
    click('request-bill')
    click('confirm')
    click('follow')
    click('home')
    click('logout')
    login('PRODUCTION')
    click('stat-bell')
    unread(3)
    notice(0)
    assert '#0046' in by('notice-detail').inner_text()
    assert not by('notice-ticket').count()
    assert 'ບານ້ຳ' not in by('notice-detail').inner_text()
    click('mark-read')
    click('notice-queue')
    action('#0046','select-batch')
    assert not by('station-notices').count()
    click('review-batch')
    click('confirm-batch')
    click('filter-PREPARING')
    action('#0046','select-batch')
    click('review-batch')
    click('confirm-batch')
    click('station-notices')
    unread(3)
    notice(0)
    assert '#0046' in by('notice-detail').inner_text()
    pic('kitchen')
    click('inbox-back')
    click('board-back')
    click('logout')
    login('STAFF')
    click('stat-bell')
    unread(2)
    assert by('notice-row').count()==2
    notice(0)
    assert '#0046' in by('notice-detail').inner_text()
    click('mark-read')
    click('inbox-back')
    click('logout')
    login('OWNER')
    click('stat-bell')
    unread(2)
    click('unread-only')
    assert by('notice-row').count()==2
    notice(1)
    assert '#0046' in by('notice-detail').inner_text()
    print('PASS: new order, kitchen-only context, bulk Ready once per account, independent receipts and Owner bill request')
    print('PASS: zero external requests, sockets, horizontal overflow or browser errors')
    browser.close()
