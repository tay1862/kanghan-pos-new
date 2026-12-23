from pathlib import Path
import http.client
import json
import os
import sqlite3
import ssl
import sys
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import sync_playwright

origin, certificate, accounts=json.load(sys.stdin)
port=urlsplit(origin).port
assert origin==f'https://127.0.0.1:{port}'
tls=ssl.create_default_context(cadata=certificate)
traffic=[]
local=sqlite3.connect(':memory:')
local.row_factory=sqlite3.Row

def bridge(url, method, headers, body):
    assert url.startswith('https://test.invalid/api/v1/')
    path=url.removeprefix('https://test.invalid')
    if 'origin' in headers:
        headers['origin']=origin
    client=http.client.HTTPSConnection('127.0.0.1',port,context=tls,timeout=20)
    try:
        client.request(method,path,body=body.encode() if body is not None else None,headers=headers)
        result=client.getresponse()
        traffic.append((method,path,result.status))
        return dict(body=result.read().decode(),status=result.status,token=result.getheader('set-auth-token'))
    finally:
        client.close()

def storage(mode, query, args):
    if mode=='exec':
        local.executescript(query)
        return None
    if mode=='get':
        return [dict(row) for row in local.execute(query,args)]
    cursor=local.execute(query,args)
    local.commit()
    return dict(changes=cursor.rowcount)


from playwright.sync_api import expect
html, screen = map(Path, sys.argv[1:])
screen.mkdir(parents=True, exist_ok=True)

