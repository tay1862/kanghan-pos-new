import { type SalesAmounts, type SalesReport, salesReportQuery } from '@kanghan/contracts';
import { useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { Amount, Rule } from '../checkout/controls';
import { Action, Tab } from '../ui';
import { Field, Label, Panel, useDesk } from './components';
import { salesCsv } from './sales-report-format';

const labels = {
  title: ['ລາຍງານຍອດຂາຍ', 'รายงานยอดขาย', 'Sales reports'],
  from: ['ຈາກວັນທີ (YYYY-MM-DD)', 'จากวันที่ (YYYY-MM-DD)', 'From (YYYY-MM-DD)'],
  to: ['ເຖິງວັນທີ (YYYY-MM-DD)', 'ถึงวันที่ (YYYY-MM-DD)', 'To (YYYY-MM-DD)'],
  location: ['ສາຂານີ້', 'สาขานี้', 'This branch'],
  aggregate: ['ລວມສາຂາທີ່ມີສິດ', 'รวมสาขาที่มีสิทธิ์', 'Authorized branches'],
  product: ['ເມນູ', 'เมนู', 'Product'],
  category: ['ໝວດ', 'หมวด', 'Category'],
  station: ['ຈຸດຜະລິດ', 'สถานี', 'Station'],
  load: ['ເບິ່ງລາຍງານ', 'ดูรายงาน', 'View report'],
  invalid: ['ເລືອກວັນທີຖືກຕ້ອງ ສູງສຸດ 31 ມື້', 'เลือกวันที่ให้ถูกต้อง ไม่เกิน 31 วัน', 'Choose valid dates, at most 31 days'],
  error: ['ໂຫຼດລາຍງານບໍ່ສຳເລັດ ລອງໃໝ່', 'โหลดรายงานไม่สำเร็จ ลองใหม่', 'Could not load report. Retry.'],
  total: ['ຍອດລວມ', 'ยอดรวม', 'Totals'],
  gross: ['ຍອດຂາຍກ່ອນຫຼຸດ', 'ยอดขายก่อนลด', 'Gross settled sales'],
  discount: ['ສ່ວນຫຼຸດ', 'ส่วนลด', 'Discounts'],
  net: ['ຍອດຂາຍຫຼັງຫຼຸດ', 'ยอดขายหลังลด', 'Sales after discount'],
  adjusted: ['ຍອດຂາຍສຸດທິຫັກຄືນເງິນມື້ນີ້', 'ยอดขายสุทธิหักคืนเงินตามวันบันทึก', 'Sales less posted refunds'],
  cashPaid: ['ຮັບເງິນສົດ', 'รับเงินสด', 'Cash applied'],
  cashRefund: ['ຄືນເງິນສົດ', 'คืนเงินสด', 'Cash refunds'],
  transferPaid: ['ຮັບເງິນໂອນ', 'รับโอน', 'Transfer applied'],
  transferRefund: ['ຄືນເງິນໂອນ', 'คืนเงินโอน', 'Transfer refunds'],
  collected: ['ເງິນຮັບລວມ', 'รับเงินรวม', 'Total collections'],
  refunded: ['ຄືນເງິນລວມ', 'คืนเงินรวม', 'Total refunds'],
  netReceived: ['ເງິນຮັບສຸດທິ', 'รับเงินสุทธิ', 'Net collections'],
  count: ['ໂຕະປິດ / ບິນຊຳລະ', 'โต๊ะปิด / บิลชำระ', 'Closed tickets / settled bills'],
  entries: ['ລາຍການຮັບ / ຄືນເງິນ', 'รายการรับ / คืนเงิน', 'Payment / refund entries'],
  outstanding: ['ຍອດບິນຄ້າງ','ยอดบิลค้าง','Outstanding open bills'],
  tax: ['ພາສີ: ຍັງບໍ່ໄດ້ຕັ້ງຄ່າ', 'ภาษี: ยังไม่กำหนด', 'Tax treatment not configured'],
  origin: [
    'ຍອດຂາຍຄິດຕາມມື້ຂາຍ; ຮັບ/ຄືນເງິນຕາມມື້ບັນທຶກ',
    'ยอดขายตามวันขาย; รับ/คืนเงินตามวันบันทึก',
    'Sales follow original business day; receipts/refunds follow posting day.',
  ],
  open: ['ມື້ຂາຍຍັງເປີດ', 'วันขายยังเปิด', 'Open day'],
  closed: ['ປິດມື້ແລ້ວ', 'ปิดวันแล้ว', 'Closed day'],
  snapshot: ['ຍອດປິດມື້ທີ່ບັນທຶກ', 'ยอดปิดวันที่บันทึก', 'Saved closing snapshot'],
  noSnapshot: ['ບໍ່ມີຍອດປິດມື້ເກົ່າ', 'ไม่มียอดปิดวันเดิม', 'No saved closure'],
  mismatch: ['ຍອດປິດມື້ບໍ່ກົງກັບບັນຊີ', 'ยอดปิดวันไม่ตรงกับบัญชี', 'Closure differs from posting ledger'],
  expected: ['ເງິນສົດຕາມລະບົບ', 'เงินสดตามระบบ', 'Expected cash'],
  counted: ['ນັບໄດ້', 'นับได้', 'Counted cash'],
  variance: ['ຍອດຕ່າງ', 'ยอดต่าง', 'Variance'],
  grossBreakdown: ['ຍອດຂາຍຕາມລາຍການ', 'ยอดขายตามรายการ', 'Settled sales breakdown'],
  unknown: ['ບໍ່ມີຊື່ໃນປະຫວັດ', 'ไม่มีชื่อในประวัติ', 'No historical label'],
  empty: ['ບໍ່ມີມື້ຂາຍໃນຊ່ວງນີ້', 'ไม่มีวันขายในช่วงนี้', 'No business days in this range'],
  truncated: [
    'ສະແດງ 500 ລາຍການສູງສຸດ; ຫຼຸດຊ່ວງວັນທີ',
    'แสดงสูงสุด 500 รายการ; ลดช่วงวันที่',
    'Top 500 breakdown rows; narrow the date range',
  ],
  export: ['ສົ່ງອອກຍອດແຕ່ລະມື້ (CSV)', 'ส่งออกยอดแต่ละวัน (CSV)', 'Export daily totals (CSV)'],
  exportError: ['ສົ່ງອອກບໍ່ສຳເລັດ', 'ส่งออกไม่สำเร็จ', 'Export failed'],
} as const;

function reportingText(locale: 'lo' | 'th' | 'en') {
  return (key: keyof typeof labels) => labels[key][locale === 'lo' ? 0 : locale === 'th' ? 1 : 2];
}
function ReportAmounts({ row, compact = false }: { row: SalesAmounts; compact?: boolean }) {
  const { locale } = useDesk();
  const d = reportingText(locale);
  const paid = row.cashPaidLak + row.transferPaidLak;
  const refunded = row.cashRefundedLak + row.transferRefundedLak;
  return (
    <>
      <Amount label={d('gross')} value={row.grossSalesLak} />
      <Amount label={d('discount')} value={row.discountLak} />
      <Amount label={d('net')} value={row.netSalesLak} />
      <Amount label={d('adjusted')} value={row.netSalesLak - refunded} bold />
      {!compact ? (
        <>
          <Rule />
          <Amount label={d('cashPaid')} value={row.cashPaidLak} />
          <Amount label={d('cashRefund')} value={row.cashRefundedLak} />
          <Amount label={d('transferPaid')} value={row.transferPaidLak} />
          <Amount label={d('transferRefund')} value={row.transferRefundedLak} />
        </>
      ) : null}
      <Amount label={d('collected')} value={paid} />
      <Amount label={d('refunded')} value={refunded} />
      <Amount label={d('netReceived')} value={paid - refunded} bold />
      <Amount label={d('outstanding')} value={row.outstandingLak} />
      <Label>
        {d('count')} · {row.closedTickets} / {row.settledBills}
      </Label>
      <Label>
        {d('entries')} · {row.paymentEntries} / {row.refundEntries}
      </Label>
    </>
  );
}
export function SalesReportPanel({ today }: { today: string }) {
  const { desk, locale, p } = useDesk();
  const d = reportingText(locale);
  const first = new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(first),
    [to, setTo] = useState(today);
  const [scope, setScope] = useState<SalesReport['scope']>('LOCATION');
  const [dimension, setDimension] = useState<SalesReport['dimension']>('PRODUCT');
  const [result, setResult] = useState<SalesReport>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<keyof typeof labels>();
  const parsed = salesReportQuery.safeParse({ from, to, scope, dimension });
  const fresh =
    result?.from === from && result?.to === to && result?.scope === scope && result?.dimension === dimension
      ? result
      : undefined;
  const load = async () => {
    if (!parsed.success || loading) return;
    setLoading(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await desk.readSalesReport(parsed.data));
    } catch {
      setError('error');
    } finally {
      setLoading(false);
    }
  };
  const exportCsv = async () => {
    if (!fresh || loading) return;
    try {
      const data = salesCsv(fresh);
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `kanghan-sales-${fresh.from}-${fresh.to}.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        // Native Share is a safe text-export fallback without adding file
        // permissions; the browser path generates a proper .csv download.
        await Share.share({ message: data, title: 'Kanghan sales CSV' });
      }
    } catch {
      setError('exportError');
    }
  };
  if (!desk.canReadSalesReport) return null;
  return (
    <View style={{ gap: 8 }}>
      <Label bold size={20}>
        {d('title')}
      </Label>
      <Panel>
        <Field id="sales-from" title={d('from')} value={from} set={setFrom} max={10} />
        <Field id="sales-to" title={d('to')} value={to} set={setTo} max={10} />
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <Tab
            id="sales-location"
            label={d('location')}
            selected={scope === 'LOCATION'}
            press={() => setScope('LOCATION')}
            disabled={loading}
          />
          <Tab
            id="sales-aggregate"
            label={d('aggregate')}
            selected={scope === 'AUTHORIZED'}
            press={() => setScope('AUTHORIZED')}
            disabled={loading}
          />
        </View>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {(['PRODUCT', 'CATEGORY', 'STATION'] as const).map((key) => (
            <Tab
              key={key}
              id={`sales-dimension-${key}`}
              label={d(key === 'PRODUCT' ? 'product' : key === 'CATEGORY' ? 'category' : 'station')}
              selected={key === dimension}
              press={() => setDimension(key)}
              disabled={loading}
            />
          ))}
        </View>
        {!parsed.success ? <Label tone={p.warning}>{d('invalid')}</Label> : null}
        {error ? <Label tone={p.warning}>{d(error)}</Label> : null}
        <Action
          testID="sales-load"
          icon="refresh"
          label={d('load')}
          disabled={!parsed.success || loading}
          onPress={() => void load()}
        />
      </Panel>
      {fresh ? (
        <>
          <Panel>
            <Label bold size={17}>
              {d('total')}
            </Label>
            <Label tone={p.muted}>
              {fresh.from} – {fresh.to}
            </Label>
            {fresh.days.length ? <ReportAmounts row={fresh.totals} /> : <Label>{d('empty')}</Label>}
            <Label tone={p.muted}>{d('origin')}</Label>
            <Label tone={p.warning}>{d('tax')}</Label>
            <Action testID="sales-export" icon="arrow" label={d('export')} onPress={() => void exportCsv()} />
          </Panel>
          {fresh.locations.map((location) => (
            <Panel key={location.locationId}>
              <Label bold size={18}>
                {location.locationName}
              </Label>
              <ReportAmounts row={location.totals} />
              {fresh.days
                .filter((day) => day.locationId === location.locationId)
                .map((day) => (
                  <View
                    key={day.id}
                    style={{
                      gap: 6,
                      borderTopWidth: 1,
                      borderTopColor: p.line,
                      paddingTop: 8,
                    }}
                  >
                    <Label bold>
                      {day.date} · {d(day.status === 'OPEN' ? 'open' : 'closed')}
                    </Label>
                    <ReportAmounts row={day} />
                    <Amount label={d('expected')} value={day.expectedCashLak} />
                    {day.countedCashLak !== null ? (
                      <Amount label={d('counted')} value={day.countedCashLak} />
                    ) : null}
                    {day.varianceLak !== null ? (
                      <Amount label={d('variance')} value={day.varianceLak} />
                    ) : null}
                    {day.reason ? <Label>{day.reason}</Label> : null}
                    {day.status === 'CLOSED' ? (
                      <Label tone={p.muted}>
                        {d(day.source === 'SAVED_CLOSE' ? 'snapshot' : 'noSnapshot')}
                      </Label>
                    ) : null}
                    {day.ledgerMatchesClosure === false ? (
                      <Label tone={p.alert}>{d('mismatch')}</Label>
                    ) : null}
                  </View>
                ))}
              <Rule />
              <Label bold>{d('grossBreakdown')}</Label>
              {fresh.breakdown
                .filter((row) => row.locationId === location.locationId)
                .map((row) => (
                  <View
                    key={JSON.stringify([row.key, row.label])}
                    style={{
                      gap: 3,
                    }}
                  >
                    <Label bold>
                      {row.label || d('unknown')} × {row.quantity}
                    </Label>
                    <Amount label={d('gross')} value={row.grossSalesLak} />
                    <Amount label={d('discount')} value={row.discountLak} />
                    <Amount label={d('net')} value={row.netSalesLak} bold />
                  </View>
                ))}
            </Panel>
          ))}
          {fresh.breakdownTruncated ? <Label tone={p.warning}>{d('truncated')}</Label> : null}
        </>
      ) : null}
    </View>
  );
}
