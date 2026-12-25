// Exercise the normal closing workflow with a disposable Worker and D1.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dayBook, closedDay, salesReport } from '../../../../packages/contracts/src/business-day.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api = await localApi();
try {
  const f = await notificationFixture(api);
  const { owner, staff, kitchen, get, expect, ticket, day, create, submit, sql } = f;
  const read = async () => dayBook.parse(await expect(get('/business-days/closing', owner)));
  const close = (body, key = randomUUID()) => api.post('/business-days/close', owner, body, key);
  const confirm = (review, data = {}) => ({
    id: review.id,
    expectedRevision: review.revision,
    countedCashLak: review.expectedCashLak,
    queuesReconciled: true,
    ...data,
  });

  // Shift fixture dates so seven consecutive days can run in one session.
  await sql("UPDATE business_days SET business_date=date(business_date,'-7 days') WHERE id=?", day.id).run();
  const spare = await create('Unused table');
  const sale = await expect(submit([{ productId: 'rice', quantity: 2 }]), 201);
  const pending = (await read()).current;
  assert.equal(pending.emptyTickets, 1);
  assert.equal(pending.openTickets, 1);
  assert.equal(pending.pendingPortions, 2);
  await expect(get('/business-days/closing', staff), 403);
  await expect(api.post('/business-days/close', staff, confirm(pending)), 403);
  await expect(get('/business-days/closing', owner, 'other'), 403);
  await expect(close(confirm(pending)), 409, 'DAY_WORK_REMAINS');

  const path = '/tickets/' + ticket.id;
  const checkout = await expect(api.post(path + '/checkout', owner, { expectedVersion: sale.ticketVersion }));
  const billId = checkout.bills[0].billId;
  const payment = await expect(api.post(path + '/payments', owner, {
    expectedVersion: checkout.version,
    billId,
    tenders: [
      { method: 'TRANSFER', amountLak: 10000, reference: 'DAY-TEST-1', verifiedByOwner: true },
      { method: 'CASH', tenderedLak: 45000 },
    ],
  }));
  assert.equal(payment.appliedLak, 50000);
  assert.equal(payment.changeLak, 5000);

  // The normal ticket flow can confirm pending kitchen work. Day close still waits for that work to finish.
  const requestClose = (body) => api.post(path + '/close', owner, body);
  const reply = await requestClose({ expectedVersion: payment.version });
  assert.equal(reply.status, 409);
  const { error } = await reply.json();
  assert.equal(error.code, 'CONFIRM_PENDING_PRODUCTION');
  const closedTicket = await expect(requestClose({
    expectedVersion: payment.version,
    pendingConfirmation: error.details.pendingConfirmation,
  }));
  const refundInput = {
    expectedVersion: closedTicket.version, billId, reason: 'Full reversal on next business day',
    reference: 'DAY-TEST-REFUND-1', verifiedByOwner: true,
  };
  const afterCheckout = (await read()).current;
  assert.equal(afterCheckout.openTickets, 0);
  assert.equal(afterCheckout.pendingPortions, 2);
  assert.equal(afterCheckout.expectedCashLak, 40000);
  await expect(close(confirm(afterCheckout)), 409, 'DAY_WORK_REMAINS');

  const portions = sale.items[0].unitIds;
  await expect(f.batch('START', portions, 1));
  await expect(f.batch('READY', portions, 2));
  await expect(close(confirm(afterCheckout)), 409, 'DAY_CLOSING_CHANGED');
  const ready = (await read()).current;
  assert.deepEqual(
    [ready.openTickets, ready.pendingPortions, ready.emptyTickets, ready.closedTickets,
      ready.cashPaidLak, ready.cashRefundedLak, ready.transferPaidLak, ready.expectedCashLak],
    [0, 0, 1, 1, 40000, 0, 10000, 40000],
  );
  await expect(close(confirm(ready, { queuesReconciled: false })), 400, 'INVALID_INPUT');
  await expect(close(confirm(ready, { queuesReconciled: undefined })), 400, 'INVALID_INPUT');
  await expect(close(confirm(ready, { countedCashLak: 39500 })), 422, 'CASH_VARIANCE_REASON');

  const change = confirm(ready, { countedCashLak: 39500, reason: 'Drawer count difference' });
  const key = randomUUID();
  await sql("CREATE TRIGGER simulate_failed_close BEFORE INSERT ON business_day_closures BEGIN SELECT RAISE(IGNORE); END").run();
  await expect(close(change, key), 409, 'DAY_CLOSING_CHANGED');
  assert.equal((await read()).current.id, day.id);
  assert.equal((await sql('SELECT status FROM tickets WHERE id=?', spare.id).first()).status, 'OPEN');
  assert.equal((await sql('SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?', key).first()).n, 0);
  await sql('DROP TRIGGER simulate_failed_close').run();

  const cursor = (await f.snapshot(staff)).watermark;
  const results = await Promise.all([close(change, key), close(change, key)]);
  const saved = closedDay.parse(await expect(results[0]));
  assert.deepEqual(await expect(results[1]), saved);
  assert.equal(saved.varianceLak, -500);
  assert.equal(saved.cancelledTickets, 1);
  assert.equal(saved.queuesReconciled, true);
  assert.equal((await read()).current, null);
  assert.deepEqual((await read()).recent, [saved]);
  assert.equal((await sql('SELECT status FROM tickets WHERE id=?', spare.id).first()).status, 'CANCELLED');
  assert.equal((await sql('SELECT COUNT(*) AS n FROM business_day_closures').first()).n, 1);
  await assert.rejects(sql('UPDATE business_day_closures SET report_json=report_json WHERE business_day_id=?', day.id).run(), /immutable_day_closure/);
  assert.equal((await sql("SELECT COUNT(*) AS n FROM audit_logs WHERE command_id=? AND action='billing.day.close'", key).first()).n, 1);
  await expect(close(change), 409, 'DAY_CLOSED');
  await expect(get('/commands/' + key, staff), 404);
  const narrowed = await api.dispatch('http://localhost/api/v1/commands/' + key, {
    headers: { cookie: owner, 'X-Location-Id': 'restaurant', 'X-Kanghan-Role': 'STAFF' },
  });
  await expect(narrowed, 404);
  assert.equal((await f.page(staff, cursor)).resyncRequired, true);
  await expect(api.post(path + '/refunds', owner, refundInput), 409, 'DAY_CLOSED');
  const oldClosure = (await sql('SELECT report_json FROM business_day_closures WHERE business_day_id=?', day.id).first()).report_json;
  const reportPath = (from, to, scope='LOCATION', dimension='PRODUCT') =>
    '/reports/sales?from='+from+'&to='+to+'&scope='+scope+'&dimension='+dimension;
  const sales = async (from, to, scope, dimension) =>
    salesReport.parse(await expect(get(reportPath(from,to,scope,dimension), owner)));
  const saleDay = await sales(saved.date,saved.date);
  assert.deepEqual([saleDay.totals.grossSalesLak,saleDay.totals.discountLak,saleDay.totals.netSalesLak,
    saleDay.totals.cashPaidLak,saleDay.totals.transferPaidLak,saleDay.totals.closedTickets],
    [50000,0,50000,40000,10000,1]);
  assert.equal(saleDay.days[0].source,'SAVED_CLOSE');
  assert.equal(saleDay.days[0].ledgerMatchesClosure,true);
  assert.equal(saleDay.breakdown[0].quantity,2);
  await expect(get(reportPath(saved.date,saved.date),staff),403);
  await expect(get(reportPath(saved.date,saved.date),kitchen),403);
  await expect(get(reportPath(saved.date,saved.date),owner,'other'),403);
  await expect(get(reportPath('2026-01-01','2026-12-31'),owner),400);
  await expect(api.dispatch('http://localhost/api/v1'+reportPath(saved.date,saved.date,'AUTHORIZED'), {
    headers:{cookie:owner,'X-Location-Id':'restaurant','X-Kanghan-Role':'STAFF'},
  }),403);
  // Same-organization Owner locations appear in the combined view; neither
  // STAFF-only nor another organization is included.
  const org = (await sql("SELECT organization_id AS id FROM business_locations WHERE id='restaurant'").first()).id;
  await api.db.batch([
    sql("INSERT INTO organizations(id,name) VALUES('qa-report-org','QA other organization')"),
    sql("INSERT INTO business_locations(id,organization_id,name) VALUES('qa-resort',?,'QA Resort'),('qa-staff',?,'QA STAFF only'),('qa-unrelated','qa-report-org','QA Other Organization')",org,org),
    sql("INSERT INTO memberships(location_id,user_id) VALUES('qa-resort',?),('qa-staff',?),('qa-unrelated',?)",f.ownerId,f.ownerId,f.ownerId),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('qa-resort',?,'OWNER'),('qa-staff',?,'STAFF'),('qa-unrelated',?,'OWNER')",f.ownerId,f.ownerId,f.ownerId),
  ]);
  const scope = await sales(saved.date,saved.date,'AUTHORIZED','CATEGORY');
  assert.deepEqual(scope.locations.map(l=>l.locationId),['qa-resort','restaurant']);
  assert.deepEqual(scope.totals,saleDay.totals);
  assert.equal(scope.breakdown[0].label,'Food');

  const reports = [saved];
  for (let daysAgo = 6; daysAgo >= 1; daysAgo--) {
    const openingFloatLak = (7 - daysAgo) * 10000;
    const next = await expect(api.post('/business-days/open', owner, { openingFloatLak }), 201);
    await sql('UPDATE business_days SET business_date=date(business_date,?) WHERE id=?', `-${daysAgo} days`, next.id).run();
    if (daysAgo===6) {
      const refund = await expect(api.post('/tickets/' + ticket.id + '/refunds', owner, refundInput));
      assert.equal(refund.postingBusinessDayId,next.id);
      assert.equal((await sql('SELECT report_json FROM business_day_closures WHERE business_day_id=?',day.id).first()).report_json,oldClosure);
      const postingDate = (await read()).current.date;
      const nextReport = await sales(saved.date,postingDate);
      const posting = nextReport.days.find(r=>r.id===next.id);
      assert.deepEqual([posting.cashRefundedLak,posting.transferRefundedLak,posting.grossSalesLak,posting.expectedCashLak],
        [40000,10000,0,openingFloatLak-40000]);
      assert.equal(nextReport.totals.netSalesLak,50000);
      assert.deepEqual(nextReport.days.find(x=>x.id===day.id),saleDay.days[0]);
      assert.equal(nextReport.totals.cashRefundedLak,40000);
      assert.equal(nextReport.totals.transferRefundedLak,10000);
    }
    const table = await create('Table for the new day');
    assert.equal(table.businessDayId, next.id);
    const order = await expect(submit(undefined, randomUUID(), table.id), 201);
    const units = order.items[0].unitIds;
    await expect(f.batch('START', units, 1));
    await expect(f.batch('READY', units, 2));
    const path = '/tickets/' + table.id;
    const detail = await expect(get(path, staff));
    const till = await expect(api.post(path + '/checkout', owner, { expectedVersion: detail.version }));
    const paid = await expect(api.post(path + '/payments', owner, {
      expectedVersion: till.version,
      billId: till.bills[0].billId,
      tenders: [{ method: 'CASH', tenderedLak: 25000 }],
    }));
    await expect(api.post(path + '/close', owner, { expectedVersion: paid.version }));
    const totals = (await read()).current;
    assert.equal(totals.expectedCashLak, openingFloatLak + 25000 - (daysAgo===6?40000:0));
    const counted = Math.max(0,totals.expectedCashLak);
    const difference = counted-totals.expectedCashLak;
    const report = closedDay.parse(await expect(close(confirm(totals,{
      countedCashLak:counted,...(difference?{reason:'Cross-day refund left negative expected cash'}:{})
    }))));
    assert.equal(report.varianceLak,difference);
    reports.unshift(report);
  }
  const next = await expect(api.post('/business-days/open', owner, { openingFloatLak: 10000 }), 201);
  assert.notEqual(next.id, day.id);
  assert.equal(next.date, (await read()).today);
  assert.equal((await read()).current.expectedCashLak, 10000);
  const table = await create('Table for the next day');
  assert.equal(table.businessDayId, next.id);
  assert.deepEqual((await read()).recent, reports);
  assert.equal((await f.snapshot(kitchen)).units.length, 0);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  console.log('PASS: owner-only review, exact cash and change, outstanding work blocks close and stale revisions are rejected');
  console.log('PASS: cash variance reason, atomic closing rollback, same-key recovery and audit, private reports');
  const combined=await sales(saved.date,(await read()).today,'AUTHORIZED','STATION');
  assert.equal(combined.totals.grossSalesLak,200000);
  assert.equal(combined.totals.netSalesLak,200000);
  assert.equal(combined.totals.cashRefundedLak,40000);
  assert.equal(combined.totals.transferRefundedLak,10000);
  assert.equal(combined.breakdown[0].label,'ຄົວ');
  assert.equal(combined.breakdown[0].quantity,8);
  console.log('PASS: scoped day sales and aggregate, historical closure unchanged, next-day mixed refund posted to current date, snapshot station totals');
  console.log('PASS: seven consecutive simulated shifts settled, closed and retained with the next day open');
} finally {
  await api.dispose();
}
