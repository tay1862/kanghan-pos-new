import type { Locale } from '../copy';
import { money, number } from '../orders/labels';
import type { Account } from './gateway';
import { cashText } from './labels';
import { originalSaleReceipt, originalBillReceipt, refundCreditReceipt } from '@kanghan/contracts';

export type PrintReceiptProps = { account: Account; location: string; locale: Locale; documentId?: string };
export const printLabels = {
  lo: {
    print: 'ພິມໃບຮັບເງິນ', preview: 'ເບິ່ງໃບຮັບເງິນເດີມ', title: 'ໃບຮັບເງິນ',
    bill: 'ບິນ', credit: 'ໃບຄືນເງິນ', original: 'ໃບຮັບເງິນເດີມ', reason: 'ເຫດຜົນ',
    copy: 'ສຳເນົາ · COPY', receiptId: 'ເລກໃບຮັບເງິນ', date: 'ວັນຂາຍ', gross: 'ຍອດກ່ອນຫຼຸດ',
    discount: 'ສ່ວນຫຼຸດ', missing: 'ບໍ່ພົບໃບຮັບເງິນເດີມທີ່ຍືນຢັນໄດ້. ບໍ່ສາມາດອອກໃບແທນ.',
    error: 'ເປີດການພິມບໍ່ໄດ້. ກວດເນັດ, ການອະນຸຍາດໜ້າໃໝ່ ແລະເຄື່ອງພິມ.',
    unknown: 'ກວດໃບພິມຈິງກ່ອນພິມຊ້ຳ. ການເປີດໜ້າພິມບໍ່ຢືນຢັນວ່າພິມສຳເລັດ.',
    retry: 'ບັນທຶກການພິມບໍ່ສຳເລັດ. ກວດເນັດ ແລ້ວລອງອີກຄັ້ງ.',
  },
  th: {
    print: 'พิมพ์ใบรับเงิน', preview: 'ดูใบรับเงินต้นฉบับ', title: 'ใบรับเงิน',
    bill: 'บิล', credit: 'ใบคืนเงิน', original: 'ใบรับเงินต้นฉบับ', reason: 'เหตุผล',
    copy: 'สำเนา · COPY', receiptId: 'เลขใบรับเงิน', date: 'วันที่ขาย', gross: 'ยอดก่อนลด',
    discount: 'ส่วนลด', missing: 'ไม่พบใบรับเงินต้นฉบับที่ยืนยันได้ ไม่สามารถสร้างใบแทนได้',
    error: 'เปิดการพิมพ์ไม่ได้ ตรวจอินเทอร์เน็ต การอนุญาตหน้าต่างใหม่ และเครื่องพิมพ์',
    unknown: 'ตรวจใบพิมพ์จริงก่อนพิมพ์ซ้ำ การเปิดหน้าพิมพ์ไม่รับรองว่าพิมพ์สำเร็จ',
    retry: 'บันทึกการพิมพ์ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง',
  },
  en: {
    print: 'Print receipt', preview: 'View original receipt', title: 'Receipt',
    bill: 'Bill', credit: 'Refund credit note', original: 'Original receipt', reason: 'Reason',
    copy: 'COPY', receiptId: 'Receipt ID', date: 'Business date', gross: 'Gross subtotal',
    discount: 'Discount', missing: 'The verified original receipt is unavailable. A replacement will not be fabricated.',
    error: 'Unable to open print. Check connectivity, new-window permission and printer support.',
    unknown: 'Check actual paper before printing again. Opening the print dialog does not confirm printing.',
    retry: 'The print request could not be recorded. Check connectivity and retry.',
  },
};

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function printDocument({ account, documentId }: PrintReceiptProps) {
  const ticket = account.ticket;
  if (!documentId || ticket.originalReceipt?.receiptId === documentId)
    return ticket.originalReceipt ? { kind: 'TICKET' as const, receipt: ticket.originalReceipt } : undefined;
  const bill = ticket.billReceipts?.find(r => r.receiptId === documentId);
  if (bill) return { kind: 'BILL' as const, receipt: bill };
  const credit = ticket.creditReceipts?.find(r => r.receiptId === documentId);
  return credit ? { kind: 'CREDIT' as const, receipt: credit } : undefined;
}

export function printAction(props: PrintReceiptProps, web = false) {
  const doc = printDocument(props), words = printLabels[props.locale];
  const action = web ? words.preview : words.print;
  if (doc?.kind === 'BILL') return {
    id: `print-bill-receipt-${doc.receipt.billPosition}`, label: `${action} · ${words.bill} ${doc.receipt.billPosition}`,
  };
  if (doc?.kind === 'CREDIT') return {
    id: `print-credit-receipt-${doc.receipt.billPosition}`, label: `${words.credit} · ${words.bill} ${doc.receipt.billPosition}`,
  };
  return { id: 'print-receipt', label: action };
}

