import { previewPortionSplit, type PortionAllocation } from '../../packages/domain/src/split-snapshot';
import { lak, sumLak } from '../../packages/domain/src/money';

const labels = {
  lo: {
    title: 'ແຍກບິນ',
    tag: 'ທົດລອງ',
    garden: 'ສວນ 5',
    order: 'ຈຳນວນບິນ',
    portion: 'ລາຍການ',
    bill: 'ບິນ',
    rice: 'ເຂົ້າຜັດ',
    tea: 'ຊາເຢັນ',
    choose: 'ເລືອກບິນໃຫ້ແຕ່ລະຈານ ຫຼື ແກ້ວ',
    locked: 'ລັອກແລ້ວ · ຍັງບໍ່ທັນຊຳລະ',
    total: 'ຍອດລວມ',
    summary: 'ກວດຍອດກ່ອນແຍກ',
    confirm: 'ຢືນຢັນແຍກບິນ',
    success: 'ແຍກບິນແລ້ວ',
    reopen: 'ລວມຄືນ ແລະ ເປີດບິນ',
    restored: 'ລວມເປັນບິນດຽວແລ້ວ',
    again: 'ແຍກບິນໃໝ່',
    empty: 'ຍັງບໍ່ມີລາຍການ',
    invalid: 'ກະລຸນາໃສ່ລາຍການໃຫ້ຄົບທຸກບິນ',
    valid: 'ຍອດກົງກັບບິນເດີມ',
    add: 'ເພີ່ມບິນ',
    remove: 'ຫຼຸດຈຳນວນບິນ',
    footer: 'ຂໍ້ມູນຈຳລອງ · ບໍ່ມີການຮັບເງິນ ຫຼື ສົ່ງອໍເດີຈິງ',
    scenario: 'ບິນຕົວຢ່າງ',
    options: ['ເຂົ້າຜັດ 4 ຈານ', 'ອາຫານ ແລະ ເຄື່ອງດື່ມ', 'ລາຄາມີເສດກີບ'],
  },
  th: {
    title: 'แยกบิล',
    tag: 'ทดลอง',
    garden: 'สวน 5',
    order: 'จำนวนบิล',
    portion: 'รายการ',
    bill: 'บิล',
    rice: 'ข้าวผัด',
    tea: 'ชาเย็น',
    choose: 'เลือกบิลสำหรับแต่ละจานหรือแก้ว',
    locked: 'ล็อกแล้ว · ยังไม่ชำระ',
    total: 'ยอดรวม',
    summary: 'ตรวจยอดก่อนแยก',
    confirm: 'ยืนยันแยกบิล',
    success: 'แยกบิลแล้ว',
    reopen: 'รวมกลับและเปิดบิล',
    restored: 'รวมเป็นบิลเดียวแล้ว',
    again: 'แยกบิลใหม่',
    empty: 'ยังไม่มีรายการ',
    invalid: 'กรุณาใส่รายการให้ครบทุกบิล',
    valid: 'ยอดตรงกับบิลเดิม',
    add: 'เพิ่มบิล',
    remove: 'ลดจำนวนบิล',
    footer: 'ข้อมูลจำลอง · ไม่มีการรับเงินหรือส่งออร์เดอร์จริง',
    scenario: 'บิลตัวอย่าง',
    options: ['ข้าวผัด 4 จาน', 'อาหารและเครื่องดื่ม', 'ราคาไม่ลงหลักพัน'],
  },
  en: {
    title: 'Split bill',
    tag: 'Demo',
    garden: 'Garden 5',
    order: 'Number of bills',
    portion: 'items',
    bill: 'Bill',
    rice: 'Fried rice',
    tea: 'Iced tea',
    choose: 'Choose a bill for each plate or drink',
    locked: 'Locked · Unpaid',
    total: 'Total',
    summary: 'Review split',
    confirm: 'Confirm split',
    success: 'Bill split',
    reopen: 'Reunite and reopen',
    restored: 'Original bill restored',
    again: 'Split again',
    empty: 'No items yet',
    invalid: 'Assign at least one item to each bill',
    valid: 'Matches the original bill',
    add: 'Add a bill',
    remove: 'Remove a bill',
    footer: 'Sample orders only · No orders or payments are sent',
    scenario: 'Example ticket',
    options: ['Four plates of fried rice', 'Food and drinks', 'Odd kip amounts'],
  },
};
const scenarios = [
  [25000, 25000, 25000, 25000],
  [25000, 25000, 25000, 15000],
  [25001, 25001, 25001, 15002],
];
const letters = ['A', 'B', 'C', 'D'];
type Mode = 'edit' | 'locked' | 'reopened';
const node = (id: string) => document.getElementById(id) as HTMLElement;
const button = (id: string) => node(id) as HTMLButtonElement;
const language = node('language') as HTMLSelectElement;
const example = node('example') as HTMLSelectElement;
const format = (kip: number) => `${new Intl.NumberFormat('en-US').format(kip)} ₭`;
let t: (typeof labels)[keyof typeof labels] = labels.lo;
let mode: Mode = 'edit';
let scenario = 0;
let count = 2;
let assignments = [0, 0, 1, 1];
const makeUnits = () =>
  scenarios[scenario].map(
    (value, i) =>
      ({
        unitId: `portion-${i}`,
        grossLak: value,
        netLak: value,
        discountLak: 0,
        taxLak: 0,
        item: i === 3 && scenario > 0 ? 'tea' : 'rice',
        index: i,
      }) as const,
  );
