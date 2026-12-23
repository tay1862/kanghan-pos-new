import { type Locale, copy } from '../copy';
const words = {
  queueReview: ['ກວດກ່ອນເຂົ້າຄິວ', 'ตรวจก่อนเข้าคิว', 'Review for queue'],
  queueOrder: ['ຢືນຢັນເຂົ້າຄິວ', 'ยืนยันเข้าคิว', 'Confirm and queue'],
  orderQueue: ['ຄິວສົ່ງອໍເດີ', 'คิวส่งออเดอร์', 'Order queue'],
  queueHint: [
    'ແອັບຈະສົ່ງເອງເມື່ອມີເນັດ ແລະ ເປີດໃຊ້ແອັບຢູ່. ຖ້າບິນ ຫຼື ເມນູປ່ຽນ ຈະຢຸດໃຫ້ກວດຄືນ.',
    'แอปจะส่งเมื่อมีเน็ตและเปิดใช้งานแอปอยู่ หากบิลหรือเมนูเปลี่ยนจะหยุดให้ตรวจอีกครั้ง',
    'Sends automatically while the app is open and online. Changes to the ticket or menu pause the order for review.',
  ],
  queueWaiting: ['ລໍຖ້າສົ່ງ', 'รอส่ง', 'Waiting to send'],
  queueSending: ['ກຳລັງກວດ ແລະ ສົ່ງ', 'กำลังตรวจและส่ง', 'Checking and sending'],
  queueAwait: ['ລໍຖ້າຄຳຢືນຢັນ', 'รอผลยืนยัน', 'Awaiting receipt'],
  syncNow: ['ກວດຄິວຕອນນີ້', 'ตรวจคิวตอนนี้', 'Sync now'],
  queuePaused: ['ຕ້ອງກວດຄືນ', 'ต้องตรวจอีกครั้ง', 'Needs review'],
  queueEdit: ['ກັບໄປແກ້ຮ່າງ', 'กลับไปแก้ร่าง', 'Return to draft'],
  queueRemove: ['ຖອນອອກຈາກຄິວ', 'นำออกจากคิว', 'Remove from queue'],
  queueKeep: ['ເກັບໄວ້ໃນຄິວ', 'เก็บไว้ในคิว', 'Keep queued'],
  queuePark: ['ຖອນແລ້ວເກັບເປັນຮ່າງ', 'นำออกแล้วเก็บเป็นร่าง', 'Remove and save draft'],
  queueExpired: [
    'ຄິວຄົບ 24 ຊົ່ວໂມງແລ້ວ ກວດບິນ ແລະ ລາຄາຄືນ',
    'ครบ 24 ชั่วโมงแล้ว ตรวจบิลและราคาอีกครั้ง',
    'Queued for 24 hours. Check the ticket and prices again.',
  ],
  queueRecent: ['ສົ່ງແລ້ວຈາກຄິວ', 'ส่งแล้วจากคิว', 'Sent from queue'],
  queueCheck: ['ກວດຜົນການສົ່ງ', 'ตรวจผลการส่ง', 'Check receipt'],
  queueRetry: ['ລອງສົ່ງຄຳສັ່ງເດີມ', 'ลองส่งคำสั่งเดิม', 'Retry original request'],
  queueHeld: [
    'ຍັງບໍ່ຮູ້ຜົນ ຢ່າສັ່ງຊ້ຳ. ກວດບິນ ແລະ ແຈ້ງຜູ້ຈັດການ.',
    'ยังไม่ทราบผล อย่าสั่งซ้ำ ตรวจบิลและแจ้งผู้จัดการ',
    'Unconfirmed. Check the ticket with a manager before placing any new order.',
  ],
  noReceipt: ['ຍັງບໍ່ພົບຄຳຢືນຢັນ. ບໍ່ໄດ້ສົ່ງຊ້ຳ.', 'ยังไม่พบผลยืนยัน ไม่มีการส่งซ้ำ', 'No receipt found. Nothing was resent.'],
  queueTime: ['ເຂົ້າຄິວ', 'เข้าคิว', 'Queued'],
  queueNotice: [
    'ຄົວຍັງບໍ່ໄດ້ຮັບ. ເປີດແອັບໄວ້ເພື່ອໃຫ້ສົ່ງເມື່ອມີເນັດ.',
    'ครัวยังไม่ได้รับ เปิดแอปไว้เพื่อส่งเมื่อมีเน็ต',
    'The kitchen has not received this yet. Keep the app open to send when online.',
  ],
  draft: ['ຮ່າງອໍເດີ', 'ร่างออเดอร์', 'Draft orders'],
  unsent: ['ຍັງບໍ່ໄດ້ສົ່ງ', 'ยังไม่ได้ส่ง', 'Unsent'],
  uncertain: ['ລໍຖ້າກວດຜົນ', 'รอตรวจผล', 'Check receipt'],
  park: ['ເກັບຮ່າງໄວ້ກ່ອນ', 'เก็บร่างไว้ก่อน', 'Save for later'],
  resume: ['ເປີດຮ່າງ', 'เปิดร่าง', 'Resume'],
  checkDraft: ['ກວດບິນ ແລະ ລາຄາລ່າສຸດ', 'ตรวจบิลและราคาล่าสุด', 'Check ticket and prices'],
  writing: ['ກຳລັງເກັບຮ່າງ…', 'กำลังบันทึกร่าง…', 'Saving draft…'],
  saved: ['ເກັບຮ່າງແລ້ວ', 'บันทึกร่างแล้ว', 'Draft saved'],
  failed: ['ເກັບຮ່າງບໍ່ສຳເລັດ ຢ່າຟ້າວອອກ', 'บันทึกไม่สำเร็จ อย่าเพิ่งออก', 'Draft not saved. Stay on this screen.'],
  localError: ['ກວດພື້ນທີ່ເກັບຂໍ້ມູນໃນເຄື່ອງ', 'ตรวจพื้นที่เก็บข้อมูลบนเครื่อง', 'Check storage on this device.'],
  snapshot: ['ຂໍ້ມູນທີ່ເກັບໄວ້', 'ข้อมูลที่บันทึกไว้', 'Saved copy'],
  noPage: ['ບໍ່ມີສຳເນົາໃນ 24 ຊົ່ວໂມງ', 'ไม่มีข้อมูลใน 24 ชั่วโมง', 'No copy from the last 24 hours'],
  now: ['ຫາກໍເກັບ', 'เมื่อสักครู่', 'Just now'],
  minutes: ['ນາທີກ່ອນ', 'นาทีที่แล้ว', 'min ago'],
  hours: ['ຊົ່ວໂມງກ່ອນ', 'ชั่วโมงที่แล้ว', 'h ago'],
  restoreHint: ['ໃຫ້ກວດບິນກ່ອນສົ່ງເຂົ້າຄົວ', 'ตรวจบิลก่อนส่งเข้าครัว', 'Check the ticket before sending to the kitchen.'],
  unavailableTicket: [
    'ຍັງກວດບິນນີ້ບໍ່ໄດ້ ຮ່າງຍັງຢູ່',
    'ตรวจบิลนี้ไม่ได้ ร่างยังอยู่',
    'Cannot verify this ticket. Your draft is safe.',
  ],
  removeDraft: ['ລຶບຮ່າງ', 'ลบร่าง', 'Delete draft'],

  board: ['ຈັດການບິນ', 'จัดการบิล', 'Tickets'],
  all: ['ທັງໝົດ', 'ทั้งหมด', 'All'],
  ready: ['ພ້ອມແລ້ວ', 'พร้อมแล้ว', 'Ready'],
  canceled: ['ຍົກເລີກແລ້ວ', 'ยกเลิกแล้ว', 'Cancelled'],
  new: ['ເປີດບິນໃໝ່', 'เปิดบิลใหม่', 'New ticket'],
  day: ['ເປີດມື້ຂາຍ', 'เปิดวันขาย', 'Open business day'],
  closing: ['ຍອດມື້ຂາຍ', 'ยอดวันขาย', 'Day totals'],
  dayClosed: ['ປິດມື້ຂາຍແລ້ວ', 'ปิดวันขายแล้ว', 'Business day closed'],
  dayChanged: [
    'ຍອດປ່ຽນແລ້ວ ໂຫຼດຄືນແລ້ວກວດອີກຄັ້ງ',
    'ยอดเปลี่ยนแล้ว โหลดใหม่แล้วตรวจอีกครั้ง',
    'Totals changed. Reload and review.',
  ],
  dayReason: ['ລະບຸເຫດຜົນທີ່ຍອດເງິນຕ່າງກັນ', 'ระบุเหตุผลที่ยอดเงินต่างกัน', 'Enter a reason for the cash difference.'],
  float: ['ເງິນທອນເລີ່ມຕົ້ນ (₭)', 'เงินทอนเริ่มต้น (₭)', 'Opening cash (₭)'],
  closed: ['ລໍຖ້າເຈົ້າຂອງເປີດມື້ຂາຍ', 'รอเจ้าของเปิดวันขาย', 'Waiting for the owner to open the day'],
  noDay: ['ມື້ຂາຍຍັງບໍ່ເປີດ', 'วันขายยังไม่เปิด', 'No business day open'],
  findTicket: ['ຄົ້ນຫາຈຸດນັ່ງ ຫຼື ເລກບິນ', 'ค้นหาที่นั่งหรือเลขบิล', 'Search by position or ticket no.'],
  findFood: ['ຄົ້ນຫາເມນູ', 'ค้นหาเมนู', 'Find a menu item'],
  noMenu: [
    'ຍັງບໍ່ມີເມນູ. ໃຫ້ເຈົ້າຂອງເພີ່ມໃນໜ້າຈັດການຮ້ານ.',
    'ยังไม่มีเมนู ให้เจ้าของเพิ่มในหน้าจัดการร้าน',
    'Ask the owner to add menu items in Manage restaurant.',
  ],
  noMatch: ['ບໍ່ພົບລາຍການ', 'ไม่พบรายการ', 'No matching items'],
  more: ['ໂຫຼດເພີ່ມ', 'โหลดเพิ่ม', 'Load more'],
  position: ['ຈຸດນັ່ງ', 'ที่นั่ง', 'Position'],
  people: ['ຈຳນວນຄົນ', 'จำนวนคน', 'Guests'],
  moreDetails: ['ຊື່ແຂກ ແລະ ໝາຍເຫດ', 'ชื่อแขกและหมายเหตุ', 'Guest name and note'],
  guest: ['ຊື່ລູກຄ້າ', 'ชื่อลูกค้า', 'Guest name'],
  note: ['ໝາຍເຫດ', 'หมายเหตุ', 'Note'],
  same: ['ມີບິນຢູ່ຈຸດນີ້ແລ້ວ', 'มีบิลอยู่ที่นี่แล้ว', 'This position already has a ticket'],
  anyway: ['ຢືນຢັນໃຊ້ຈຸດດຽວກັນ', 'ยืนยันใช้ที่นั่งเดียวกัน', 'Confirm shared position'],
  detail: ['ລາຍລະອຽດບິນ', 'รายละเอียดบิล', 'Ticket details'],
  menu: ['ເມນູອາຫານ', 'เมนูอาหาร', 'Menu'],
  addFood: ['ສັ່ງອາຫານ', 'สั่งอาหาร', 'Add items'],
  order: ['ສົ່ງອໍເດີ', 'ส่งออเดอร์', 'Send order'],
  sold: ['ໝົດແລ້ວ', 'หมดแล้ว', 'Sold out'],
  unavailable: ['ສັ່ງບໍ່ໄດ້', 'สั่งไม่ได้', 'Unavailable'],
  splitOne: ['ແຍກ 1 ຈານ', 'แยก 1 จาน', 'Split one portion'],
  noSpice: ['ບໍ່ເຜັດ', 'ไม่เผ็ด', 'No spice'],
  sideSauce: ['ແຍກນ້ຳຈິ້ມ', 'แยกน้ำจิ้ม', 'Sauce on the side'],
  doneNote: ['ເກັບໝາຍເຫດ', 'เก็บหมายเหตุ', 'Keep note'],
  portions: ['ທີ່', 'ที่', 'portions'],
  emptyCart: ['ກະຕ່າຫວ່າງ', 'ตะกร้าว่าง', 'Cart is empty'],
  sendConfirm: ['ຢືນຢັນສົ່ງ', 'ยืนยันส่ง', 'Confirm and send'],
  cart: ['ກະຕ່າ', 'ตะกร้า', 'Cart'],
  empty: ['ຍັງບໍ່ມີລາຍການ', 'ยังไม่มีรายการ', 'No items yet'],
  review: ['ກວດອໍເດີ', 'ตรวจออเดอร์', 'Review order'],
  total: ['ລວມຄັ້ງນີ້', 'รวมครั้งนี้', 'New items'],
  subtotal: ['ຍອດລວມໃນບິນ', 'ยอดรวมในบิล', 'Ticket subtotal'],
  count: ['ລາຍການ', 'รายการ', 'items'],
  remove: ['ເອົາອອກ', 'ลบรายการ', 'Remove'],
  minus: ['ຫຼຸດຈຳນວນ', 'ลดจำนวน', 'Decrease'],
  plus: ['ເພີ່ມຈຳນວນ', 'เพิ่มจำนวน', 'Increase'],
  move: ['ຍ້າຍຈຸດນັ່ງ', 'ย้ายที่นั่ง', 'Move'],
  merge: ['ລວມບິນ', 'รวมบิล', 'Merge'],
  destination: ['ເລືອກບິນປາຍທາງ', 'เลือกบิลปลายทาง', 'Choose destination'],
  merged: ['ລວມເຂົ້າບິນອື່ນແລ້ວ', 'รวมเข้าบิลอื่นแล้ว', 'Merged into another ticket'],
  irreversible: [
    'ບິນຕົ້ນທາງຈະຖືກລວມ ແລະ ເອົາຄືນບໍ່ໄດ້',
    'บิลต้นทางจะถูกรวมและย้อนกลับไม่ได้',
    'The first ticket will merge into the second. This cannot be undone.',
  ],
  bill: ['ຂໍເຊັກບິນ', 'ขอเช็กบิล', 'Request bill'],
  notify: ['ແຈ້ງເຈົ້າຂອງໃຫ້ເກັບເງິນ', 'แจ้งเจ้าของเพื่อเก็บเงิน', 'Notify the owner to collect payment'],
  void: ['ຍົກເລີກ 1 ສ່ວນ', 'ยกเลิก 1 ส่วน', 'Void one portion'],
  reason: ['ເຫດຜົນທີ່ຍົກເລີກ', 'เหตุผลที่ยกเลิก', 'Reason for cancellation'],
  confirm: ['ຢືນຢັນ', 'ยืนยัน', 'Confirm'],
  discard: ['ລ້າງກະຕ່າແລ້ວອອກ', 'ล้างตะกร้าแล้วออก', 'Discard cart and leave'],
  stay: ['ສືບຕໍ່ສັ່ງ', 'สั่งต่อ', 'Keep ordering'],
  success: ['ບັນທຶກແລ້ວ', 'บันทึกแล้ว', 'Saved'],
  sent: ['ສົ່ງອໍເດີແລ້ວ', 'ส่งออเดอร์แล้ว', 'Order sent'],
  follow: ['ເບິ່ງບິນ', 'ดูบิล', 'View ticket'],
  limit: [
    'ຕໍ່ຄັ້ງສັ່ງໄດ້ 12 ແຖວ ລວມບໍ່ເກີນ 30 ສ່ວນ',
    'สั่งได้ 12 แถว รวมไม่เกิน 30 ส่วนต่อครั้ง',
    'Limit of 12 lines and 30 portions per order',
  ],
  invalid: ['ກວດຂໍ້ມູນທີ່ປ້ອນອີກຄັ້ງ', 'ตรวจข้อมูลที่กรอกอีกครั้ง', 'Check the entered values'],
  update: [
    'ເມນູປ່ຽນແລ້ວ ກະລຸນາກວດລາຄາແລະລາຍການຄືນ',
    'เมนูเปลี่ยน โปรดตรวจราคาและรายการอีกครั้ง',
    'Menu changed. Check items and prices again.',
  ],
  updated: [
    'ກວດລາຄາໃໝ່ ແລະ ເອົາລາຍການທີ່ສັ່ງບໍ່ໄດ້ອອກ',
    'ตรวจราคาใหม่และลบรายการที่สั่งไม่ได้',
    'Review new prices and remove unavailable items.',
  ],
  unknown: [
    'ຍັງບໍ່ຮູ້ຜົນ ຢ່າສ້າງລາຍການໃໝ່ ລອງຊ້ຳດ້ວຍເລກຄຳສັ່ງເດີມ',
    'ยังไม่ทราบผล อย่าสร้างรายการใหม่ ลองซ้ำด้วยเลขคำสั่งเดิม',
    'Outcome unknown. Retry this exact request without starting another order.',
  ],
  conflict: [
    'ບິນປ່ຽນແລ້ວ ຫຼື ຖືກລັອກ ໂຫຼດຄືນເພື່ອກວດສອບ',
    'บิลเปลี่ยนหรือถูกล็อก โหลดใหม่เพื่อตรวจสอบ',
    'Ticket changed or locked. Reload before continuing.',
  ],
  locked: ['ບິນນີ້ກຳລັງເກັບເງິນ', 'กำลังเก็บเงินบิลนี้', 'Checkout in progress'],
} as const;
export type Word = keyof typeof words;
export const translator = (l: Locale) => (key: Word) => words[key][l === 'lo' ? 0 : l === 'th' ? 1 : 2];
export const money = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} ₭`;
export const number = (n: number) => `#${String(n).padStart(4, '0')}`;
export function problemText(l: Locale, code: string, review?: boolean) {
  const t = translator(l);
  if (code === 'storage') return t('localError');
  if (review) return t('update');
  if (code === 'REVIEW') return t('updated');
  if (code === 'LIMIT') return t('limit');
  if (code === 'DAY_CLOSED') return t('closed');
  if (code === 'CASH_VARIANCE_REASON') return t('dayReason');
  if (code === 'DAY_CLOSING_CHANGED' || code === 'DAY_WORK_REMAINS' || code === 'BUSINESS_DAY_CONFLICT')
    return t('dayChanged');
  if (code === 'INVALID_INPUT' || code === 'INVALID_TOTAL' || code === 'POSITION_UNCHANGED')
    return t('invalid');
  if (code === 'offline' || code === 'protocol' || code === 'limited') return copy[l][code];
  return t('conflict');
}
