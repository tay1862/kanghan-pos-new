"""Check the offline production queue. Pass the HTML file and an output folder."""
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

    login('STAFF')
    assert not by('open-kitchen').count()
    click('new')
    fill('position','ສາລາ 19')
    click('save')
    click('follow')
    for name in ['rice','rice','chicken','tea']:
        click('add-'+name)
    click('cart')
    fill('note-0','ບໍ່ໃສ່ຜັກບົ່ວ')
    fill('note-1','ແຍກນ້ຳຈິ້ມ')
    click('review')
    click('confirm')
    click('follow')
    assert '160,000' in by('subtotal').inner_text()
    click('home')
    click('logout')
    login('PRODUCTION')
    click('open-kitchen')
    assert by('pending-count').inner_text()=='4' and by('preparing-count').inner_text()=='1'
    assert 'ແຍກນ້ຳຈິ້ມ' in batch('#0046').inner_text()
    assert '160,000' not in p.locator('body').inner_text()
    assert by('station-switch').is_disabled() or by('station-switch').get_attribute('aria-disabled')=='true'
    assert not by('stock-tea').count()
    print('PASS: kitchen sees 3 new portions with notes, 2 prior, no drinks, no bill price or staff controls')
    for width,height in [(320,680),(360,740),(390,844),(540,810),(768,1024),(940,780),(1280,880)]:
        size(width,height)
        for lang in ['lo','th','en']:
            click('lang-'+lang)
            assert p.locator('html').get_attribute('lang')==lang
            assert by('start').count()==4 and by('ready').count()==1
            check()
    print('PASS: 21 size and language combinations across queue and action controls')
    click('lang-lo')
    pic('desktop')
    size(390,844)
    click('filter-PREPARING')
    assert by('start').count()==0 and by('ready').count()==1
    click('filter-all')
    search('ສາລາ')
    assert by('batch').count()==1
    click('search-clear')
    action('#0043','start')
    assert by('pending-count').inner_text()=='3' and by('preparing-count').inner_text()=='2'
    action('#0046','select-batch')
    assert by('toggle-unit').count()==5
    assert batch('#0042').get_by_test_id('toggle-unit').first.is_disabled()
    batch('#0046').get_by_test_id('toggle-unit').nth(2).click()
    assert '(2)' in by('review-batch').inner_text()
    click('review-batch')
    assert by('portion-row').count()==2
    size(320,680)
    check()
    click('cancel-selection')
    size(390,844)
    click('review-batch')
    pic('review')
    click('confirm-batch')
    assert by('pending-count').inner_text()=='1' and by('preparing-count').inner_text()=='4'
    click('filter-PREPARING')
    action('#0046','select-batch')
    click('review-batch')
    click('confirm-batch')
    click('filter-all')
    action('#0043','ready')
    assert by('pending-count').inner_text()=='1' and by('preparing-count').inner_text()=='1'
    click('station-refresh')
    pic('mobile')
    print('PASS: single Start and Ready, selection limited to one state and ticket, bulk review, deselect and confirm')
    click('view-history')
    click('window-7d')
    search('#0046')
    assert by('portion-row').count()==2
    click('search-clear')
    click('window-all')
    assert by('portion-row').count()==4
    pic('history')
    click('filter-CANCELLED')
    assert by('no-work').count()
    click('view-stock')
    assert by('stock-row').count()==10 and not by('stock-tea').count()
    search('bamboo')
    assert by('stock-row').count()==1
    click('stock-soup')
    click('save-stock')
    assert by('missing-reason').count()
    fill('stock-reason','ໜໍ່ໄມ້ໝົດ')
    pic('reason')
    click('save-stock')
    click('search-clear')
    assert 'ເປີດຂາຍຄືນ' in by('stock-soup').inner_text()
    pic('menu')
    click('board-back')
    click('logout')
    login('STAFF')
    click('tickets')
    click('ticket-46')
    assert '2/4' in p.locator('body').inner_text() and not by('void-0').count()
    click('menu')
    assert by('add-soup').is_disabled()
    click('back')
    click('void-2')
    fill('reason','ລູກຄ້າປ່ຽນໃຈ')
    click('void-preview')
    click('confirm')
    click('follow')
    assert '110,000' in by('subtotal').inner_text()
    print('PASS: history windows, ready counts in staff ticket, reason required, sale blocked, only pending chicken can be voided in the kitchen order')
    click('home')
    click('logout')
    login('PRODUCTION')
    click('open-kitchen')
    click('view-history')
    click('filter-CANCELLED')
    assert by('portion-row').count()==1 and 'ລູກຄ້າປ່ຽນໃຈ' not in p.locator('body').inner_text()
    click('view-stock')
    click('stock-soup')
    fill('stock-reason','ມີໜໍ່ໄມ້ແລ້ວ')
    click('save-stock')
    assert 'ແຈ້ງໝົດ' in by('stock-soup').inner_text()
    click('board-back')
    click('logout')
    login('OWNER')
    click('open-kitchen')
    click('station-switch')
    click('station-bar')
    assert by('portion-row').count()==2 and 'ຊາໝາກນາວ' in batch('#0046').inner_text()
    action('#0046','start')
    click('station-refresh')
    p.emulate_media(color_scheme='dark')
    click('lang-th')
    pic('dark')
    click('view-stock')
    assert by('stock-row').count()==4 and not by('stock-rice').count()
    click('lang-en')
    size(320,680)
    click('stock-juice')
    check()
    click('cancel-stock')
    click('station-switch')
    click('station-kitchen')
    assert by('portion-row').count()==1
    click('board-back')
    click('tickets')
    click('ticket-46')
    click('menu')
    assert not by('add-soup').is_disabled()
    print('PASS: private cancellation reason omitted, stock restored, owner switches kitchen and bar, Thai dark mode, narrow English screen')
    assert not requests and not errors,(requests,errors)
    print('PASS: standalone HTML with no HTTP requests, sockets or console errors')
    browser.close()
