"""Check the offline ordering UI. Pass the HTML file and an output folder."""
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

    click('sign-in')
    pic('home')
    click('new')
    click('save')
    assert by('position').count()==1
    fill('position','ລິມນ້ຳ 7')
    fill('guests','3')
    fill('ticket-note','ຂໍບ່ວງເພີ່ມ')
    by('position').blur()
    pic('entry')
    click('save')
    click('follow')
    click('add-rice')
    click('add-rice')
    click('add-salad')
    assert '120,000' in by('cart-total').inner_text()
    pic('mobile')
    for width,height in [(320,680),(360,740),(390,844),(540,760),(768,1024),(940,760),(1280,930)]:
        size(width,height)
        for lang in ['lo','th','en']:
            click('lang-'+lang)
            assert p.locator('html').get_attribute('lang')==lang
            assert '120,000' in by('cart-total').inner_text()
            check()
    print('PASS: mobile and split layouts, 21 size/language combinations retain the cart and whole LAK price')
    click('lang-lo')
    fill('note-0','ບໍ່ໃສ່ຜັກບົ່ວ')
    by('note-0').blur()
    pic('desktop')
    click('plus-1')
    click('minus-1')
    assert '120,000' in by('cart-total').inner_text()
    click('filter-drink')
    assert by('add-rice').count()==0 and by('add-juice').is_disabled()
    click('filter-all')
    search('lime')
    assert by('add-lemon').count()==1 and by('add-rice').count()==0
    click('search-clear')
    click('more')
    click('add-plain')
    assert '130,000' in by('cart-total').inner_text()
    click('remove-2')
    click('filter-all')
    size(390,844)
    click('cart')
    assert by('note-0').input_value()=='ບໍ່ໃສ່ຜັກບົ່ວ'
    pic('cart')
    click('separate-0')
    fill('note-2','ເຜັດຫຼາຍ')
    click('review')
    assert '165,000' in p.locator('body').inner_text()
    assert 'ເຜັດຫຼາຍ' in p.locator('body').inner_text()
    pic('confirm')
    click('confirm')
    pic('success')
    click('follow')
    assert by('portion').count()==4
    assert '165,000' in by('subtotal').inner_text()
    pic('detail')
    print('PASS: create, notes, quantity, search, category, sold out, paging, send 3 lines and 4 portions for 165000 LAK')
    click('void-0')
    click('void-preview')
    assert by('reason').count()==1
    fill('reason','ປ່ຽນໃຈ')
    click('void-preview')
    click('confirm')
    click('follow')
    assert '120,000' in by('subtotal').inner_text()
    assert not by('void-0').count()
    click('move')
    fill('position','ສວນ 5')
    click('save')
    click('change')
    fill('position','ສາລາ 9')
    click('save')
    click('follow')
    click('merge')
    assert by('ticket-44').count()==0 and by('ticket-46').count()==0
    click('ticket-43')
    check()
    click('confirm')
    click('follow')
    assert '150,000' in by('subtotal').inner_text()
    click('request-bill')
    click('confirm')
    click('follow')
    assert not by('request-bill').count()
    print('PASS: reason required, void 1 pending portion, move after duplicate warning, explicit merge, 150000 LAK bill request')
    click('back')
    click('filter-BILL_REQUESTED')
    search('#43')
    assert by('ticket-43').count()==1 and by('ticket-42').count()==0
    click('search-clear')
    click('filter-all')
    click('ticket-44')
    assert not by('menu').count() and not by('void-0').count()
    click('home')
    click('new')
    fill('position','ສວນ 5')
    click('save')
    click('duplicate')
    click('follow')
    click('add-tea')
    click('back')
    click('keep')
    assert '20,000' in by('cart-total').inner_text()
    click('back')
    click('discard')
    assert '0 ₭' in by('subtotal').inner_text()
    print('PASS: shared position opt-in, search and status filtering, checkout lock, keep and discard draft')
    click('home')
    click('logout')
    click('role-PRODUCTION')
    click('sign-in')
    assert not by('new').count() and not by('tickets').count()
    # Two initial kitchen portions plus three active portions from the new batch.
    assert by('row').count()==5,by('row').all_inner_texts()
    assert sum('ລິມນ້ຳ 12' in line for line in by('row').all_inner_texts())==4
    assert 'ລະບຽງ 3' not in by('items').inner_text()
    click('logout')
    click('role-OWNER')
    click('sign-in')
    click('scope')
    click('scope-river-OWNER')
    click('tickets')
    click('day')
    fill('float','150000')
    click('open-day')
    click('follow')
    assert by('ticket-43').count()==0
    click('create')
    fill('position','A')
    click('save')
    click('follow')
    p.emulate_media(color_scheme='dark')
    click('lang-th')
    click('add-tea')
    pic('dark')
    print('PASS: only assigned kitchen work, owner day open, separate branch, Thai dark mode')
    assert not requests and not errors
    print('PASS: standalone file, zero network requests, sockets or console errors')
    browser.close()