with sync_playwright() as tools:
    browser=tools.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), headless=True)
    errors=[]
    def boot(width=390, height=844, color='light', config=False, lang=None):
        page=browser.new_page(viewport={'width':width,'height':height},color_scheme=color)
        page.set_default_timeout(24000)
        page.on('pageerror',lambda error:errors.append(str(error).splitlines()[0]))
        page.expose_function('callApi',bridge)
        page.expose_function('localSql',storage)
        page.route('https://media.example.test/**',lambda route:route.fulfill(status=200,body=(Path(__file__).resolve().parents[4]/'apps/mobile/assets/icon.png').read_bytes(),content_type='image/png'))
        page.evaluate('(config)=>{window.testConfiguration=config}',config)
        page.set_content(html.read_text())
        page.evaluate('(ids)=>{window.makeId=()=>ids.shift()}',[str(uuid4()) for _ in range(80)])
        if lang is not None:
            page.get_by_test_id(f'lang-{lang}').click()
        return page

    def login(page, account):
        t=page.get_by_test_id
        t('username').fill(account['username'])
        t('password').fill(account['password'])
        t('sign-in').click()
        t('greeting').wait_for()

    def shot(page,name):
        page.evaluate('()=>document.fonts.ready')
        page.screenshot(path=screen/f'{name}.png', animations='disabled')

    def fits(page,id):
        bounds=page.get_by_test_id(id).bounding_box()
        assert bounds and bounds['width']>=48 and bounds['height']>=47,(id,bounds)
        assert bounds['x']>=0 and bounds['x']+bounds['width'] <= page.viewport_size['width']+1,(id,bounds)
        assert bounds['y']>=0 and bounds['y']+bounds['height'] <= page.viewport_size['height']+1,(id,bounds)
        return bounds

    owner,staff,kitchen,_ = accounts
    page=boot(320,640,config=True)
    expect(page.get_by_test_id('server-configuration')).to_be_visible()
    assert not page.get_by_test_id('sign-in').count() and not traffic
    page.close()
    page=boot()
    t=page.get_by_test_id
    expect(t('sign-in')).to_be_disabled()
    fits(page,'sign-in')
    shot(page,'01-login')
    t('username').press('Enter')
    expect(t('password')).to_be_focused()
    login(page,staff)
    expect(t('row').first).to_contain_text('50,000 ₭')
    shot(page,'02-staff')
    page.set_viewport_size({'width':320,'height':640})
    for id in ['new','tickets','stat-bell','more-actions']:
        fits(page,id)
    t('home-filter-pay').click()
    expect(t('row')).to_have_count(0)
    t('home-filter-open').click()
    expect(t('row')).to_have_count(1)
    t('more-actions').click()
    expect(t('workspace-tools')).to_be_visible()
    expect(t('lang-en')).to_be_visible()
    t('dashboard-home').click()
    t('search').fill('ສວນ')
    t('search-go').click()
    expect(t('ticket-1')).to_contain_text('50,000 ₭')
    fits(page,'create')
    t('back').click()
    expect(t('dashboard')).to_be_visible()
    page.set_viewport_size({'width':390,'height':844})
    t('new').click()
    t('position').fill('ໂຕະ 12')
    t('guests').fill('2')
    t('save').click()
    t('follow').click()
    expect(t('add-rice')).to_be_visible()
    t('add-rice').click()
    t('add-rice').click()
    expect(t('cart-total')).to_have_text('50,000 ₭')
    shot(page,'03-menu')
    for width,height in [(320,640),(360,780),(390,844)]:
        page.set_viewport_size({'width':width,'height':height})
        start=fits(page,'cart')
        menu=t('menu-list')
        assert menu.evaluate('(n)=>n.scrollHeight>n.clientHeight+100')
        menu.evaluate('(n)=>n.scrollTop=n.scrollHeight')
        assert menu.evaluate('(n)=>n.scrollTop')>100
        end=fits(page,'cart')
        assert abs(start['y']-end['y'])<1 and end['y']+end['height']>=height-13,(width, start,end)
        menu.evaluate('(n)=>n.scrollTop=0')
    page.set_viewport_size({'width':1024,'height':900})
    fits(page,'review')
    assert t('cart-lines').count()==1 and t('menu-list').count()==1
    page.set_viewport_size({'width':390,'height':844})
    print('PASS boot fails closed without server. Signed Staff home uses three compact phone widths, stable cart and a tablet sidebar.',flush=True)
    t('cart').click()
    t('edit-note-0').click()
    t('note-0').fill('ສູດເດີມ')
    expect(t('cart-line-0')).to_contain_text('ສູດເດີມ')
    t('note-done-0').click()
    t('split-one-0').click()
    t('note-mild-0').click()
    expect(t('cart-line-0')).to_contain_text('ບໍ່ເຜັດ')
    expect(t('cart-line-1')).to_contain_text('ສູດເດີມ')
    expect(t('cart-line-1')).not_to_contain_text('ບໍ່ເຜັດ')
    expect(t('cart-total')).to_have_text('50,000 ₭')
    shot(page,'04-cart')
    t('note-done-0').click()
    t('review').click()
    fits(page,'confirm')
    shot(page,'05-review')
    t('confirm').click()
    t('success').wait_for()
    t('follow').click()
    expect(t('subtotal')).to_have_text('50,000 ₭')
    portions=t('portion')
    assert portions.count()==2
    expect(portions.first).to_contain_text('ບໍ່ເຜັດ')
    expect(portions.nth(1)).not_to_contain_text('ບໍ່ເຜັດ')
    fits(page,'menu')
    shot(page,'06-ticket')
    assert sum(method=='POST' and path.endswith('/orders') and status==201 for method,path,status in traffic)==1
    print('PASS signed Staff created a ticket and sent two identical dishes with independent notes and 50,000 LAK total.',flush=True)
    page.close()
    page=boot(320,690,'dark')
    t=page.get_by_test_id
    login(page,kitchen)
    t('open-kitchen').click()
    expect(t('search')).to_have_count(0)
    t('station-search').click()
    expect(t('search')).to_be_visible()
    t('station-search').click()
    expect(t('search')).to_have_count(0)
    batch=t('batch').filter(has_text='ໂຕະ 12')
    expect(batch).to_have_count(1)
    expect(batch.get_by_test_id('portion-row')).to_have_count(2)
    one=batch.get_by_test_id('portion-row').nth(0)
    two=batch.get_by_test_id('portion-row').nth(1)
    expect(one.locator('[data-testid^=portion-label-]')).to_have_text('01')
    expect(two.locator('[data-testid^=portion-label-]')).to_have_text('02')
    expect(one).to_contain_text('ບໍ່ເຜັດ')
    expect(two).not_to_contain_text('ບໍ່ເຜັດ')
    assert not batch.locator('img').count()
    one.get_by_test_id('start').click()
    expect(one.get_by_test_id('ready')).to_be_visible()
    expect(two.get_by_test_id('start')).to_be_visible()
    page.set_viewport_size({'width':390, 'height':844})
    shot(page,'07-kitchen')
    one.get_by_test_id('ready').click()
    expect(batch.get_by_test_id('portion-row')).to_have_count(1)
    expect(batch.locator('[data-testid^=portion-label-]')).to_have_text('02')
    t('view-history').click()
    expect(batch.get_by_test_id('portion-row')).to_have_count(1)
    expect(batch.locator('[data-testid^=portion-label-]')).to_have_text('01')
    expect(batch).to_contain_text('ບໍ່ເຜັດ')
    t('view-stock').click()
    t('stock-rice').click()
    expect(t('stock-reason')).to_be_visible()
    t('cancel-stock').click()
    expect(t('stock-rice')).to_be_visible()
    print('PASS Production kitchen groups both statuses and preserves portion numbers through Start, Ready, and History.',flush=True)
    page.close()
    page=boot(lang='en')
    t=page.get_by_test_id
    login(page,owner)
    t('open-admin').click()
    t('admin-record-rice').click()
    t('admin-image').fill('https://media.example.test/rice.png')
    t('admin-reason').fill('Update the dish photo')
    t('admin-prepare').click()
    expect(t('admin-review')).to_contain_text('media.example.test')
    t('admin-confirm').click()
    expect(t('admin-success')).to_be_visible()
    shot(page,'08-admin')
    t('admin-tab-staff').click()
    t('admin-new').click()
    expect(t('admin-editor')).to_be_visible()
    t('admin-edit-close').click()
    t('admin-back').click()
    t('stat-bell').click()
    expect(t('inbox-title')).to_be_visible()
    shot(page,'09-inbox')
    t('inbox-back').click()
    t('tickets').click()
    ticket=t('ticket-2')
    expect(ticket).to_contain_text('ໂຕະ 12')
    ticket.click()
    t('menu').click()
    expect(page.locator('img[src="https://media.example.test/rice.png"]').first).to_be_attached()
    t('back').click()
    t('checkout').click()
    expect(t('balance')).to_have_text('50,000 ₭')
    shot(page,'10-checkout')
    t('lock-ticket').click()
    page.set_viewport_size({'width':320,'height':640})
    fits(page,'cash-confirm')
    t('cash-confirm').click()
    t('cash-next').click()
    t('pay-1').click()
    t('exact-cash').click()
    t('review-payment').click()
    expect(t('quoted-change')).to_contain_text('0 ₭')
    t('cash-confirm').click()
    expect(t('cash-success')).to_be_visible()
    expect(t('paid-change')).to_contain_text('0 ₭')
    print('PASS signed Owner saves a photo URL, opens inbox, checks out and records a 50,000 LAK cash payment with zero change.',flush=True)
    t('cash-home').click()
    t('more-actions').click()
    t('day-totals').click()
    expect(t('day-open-tickets')).to_be_visible()
    expect(t('day-kitchen-pending')).to_be_visible()
    expect(t('review-day-close')).to_have_count(0)
    t('back').click()
    t('more-actions').click()
    t('lang-lo').click()
    t('scope').click()
    t('scope-trial-clean-OWNER').click()
    expect(t('day-start')).to_be_visible()
    expect(t('row')).to_have_count(0)
    shot(page,'12-first-shift')
    t('day-start').click()
    t('next-day').click()
    t('float').fill('100000')
    t('open-day').click()
    t('success').wait_for()
    t('return').click()
    t('more-actions').click()
    t('day-totals').click()
    t('day-counted').fill('99000')
    expect(t('day-variance')).to_have_text('-1,000 ₭')
    expect(t('review-day-close')).to_be_disabled()
    t('day-variance-reason').fill('Drawer count during handoff')
    t('review-day-close').click()
    fits(page,'confirm-day-close')
    shot(page,'13-close-shift')
    t('confirm-day-close').click()
    t('success').wait_for()
    t('follow').click()
    expect(t('day-history')).to_contain_text('99,000 ₭')
    expect(t('next-day')).to_have_count(0)
    print('PASS a clean branch starts with no tickets, opens a day, requires a cash variance reason, closes and shows its saved totals.',flush=True)
    page.close()
    page=boot(360,740,color='dark',lang='th')
    t=page.get_by_test_id
    expect(page.locator('html')).to_have_attribute('lang','th')
    fits(page,'sign-in')
    shot(page,'11-thai-dark')
    page.close()
    assert not errors, errors
    browser.close()
    print('PASS no JavaScript errors. Lao, Thai and English render with the signed app code and local HTTPS Worker.',flush=True)
