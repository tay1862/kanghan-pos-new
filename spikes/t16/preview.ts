import { quoteTender, refundable, type Tender } from '../../packages/domain/src/tenders';
import { billBalance } from '../../packages/domain/src/settlement';
import { labels } from './labels';

type Method = 'cash' | 'transfer' | 'mixed';
type Channel = Exclude<Method, 'mixed'>;
type Payment = { bill: number; method: Method; cash: number; transfer: number; change: number };
type Return = { source: Payment; method: Channel; amount: number; reason: number };
type Event = Payment | Return;
const scenarios = [[100000], [50000, 40000], [75003]];
const methods: Method[] = ['cash', 'transfer', 'mixed'];
const el = (id: string) => document.getElementById(id) as HTMLElement;
const input = (id: string) => el(id) as HTMLInputElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const button = (id: string) => el(id) as HTMLButtonElement;
const dialog = el('dialog') as HTMLDialogElement;
const say = (id: string, text: string) => {
  el(id).textContent = text;
};
const number = new Intl.NumberFormat('en-US');
const fmt = (value: number) => `${number.format(value)} ₭`;
const icon = (id: string) => `<svg class="icon" aria-hidden="true"><use href="#${id}"/></svg>`;
const language = select('language');
let t = labels.lo;
let scenario = 0;
let selected = 0;
let method: Method = 'cash';
let closed = false;
let pending = true;
let entries: Event[] = [];
const getBill = (row: Event) => ('source' in row ? row.source.bill : row.bill);
const letter = (index: number) => (scenarios[scenario].length === 1 ? '' : [' A', ' B'][index]);
const available = (payment: Payment, channel: Channel) =>
  payment[channel] -
  entries.reduce(
    (n, x) => ('source' in x && x.source === payment && x.method === channel ? n + x.amount : n),
    0,
  );
