import type { Locale } from '../copy';
const labels = {
  open: ['ເປີດຄິວຄົວ ແລະ ບາ', 'เปิดคิวครัวและบาร์', 'Open kitchen & bar'],
  queue: ['ຄິວງານ', 'คิวงาน', 'Queue'],
  history: ['ປະຫວັດ', 'ประวัติ', 'History'],
  stock: ['ເມນູ', 'เมนู', 'Menu'],
  start: ['ເລີ່ມເຮັດ', 'เริ่มทำ', 'Start'],
  finish: ['ພ້ອມແລ້ວ', 'พร้อมแล้ว', 'Ready'],
  START: ['ເລີ່ມເຮັດແລ້ວ', 'เริ่มทำแล้ว', 'Started'],
  READY: ['ແຈ້ງວ່າພ້ອມແລ້ວ', 'แจ้งว่าพร้อมแล้ว', 'Marked ready'],
  sold: ['ແຈ້ງວ່າໝົດແລ້ວ', 'แจ้งหมดแล้ว', 'Marked sold out'],
  restored: ['ເປີດຂາຍຄືນແລ້ວ', 'เปิดขายอีกครั้งแล้ว', 'Back on sale'],
  select: ['ເລືອກ', 'เลือก', 'Select'],
  review: ['ກວດລາຍການ', 'ตรวจรายการ', 'Review'],
  cancel: ['ກັບຄືນ', 'ย้อนกลับ', 'Back'],
  stockOn: ['ມີຂາຍ', 'มีขาย', 'Available'],
  turnOff: ['ແຈ້ງໝົດ', 'แจ้งหมด', 'Mark sold out'],
  turnOn: ['ເປີດຂາຍຄືນ', 'เปิดขายอีกครั้ง', 'Restore'],
  reason: ['ເຫດຜົນ', 'เหตุผล', 'Reason'],
  reasonHint: ['ລະບຸເຫດຜົນສັ້ນໆ', 'ระบุเหตุผลสั้น ๆ', 'Enter a short reason'],
  impact: [
    'ມີຜົນກັບອໍເດີໃໝ່ຂອງສາຂານີ້ເທົ່ານັ້ນ',
    'มีผลเฉพาะออเดอร์ใหม่ในสาขานี้',
    'Only new orders at this location are affected.',
  ],
  today: ['24 ຊົ່ວໂມງ', '24 ชั่วโมง', '24 hours'],
  week: ['7 ມື້', '7 วัน', '7 days'],
  bar: ['ບານ້ຳ', 'บาร์', 'Bar'],
  kitchen: ['ຄົວຫຼັກ', 'ครัวหลัก', 'Main kitchen'],
  multiple: [
    'ເລືອກໄດ້ເຖິງ 25 ສ່ວນໃນບິນ ແລະ ສະຖານະດຽວກັນ',
    'เลือกได้ถึง 25 ส่วนในบิลและสถานะเดียวกัน',
    'Select up to 25 portions on the same ticket in the same state.',
  ],
  conflict: [
    'ລາຍການປ່ຽນແລ້ວ ໃຫ້ໂຫຼດຄືນແລະກວດອີກຄັ້ງ',
    'รายการเปลี่ยนแล้ว กรุณาโหลดและตรวจอีกครั้ง',
    'Work changed. Refresh and check again.',
  ],
  unknown: [
    'ຍັງບໍ່ຮູ້ຜົນ ລອງສົ່ງຄຳສັ່ງເດີມອີກຄັ້ງ',
    'ยังไม่ทราบผล ลองส่งคำสั่งเดิมอีกครั้ง',
    'Outcome unknown. Retry the same action.',
  ],
  updated: ['ອັບເດດ', 'อัปเดต', 'Updated'],
  portions: ['ສ່ວນ', 'ส่วน', 'portions'],
  auto: ['ທຸກ 15 ວິນາທີ', 'ทุก 15 วินาที', 'Every 15s'],
} as const;
export const kitchenText = (l: Locale) => (key: keyof typeof labels) =>
  labels[key][l === 'lo' ? 0 : l === 'th' ? 1 : 2];
export const clock = (at: number) => {
  const stamp = new Date(at + 7 * 3600000).toISOString();
  return stamp.slice(11, 19);
};
export const finished = (at: string) => {
  const stamp = new Date(Date.parse(at) + 7 * 3600000).toISOString();
  return `${stamp.slice(8, 10)}/${stamp.slice(5, 7)} · ${stamp.slice(11, 16)}`;
};
