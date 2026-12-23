import type { DayBook } from '@kanghan/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { Amount, Rule } from '../checkout/controls';
import type { Locale } from '../copy';
import { Action } from '../ui';
import { Field, Label, Panel, Tap, useDesk } from './components';
import { money } from './labels';

const labels = {
  cash: ['ເງິນສົດສຸດທິ', 'เงินสดสุทธิ', 'Net cash sales'],
  transfer: ['ເງິນໂອນສຸດທິ', 'เงินโอนสุทธิ', 'Net transfers'],
  expected: ['ເງິນສົດຕາມລະບົບ', 'เงินสดตามระบบ', 'Expected cash'],
  counted: ['ເງິນສົດທີ່ນັບໄດ້ (₭)', 'เงินสดที่นับได้ (₭)', 'Counted cash (₭)'],
  difference: ['ຍອດຕ່າງ', 'ยอดต่าง', 'Cash difference'],
  reason: ['ເຫດຜົນທີ່ຍອດຕ່າງ', 'เหตุผลที่ยอดต่าง', 'Reason for difference'],
  open: ['ບິນຍັງຄ້າງ', 'บิลยังค้าง', 'Unclosed tickets'],
  kitchen: ['ຈານທີ່ຄົວຍັງຄ້າງ', 'จานที่ครัวยังค้าง', 'Unfinished portions'],
  empty: ['ບິນຫວ່າງຈະຖືກຍົກເລີກ', 'ระบบจะยกเลิกบิลว่าง', 'Empty tickets to cancel'],
  review: ['ກວດຍອດກ່ອນປິດ', 'ตรวจยอดก่อนปิด', 'Review closing totals'],
  confirm: ['ຢືນຢັນປິດມື້ຂາຍ', 'ยืนยันปิดวันขาย', 'Confirm day close'],
  closed: ['ປິດມື້ຂາຍແລ້ວ', 'ปิดวันขายแล้ว', 'Business day closed'],
  previous: ['ຍອດມື້ກ່ອນ', 'ยอดวันก่อน', 'Recent closing totals'],
} as const;

function closingText(locale: Locale) {
  return (key: keyof typeof labels) => labels[key][locale === 'lo' ? 0 : locale === 'th' ? 1 : 2];
}

function ClosingForm({ day }: { day: NonNullable<DayBook['current']> }) {
  const { desk, s, t, c, p, locale } = useDesk();
  const d = closingText(locale);
  const [counted, count] = useState('');
  const [reason, explain] = useState('');
  const [review, setReview] = useState(false);
  const amount = Number(counted);
  const valid = /^\d+$/.test(counted) && Number.isSafeInteger(amount);
  const difference = amount - day.expectedCashLak;
  const queued = s.outbox?.jobs.filter((job) => job.day === day.id).length ?? 0;
  const ready = !day.openTickets && !day.pendingPortions && !queued;

  return (
    <>
      <Panel>
        <Label size={19} bold>
          {day.date}
        </Label>
        <Amount label={t('float')} value={day.openingFloatLak} />
        <Amount label={d('cash')} value={day.cashPaidLak - day.cashRefundedLak} />
        <Amount label={d('transfer')} value={day.transferPaidLak - day.transferRefundedLak} />
        <Rule />
        <Amount label={d('expected')} value={day.expectedCashLak} bold />
      </Panel>
      {!ready ? (
        <Panel>
          {day.openTickets ? (
            <Label tone={p.warning} testID="day-open-tickets">
              {d('open')} · {day.openTickets}
            </Label>
          ) : null}
          {day.pendingPortions ? (
            <Label tone={p.warning} testID="day-kitchen-pending">
              {d('kitchen')} · {day.pendingPortions}
            </Label>
          ) : null}
          {queued ? (
            <Label tone={p.warning}>
              {t('orderQueue')} · {queued}
            </Label>
          ) : null}
          <Tap id="day-check-work" icon="bill" label={t('board')} press={() => void desk.tickets()} />
          <Tap id="reload-day" icon="refresh" label={c.refresh} press={() => void desk.closing()} />
        </Panel>
      ) : (
        <Panel>
          {review ? (
            <Amount label={d('counted')} value={amount} bold />
          ) : (
            <Field id="day-counted" title={d('counted')} numeric max={16} value={counted} set={count} />
          )}
          {valid ? (
            <Amount
              label={d('difference')}
              value={difference}
              tone={difference ? p.warning : undefined}
              id="day-variance"
            />
          ) : null}
          {valid && difference !== 0 ? (
            review ? (
              <Label>{reason.trim()}</Label>
            ) : (
              <Field id="day-variance-reason" title={d('reason')} max={250} value={reason} set={explain} />
            )
          ) : null}
          {day.emptyTickets ? (
            <Label tone={p.warning}>
              {d('empty')} · {day.emptyTickets}
            </Label>
          ) : null}
          {review ? (
            <>
              <Action
                testID="confirm-day-close"
                icon="lock"
                label={d('confirm')}
                disabled={s.busy || !!s.problem}
                onPress={() => void desk.closeDay(counted, difference ? reason : '')}
              />
              <Tap id="change-day-cash" icon="back" label={c.back} press={() => setReview(false)} />
            </>
          ) : (
            <Action
              testID="review-day-close"
              icon="check"
              label={d('review')}
              disabled={!valid || (difference !== 0 && !reason.trim()) || s.busy || !!s.problem}
              onPress={() => setReview(true)}
            />
          )}
          {s.problem ? (
            <Tap id="reload-day" icon="refresh" label={c.refresh} press={() => void desk.closing()} />
          ) : null}
        </Panel>
      )}
    </>
  );
}

export function DayClosing() {
  const { desk, s, t, c, p, locale } = useDesk();
  const d = closingText(locale);
  const book = s.dayBook;
  if (!book)
    return s.busy ? null : (
      <Tap id="reload-day" icon="refresh" label={c.refresh} press={() => void desk.closing()} />
    );
  const todayClosed = book.recent.some((day) => day.date === book.today);
  return (
    <>
      {book.current ? (
        <ClosingForm key={`${book.current.id}/${book.current.revision}`} day={book.current} />
      ) : (
        <Panel>
          <Label bold>{todayClosed ? d('closed') : t('closed')}</Label>
          {!todayClosed ? (
            <Action testID="next-day" label={t('day')} icon="plus" onPress={() => desk.show('day')} />
          ) : null}
        </Panel>
      )}
      {book.recent.length ? (
        <View testID="day-history" style={{ gap: 5, marginTop: 7 }}>
          <Label size={18} bold>
            {d('previous')}
          </Label>
          {book.recent.map((day) => (
            <View
              key={day.id}
              style={{ gap: 5, paddingVertical: 8, borderBottomWidth: 1, borderColor: p.line }}
            >
              <Label size={15} bold>
                {day.date}
              </Label>
              <Amount label={d('counted')} value={day.countedCashLak} />
              <Label tone={day.varianceLak ? p.warning : p.muted}>
                {d('difference')} · {money(day.varianceLak)}
                {day.reason ? ` · ${day.reason}` : ''}
              </Label>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