function balance(index: number) {
  const sum = scenarios[scenario][index];
  let paid = 0,
    returned = 0;
  for (const row of entries) {
    if (getBill(row) !== index) continue;
    if ('source' in row) returned += row.amount;
    else paid += row.cash + row.transfer;
  }
  return { sum, ...billBalance(sum, paid, returned, closed) };
}
function amount(id: string) {
  const raw = input(id).value.trim();
  const value = Number(raw.replaceAll(',', ''));
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw) && Number.isSafeInteger(value) && value > 0 ? value : 0;
}
function setAmount(id: string, value: number) {
  input(id).value = value ? number.format(value) : '';
}
function populate(id: string, names: string[], value: number) {
  select(id).replaceChildren(...names.map((s, i) => new Option(s, String(i), false, i === value)));
}
const current = () => balance(selected);
function prepare(mode: Method, defaults = true) {
  method = mode;
  input('verified').checked = false;
  const due = current().dueLak;
  const bank = mode === 'mixed' ? Math.ceil(due * 0.6) : mode === 'transfer' ? due : 0;
  setAmount('bankInput', defaults ? bank : 0);
  setAmount('cashInput', defaults && mode !== 'transfer' ? due - bank : 0);
}
function start(index = 0) {
  scenario = index;
  selected = 0;
  entries = [];
  closed = false;
  pending = true;
  prepare('cash');
  if (index === 0) setAmount('cashInput', 120000);
  render();
}
function renderQuote() {
  const { dueLak, paidLak } = current();
  if (!dueLak || closed) return;
  const bank = amount('bankInput'),
    cash = amount('cashInput');
  const verified = method === 'cash' || input('verified').checked;
  let error = '';
  if ((method !== 'cash' && !bank) || (method !== 'transfer' && !cash)) error = t.invalid;
  else if (method !== 'cash' && bank > dueLak) error = t.over;
  else if (method === 'mixed' && bank === dueLak) error = t.noCash;
  const tenders: Tender[] = [];
  if (method !== 'cash') tenders.push({ method: 'TRANSFER', amountLak: bank, verifiedByOwner: verified });
  if (method !== 'transfer') tenders.push({ method: 'CASH', tenderedLak: cash });
  const result = error || !verified ? null : quoteTender(dueLak, tenders);
  if (result && !Number.isSafeInteger(paidLak + result.appliedLak)) error = t.invalid;
  // Leave the next amount blank after a partial payment. A second tap
  // cannot post another payment and the empty field is not an error yet.
  const waiting = method === 'cash' && input('cashInput').value === '';
  say('error', waiting ? '' : error);
  say('applied', result ? fmt(result.appliedLak) : '—');
  say('changeLabel', result?.remainingLak ? t.left : t.change);
  say('change', result ? fmt(result.remainingLak || result.changeLak) : '—');
  button('pay').disabled = !result || !!error;
  return error ? null : result;
}
function renderForm() {
  el('methods').innerHTML = methods
    .map(
      (m) =>
        `<button type="button" id="mode-${m}" data-method="${m}" aria-pressed="${method === m}">${icon(m)}${t[m]}</button>`,
    )
    .join('');
  el('transferBlock').hidden = method === 'cash';
  el('cashBlock').hidden = method === 'transfer';
  const presets = [0, 50000, 100000, 200000];
  el('shortcuts').innerHTML = presets
    .map((v) => `<button type="button" data-amount="${v}">${v ? number.format(v) : t.exact}</button>`)
    .join('');
  renderQuote();
}
function renderHistory() {
  say('count', String(entries.length));
  el('rows').innerHTML =
    entries
      .map((row, i) => {
        const returned = 'source' in row;
        const amount = returned ? row.amount : row.cash + row.transfer;
        const details = returned
          ? t.reasons[row.reason]
          : [
              row.transfer ? `${t.transfer} ${fmt(row.transfer)}` : '',
              row.cash ? `${t.cash} ${fmt(row.cash)}` : '',
              row.change ? `${t.change} ${fmt(row.change)}` : '',
            ]
              .filter(Boolean)
              .join(' · ');
        const credit = !returned && (available(row, 'cash') || available(row, 'transfer'));
        const refund = credit
          ? `<button type="button" data-refund="${i}" aria-label="${t.refund} #${i + 1}">${icon('refund')}${t.refund}</button>`
          : '';
        return `<div class="row">
      <span class="rowName"><b>#${i + 1} · ${returned ? `${t.refund} · ` : ''}${t[row.method]}${letter(getBill(row))}</b>
      <br><span class="muted">${details}</span></span>
      <strong class="${returned ? 'return' : ''}">${returned ? '−' : '+'}${fmt(amount)}</strong>${refund}</div>`;
      })
      .reverse()
      .join('') || `<p class="empty">${icon('clock')}${t.empty}</p>`;
}
const nextBill = () => scenarios[scenario].findIndex((_, i) => balance(i).dueLak > 0);
function render() {
  document.title = `Kanghan POS · ${t.title}`;
  document.documentElement.lang = language.value;
  for (const node of document.querySelectorAll<HTMLElement>('[data-t]')) {
    node.textContent = String(t[node.dataset.t as keyof typeof t]);
  }
  el('reset').setAttribute('aria-label', t.reset);
  el('scenario').setAttribute('aria-label', t.scenario);
  populate('scenario', t.scenarios, scenario);
  say('ticket', `${t.garden}  /  #00${42 + scenario}  ·  ${t.owner}`);
  const amounts = scenarios[scenario].map((_, i) => balance(i));
  el('bills').innerHTML =
    amounts.length === 1
      ? ''
      : amounts
          .map(
            (b, i) =>
              `<button type="button" data-bill="${i}" aria-pressed="${selected === i}">${t.bill}${letter(i)} · ${b.dueLak ? fmt(b.dueLak) : closed ? t.closed : t.settled}</button>`,
          )
          .join('');
  const { sum, dueLak, paidLak, refundedLak, netLak } = current();
  say('dueLabel', closed ? t.net : t.due);
  say('state', closed ? t.closed : !dueLak ? t.settled : netLak ? t.partial : t.open);
  say('due', fmt(closed ? netLak : dueLak));
  say('summaryTitle', t.summary + letter(selected));
  say('item', selected === 1 ? t.food : `${t.rice} × ${[4, 2, 3][scenario]}`);
  say('price', fmt(sum));
  say('paid', fmt(paidLak));
  say('returned', fmt(refundedLak));
  say('net', fmt(netLak));
  say('kitchen', pending ? t.pending : t.done);
  el('ready').hidden = !pending;
  say('ready', t.ready);
  el('form').hidden = dueLak === 0;
  el('complete').hidden = dueLak > 0;
  if (dueLak) renderForm();
  else {
    const next = nextBill();
    const last = entries.findLast((e) => getBill(e) === selected);
    const change = last && 'change' in last && !closed ? last.change : 0;
    say('successHeading', closed ? t.closed : t.settled);
    say('successText', change ? t.change : closed ? t.totalNet : t.net);
    say('successValue', fmt(change || (closed ? amounts.reduce((n, a) => n + a.netLak, 0) : netLak)));
    say('next', closed ? t.reset : next >= 0 ? t.next + letter(next) : t.close);
  }
  renderHistory();
}

