"""Check the offline order drafts. Pass the HTML file and an output folder."""
from pathlib import Path
import shutil
import sys
from playwright.sync_api import sync_playwright

html, folder = map(Path, sys.argv[1:])
folder.mkdir(parents=True, exist_ok=True)
errors, requests = [], []

with sync_playwright() as tools:
    browser = tools.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
    p = browser.new_page(viewport={'width':390,'height':844}, timezone_id='Asia/Vientiane', offline=True)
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

    def login(role):
        click('role-'+role)
        click('sign-in')
        by('greeting').wait_for()

    def ticket(n):
        click('tickets')
        click('ticket-'+str(n))
        by('subtotal').wait_for()

    login('STAFF')
    ticket(43)
    click('menu')
    by('add-rice').wait_for()
    click('demo-connection')
    by('local-copy').wait_for()
    assert 'ອອຟລາຍ' in by('local-copy').inner_text()
    click('add-rice')
    click('add-tea')
    click('cart')
    fill('note-0','ບໍ່ເຜັດ')
    click('separate-0')
    fill('note-2','ເຜັດໜ້ອຍ')
    by('note-2').blur()
    by('draft-saved').wait_for()
    assert '110,000' in by('cart-total').inner_text()
    assert not by('review').count() and not by('confirm').count()
    click('park')
    by('resume-43').wait_for()
    assert '110,000' in by('resume-43').inner_text()
    assert not by('create').count() and by('local-copy').count()
    pic('mobile')
    print('PASS: Staff starts a 110000 LAK draft offline, preserves two separate notes and parks it without sending')
    click('ticket-43')
    by('draft-saved').wait_for()
    assert by('note-0').input_value()=='ບໍ່ເຜັດ' and by('note-2').input_value()=='ເຜັດໜ້ອຍ'
    assert '110,000' in by('cart-total').inner_text() and not by('review').count()
    click('continue')
    by('add-rice').wait_for()
    size(1280,960)
    pic('desktop')
    p.emulate_media(color_scheme='dark')
    click('lang-th')
    pic('dark')
    p.emulate_media(color_scheme='light')
    for width,height in [(320,680),(360,740),(390,844),(540,810),(768,1024),(940,780),(1280,960)]:
        size(width,height)
        for lang in ['lo','th','en']:
            click('lang-'+lang)
            assert p.locator('html').get_attribute('lang')==lang
            assert '110,000' in by('cart-total').inner_text() and not by('review').count()
            check()
    print('PASS: cached menu and preserved basket in 21 language and viewport combinations, no send action offline')
    click('lang-lo')
    size(390,844)
    pic('menu')
    click('cart')
    pic('cart')
    click('park')
    click('resume-43')
    click('demo-connection')
    by('review').wait_for()
    assert not by('local-copy').count()
    assert by('note-2').input_value()=='ເຜັດໜ້ອຍ'
    click('review')
    pic('review')
    click('confirm')
    by('success').wait_for()
    assert '110,000' in by('success').inner_text()
    click('follow')
    assert by('portion').count()==4
    assert 'ບໍ່ເຜັດ' in p.locator('body').inner_text()
    assert 'ເຜັດໜ້ອຍ' in p.locator('body').inner_text()
    pic('sent')
    click('back')
    by('ticket-43').wait_for()
    assert not by('resume-43').count()
    print('PASS: reconnect rechecks the ticket and catalog, requires review and explicit send, receipt clears the draft')
    click('ticket-42')
    click('menu')
    click('add-tea')
    click('back')
    click('park')
    by('resume-42').wait_for()
    click('home')
    click('logout')
    login('OWNER')
    ticket(42)
    assert not by('draft-list').count()
    click('demo-connection')
    by('local-copy').wait_for()
    for action in ['move','merge','checkout','void-0','request-bill']:
        assert not by(action).count(),action
    click('back')
    by('ticket-42').wait_for()
    assert not by('create').count() and not by('filter-CLOSED').count() and not by('draft-list').count()
    print('PASS: cached Owner detail blocks checkout, void, move and merge. Staff draft absent from Owner scope')
    click('demo-connection')
    click('home')
    click('logout')
    login('STAFF')
    click('tickets')
    by('resume-42').wait_for()
    click('resume-42')
    by('check-draft').wait_for()
    assert not by('review').count()
    pic('restored')
    click('home')
    click('discard')
    by('subtotal').wait_for()
    click('back')
    by('ticket-42').wait_for()
    assert not by('resume-42').count()
    check()
    print('PASS: same account restores its own draft, fresh review required and explicit discard removes the draft')
    assert not errors and not requests
    print('PASS: local demo with zero external requests, sockets, browser errors or horizontal text overflow')
    browser.close()
