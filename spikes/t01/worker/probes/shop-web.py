import json
import os
import sys

from playwright.sync_api import expect, sync_playwright

origin, accounts = json.load(sys.stdin)
owner, staff, kitchen, _ = accounts
engine = os.environ.get('KANGHAN_WEB_ENGINE', 'chromium')
sign_in = '/api/v1/auth/sign-in/username'
errors = []


def start(context):
    page = context.new_page()
    page.set_default_timeout(16000)
    page.on('pageerror', lambda error: errors.append(str(error).splitlines()[0]))
    page.add_init_script("""window.addEventListener('securitypolicyviolation', (event) => {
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
    view = page.get_by_test_id
    view('username').fill(account['username'])
    view('password').fill(account['password'])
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


with sync_playwright() as tools:
    options = {'executable_path': os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium')} if engine == 'chromium' else {}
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
    t('new').click()
    t('position').fill('ໂຕະ 12')
    t('guests').fill('2')
    t('save').click()
    t('follow').click()
    t('add-rice').click()
    t('add-rice').click()
    expect(t('cart-total')).to_have_text('50,000 ₭')
    t('cart').click()
    t('split-one-0').click()
    t('note-mild-0').click()
    t('note-done-0').click()
    t('review').click()
    t('confirm').click()
    t('success').wait_for()
    t('follow').click()
    expect(t('portion').first).to_contain_text('ບໍ່ເຜັດ')
    expect(t('portion').nth(1)).not_to_contain_text('ບໍ່ເຜັດ')
    assert page.evaluate("indexedDB.databases().then(rows => rows.some(row => row.name === 'kanghan-orders'))")
    check_policy(page)
    print(f'PASS {engine} install metadata, secure credentials, staff reload, order notes and IndexedDB.', flush=True)

    kitchen_context = browser.new_context(**settings)
    station = start(kitchen_context)
    login(station, kitchen)
    station.get_by_test_id('open-kitchen').click()
    ticket = station.get_by_test_id('batch').filter(has_text='ໂຕະ 12')
    expect(ticket.get_by_test_id('portion-row')).to_have_count(2)
    portion = ticket.get_by_test_id('portion-row').filter(has_text='ບໍ່ເຜັດ')
    for action in ['start', 'ready']:
        predicate = lambda response: '/production/units/' in response.url and response.url.endswith('/' + action)
        with station.expect_response(predicate) as transition:
            portion.get_by_test_id(action).click()
        assert transition.value.ok, transition.value.status
    expect(ticket.get_by_test_id('portion-row')).to_have_count(1)
    expect(portion).to_have_count(0)
    check_policy(station)
    kitchen_context.close()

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
    t('tickets').click()
    t('ticket-2').click()
    t('checkout').click()
    expect(t('balance')).to_have_text('50,000 ₭')
    t('lock-ticket').click()
    t('cash-confirm').click()
    t('cash-next').click()
    t('pay-1').click()
    t('exact-cash').click()
    t('review-payment').click()
    t('cash-confirm').click()
    expect(t('paid-change')).to_contain_text('0 ₭')
    t('cash-next').click()
    t('close-ticket').click()
    t('cash-confirm').click()
    t('confirm-work').click()
    t('cash-next').click()
    expect(t('balance')).to_have_text('50,000 ₭')
    t('cash-home').click()
    t('more-actions').click()
    t('sign-out').click()
    expect(t('sign-in')).to_be_visible()
    assert cash.evaluate("sessionStorage.getItem('kanghan.session.id')") is None
    assert cash.request.get(origin + '/api/v1/me').status == 401
    check_policy(cash)
    assert not errors, errors
    browser.close()
    print(f'PASS {engine} kitchen, stale tab isolation, single cash payment, closed ticket and sign-out.', flush=True)
