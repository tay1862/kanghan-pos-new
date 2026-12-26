import json
import os
import re
import sys

from time import perf_counter
from urllib.parse import urlsplit

from playwright.sync_api import TimeoutError as BrowserTimeout, expect, sync_playwright

expect.set_options(timeout=16000)
origin, accounts, certificate_pin = json.load(sys.stdin)
owner, staff, kitchen, _ = accounts
engine = os.environ.get('KANGHAN_WEB_ENGINE', 'chromium')
expect_chime = os.environ.get('KANGHAN_EXPECT_KITCHEN_CHIME', '1') == '1'
sign_in = '/api/v1/auth/sign-in/username'
timings = {}


def elapsed(label, began):
    timings[label] = round((perf_counter() - began) * 1000)


def start(context):
    page = context.new_page()
    page.set_default_timeout(16000)
    page.add_init_script("""window.shopErrors = [];
    window.addEventListener('error', (event) => window.shopErrors.push(event.message));
    window.addEventListener('unhandledrejection', (event) => window.shopErrors.push(String(event.reason)));
    window.addEventListener('securitypolicyviolation', (event) => {
        const { violatedDirective, blockedURI, sourceFile, lineNumber, columnNumber } = event;
        window.shopCspViolations ??= [];
        window.shopCspViolations.push([violatedDirective, blockedURI, sourceFile, lineNumber, columnNumber]);
    });""")
    response = page.goto(origin)
    assert response.ok and response.headers['cache-control'] == 'no-store'
    assert "frame-ancestors 'none'" in response.headers['content-security-policy']
    expect(page.get_by_test_id('username')).to_be_visible()
    return page


def login(page, account):
    page.bring_to_front()
    view = page.get_by_test_id
    for name in ['username', 'password']:
        field = view(name)
        field.fill(account[name])
        expect(field).to_have_value(account[name])
    with page.expect_response(lambda result: result.url == origin + sign_in) as response:
        view('sign-in').click()
    result = response.value
    assert result.ok and result.headers['cache-control'] == 'no-store'
    request_headers = result.request.all_headers()
    assert request_headers['origin'] == origin
    assert request_headers['x-kanghan-client'] == 'web'
    assert 'set-auth-token' not in result.all_headers()
    assert set(result.json()['data']) == {'sessionId'}
    session = result.json()['data']['sessionId']
    credentials = [cookie for cookie in page.context.cookies() if 'session_token' in cookie['name']]
    assert len(credentials) == 1
    assert credentials[0]['httpOnly'] and credentials[0]['secure'] and credentials[0]['sameSite'] == 'Lax'
    view('greeting').wait_for()
    assert session == page.evaluate("sessionStorage.getItem('kanghan.session.id')")
    assert 'session_token' not in page.evaluate('document.cookie')
    return session


def check_policy(page):
    violations = page.evaluate('window.shopCspViolations ?? []')
    assert not violations, violations
    errors = page.evaluate('window.shopErrors')
    assert not errors, errors


def transition(station, button, action):
    def matches(url):
        return '/production/units/' in url and url.endswith('/' + action)

    attempts = []

    def observe(request):
        if request.method == 'POST' and matches(request.url):
            attempts.append(request.url)

    station.on('request', observe)
    try:
        try:
            with station.expect_request(lambda request: request.method == 'POST' and matches(request.url),
                                        timeout=3500) as sent:
                button.tap()
        except BrowserTimeout:
            # A queue refresh can replace the button while the gesture is in progress.
            assert not attempts, f'{action} request was sent but its outcome is unknown'
            with station.expect_request(lambda request: request.method == 'POST' and matches(request.url)) as sent:
                button.press('Enter')
        result = sent.value.response()
        assert result and result.ok and len(attempts) == 1, (action, result.status if result else None, len(attempts))
    finally:
        station.remove_listener('request', observe)


