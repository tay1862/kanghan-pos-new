import { type Locale, copy } from '../copy';
const words = {
  board: ['ຈັດການບິນ', 'จัดการบิล', 'Tickets'],
  all: ['ທັງໝົດ', 'ทั้งหมด', 'All'],
  ready: ['ພ້ອມແລ້ວ', 'พร้อมแล้ว', 'Ready'],
  canceled: ['ຍົກເລີກແລ້ວ', 'ยกเลิกแล้ว', 'Cancelled'],
  new: ['ເປີດບິນໃໝ່', 'เปิดบิลใหม่', 'New ticket'],
  day: ['ເປີດມື້ຂາຍ', 'เปิดวันขาย', 'Open business day'],
  float: ['ເງິນທອນເລີ່ມຕົ້ນ (₭)', 'เงินทอนเริ่มต้น (₭)', 'Opening cash (₭)'],
  closed: ['ລໍຖ້າເຈົ້າຂອງເປີດມື້ຂາຍ', 'รอเจ้าของเปิดวันขาย', 'Waiting for the owner to open the day'],
  findTicket: ['ຄົ້ນຫາຈຸດນັ່ງ ຫຼື ເລກບິນ', 'ค้นหาที่นั่งหรือเลขบิล', 'Search by position or ticket no.'],
  findFood: ['ຄົ້ນຫາເມນູ', 'ค้นหาเมนู', 'Find a menu item'],
  noMatch: ['ບໍ່ພົບລາຍການ', 'ไม่พบรายการ', 'No matching items'],
  more: ['ໂຫຼດເພີ່ມ', 'โหลดเพิ่ม', 'Load more'],
  position: ['ຈຸດນັ່ງ', 'ที่นั่ง', 'Position'],
  example: ['ເຊັ່ນ ລິມນ້ຳ 7', 'เช่น ริมน้ำ 7', 'e.g. Riverside 7'],
  people: ['ຈຳນວນຄົນ', 'จำนวนคน', 'Guests'],
  guest: ['ຊື່ລູກຄ້າ', 'ชื่อลูกค้า', 'Guest name'],
  note: ['ໝາຍເຫດ', 'หมายเหตุ', 'Note'],
  optional: ['ບໍ່ບັງຄັບ', 'ไม่บังคับ', 'Optional'],
  same: ['ມີບິນຢູ່ຈຸດນີ້ແລ້ວ', 'มีบิลอยู่ที่นี่แล้ว', 'This position already has a ticket'],
  anyway: ['ຢືນຢັນໃຊ້ຈຸດດຽວກັນ', 'ยืนยันใช้ที่นั่งเดียวกัน', 'Confirm shared position'],
  detail: ['ລາຍລະອຽດບິນ', 'รายละเอียดบิล', 'Ticket details'],
  menu: ['ເມນູອາຫານ', 'เมนูอาหาร', 'Menu'],
  addFood: ['ສັ່ງອາຫານ', 'สั่งอาหาร', 'Add items'],
  order: ['ສົ່ງອໍເດີ', 'ส่งออเดอร์', 'Send order'],
  sold: ['ໝົດແລ້ວ', 'หมดแล้ว', 'Sold out'],
  unavailable: ['ສັ່ງບໍ່ໄດ້', 'สั่งไม่ได้', 'Unavailable'],
  rice: ['ເຂົ້າ', 'ข้าว', 'Rice'],
  dish: ['ກັບເຂົ້າ', 'กับข้าว', 'Dishes'],
  drink: ['ເຄື່ອງດື່ມ', 'เครื่องดื่ม', 'Drinks'],
  cart: ['ກະຕ່າ', 'ตะกร้า', 'Cart'],
  empty: ['ຍັງບໍ່ມີລາຍການ', 'ยังไม่มีรายการ', 'No items yet'],
  review: ['ກວດອໍເດີ', 'ตรวจออเดอร์', 'Review order'],
  total: ['ລວມຄັ້ງນີ້', 'รวมครั้งนี้', 'New items'],
  subtotal: ['ຍອດລວມໃນບິນ', 'ยอดรวมในบิล', 'Ticket subtotal'],
  count: ['ລາຍການ', 'รายการ', 'items'],
  itemNote: ['ເຊັ່ນ ບໍ່ເຜັດ', 'เช่น ไม่เผ็ด', 'e.g. mild'],
  separate: ['ເພີ່ມແຍກໝາຍເຫດ', 'เพิ่มแยกหมายเหตุ', 'Add with separate note'],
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
  demo: ['ຂໍ້ມູນຈຳລອງ', 'ข้อมูลจำลอง', 'Demo data'],
} as const;
export type Word = keyof typeof words;
export const translator = (l: Locale) => (key: Word) => words[key][l === 'lo' ? 0 : l === 'th' ? 1 : 2];
export const money = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} ₭`;
export const number = (n: number) => `#${String(n).padStart(4, '0')}`;
export function problemText(l: Locale, code: string, review?: boolean) {
  const t = translator(l);
  if (review) return t('update');
  if (code === 'REVIEW') return t('updated');
  if (code === 'LIMIT') return t('limit');
  if (code === 'DAY_CLOSED') return t('closed');
  if (code === 'INVALID_INPUT' || code === 'INVALID_TOTAL' || code === 'POSITION_UNCHANGED')
    return t('invalid');
  if (code === 'offline' || code === 'protocol' || code === 'limited') return copy[l][code];
  return t('conflict');
}