export function receiptHtml(props: PrintReceiptProps, fontStyles = '', thermal = false) {
  const { account, locale } = props, { sheet, ticket } = account;
  if (sheet.status !== 'CLOSED' || sheet.dueLak !== 0 || sheet.ticketId !== ticket.id)
    throw new Error('Print requires a closed ticket');
  // Never reconstruct from current settlement, catalog or refund totals.
  const doc = printDocument(props);
  if (!doc) throw new Error('Original receipt is unavailable');
  const receipt = doc.kind === 'CREDIT' ? refundCreditReceipt.parse(doc.receipt)
    : doc.kind === 'BILL' ? originalBillReceipt.parse(doc.receipt) : originalSaleReceipt.parse(doc.receipt);
  if (receipt.ticketId !== ticket.id || receipt.ticketNo !== ticket.ticketNo)
    throw new Error('Receipt does not belong to this ticket');
  const t = cashText(locale), words = printLabels[locale];
  const issued = `${new Date(Date.parse(receipt.issuedAt) + 7 * 3_600_000)
    .toISOString().slice(0, 16).replace('T', ' ')} UTC+07`;
  const row = (label: string, amount: number, bold = false) =>
    `<tr${bold ? ' class="total"' : ''}><td>${escapeHtml(label)}</td><td>${amount < 0 ? '−' : ''}${money(Math.abs(amount))}</td></tr>`;
  const headline = doc.kind === 'CREDIT' ? words.credit : words.title;
  const child = 'billPosition' in receipt ? ` · ${words.bill} ${receipt.billPosition}` : '';
  const extra = 'originalReceiptId' in receipt
    ? `<p>${words.original} · ${escapeHtml(receipt.originalReceiptId)}</p><p>${escapeHtml(receipt.originalBusinessDate)}</p><p>${words.reason} · ${escapeHtml(receipt.reason)}</p>`
    : '';
  const rows = 'originalReceiptId' in receipt
    ? row(t('CASH'), -receipt.cashLak) + row(t('TRANSFER'), -receipt.transferLak) + row(t('returned'), -receipt.totalLak, true)
    : receipt.lines.map(item => row(`${item.quantity} × ${item.names[locale] || item.name}${item.modifiers.length
        ? ` · ${item.modifiers.map(m => m.optionName).join(' / ')}` : ''}`, item.unitPriceLak*item.quantity)).join('') +
      (receipt.discountLak ? row(words.gross,receipt.grossLak)+row(words.discount,-receipt.discountLak) : '') +
      row(t('total'),receipt.totalLak,true) + row(t('tender'),receipt.tenderedLak) + row(t('change'),receipt.changeLak) +
      row(t('CASH'),receipt.cashLak) + row(t('TRANSFER'),receipt.transferLak) +
      (receipt.priorRefundLak ? row(t('returned'),-receipt.priorRefundLak) : '') + row(t('net'),receipt.totalLak,true);
  return `<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${headline} ${number(receipt.ticketNo)}</title>
<style>${fontStyles}
  @page { margin: ${thermal ? 2 : 3}mm; }
  body { box-sizing:border-box; max-width: ${thermal ? 'none' : '72mm'}; margin: auto; font: 11px KanghanLao,KanghanThai,sans-serif; color: #000; background:#fff; }
  header { text-align: center; border-bottom: 1px solid; padding: 2mm 0; overflow-wrap:anywhere; }
  h1 { font-size: 15px; margin: 0 0 1mm; }
  p { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  tr { break-inside: avoid; }
  td { padding: 1mm 0; vertical-align: top; overflow-wrap: anywhere; }
  td:first-child { padding-right: 2mm; }
  td:last-child { text-align: right; white-space: nowrap; }
  .total { border-top: 1px solid; font-weight: 700; }
  .copy { font-weight: 700; letter-spacing:.4px; }
  .receiptToolbar { display:flex; flex-direction:column; gap:8px; margin:12px 0; font-size:12px; line-height:1.45; }
  .receiptToolbar button { padding:12px; min-height:44px; border-radius:8px; font:inherit; }
  @media print { .receiptToolbar { display:none!important; } }
</style><header><h1>${escapeHtml(receipt.locationName)}</h1><p class="copy">${words.copy}</p>
<p>${headline} · ${number(receipt.ticketNo)} · ${escapeHtml(receipt.position)}${child}</p>
<p>${words.date} · ${escapeHtml(receipt.businessDate)}</p><p>${escapeHtml(issued)}</p>
<p>${words.receiptId} · ${escapeHtml(receipt.receiptId)}</p>${extra}</header>
<table><tbody>${rows}</tbody></table></html>`;
}