function switchTo(bill: number) {
  selected = bill;
  prepare('cash');
  render();
}
language.onchange = () => {
  t = labels[language.value as keyof typeof labels];
  render();
};
select('scenario').onchange = () => start(Number(select('scenario').value));
button('reset').onclick = () => start(scenario);
el('bills').onclick = (event) => {
  const pick = (event.target as Element).closest<HTMLButtonElement>('[data-bill]');
  if (!pick) return;
  switchTo(Number(pick.dataset.bill));
  if (event.detail === 0) el('bills').querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
};
el('methods').onclick = (event) => {
  const pick = (event.target as Element).closest<HTMLButtonElement>('[data-method]');
  if (!pick || pick.dataset.method === method) return;
  prepare(pick.dataset.method as Method);
  renderForm();
  if (event.detail === 0) button(`mode-${method}`).focus({ preventScroll: true });
};
el('shortcuts').onclick = (event) => {
  const pick = (event.target as Element).closest<HTMLButtonElement>('[data-amount]');
  if (!pick) return;
  const exact = Math.max(0, current().dueLak - (method === 'mixed' ? amount('bankInput') : 0));
  setAmount('cashInput', Number(pick.dataset.amount) || exact);
  renderQuote();
};
for (const id of ['bankInput', 'cashInput', 'refundAmount']) {
  const field = input(id);
  field.onfocus = () => field.select();
  field.oninput = () => {
    if (id === 'bankInput') input('verified').checked = false;
    if (id === 'refundAmount') {
      input('verifyRefund').checked = false;
      validateRefund();
    } else renderQuote();
  };
  field.onblur = () => {
    if (amount(id)) setAmount(id, amount(id));
  };
}
input('verified').onchange = renderQuote;
button('pay').onclick = () => {
  const quote = renderQuote();
  if (!quote) return;
  entries.push({
    bill: selected,
    method,
    cash: quote.appliedCashLak,
    transfer: quote.transferLak,
    change: quote.changeLak,
  });
  prepare('cash', false);
  render();
  if (quote.settled) button('next').focus({ preventScroll: true });
};
button('ready').onclick = () => {
  pending = false;
  render();
};
button('next').onclick = () => {
  if (closed) return start(scenario);
  const next = nextBill();
  if (next >= 0) return switchTo(next);
  if (!pending) {
    closed = true;
    render();
    return;
  }
  showDialog();
};

let refundSource: Payment | undefined;
const channel = () => select('source').value as Channel;
function validateRefund() {
  if (!refundSource) return;
  const value = amount('refundAmount');
  const error = !value ? t.invalid : value > available(refundSource, channel()) ? t.cap : '';
  say('refundError', error);
  button('confirm').disabled =
    !!error || !Number(select('reason').value) || (channel() === 'transfer' && !input('verifyRefund').checked);
  return !button('confirm').disabled;
}
function selectCredit() {
  if (!refundSource) return;
  const ref = channel();
  setAmount('refundAmount', available(refundSource, ref));
  el('refundVerification').hidden = ref !== 'transfer';
  input('verifyRefund').checked = false;
  validateRefund();
}
function showDialog(source?: Payment) {
  refundSource = source;
  el('refundForm').hidden = !source;
  say('dialogTitle', source ? t.refund + letter(source.bill) : t.close);
  say('description', source ? (closed ? t.after : t.before) : t.warning);
  say('confirm', source ? t.confirmRefund : t.confirmClose);
  button('confirm').disabled = false;
  if (source) {
    const channels: Channel[] = ['cash', 'transfer'];
    select('source').replaceChildren(
      ...channels
        .filter((m) => available(source, m) > 0)
        .map((m) => new Option(`${t[m]} · ${fmt(available(source, m))}`, m)),
    );
    populate('reason', t.reasons, 0);
    selectCredit();
  }
  dialog.showModal();
}
el('rows').onclick = (event) => {
  const pick = (event.target as Element).closest<HTMLButtonElement>('[data-refund]');
  if (!pick) return;
  const row = entries[Number(pick.dataset.refund)];
  if (!('source' in row)) showDialog(row);
};
select('source').onchange = selectCredit;
select('reason').onchange = validateRefund;
input('verifyRefund').onchange = validateRefund;
button('cancel').onclick = () => dialog.close();
button('confirm').onclick = () => {
  if (!dialog.open) return;
  if (refundSource) {
    if (!validateRefund()) return;
    const method = channel();
    const value = amount('refundAmount');
    refundable(available(refundSource, method), [], value);
    const bill = refundSource.bill;
    entries.push({ source: refundSource, method, amount: value, reason: Number(select('reason').value) });
    dialog.close();
    switchTo(bill);
  } else if (nextBill() < 0) {
    closed = true;
    dialog.close();
    render();
  }
};
language.value = 'lo';
start();