function model() {
  const units = makeUnits();
  const groups = Array.from({ length: count }, (_, i) => units.filter((u) => assignments[u.index] === i));
  const complete = groups.every((group) => group.length > 0);
  const total = sumLak(units.map((unit) => lak(unit.netLak)));
  const split =
    complete && count > 1
      ? previewPortionSplit(
          units,
          groups.map((group) => group.map((unit) => unit.unitId)),
        )
      : null;
  const amounts = split ? split.groups.map((group) => group.totals.netLak) : groups.map(subtotal);
  return { units, groups, amounts, total, complete };
}
function subtotal(rows: readonly PortionAllocation[]) {
  return sumLak(rows.map((row) => lak(row.netLak)));
}

function render() {
  const { units, groups, amounts, total, complete } = model();
  const editable = mode === 'edit';
  document.documentElement.lang = language.value;
  document.title = `Kanghan POS · ${t.title}`;
  const texts = {
    title: t.title,
    tag: t.tag,
    location: `${t.garden}   /   #00${42 + scenario}   ·   ${units.length} ${t.portion}`,
    portionTitle: t.order,
    count: String(count),
    tip: editable ? t.choose : mode === 'locked' ? t.locked : t.restored,
    receiptTitle: editable ? t.summary : mode === 'locked' ? t.success : t.restored,
    totalLabel: t.total,
    total: format(total),
    action: editable ? t.confirm : mode === 'locked' ? t.reopen : t.again,
    status: !complete ? t.invalid : mode === 'locked' ? t.locked : t.valid,
    footer: t.footer,
  };
  for (const [key, value] of Object.entries(texts)) node(key).textContent = value;
  example.replaceChildren(...t.options.map((name, i) => new Option(name, String(i), false, i === scenario)));
  example.setAttribute('aria-label', t.scenario);
  example.disabled = mode === 'locked';
  button('minus').disabled = !editable || count <= 2;
  button('plus').disabled = !editable || count >= units.length;
  button('minus').setAttribute('aria-label', t.remove);
  button('plus').setAttribute('aria-label', t.add);
  button('action').disabled = !complete;
  node('status').classList.toggle('warn', !complete);
  // Only static translations and synthetic fixtures are rendered here.
  node('rows').innerHTML = units
    .map(({ index: i, netLak, item }) => {
      const name = `${t[item]} ${i + 1}`;
      const picks = groups
        .map(
          (_, g) => `<button type="button" class="pick" id="pick-${i}-${g}"
       aria-label="${name} · ${t.bill} ${letters[g]}" data-tone="${letters[g]}" data-item="${i}" data-group="${g}"
       aria-pressed="${assignments[i] === g}" ${editable ? '' : 'disabled'}>${letters[g]}</button>`,
        )
        .join('');
      return `<div class="between portion"><div class="flex">
       <svg class="food" aria-hidden="true"><use href="#${item}"/></svg>
       <div><strong class="lineName">${t[item]} <span class="seat">#0${i + 1}</span></strong>
       <div class="small">${format(netLak)}</div></div></div>
       <div class="picks ${count > 2 ? 'many' : ''}" role="group" aria-label="${name}">${picks}</div></div>`;
    })
    .join('');
  node('summary').innerHTML = groups
    .map((group, g) => {
      const items = group.map((unit) => `#0${unit.index + 1}`).join(' · ');
      return `<div class="group"><div class="between"><div class="flex">
      <span aria-hidden="true" class="letter" data-tone="${letters[g]}">${letters[g]}</span>
      <strong>${t.bill} ${letters[g]}</strong></div><span class="amount">${format(amounts[g])}</span></div>
      <div class="small">${items || `<span class="empty">${t.empty}</span>`}</div></div>`;
    })
    .join('');
}
function begin() {
  count = 2;
  assignments = [0, 0, 1, 1];
  mode = 'edit';
  render();
}
language.onchange = () => {
  t = labels[language.value as keyof typeof labels];
  render();
};
example.onchange = () => {
  scenario = Number(example.value);
  begin();
};
node('rows').onclick = (event) => {
  const pick = (event.target as Element).closest<HTMLButtonElement>('.pick');
  if (!pick || mode !== 'edit') return;
  assignments[Number(pick.dataset.item)] = Number(pick.dataset.group);
  render();
  if (event.detail === 0) button(pick.id).focus({ preventScroll: true });
};
button('minus').onclick = () => {
  if (mode !== 'edit' || count <= 2) return;
  count--;
  assignments = assignments.map((g) => Math.min(count - 1, g));
  render();
};
button('plus').onclick = () => {
  if (mode !== 'edit' || count >= assignments.length) return;
  const index = assignments.findLastIndex(
    (group) => assignments.indexOf(group) !== assignments.lastIndexOf(group),
  );
  if (index >= 0) assignments[index] = count++;
  render();
};
button('action').onclick = () => {
  if (mode === 'reopened') return begin();
  if (mode === 'locked') {
    mode = 'reopened';
    count = 1;
    assignments.fill(0);
  } else if (model().complete) mode = 'locked';
  render();
};
language.value = 'lo';
begin();
