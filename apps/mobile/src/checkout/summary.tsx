import { View } from 'react-native';
import { discountTotal } from '@kanghan/domain';
import { Label, Panel, Tap } from '../orders/components';
import { finished } from '../kitchen/labels';
import { money, number } from '../orders/labels';
import { Action, Badge, BottomBar, Icon, IconButton } from '../ui';
import { Amount, Problem, Rule, line, useTill } from './controls';
import type { Account, Bill } from './gateway';
import { ReceiptPrint } from './receipt-print';
import { refundableBill } from './cashier';

export function Balance({ account, compact }: { account: Account; compact: boolean }) {
  const { c, t, p } = useTill();
  const { sheet, ticket } = account;
  const closed = sheet.status === 'CLOSED';
  const paid = sheet.dueLak === 0;
  return (
    <View
      style={{
        backgroundColor: p.paper,
        borderRadius: 16,
        borderColor: p.line,
        borderWidth: 1,
        padding: compact ? 11 : 15,
        gap: 6,
      }}
    >
      <View style={line}>
        <View style={{ flexDirection: 'row', gap: 7, alignItems: 'center', flexShrink: 1 }}>
          <Icon name={closed ? 'check' : 'wallet'} size={22} color={p.accent} />
          <Label bold tone={p.ink} size={17}>
            {ticket.position} · {number(ticket.ticketNo)}
          </Label>
        </View>
        <Label tone={p.accent} bold size={14}>
          {closed ? c.CLOSED : paid ? t('settled') : c[sheet.status]}
        </Label>
      </View>
      <View style={compact ? line : { gap: 6 }}>
        <Label size={14} tone={p.muted}>
          {closed ? t('net') : t('due')}
        </Label>
        <Label size={compact ? 24 : 32} tone={p.ink} bold testID="balance">
          {money(closed ? sheet.netLak : sheet.dueLak)}
        </Label>
      </View>
      {compact ? null : (
        <>
          <View style={{ height: 1, backgroundColor: p.line, marginVertical: 4 }} />
          <View style={line}>
            <Label tone={p.muted} size={14}>
              {t(sheet.discountLak ? 'gross' : 'total')}
            </Label>
            <Label bold tone={p.ink}>
              {money(sheet.itemSubtotalLak)}
            </Label>
          </View>
          {sheet.discountLak ? <>
            <Amount label={t('discount')} value={sheet.discountLak} />
            <Amount label={t('payable')} value={sheet.itemSubtotalLak - sheet.discountLak} bold />
          </> : null}
          <View style={line}>
            <Label tone={p.muted} size={14}>
              {t('paid')}
            </Label>
            <Label bold tone={p.ink}>
              {money(sheet.paidLak)}
            </Label>
          </View>
          {sheet.refundedLak ? (
            <View style={line}>
              <Label tone={p.accent} size={14}>
                {t('returned')}
              </Label>
              <Label bold tone={p.accent}>
                −{money(sheet.refundedLak)}
              </Label>
            </View>
          ) : null}
          {!closed && sheet.pendingCount ? (
            <View style={{ ...line, justifyContent: 'flex-start', marginTop: 4 }}>
              <Icon name="PRODUCTION" color={p.accent} size={18} />
              <Label size={13} tone={p.accent}>
                {c.work} · {sheet.pendingCount}
              </Label>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}
function Portions({ ids }: { ids: string[] }) {
  const { s, p, locale } = useTill();
  const set = new Set(ids);
  return (
    <>
      {s.account?.ticket.portions
        .filter((u) => set.has(u.unitId))
        .map((u) => (
          <View key={u.unitId} style={{ flexDirection: 'row', gap: 9, alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Label bold>
                {u.names[locale] || u.name}
                {u.batchOrdinal ? ` · ${String(u.batchOrdinal).padStart(2, '0')}` : ''}
              </Label>
              {u.note ? (
                <Label size={13} tone={p.muted}>
                  {u.note}
                </Label>
              ) : null}
            </View>
            <Label>{money(u.unitPriceLak)}</Label>
          </View>
        ))}
    </>
  );
}
function BillCard({ bill }: { bill: Bill }) {
  const { cashier, s, p, t } = useTill();
  const canPay = s.account?.sheet.status === 'CHECKOUT' && bill.dueLak > 0;
  return (
    <Panel>
      <View style={line}>
        <Label size={18} bold>
          {t('bill')} {bill.position}
        </Label>
        {bill.dueLak ? (
          <Label tone={p.muted}>
            {t('portion')} · {bill.unitIds.length}
          </Label>
        ) : (
          <Badge text={s.account?.sheet.status === 'CLOSED' ? t('saved') : t('settled')} />
        )}
      </View>
      <Portions ids={bill.unitIds} />
      {bill.discountLak ? <>
        <Amount label={t('discount')} value={bill.discountLak} />
        <Amount label={t('payable')} value={bill.subtotalLak} bold />
      </> : null}
      {bill.paidLak > 0 ? (
        <>
          <Rule />
          <Amount label={t('net')} value={bill.netLak} />
          {bill.dueLak ? <Amount label={t('due')} value={bill.dueLak} bold /> : null}
        </>
      ) : null}
      {canPay ? (
        <Action
          testID={`pay-${bill.position}`}
          label={`${t('pay')} · ${money(bill.dueLak)}`}
          icon="wallet"
          onPress={() => cashier.pay(bill.position - 1)}
        />
      ) : null}
    </Panel>
  );
}
export function Overview({ location }: { location: string }) {
  const { cashier, s, t, c, locale } = useTill();
  if (!s.account) return null;
  const { sheet, ticket } = s.account;
  const locked = sheet.status === 'CHECKOUT',
    closed = sheet.status === 'CLOSED';
  return (
    <>
      <Problem />
      {locked && sheet.dueLak === 0 ? (
        <Action
          testID="close-ticket"
          icon="check"
          label={t('close')}
          onPress={() => cashier.begin('close')}
        />
      ) : null}
      {closed ? (
        <>
          <ReceiptPrint account={s.account} location={location} locale={locale} />
          {ticket.billReceipts?.map(receipt => (
            <ReceiptPrint key={receipt.receiptId} documentId={receipt.receiptId}
              account={s.account as Account} location={location} locale={locale} />
          ))}
          {ticket.creditReceipts?.map(credit => (
            <ReceiptPrint key={credit.receiptId} documentId={credit.receiptId}
              account={s.account as Account} location={location} locale={locale} />
          ))}
        </>
      ) : null}
      {sheet.bills.map((bill) => (
        <BillCard key={bill.billId} bill={bill} />
      ))}
      {!locked && !closed ? (
        <Action
          testID="lock-ticket"
          label={t('checkout')}
          icon="lock"
          onPress={() => cashier.begin('checkout')}
        />
      ) : null}
      {!closed && !sheet.paidLak && sheet.bills.length === 1 && ticket.portionCount > 1 ? (
        <Action
          secondary
          testID="split-ticket"
          label={t('split')}
          icon="split"
          onPress={() => cashier.begin('split')}
        />
      ) : null}
      {locked && !sheet.paidLak ? (
        <Action secondary testID="set-discount" label={t('discount')} icon="wallet" onPress={() => cashier.begin('discount')} />
      ) : null}
      {sheet.paidLak || closed ? (
        <Action
          secondary
          testID="history"
          icon="history"
          label={t('history')}
          onPress={() => void cashier.ledger()}
        />
      ) : null}
      <View style={line}>
        {locked && !sheet.paidLak ? (
          <Tap id="reopen" icon="refund" label={t('reopen')} press={() => cashier.begin('reopen')} />
        ) : null}
        <Tap id="cash-refresh" icon="refresh" label={c.refresh} press={() => void cashier.open()} />
      </View>
    </>
  );
}
export function History() {
  const { cashier, s, t, p } = useTill();
  const rows = s.history?.entries ?? [];
  return (
    <>
      <Label size={20} bold>
        {t('history')}
      </Label>
      <Problem />
      {!rows.length ? <Label>{t('empty')}</Label> : null}
      {s.account?.sheet.bills.map((bill,index) => refundableBill(s.account,index) ? (
        <Panel key={bill.billId}>
          <Tap id={`refund-bill-${bill.position}`} icon="refund"
            label={`${t('fullRefund')} · ${t('bill')} ${bill.position} · ${money(bill.paidLak)}`}
            press={() => cashier.refund(index)} />
        </Panel>
      ) : null)}
      {rows.map((row) => {
        const refund = row.kind === 'REFUND';
        const pos = s.account?.sheet.bills.find((b) => b.billId === row.billId)?.position;
        return (
          <Panel key={row.entryId}>
            <View style={line}>
              <Badge text={refund ? t('returned') : t('paid')} gold={refund} />
              <Label size={13} tone={p.muted}>
                {t('bill')} {pos} · {finished(row.createdAt)}
              </Label>
            </View>
            {row.cashLak ? <Amount label={t('CASH')} value={row.cashLak} bold /> : null}
            {row.transferLak ? <Amount label={t('TRANSFER')} value={row.transferLak} bold /> : null}
            {row.changeLak ? <Amount label={t('change')} value={row.changeLak} /> : null}
            {row.reason ? <Label tone={p.muted}>{row.reason}</Label> : null}
          </Panel>
        );
      })}
      {s.history?.nextBeforeVersion ? (
        <Tap id="more-payments" icon="down" label={t('more')} press={() => void cashier.ledger(true)} />
      ) : null}
    </>
  );
}
export function Review() {
  const { s, t, p, c } = useTill();
  const { review, account } = s;
  if (!review || !account) return null;
  const { change, warning, plan, quote } = review;
  const refund = change.kind === 'refunds' ? change.body : undefined;
  return (
    <>
      <Panel>
        <Label bold size={20}>
          {t(change.kind)}
        </Label>
        {change.kind === 'checkout' ? <Label>{t('locked')}</Label> : null}
        {change.kind === 'reopen' ? <><Label>{t('reopening')}</Label>{account.sheet.discountLak ? <Label>{t('discountHint')}</Label> : null}</> : null}
        {change.kind === 'discount' ? <>
          <Amount label={t('gross')} value={account.sheet.itemSubtotalLak} />
          <Amount label={t('discount')} value={discountTotal(account.sheet.itemSubtotalLak,change.body)} />
          <Amount label={t('payable')} value={account.sheet.itemSubtotalLak - discountTotal(account.sheet.itemSubtotalLak,change.body)} bold />
          <Label>{change.body.reason}</Label>
        </> : null}
        {change.kind === 'close' ? <Label>{t('closing')}</Label> : null}
        {warning ? (
          <View
            testID="work-warning"
            accessibilityRole="alert"
            style={{ backgroundColor: p.sand, padding: 14, gap: 6, borderRadius: 14 }}
          >
            <Label bold size={18} tone={p.warning}>
              {c.work} · {warning}
            </Label>
            <Label tone={p.warning}>{t('warning')}</Label>
          </View>
        ) : null}
        {plan?.groups.map((group) => (
          <View key={group.position} style={{ gap: 9 }}>
            <Rule />
            <Amount label={`${t('bill')} ${group.position}`} value={group.subtotalLak} bold />
            <Portions ids={group.unitIds} />
          </View>
        ))}
        {quote ? (
          <>
            <Amount label={`${t('bill')} ${s.bill + 1}`} value={account.sheet.bills[s.bill].dueLak} bold />
            {quote.transferLak ? <Amount label={t('TRANSFER')} value={quote.transferLak} /> : null}
            {quote.tenderedLak ? <Amount label={t('tender')} value={quote.tenderedLak} /> : null}
            <Amount label={t('applied')} value={quote.appliedLak} />
            <Rule />
            <Amount id="quoted-change" bold label={t('change')} value={quote.changeLak} />
            <Amount label={t('left')} value={quote.remainingLak} />
            <Amount label={t('balance')} value={quote.ticketDueLak} />
          </>
        ) : null}
        {refund ? (
          <>
            <Label>
              {t('fullRefund')} · {t('bill')} {s.bill + 1}
            </Label>
            <Amount label={t('refund')} value={account.sheet.bills[s.bill].paidLak} bold tone={p.warning} />
            <Label>{refund.reason}</Label>
            {account.sheet.bills[s.bill].originalCashLak ? <Amount label={t('CASH')} value={account.sheet.bills[s.bill].originalCashLak ?? 0} /> : null}
            {account.sheet.bills[s.bill].originalTransferLak ? <Amount label={t('TRANSFER')} value={account.sheet.bills[s.bill].originalTransferLak ?? 0} /> : null}
            <Label tone={p.warning}>{t('fullReversal')}</Label>
          </>
        ) : null}
        {quote?.transferLak || (refund && 'reference' in refund) ? (
          <>
            <Label bold>
              {t('reference')} · {s.form.reference.trim().toUpperCase()}
            </Label>
            <Label tone={p.muted} size={13}>
              {t('manual')}
            </Label>
          </>
        ) : null}
      </Panel>
      <Problem />
    </>
  );
}

export function ReviewActions() {
  const { s, t, c, cashier } = useTill();
  if (s.stage !== 'review' || !s.review || s.pending) return null;
  const { warning, change } = s.review;
  return (
    <BottomBar>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <IconButton
          id="cash-revise"
          label={c.back}
          name="back"
          disabled={s.busy}
          press={() => cashier.back()}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Action
            testID={warning ? 'confirm-work' : 'cash-confirm'}
            label={warning ? t('accept') : `${t('confirm')} · ${t(change.kind)}`}
            icon="check"
            disabled={s.busy}
            onPress={() => void cashier.confirm(!!warning)}
          />
        </View>
      </View>
    </BottomBar>
  );
}
export function Receipt() {
  const { s, t, p, c, cashier } = useTill();
  const row = s.receipt;
  if (!row || !s.action) return null;
  return (
    <Panel>
      <View testID="cash-success" style={{ alignItems: 'center', gap: 8, paddingVertical: 15 }}>
        <View
          style={{
            width: 60,
            height: 60,
            borderRadius: 32,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: p.tint,
          }}
        >
          <Icon name="check" color={p.accent} size={34} />
        </View>
        <Label bold size={22}>
          {s.action === 'close' ? c.CLOSED : t('saved')}
        </Label>
        <Label tone={p.muted}>{t(s.action)}</Label>
      </View>
      {'appliedLak' in row ? (
        <>
          <Amount label={t('applied')} value={row.appliedLak} bold />
          <Amount label={t('change')} id="paid-change" value={row.changeLak} bold />
          <Amount label={t('balance')} value={row.ticketDueLak} />
        </>
      ) : null}
      {'postingBusinessDayId' in row ? (
        <>
          <Amount label={t('refund')} value={row.amountLak} bold />
          <Amount label={t('balance')} value={row.ticketDueLak} />
        </>
      ) : null}
      {'totalLak' in row ? <Amount label={t('total')} value={row.totalLak} bold /> : null}
      {'bills' in row
        ? row.bills.map((b) => (
            <Amount key={b.billId} label={`${t('bill')} ${b.position}`} value={b.subtotalLak} />
          ))
        : null}
      <Action
        testID="cash-next"
        label={t(s.action === 'close' ? 'viewReceipt' : 'view')}
        icon="arrow"
        onPress={() => void cashier.open()}
      />
    </Panel>
  );
}
