import type { Locale } from '../copy';
import { money, number } from '../orders/labels';
import { type Account, liveUnits } from './gateway';
import { cashText } from './labels';

export type PrintReceiptProps = { account: Account; location: string; locale: Locale };
export const printLabels = {
  lo: { print: 'ພິມໃບຮັບເງິນ', error: 'ເປີດການພິມບໍ່ໄດ້. ກວດບໍລິການພິມໃນ Android.', title: 'ໃບຮັບເງິນ' },
  th: { print: 'พิมพ์ใบรับเงิน', error: 'เปิดหน้าพิมพ์ไม่ได้ ตรวจบริการพิมพ์บน Android', title: 'ใบรับเงิน' },
  en: {
    print: 'Print receipt',
    error: 'Unable to print. Check the Android print service.',
    title: 'Receipt',
  },
};

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function receiptHtml({ account, location, locale }: PrintReceiptProps, fontStyles = '') {
  const { sheet, ticket } = account;
  if (sheet.status !== 'CLOSED' || sheet.dueLak !== 0 || sheet.ticketId !== ticket.id)
    throw new Error('Print requires a closed ticket');
  const items = new Map<string, { name: string; quantity: number; price: number }>();
  for (const portion of liveUnits(ticket)) {
    const name = portion.names[locale] || portion.name;
    const price = portion.unitPriceLak;
    const key = JSON.stringify([portion.itemId, name, price]);
    const row = items.get(key);
    if (row) row.quantity++;
    else items.set(key, { name, quantity: 1, price });
  }
  const lines = [...items.values()];
  if (lines.reduce((sum, line) => sum + line.quantity * line.price, 0) !== sheet.itemSubtotalLak)
    throw new Error('Receipt items do not match the settled amount');
  const t = cashText(locale);
  const title = printLabels[locale].title;
  const row = (label: string, amount: number, bold = false) =>
    `<tr${bold ? ' class="total"' : ''}><td>${escapeHtml(label)}</td><td>${amount < 0 ? '−' : ''}${money(Math.abs(amount))}</td></tr>`;
  return `<!doctype html><html lang="${locale}"><meta charset="utf-8"><title>${title}</title>
<style>${fontStyles}
  @page { margin: 3mm; }
  body { max-width: 72mm; margin: auto; font: 11px KanghanLao,KanghanThai,sans-serif; color: #000; }
  header { text-align: center; border-bottom: 1px solid; padding: 2mm 0; }
  h1 { font-size: 15px; margin: 0 0 1mm; }
  p { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  tr { break-inside: avoid; }
  td { padding: 1mm 0; vertical-align: top; overflow-wrap: anywhere; }
  td:first-child { padding-right: 2mm; }
  td:last-child { text-align: right; white-space: nowrap; }
  .total { border-top: 1px solid; font-weight: 700; }
</style><header><h1>${escapeHtml(location)}</h1><p>${title} · ${number(ticket.ticketNo)}</p></header>
<table><tbody>${lines.map((item) => row(`${item.quantity} × ${item.name}`, item.price * item.quantity)).join('')}
${row(t('total'), sheet.itemSubtotalLak, true)}
${row(t('paid'), sheet.paidLak)}
${sheet.refundedLak ? row(t('returned'), -sheet.refundedLak) : ''}
${row(t('net'), sheet.netLak, true)}</tbody></table></html>`;
}
