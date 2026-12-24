import type { Locale } from '../copy';
const labels = {
  title: ['ຊຳລະເງິນ', 'ชำระเงิน', 'Checkout'],
  history: ['ປະຫວັດການຊຳລະ', 'ประวัติการชำระ', 'Payment history'],
  checkout: ['ລັອກບິນເພື່ອຮັບເງິນ', 'ล็อกบิลเพื่อรับเงิน', 'Lock for payment'],
  split: ['ແຍກບິນ', 'แยกบิล', 'Split bill'],
  reopen: ['ເປີດບິນຄືນ', 'เปิดบิลอีกครั้ง', 'Reopen ticket'],
  close: ['ປິດບິນ', 'ปิดบิล', 'Close ticket'],
  payments: ['ບັນທຶກຮັບເງິນ', 'บันทึกรับเงิน', 'Record payment'],
  refunds: ['ບັນທຶກຄືນເງິນ', 'บันทึกคืนเงิน', 'Record refund'],
  refund: ['ຄືນເງິນ', 'คืนเงิน', 'Refund'],
  pay: ['ຮັບເງິນ', 'รับเงิน', 'Take payment'],
  bill: ['ບິນ', 'บิล', 'Bill'],
  portion: ['ຈານ', 'จาน', 'Portions'],
  locked: [
    'ລັອກການສັ່ງເພີ່ມ ແລະ ການຍ້າຍບິນ. ຄົວສືບຕໍ່ເຮັດອາຫານໄດ້.',
    'ระงับการสั่งเพิ่มและย้ายบิล ครัวทำอาหารต่อได้',
    'New orders and moves will be blocked. Kitchen work can continue.',
  ],
  reopening: [
    'ລວມບິນຍ່ອຍທີ່ຍັງບໍ່ຈ່າຍ ແລະ ເປີດໃຫ້ສັ່ງເພີ່ມ.',
    'รวมบิลย่อยที่ยังไม่ชำระและเปิดให้สั่งเพิ่ม',
    'Combine unpaid bills and allow new orders again.',
  ],
  closing: ['ປິດບິນແລ້ວຈະເປີດຄືນບໍ່ໄດ້.', 'บิลที่ปิดแล้วเปิดซ้ำไม่ได้', 'A closed ticket cannot be reopened.'],
  warning: [
    'ຄົວຍັງເຮັດບໍ່ແລ້ວ. ຖ້າປິດບິນ ລາຍການຈະຍັງຢູ່ໃນຄິວຄົວ.',
    'ครัวยังทำไม่เสร็จ ปิดบิลแล้วงานจะยังอยู่ในคิว',
    'Kitchen work is unfinished. These portions will stay in the queue after closing.',
  ],
  accept: ['ຮັບຮູ້ ແລະ ປິດບິນ', 'รับทราบและปิดบิล', 'Acknowledge and close'],
  due: ['ຍອດຕ້ອງຈ່າຍ', 'ยอดค้างชำระ', 'Balance due'],
  total: ['ຍອດລວມ', 'ยอดรวม', 'Ticket total'],
  paid: ['ຮັບແລ້ວ', 'รับแล้ว', 'Collected'],
  settled: ['ຈ່າຍຄົບແລ້ວ', 'ชำระครบแล้ว', 'Paid in full'],
  returned: ['ຄືນແລ້ວ', 'คืนแล้ว', 'Refunded'],
  net: ['ຮັບສຸດທິ', 'รับสุทธิ', 'Net received'],
  applied: ['ຫັກເຂົ້າບິນ', 'ตัดยอดบิล', 'Applied to bill'],
  left: ['ຄ້າງຈ່າຍບິນນີ້', 'คงเหลือบิลนี้', 'Bill remaining'],
  balance: ['ຍອດຄ້າງທັງໝົດ', 'ค้างชำระทั้งหมด', 'Total still due'],
  change: ['ເງິນທອນ', 'เงินทอน', 'Change'],
  CASH: ['ເງິນສົດ', 'เงินสด', 'Cash'],
  TRANSFER: ['ໂອນ', 'โอน', 'Transfer'],
  MIXED: ['ປະສົມ', 'ผสม', 'Mixed'],
  tender: ['ເງິນສົດທີ່ຮັບ', 'เงินสดที่ได้รับ', 'Cash tendered'],
  bank: ['ຍອດໂອນ', 'ยอดโอน', 'Transfer amount'],
  reference: ['ເລກອ້າງອີງການໂອນ', 'เลขอ้างอิงการโอน', 'Transfer reference'],
  verified: ['ຂ້ອຍກວດຍອດເງິນເຂົ້າບັນຊີແລ້ວ', 'ตรวจสอบยอดเข้าบัญชีแล้ว', 'I verified the deposit in the bank account'],
  sent: ['ຂ້ອຍກວດການໂອນຄືນແລ້ວ', 'ตรวจสอบการโอนคืนแล้ว', 'I verified the outgoing refund'],
  manual: [
    'ບັນທຶກເທົ່ານັ້ນ. ແອັບບໍ່ໄດ້ໂອນເງິນ.',
    'บันทึกเท่านั้น แอปไม่ได้โอนเงินจริง',
    'This records a transfer. The app does not move funds.',
  ],
  exact: ['ພໍດີ', 'พอดี', 'Exact'],
  review: ['ກວດຍອດ', 'ตรวจยอด', 'Review'],
  confirm: ['ຢືນຢັນ', 'ยืนยัน', 'Confirm'],
  saved: ['ບັນທຶກແລ້ວ', 'บันทึกแล้ว', 'Recorded'],
  view: ['ເບິ່ງຍອດລ່າສຸດ', 'ดูยอดล่าสุด', 'View current balance'],
  viewReceipt: ['ເບິ່ງໃບຮັບເງິນ', 'ดูใบรับเงิน', 'View receipt'],
  more: ['ໂຫຼດເພີ່ມ', 'โหลดเพิ่ม', 'Load more'],
  empty: ['ຍັງບໍ່ມີການຊຳລະ', 'ยังไม่มีการชำระเงิน', 'No payments yet'],
  assign: [
    'ເລືອກບິນປາຍທາງ ແລ້ວແຕະຈານທີ່ຈະຍ້າຍ.',
    'เลือกบิลปลายทางแล้วแตะจานที่ต้องการย้าย',
    'Choose a destination bill, then tap portions to move them.',
  ],
  add: ['ເພີ່ມບິນ', 'เพิ่มบิล', 'Add bill'],
  remove: ['ລົບບິນສຸດທ້າຍ', 'ลบบิลสุดท้าย', 'Remove last bill'],
  reason: ['ເຫດຜົນທີ່ຄືນເງິນ', 'เหตุผลในการคืน', 'Refund reason'],
  credit: ['ຄືນໄດ້ສູງສຸດ', 'คืนได้สูงสุด', 'Refundable'],
  correction: ['ການຄືນເງິນຈະເພີ່ມຍອດຄ້າງຈ່າຍ.', 'คืนเงินแล้วจะมียอดค้างชำระเพิ่ม', 'This refund increases the amount due.'],
  reversal: [
    'ລົດຍອດຮັບສຸດທິ. ບິນຍັງປິດຢູ່.',
    'ลดรายรับสุทธิ บิลยังปิดอยู่',
    'Net receipts will decrease. This ticket stays closed.',
  ],
  UNKNOWN: [
    'ຍັງບໍ່ຮູ້ຜົນ. ຫ້າມເກັບເງິນຊ້ຳ. ລອງສົ່ງຄຳຂໍເດີມອີກຄັ້ງ.',
    'ยังไม่ทราบผล ห้ามเก็บเงินซ้ำ ลองส่งคำขอเดิมอีกครั้ง',
    'Outcome unknown. Do not collect again. Retry the original request.',
  ],
  VERIFY: [
    'ກວດການໂອນ ແລະ ໃສ່ເລກອ້າງອີງ',
    'ตรวจสอบการโอนและกรอกเลขอ้างอิง',
    'Verify the transfer and enter its reference.',
  ],
  CREDIT: [
    'ລະບຸຍອດຄືນບໍ່ເກີນສິດທີ່ເຫຼືອ',
    'กรอกยอดไม่เกินสิทธิ์คืนคงเหลือ',
    'Enter a positive amount within the remaining credit.',
  ],
  REASON: ['ກະລຸນາໃສ່ເຫດຜົນ', 'กรุณาระบุเหตุผล', 'Enter a refund reason.'],
  REFERENCE: [
    'ໃຊ້ A–Z, 0–9, ຈຸດ, /, _ ຫຼື -',
    'ใช้ A–Z, 0–9, จุด, /, _ หรือ -',
    'Start with a letter or digit. Use A–Z, 0–9, dot, /, _ or -.',
  ],
  INVALID_TENDER: [
    'ໃສ່ຈຳນວນກີບເຕັມທີ່ຫຼາຍກວ່າ 0 ໃນທຸກຊ່ອງ',
    'กรอกจำนวนกีบเต็มที่มากกว่า 0 ทุกช่อง',
    'Enter positive whole kip for each method.',
  ],
  INVALID_SPLIT: ['ແຕ່ລະບິນຕ້ອງມີຢ່າງໜ້ອຍ 1 ຈານ', 'แต่ละบิลต้องมีอย่างน้อย 1 จาน', 'Give every bill at least one portion.'],
  TRANSFER_EXCEEDS_DUE: ['ຍອດໂອນເກີນຍອດຄ້າງ', 'ยอดโอนเกินยอดค้าง', 'Transfer exceeds the balance.'],
  TRANSFER_ALREADY_RECORDED: [
    'ເລກອ້າງອີງນີ້ຖືກໃຊ້ແລ້ວ',
    'เลขอ้างอิงนี้ถูกใช้แล้ว',
    'Reference already used. Check the ledger.',
  ],
  PRODUCTION_CHANGED: ['ຄິວຄົວປ່ຽນແລ້ວ ກວດອີກຄັ້ງ', 'คิวเปลี่ยนแล้ว ตรวจสอบอีกครั้ง', 'Kitchen work changed. Review again.'],
  DAY_CLOSED: ['ປິດມື້ຂາຍແລ້ວ', 'ปิดวันขายแล้ว', 'This business day has closed.'],
  stale: ['ຂໍ້ມູນບິນປ່ຽນແລ້ວ ໃຫ້ໂຫຼດຍອດຄືນ', 'ข้อมูลบิลเปลี่ยน กรุณาโหลดใหม่', 'Ticket changed. Refresh before continuing.'],
  failed: [
    'ກວດສອບຍອດບໍ່ໄດ້ ກະລຸນາໂຫຼດຄືນ',
    'ตรวจสอบยอดไม่ได้ กรุณาโหลดใหม่',
    'Unable to verify this balance. Refresh and check again.',
  ],
} as const;
export const cashText = (locale: Locale) => (key: keyof typeof labels) =>
  labels[key][locale === 'lo' ? 0 : locale === 'th' ? 1 : 2];
export function errorText(locale: Locale, code: string) {
  const t = cashText(locale);
  if (Object.hasOwn(labels, code)) return t(code as keyof typeof labels);
  return t(
    ['TICKET_CONFLICT', 'BILL_SETTLED', 'BILL_PROTECTED', 'REFUND_EXCEEDS_BALANCE'].includes(code)
      ? 'stale'
      : 'failed',
  );
}
