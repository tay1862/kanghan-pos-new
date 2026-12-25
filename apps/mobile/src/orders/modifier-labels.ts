import type { Locale } from '../copy';

const text = {
  groups: ['ຕົວເລືອກເມນູ', 'ตัวเลือกเมนู', 'Menu options'],
  addGroup: ['ເພີ່ມກຸ່ມ', 'เพิ่มกลุ่ม', 'Add group'],
  removeGroup: ['ລຶບກຸ່ມ', 'ลบกลุ่ม', 'Remove group'],
  groupName: ['ຊື່ກຸ່ມ', 'ชื่อกลุ่ม', 'Group name'],
  minimum: ['ເລືອກຢ່າງໜ້ອຍ', 'เลือกอย่างน้อย', 'Minimum choices'],
  maximum: ['ເລືອກໄດ້ສູງສຸດ', 'เลือกได้สูงสุด', 'Maximum choices'],
  optionName: ['ຊື່ຕົວເລືອກ', 'ชื่อตัวเลือก', 'Option name'],
  addOption: ['ເພີ່ມຕົວເລືອກ', 'เพิ่มตัวเลือก', 'Add option'],
  removeOption: ['ລຶບຕົວເລືອກ', 'ลบตัวเลือก', 'Remove option'],
  extraPrice: ['ລາຄາເພີ່ມ (₭)', 'ราคาเพิ่ม (₭)', 'Additional price (₭)'],
  select: ['ເລືອກຕົວເລືອກ', 'เลือกตัวเลือก', 'Choose options'],
  confirm: ['ຢືນຢັນຕົວເລືອກ', 'ยืนยันตัวเลือก', 'Confirm choices'],
  invalid: ['ຕົວເລືອກບໍ່ຄົບ ຫຼື ປ່ຽນແລ້ວ. ກວດຄືນ.', 'ตัวเลือกไม่ครบหรือเปลี่ยนแล้ว ตรวจอีกครั้ง', 'Incomplete or changed choices. Review again.'],
  hint: ['ຕົວເລືອກແຕ່ລະເມນູ; 0 ແມ່ນບໍ່ບັງຄັບ. ລາຄາເພີ່ມຕໍ່ຈານ.', 'ตัวเลือกเฉพาะเมนู; 0 คือไม่บังคับ ราคาเพิ่มต่อจาน', 'Options for this dish only. Minimum 0 means optional. Prices are per portion.'],
} as const;
export const modifierText = (locale: Locale) => (key: keyof typeof text) => text[key][locale === 'lo' ? 0 : locale === 'th' ? 1 : 2];
