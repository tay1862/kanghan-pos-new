import json
import os
import sys

from playwright.sync_api import TimeoutError as BrowserTimeout, expect, sync_playwright

origin, accounts, certificate_pin = json.load(sys.stdin)
owner, staff, kitchen, _ = accounts
engine = os.environ.get('KANGHAN_WEB_ENGINE', 'chromium')
sign_in = '/api/v1/auth/sign-in/username'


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
        field.click()
        field.press_sequentially(account[name])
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
            with station.expect_response(lambda result: matches(result.url), timeout=3500) as response:
                button.tap()
        except BrowserTimeout:
            # A queue refresh can replace the button while the gesture is in progress.
            assert not attempts, f'{action} request was sent but its outcome is unknown'
            with station.expect_response(lambda result: matches(result.url)) as response:
                button.press('Enter')
        assert response.value.ok and len(attempts) == 1, (action, response.value.status, len(attempts))
    finally:
        station.remove_listener('request', observe)



with sync_playwright() as tools:
    browser = tools.chromium.launch(headless=True, executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),
        args=['--ignore-certificate-errors-spki-list='+certificate_pin])
    settings = dict(tools.devices['iPhone 13'],ignore_https_errors=True)
    settings.pop('default_browser_type')
    owner_context = browser.new_context(**settings)
    page = start(owner_context)
    login(page, owner)
    t=page.get_by_test_id
    t('open-admin').click()
    t('admin-record-rice').click()
    t('mod-add-group').click()
    t('mod-group-0').fill('ເພີ່ມ')
    t('mod-option-0-0').fill('ໄຂ່')
    t('mod-price-0-0').fill('5000')
    t('mod-add-option-0').click()
    t('mod-option-0-1').fill('ແຈ່ວ')
    t('mod-price-0-1').fill('1000')
    t('admin-reason').fill('QA synthetic options not real sale')
    t('admin-prepare').click()
    expect(t('admin-review')).to_contain_text('ໄຂ່')
    expect(t('admin-review')).to_contain_text('5,000')
    t('admin-confirm').click()
    expect(t('admin-success')).to_be_visible()
    check_policy(page)
    waiter_context=browser.new_context(**settings)
    waiter=start(waiter_context)
    login(waiter,staff)
    t=waiter.get_by_test_id
    t('new').click()
    t('position').fill('QA Options')
    t('guests').fill('2')
    t('save').click()
    t('follow').click()
    t('add-rice').click()
    waiter.get_by_role('checkbox').filter(has_text='ໄຂ່').click()
    t('mod-confirm').click()
    expect(t('cart-total')).to_have_text('30,000 ₭')
    t('add-rice').click()
    waiter.get_by_role('checkbox').filter(has_text='ແຈ່ວ').click()
    t('mod-confirm').click()
    expect(t('cart-total')).to_have_text('56,000 ₭')
    t('cart').click()
    expect(t('cart-line-0')).to_contain_text('ໄຂ່')
    expect(t('cart-line-1')).to_contain_text('ແຈ່ວ')
    t('edit-note-0').click()
    t('note-mild-0').click()
    t('note-done-0').click()
    t('review').click()
    expect(t('cart-total')).to_have_text('56,000 ₭')
    t('confirm').click()
    t('success').wait_for()
    t('follow').click()
    expect(t('portion').first).to_contain_text('ໄຂ່')
    expect(t('portion').first).to_contain_text('ບໍ່ເຜັດ')
    expect(t('portion').nth(1)).to_contain_text('ແຈ່ວ')
    expect(t('portion').nth(1)).not_to_contain_text('ບໍ່ເຜັດ')
    check_policy(waiter)
    kitchen_context=browser.new_context(**settings)
    station=start(kitchen_context)
    login(station,kitchen)
    station.get_by_test_id('open-kitchen').click()
    card=station.get_by_test_id('batch').filter(has_text='QA Options')
    expect(card.get_by_test_id('portion-row')).to_have_count(2)
    expect(card.get_by_test_id('portion-row').filter(has_text='ໄຂ່')).to_contain_text('ບໍ່ເຜັດ')
    expect(card.get_by_test_id('portion-row').filter(has_text='ແຈ່ວ')).not_to_contain_text('ບໍ່ເຜັດ')
    expect(card).not_to_contain_text('5,000')
    check_policy(station)
    browser.close()
    print('PASS Chromium Owner creates dish options; independent Staff selects distinct options, 56k total; kitchen receives two individually configured/note portions without prices.',flush=True)
