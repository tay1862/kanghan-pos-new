import type { Language } from './device-preferences';

type Kind='tickets'|'catalog'|'production'|'availability'|'results'|'inbox'|'draft'|'merge';
const prompts:Record<Language,Record<Kind|'waiting',string>>={
  lo:{tickets:'ບໍ່ມີບິນເປີດ. ສ້າງບິນໃໝ່ເມື່ອມີອໍເດີ.',catalog:'ບໍ່ມີເມນູໃຫ້ສະແດງ.',
    production:'ບໍ່ມີອໍເດີຄ້າງຢູ່ຈຸດນີ້.',availability:'ຍັງບໍ່ມີເມນູສຳລັບຈຸດນີ້.',
    results:'ບໍ່ພົບລາຍການ. ລອງປ່ຽນຄຳຄົ້ນ ຫຼື ຕົວກອງ.',inbox:'ຍັງບໍ່ມີແຈ້ງເຕືອນ.',
    draft:'ບໍ່ມີລາຍການໃນຮ່າງ. ກົດເພີ່ມອໍເດີເພື່ອເລືອກເມນູ.',merge:'ບໍ່ພົບບິນອື່ນ. ລອງປ່ຽນຄຳຄົ້ນ.',waiting:'ກຳລັງໂຫຼດ…'},
  th:{tickets:'ไม่มีบิลเปิด สร้างบิลใหม่เมื่อมีออเดอร์',catalog:'ไม่มีเมนูให้แสดง',
    production:'ไม่มีออเดอร์ค้างที่สถานีนี้',availability:'ยังไม่มีเมนูสำหรับสถานีนี้',
    results:'ไม่พบรายการ ลองเปลี่ยนคำค้นหรือตัวกรอง',inbox:'ยังไม่มีการแจ้งเตือน',
    draft:'ยังไม่มีรายการในฉบับร่าง กดเพิ่มออเดอร์เพื่อเลือกเมนู',merge:'ไม่พบบิลอื่น ลองเปลี่ยนคำค้น',waiting:'กำลังโหลด…'},
  en:{tickets:'No open tickets. Create one when an order comes in.',catalog:'No menu items to show.',
    production:'No orders waiting at this station.',availability:'No menu items are assigned to this station.',
    results:'No results. Try another search or filter.',inbox:'No notifications yet.',
    draft:'This draft is empty. Add an order to select menu items.',merge:'No other tickets found. Try another search.',waiting:'Loading…'},
};

export function waitingLabel(locale:Language){return prompts[locale].waiting;}
export function emptyFeedback(locale:Language,kind:Kind,state:{count:number;pending:boolean;failed:boolean;filtered?:boolean}){
  if(state.pending||state.failed||state.count!==0)return undefined;
  return prompts[locale][state.filtered?'results':kind];
}
