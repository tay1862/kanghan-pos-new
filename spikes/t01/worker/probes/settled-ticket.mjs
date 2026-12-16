import assert from 'node:assert/strict';

// T16 makes closing an unpaid checkout illegal. Older order, transfer and
// production tests exercise the closed state through real commands now.
export async function settleTicket({ send, post, check }, owner, id) {
  const base = `/tickets/${id}`;
  const ticket = await check(await send(`/api/v1${base}`, { cookie: owner }), 200);
  const submit = async (route, body) => check(await post(`${base}/${route}`, owner, body), 200);
  const locked = await submit('checkout', { expectedVersion: ticket.version });
  const bill = locked.bills[0];
  const paid = await submit('payments', {
    expectedVersion: locked.version,
    billId: bill.billId,
    tenders: [{ method: 'CASH', tenderedLak: bill.subtotalLak }],
  });
  const request = { expectedVersion: paid.version };
  const response = await post(`${base}/close`, owner, request);
  if (response.ok) return check(response, 200);
  assert.equal(response.status, 409);
  const { error } = await response.json();
  assert.equal(error.code, 'CONFIRM_PENDING_PRODUCTION');
  return submit('close', { ...request, pendingConfirmation: error.details.pendingConfirmation });
}