with sync_playwright() as tools:
    options = {}
    if engine == 'chromium':
        options['executable_path'] = os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium')
        options['args'] = ['--ignore-certificate-errors-spki-list=' + certificate_pin]
    browser = getattr(tools, engine).launch(headless=True, **options)
    # The ignored certificate policy is restricted to the disposable loopback test server.
    settings = dict(tools.devices['iPhone 13'], ignore_https_errors=True)
    settings.pop('default_browser_type')
    staff_context = browser.new_context(**settings)
    page = start(staff_context)
    assert page.evaluate('window.isSecureContext')
    expect(page.locator('html')).to_have_attribute('lang', 'lo')
    manifest = page.request.get(origin + '/manifest.webmanifest').json()
    assert manifest['display'] == 'standalone' and manifest['start_url'] == '/'
    assert page.request.get(origin + manifest['icons'][0]['src']).ok
    health = page.request.get(origin + '/health')
    assert 'application/json' in health.headers.get('content-type', ''), (health.status, health.text()[:250])
    assert health.json()['status'] == 'ok'
    assert page.request.get(origin + '/api/v1/me').status == 401
    staff_session = login(page, staff)
    t = page.get_by_test_id
    page.reload()
    expect(t('greeting')).to_be_visible()
    assert page.evaluate("sessionStorage.getItem('kanghan.session.id')") == staff_session
    assert t('open-admin').count() == 0
    kitchen_context = browser.new_context(**settings)
    # Measure playback requests across two signed-in devices. The physical
    # speaker and iPhone audio policy are checked separately at the shop.
    kitchen_context.add_init_script("""window.kitchenCueStarts = 0;
    window.AudioContext = class {
        currentTime = 0;
        state = 'suspended';
        destination = {};
        async resume() { this.state = 'running'; }
        async close() { this.state = 'closed'; }
        createOscillator() {
            return {
                frequency: {}, connect: (node) => node, addEventListener() {},
                start() { window.kitchenCueStarts++; }, stop() {},
            };
        }
        createGain() {
            return { connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } };
        }
    };""")
    station = start(kitchen_context)
    login(station, kitchen)
    station.get_by_test_id('open-kitchen').click()
    assert station.evaluate('window.kitchenCueStarts') == 0
    if expect_chime:
        station.get_by_test_id('kitchen-chime').click()
        station.wait_for_function('window.kitchenCueStarts === 1')
    else:
        expect(station.get_by_test_id('kitchen-chime')).to_have_count(0)
    t('new').click()
    t('position').fill('ໂຕະ 12')
    t('guests').fill('2')
    began = perf_counter()
    t('save').click()
    expect(t('follow')).to_be_visible()
    elapsed('open_table', began)
    t('follow').click()
    t('add-rice').click()
    t('add-rice').click()
    expect(t('cart-total')).to_have_text('50,000 ₭')
    t('cart').click()
    t('split-one-0').click()
    t('note-mild-0').click()
    t('note-done-0').click()
    t('review').click()
    began = perf_counter()
    t('confirm').click()
    t('success').wait_for()
    elapsed('order_ack', began)
    ticket = station.get_by_test_id('batch').filter(has_text='ໂຕະ 12')
    expect(ticket.get_by_test_id('portion-row')).to_have_count(2)
    elapsed('order_visible_in_kitchen', began)
    t('follow').click()
    expect(t('portion').first).to_contain_text('ບໍ່ເຜັດ')
    expect(t('portion').nth(1)).not_to_contain_text('ບໍ່ເຜັດ')
    assert page.evaluate("indexedDB.databases().then(rows => rows.some(row => row.name === 'kanghan-orders'))")
    check_policy(page)
    print(f'PASS {engine} install metadata, secure credentials, staff reload, order notes and IndexedDB.', flush=True)

    if expect_chime:
        station.wait_for_function('window.kitchenCueStarts === 2', timeout=22000)
        station.get_by_test_id('station-refresh').click()
        expect(ticket.get_by_test_id('portion-row')).to_have_count(2)
        assert station.evaluate('window.kitchenCueStarts') == 2
        print(f'PASS {engine} opted-in kitchen sound requests one cue for a new order and none for a refresh.', flush=True)
    portion = ticket.get_by_test_id('portion-row').filter(has_text='ບໍ່ເຜັດ')
    for action in ['start', 'ready']:
        began = perf_counter()
        transition(station, portion.get_by_test_id(action), action)
        elapsed(f'kitchen_{action}', began)
    expect(ticket.get_by_test_id('portion-row')).to_have_count(1)
    expect(portion).to_have_count(0)
    check_policy(station)

    cash = start(staff_context)
    owner_session = login(cash, owner)
    assert owner_session != staff_session
    for path, method in [('/api/v1/me', 'GET'), ('/api/v1/auth/sign-out', 'POST')]:
        status = page.evaluate("""async ([path, method, session]) => (await fetch(path, {method, headers: {
            'X-Kanghan-Client': 'web', 'X-Kanghan-Session': session
        }})).status""", [path, method, staff_session])
        assert status == 401
    check_policy(page)
    page.reload()
    expect(t('sign-in')).to_be_visible()
    t = cash.get_by_test_id
    # A role edit must clearly show which station access is revoked as well as
    # the proposed roles/status. These are separate synthetic accounts only.
    t('open-admin').click()
    t('admin-tab-staff').click()
    t('admin-new').click()
    t('admin-username').fill('qa_role_review')
    t('admin-name').fill('QA Role Review NOT A SALE')
    t('admin-role-staff').click()
    t('admin-role-production').click()
    t('admin-assign-kitchen').click()
    t('admin-password').fill('QA-only-test-secret!6804')
    t('admin-password-repeat').fill('QA-only-test-secret!6804')
    t('admin-prepare').click()
    t('admin-confirm').click()
    expect(t('admin-success')).to_be_visible()
    cash.get_by_role('button', name=re.compile('QA Role Review NOT A SALE')).click()
    expect(t('admin-role-production')).to_have_attribute('role', 'checkbox')
    expect(t('admin-role-production')).to_have_attribute('aria-checked', 'true')
    expect(t('admin-role-staff')).to_have_attribute('aria-checked', 'false')
    t('admin-role-staff').click()
    t('admin-role-production').click()
    expect(t('admin-role-staff')).to_have_attribute('aria-checked', 'true')
    expect(t('admin-role-production')).to_have_attribute('aria-checked', 'false')
    t('admin-disabled').click()
    t('admin-prepare').click()
    review = t('admin-review')
    for text in ['ກ່ອນແກ້ໄຂ', 'ຫຼັງແກ້ໄຂ', 'ຄົວແລະບາ', 'ຮັບອໍເດີ', 'ບໍ່ມີ', 'ປິດໃຊ້']:
        expect(review).to_contain_text(text)
    t('admin-review-cancel').click()
    t('admin-edit-close').click()
    t('admin-back').click()
    print(f'PASS {engine} interactive role/station access controls expose checked state and before/after review.', flush=True)
    t('tickets').click()
    t('ticket-2').click()
    t('checkout').click()
    expect(t('balance')).to_have_text('50,000 ₭')
    t('lock-ticket').click()
    t('cash-confirm').click()
    t('cash-next').click()
    # Actual exported web client, not a fixture-only UI mock.
    t('set-discount').click()
    t('discount-PERCENT').click()
    t('input-discount').fill('12.5')
    t('input-reason').fill('QA promotion')
    t('review-discount').click()
    expect(t('cash-confirm')).to_be_visible()
    t('cash-confirm').click()
    t('cash-next').click()
    expect(t('balance')).to_have_text('43,750 ₭')
    t('pay-1').click()
    began = perf_counter()
    t('cash-50000').click()
    expect(t('local-change')).to_contain_text('6,250 ₭')
    elapsed('cash_change_on_screen', began)
    began = perf_counter()
    t('review-payment').click()
    expect(t('cash-confirm')).to_be_visible()
    elapsed('server_checks_tender', began)
    began = perf_counter()
    t('cash-confirm').click()
    expect(t('paid-change')).to_contain_text('6,250 ₭')
    elapsed('test_payment_ack', began)
    t('cash-next').click()
    t('close-ticket').click()
    t('cash-confirm').click()
    began = perf_counter()
    t('confirm-work').click()
    t('cash-success').wait_for()
    elapsed('test_close_ack', began)
    t('cash-next').click()
    expect(t('balance')).to_have_text('43,750 ₭')

    # The real exported web UI opens an escaped, immutable receipt. Stub
    # platform printing only: the authenticated COPY command goes to D1.
    font_responses = []
    staff_context.on('response', lambda response: font_responses.append((urlsplit(response.url).path, response.status))
                     if response.url.startswith(origin + '/') and response.url.endswith('.ttf') else None)
    with cash.expect_popup() as opened:
        t('print-receipt').click()
    print_page = opened.value
    print_page.bring_to_front()
    expect(print_page.locator('body')).to_contain_text('COPY')
    expect(print_page.locator('body')).to_contain_text('50,000 ₭')
    expect(print_page.locator('body')).to_contain_text('43,750 ₭')
    expect(print_page.locator('body')).to_contain_text('ໃບຮັບເງິນ')
    receipt_text = print_page.locator('header').inner_text()
    assert print_page.evaluate("""() => Promise.race([
      document.fonts.ready.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 12000))
    ])"""), (print_page.evaluate('Array.from(document.fonts, font => [font.family, font.status])'), font_responses)
    assert print_page.evaluate("Array.from(document.fonts).some(f => f.family === 'KanghanLao' && f.status === 'loaded')")
    assert 'ໂຕະ 12' in receipt_text
    print_page.evaluate('window.print = () => { window.__printRequested = true }')
    with cash.expect_response(lambda r: '/receipt-copy' in r.url) as logged:
        print_page.locator('#print-receipt-copy').click()
    assert logged.value.ok
    assert logged.value.json()['data']['outcome'] == 'UNKNOWN'
    expect(print_page.locator('#print-receipt-copy')).to_be_enabled()
    assert print_page.evaluate('window.__printRequested === true')
    print_page.close()
    with cash.expect_popup() as child_receipt:
        t('print-bill-receipt-1').click()
    child_page = child_receipt.value
    expect(child_page.locator('body')).to_contain_text('ບິນ 1')
    expect(child_page.locator('body')).to_contain_text('43,750 ₭')
    child_header = child_page.locator('header').inner_text()
    child_page.close()

    t('history').click()
    t('refund-bill-1').click()
    t('review-refund').click()
    expect(t('cash-confirm')).to_have_count(0)
    t('input-reason').fill('QA NOT A SALE full refund')
    t('review-refund').click()
    t('cash-confirm').click()
    t('cash-next').click()
    expect(t('balance')).to_have_text('0 ₭')
    t('history').click()
    expect(t('refund-bill-1')).to_have_count(0)
    t('cash-back').click()
    with cash.expect_popup() as credit_receipt:
        t('print-credit-receipt-1').click()
    credit_page=credit_receipt.value
    expect(credit_page.locator('body')).to_contain_text('ໃບຄືນເງິນ')
    expect(credit_page.locator('body')).to_contain_text('−43,750 ₭')
    expect(credit_page.locator('body')).to_contain_text('QA NOT A SALE full refund')
    credit_page.evaluate('window.print = () => { window.__printRequested = true }')
    with cash.expect_response(lambda r: '/receipt-copy' in r.url) as logged_credit:
        credit_page.locator('#print-receipt-copy').click()
    assert logged_credit.value.ok
    expect(credit_page.locator('#print-receipt-copy')).to_be_enabled()
    assert credit_page.evaluate('window.__printRequested === true')
    credit_page.close()
    with cash.expect_popup() as child_again:
        t('print-bill-receipt-1').click()
    expect(child_again.value.locator('header')).to_be_visible()
    assert child_again.value.locator('header').inner_text() == child_header
    child_again.value.close()
    print(f'PASS {engine} per-bill original receipt and separate full refund credit note preview and audited print.',flush=True)

    # Complete the remaining kitchen work after the paid close. Then close
    # the business day and use the Owner history entry point with no open day.
    portion = ticket.get_by_test_id('portion-row').first
    transition(station, portion.get_by_test_id('start'), 'start')
    transition(station, portion.get_by_test_id('ready'), 'ready')
    cash.bring_to_front()
    t('cash-home').click()

    # A paper-only shadow order can be checked on the kitchen screen and then
    # removed from the live queue while still pending, with an explicit reason.
    t('new').click()
    t('position').fill('PILOT-QA 01')
    t('save').click()
    t('follow').click()
    t('add-rice').click()
    t('cart').click()
    t('review').click()
    t('confirm').click()
    t('success').wait_for()
    t('follow').click()
    shadow_batch = station.get_by_test_id('batch').filter(has_text='PILOT-QA 01')
    expect(shadow_batch.get_by_test_id('start')).to_have_count(1)
    t('void-0').click()
    t('reason').fill('QA paper pilot copy only')
    t('void-preview').click()
    t('confirm').click()
    t('success').wait_for()
    expect(shadow_batch).to_have_count(0)
    t('home').click()

    t('more-actions').click()
    t('day-totals').click()
    t('day-counted').fill('0')
    expect(t('day-variance')).to_have_text('0 ₭')
    t('review-day-close').click()
    expect(t('confirm-day-close')).to_be_disabled()
    t('day-queues-reconciled').click()
    t('confirm-day-close').click()
    t('success').wait_for()
    t('follow').click()
    expect(t('day-history')).to_be_visible()
    t('back').click()
    t('more-actions').click()
    t('closed-history-home').click()
    expect(t('ticket-2')).to_be_visible()
    t('ticket-2').click()
    t('checkout').click()
    with cash.expect_popup() as historical:
        t('print-receipt').click()
    archive_page = historical.value
    expect(archive_page.locator('header')).to_be_visible()
    assert archive_page.locator('header').inner_text() == receipt_text
    archive_page.close()
    print(f'PASS {engine} original Lao receipt preview, audited COPY request, and historical reprint after business day closes.', flush=True)
    t('cash-home').click()
    t('more-actions').click()
    t('day-totals').click()
    t('sales-load').wait_for()
    t('sales-load').click()
    t('sales-export').wait_for()
    assert cash.get_by_text('50,000 ₭',exact=True).count() >= 1
    t('sales-aggregate').click()
    t('sales-load').click()
    t('sales-export').wait_for()
    t('sales-dimension-STATION').click()
    t('sales-load').click()
    t('sales-export').wait_for()
    expect(cash.get_by_text('ຄົວ × 2',exact=True)).to_be_visible()
    with cash.expect_download() as dl:
        t('sales-export').click()
    dl_result=dl.value
    assert dl_result.suggested_filename.startswith('kanghan-sales-')
    csv=dl_result.path().read_text(encoding='utf-8-sig')
    assert 'gross_sales_lak' in csv and ',50000,6250,43750,' in csv and ',43750,0,43750,0,0,0,' in csv
    t('sales-from').fill('2026-99-99')
    expect(t('sales-load')).to_be_disabled()
    print(f'PASS {engine} sales report date validation, authorized aggregate, station breakdown and actual CSV download.',flush=True)
    t('back').click()
    t('more-actions').click()
    t('logout').click()
    expect(t('sign-in')).to_be_visible()
    assert cash.evaluate("sessionStorage.getItem('kanghan.session.id')") is None
    assert cash.request.get(origin + '/api/v1/me').status == 401
    check_policy(cash)
    browser.close()
    print('TIMINGS ' + json.dumps({'engine': engine, 'ms': timings}, separators=(',', ':')), flush=True)
    print(f'PASS {engine} kitchen, stale tab isolation, 12.5% discount, single cash payment, closed ticket and sign-out.', flush=True)
