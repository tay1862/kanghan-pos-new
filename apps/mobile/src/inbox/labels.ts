import type { Locale } from '../copy';

const labels = {
  title: ['ແຈ້ງເຕືອນ', 'การแจ้งเตือน', 'Notifications'],
  all: ['ທັງໝົດ', 'ทั้งหมด', 'All'],
  details: ['ລາຍລະອຽດ', 'รายละเอียด', 'Details'],
  pick: ['ເລືອກຂໍ້ຄວາມເພື່ອເບິ່ງລາຍລະອຽດ', 'เลือกการแจ้งเตือนเพื่อดูรายละเอียด', 'Select a notification to see details.'],
  today: ['ມື້ນີ້', 'วันนี้', 'Today'],
  yesterday: ['ມື້ວານນີ້', 'เมื่อวาน', 'Yesterday'],
  live: ['ເຊື່ອມຕໍ່ແລ້ວ', 'เชื่อมต่อแล้ว', 'Live'],
  polling: ['ກວດທຸກ 15 ວິນາທີ', 'ตรวจทุก 15 วินาที', 'Checking every 15s'],
  stale: ['ຂໍ້ມູນອາດເກົ່າແລ້ວ ລອງໂຫຼດຄືນ', 'ข้อมูลอาจล้าสมัย ลองโหลดอีกครั้ง', 'Updates paused. Refresh to try again.'],
  storage: [
    'ຈື່ຈຸດອັບເດດໄດ້ສະເພາະຕອນເປີດແອັບ',
    'จำจุดอัปเดตได้เฉพาะเมื่อเปิดแอป',
    'The last update position could not be saved on this device.',
  ],
  'production.ready': ['ພ້ອມເສີບແລ້ວ', 'พร้อมเสิร์ฟแล้ว', 'Ready to serve'],
  'order.submitted': ['ມີອໍເດີໃໝ່', 'มีออร์เดอร์ใหม่', 'New order'],
  'ticket.bill_requested': ['ລູກຄ້າຂໍເກັບເງິນ', 'ลูกค้าขอเช็กบิล', 'Bill requested'],
  'production.rerouted': ['ປ່ຽນຈຸດປຸງແຕ່ງ', 'เปลี่ยนจุดผลิต', 'Station changed'],
  mark: ['ໝາຍວ່າອ່ານແລ້ວ', 'ทำเครื่องหมายว่าอ่านแล้ว', 'Mark as read'],
  read: ['ອ່ານແລ້ວ', 'อ่านแล้ว', 'Read'],
  unknown: [
    'ຍັງຢືນຢັນການອ່ານບໍ່ໄດ້ ລອງອີກຄັ້ງ',
    'ยังยืนยันการอ่านไม่ได้ ลองอีกครั้ง',
    'Read status could not be confirmed. Try again.',
  ],
  unavailable: ['ໂຫຼດຂໍ້ມູນບໍ່ໄດ້', 'โหลดข้อมูลไม่สำเร็จ', 'Unable to load this information.'],
  none: ['ຍັງບໍ່ມີແຈ້ງເຕືອນ', 'ยังไม่มีการแจ้งเตือน', 'No notifications yet'],
  caught: ['ອ່ານຄົບແລ້ວ', 'อ่านครบแล้ว', 'All caught up'],
  emptyPage: ['ບໍ່ມີລາຍການໃນໜ້ານີ້', 'ไม่มีรายการในหน้านี้', 'No more entries on this page'],
  restricted: ['ບໍ່ມີລາຍລະອຽດບິນສຳລັບຈຸດນີ້', 'ไม่มีรายละเอียดบิลสำหรับจุดนี้', 'No ticket details for this station.'],
  newer: ['ໃໝ່ກວ່າ', 'ใหม่กว่า', 'Newer'],
  older: ['ເກົ່າກວ່າ', 'เก่ากว่า', 'Older'],
  ticket: ['ເບິ່ງບິນ', 'ดูบิล', 'View ticket'],
  queue: ['ໄປໜ້າຄິວ', 'ไปที่คิว', 'Go to queue'],
} as const;

export const inboxText = (l: Locale) => (key: keyof typeof labels) =>
  labels[key][l === 'lo' ? 0 : l === 'th' ? 1 : 2];
export const day = (time: number) => new Date(time + 7 * 3600000).toISOString().slice(0, 10);
export function dateLabel(date: string, locale: Locale, now = Date.now()) {
  const t = inboxText(locale);
  if (date === day(now)) return t('today');
  if (date === day(now - 86400000)) return t('yesterday');
  return date.split('-').reverse().join('/');
}
