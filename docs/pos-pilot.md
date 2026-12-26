# Kanghan POS 0.4.0 QA candidate · ຄູ່ມືລົງລະບົບແລະລອງໃຊ້ 7 ມື້

**QA candidate: ບໍ່ທັນຮັບເງິນແທ້.** ເບິ່ງ [ບັນທຶກກວດໂຄ້ດ](qa-remediation-dec25.md) ກ່ອນ deploy.

ສ້າງ D1 ໃໝ່ສຳລັບຮອບ 7 ມື້. ລົງ migrations, ກວດຈຳນວນແຖວໃຫ້ເປັນ 0, ສ້າງບັນຊີ Owner ແລະ ເພີ່ມສະເພາະເມນູກັບພະນັກງານຈິງຂອງຮ້ານ.

## ກຽມພື້ນທີ່ທົດລອງ

ໃຊ້ Worker ແລະ D1 ສະເພາະຮອບລອງໃຊ້ໃນບັນຊີ Cloudflare ຂອງຮ້ານ. Worker ດຽວເປີດໜ້າເວັບທີ່ `/` ແລະ ຮັບ API ທີ່ `/api/v1/`. ໃຊ້ HTTPS origin ດຽວກັນສຳລັບ Safari ແລະ Android. ຈາກໂຟນເດີໂຄ້ດ ໃຊ້ Node 24.22.3 ແລະ Bun 1.4.5.

```bash
bun install --frozen-lockfile
bun run check
bun run --cwd apps/mobile export:web
cd apps/api
bunx --no-install wrangler login
bunx --no-install wrangler d1 create kanghan-pos-pilot
cp wrangler.pilot.example.jsonc wrangler.pilot.local.jsonc
```

ແກ້ `apps/api/wrangler.pilot.local.jsonc`. ໃສ່ D1 ID ທີ່ Cloudflare ສົ່ງຄືນມາໃນ `database_id`. ຖ້າໃຊ້ໂດເມນຂອງຮ້ານເອງ ໃຫ້ໃສ່ host ໃນ `routes[0].pattern` ແລະ ໃສ່ HTTPS origin ຂອງ host ນັ້ນໃນ `BETTER_AUTH_URL`. ຖ້າໃຊ້ໂດເມນຂອງ Cloudflare ໃຫ້ຕັ້ງ `workers_dev: true`, ເອົາ `routes` ອອກ ແລະ ໃສ່ `https://kanghan-pos-pilot.<account-subdomain>.workers.dev` ໃນ `BETTER_AUTH_URL` ຕາມຊື່ Worker ແລະ subdomain ທີ່ Cloudflare ສະແດງ. ກວດບັນຊີ Cloudflare, ຊື່ Worker ແລະ ຊື່ D1 ກ່ອນລົງ migrations.

```bash
bunx --no-install wrangler d1 migrations apply DB --config wrangler.pilot.local.jsonc --remote
bunx --no-install wrangler d1 execute DB --config wrangler.pilot.local.jsonc \
  --remote --file=scripts/check-empty-trial.sql
```

ກວດໃຫ້ຖັນ `records` ເປັນ 0 ທັງ 27 ໝວດກ່ອນສ້າງ Owner. ຖ້າພົບຂໍ້ມູນ ໃຫ້ເລືອກ D1 ໃໝ່ຂອງຮອບທົດລອງ.

## ສ້າງ Owner ຄັ້ງທຳອິດ

ເຮັດຄັ້ງດຽວກັບ D1 ເປົ່າທີ່ລົງ migrations ແລ້ວ. ແກ້ຊື່ຮ້ານ, ສາຂາ, ຊື່ຜູ້ໃຊ້ ແລະ username ໃນຕົວຢ່າງ. ເລືອກລະຫັດໃໝ່ 12–128 ຕົວ. ໃຊ້ Bash ຢູ່ທີ່ `apps/api` ເພື່ອຮັບລະຫັດຈາກ terminal ແບບປິດບັງ.

```bash
(
  set -e
  umask 077
  kanghan_private=$(mktemp -d)
  trap 'rm -f -- "$kanghan_private/password" "$kanghan_private/owner.sql"; rmdir -- "$kanghan_private"' EXIT
  read -r -s -p 'New Owner password: ' kanghan_password
  printf '\n'
  printf '%s\n' "$kanghan_password" > "$kanghan_private/password"
  unset kanghan_password
  bun run provision:owner --business 'Kanghan' --branch 'ສາຂາຫຼັກ' \
    --name 'ຜູ້ຈັດການຮ້ານ' --username 'restaurant.owner' \
    --password-file "$kanghan_private/password" --out "$kanghan_private/owner.sql"
  bunx --no-install wrangler d1 execute DB --config wrangler.pilot.local.jsonc \
    --remote --file "$kanghan_private/owner.sql"
)
```

## Deploy Worker

ສ້າງ Worker secret ສຳລັບ deploy ຄັ້ງທຳອິດ. ຈາກ `apps/api` ໃຊ້ Bash ແລະ ປ່ຽນ `KANGHAN_ORIGIN` ໃຫ້ກົງກັບ `BETTER_AUTH_URL`.

```bash
export KANGHAN_ORIGIN=https://pos-pilot.your-domain.tld
(
  set -e
  umask 077
  kanghan_secret_file=$(mktemp)
  trap 'rm -f -- "$kanghan_secret_file"' EXIT
  printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > "$kanghan_secret_file"
  bunx --no-install wrangler deploy --config wrangler.pilot.local.jsonc --secrets-file "$kanghan_secret_file"
)
curl -fsS "$KANGHAN_ORIGIN/health"
curl -fsS "$KANGHAN_ORIGIN/manifest.webmanifest"
```

ສຳລັບຮ້ານທີ່ອັບເດດ D1 ທີ່ມີຂໍ້ມູນ ໃຫ້ກວດຄິວຄ້າງ, ສຳຮອງຖານ ແລະ ລົງ migrations ຮອດ `0026_bill_receipts.sql`. ໃຊ້ Worker secret, HTTPS origin ແລະ ໃບເຊັນແອັບເດີມ. ຫຼັງ deploy ໃຫ້ກວດເຂົ້າລະບົບໃນເວັບດ້ວຍບັນຊີຮ້ານ.

## iPhone ແລະ iPad ໃຊ້ Safari

ເປີດ URL ຂອງຮ້ານໃນ Safari. ກົດ **Share → Add to Home Screen** ເພື່ອເປີດເປັນໄອຄອນຢູ່ໜ້າຈໍ. ເຂົ້າລະບົບໃນໜ້າທີ່ຈະໃຊ້ຮັບອໍເດີ. ໃນເຄື່ອງໃຊ້ຮ່ວມ ໃຫ້ອອກຈາກລະບົບກ່ອນສົ່ງເຄື່ອງຕໍ່. ຖ້າເນັດຫຼຸດ ໃຫ້ເປີດໜ້າເວັບຄ້າງໄວ້, ຕໍ່ເນັດຄືນ ແລະ ກວດຄິວກ່ອນປິດໜ້າ. ການເປີດເວັບໃໝ່ຕ້ອງໃຊ້ເນັດ.

## ສ້າງ APK ເຊັນສຳລັບ Android

ຈາກໂຟນເດີລະຫັດ ປ່ຽນ origin ເປັນໂດເມນ Worker ຈິງ ແລ້ວກວດການ build.

```bash
export EXPO_PUBLIC_KANGHAN_API_ORIGIN="$KANGHAN_ORIGIN"
bun run --cwd apps/mobile export:release
cd apps/mobile
npx eas-cli login
npx eas-cli init
```

ໃນໂຄງການ EAS ໃຫ້ເພີ່ມ `EXPO_PUBLIC_KANGHAN_API_ORIGIN` ຄ່າດຽວກັນໃນ environment `preview` ດ້ວຍ visibility `Plain text`. ວາງ Worker secret ໄວ້ໃນ Cloudflare ແລະ ເກັບໃບເຊັນແອັບໃນບັນຊີຂອງຮ້ານ.

```bash
npx eas-cli build --platform android --profile pilot
```

ໃຊ້ APK ເຊັນສຳລັບຕິດຕັ້ງພາຍໃນຮ້ານ. ກວດລຸ້ນ `0.4.0`, ແອັບ ID `org.kanghan.pos` ແລະ HTTPS origin ຂອງຮ້ານ. ເກັບໃບເຊັນໄວ້ໃນບັນຊີຮ້ານເພື່ອໃຊ້ອັບເດດ APK ລຸ້ນຕໍ່ໄປ.

## ພິມໃບຮັບເງິນຈາກ Android

ໃຫ້ Android ປະຈຳຈຸດຮັບເງິນເປັນເຄື່ອງພິມຫຼັກ. ຕິດຕັ້ງແລະເປີດ Android Print Service ທີ່ຜູ້ຜະລິດຮອງຮັບ. Owner ຮັບເງິນ, ປິດບິນ, ເລືອກ **ເບິ່ງໃບຮັບເງິນ → ພິມໃບຮັບເງິນ** ແລ້ວເລືອກເຄື່ອງໃນໜ້າພິມ Android. ກ່ອນໃຊ້ກັບລູກຄ້າ ໃຫ້ລອງພິມຈາກ DPDA M804 ຕົວຈິງ, ກວດຂອບເຈ້ຍ, ອັກສອນລາວ, ຍອດລວມ ແລະ ການຕໍ່ຄືນຫຼັງປິດເຄື່ອງ. ການເປີດໜ້າພິມສຳເລັດບອກວ່າ Android ຮັບໜ້າພິມແລ້ວ. ກວດໃບຈິງກ່ອນສັ່ງພິມຊ້ຳ.

APK ທີ່ສ້າງຈາກໂຄ້ດກວດຮັບນີ້ ມີທາງເລືອກ **ເພີ່ມເຕີມ → ເຄື່ອງພິມ Bluetooth** ສຳລັບ Owner. ຈັບຄູ່ໃນ Android Settings ແລ້ວເລືອກເຄື່ອງ Classic SPP, ຄວາມກວ້າງ 512 ຫຼື 576 ຈຸດ ແລະການຕັດຕາມ self-test ຂອງເຄື່ອງ. ໃບທົດສອບມີລະຫັດໃຫ້ທຽບໃບຈິງ ແລະພິມໄດ້ແຍກຈາກການຂາຍ. ຫຼັງຢືນຢັນໃບຈິງ ຈຶ່ງເປີດປຸ່ມພິມສຳເນົາຜ່ານ Bluetooth ສຳລັບຮອບເຂົ້າແອັບນັ້ນ. ແຕ່ລະງານຕໍ່ຫາເຄື່ອງໃໝ່. ຖ້າຂາດກາງທາງ ໃຫ້ກວດເຈ້ຍກ່ອນຢືນຢັນພິມອີກ.

## ການຮັບເງິນໃນໄລຍະທົດລອງ

Worker ຂອງສາຂານີ້ຂຽນລາຍການຊຳລະ, ຄືນເງິນ ແລະອອກໃບໃໝ່ໄດ້ເມື່ອຕັ້ງ `FINANCIAL_WRITES_ENABLED` ເປັນ `true`. ການທົດລອງການເງິນໃຊ້ຄ່ານີ້ໃນຖານ QA ແຍກ. ກ່ອນເປີດຢູ່ຮ້ານຈິງ ໃຫ້ກວດກົດ VAT, ວິທີປັດເສດ, ໃບບິນ, ຍອດປິດມື້ ແລະຜົນຮັບໜ້າຮ້ານຄົບ. ການພັກຮັບເງິນຍັງອ່ານປະຫວັດໄດ້ ແລະກວດຜົນຄຳຂໍທີ່ເຄີຍບັນທຶກແລ້ວໄດ້ດ້ວຍ key ເດີມ.

## ລອງ workflow ໃນຮ້ານ

1. ເຂົ້າເປັນ **Owner**. ໃນ **ຈັດການຮ້ານ** ສ້າງຈຸດຄົວຫຼືບາ, ໝວດເມນູ, ອາຫານ ແລະ ລາຄາເປັນກີບ. ຖ້າມີຮູບ ໃຫ້ໃສ່ HTTPS URL ສາທາລະນະຂອງໄຟລ໌ຮູບ. ແຖວເມນູຈະສະແດງຊື່ ແລະ ລາຄາເມື່ອບໍ່ມີຮູບ ຫຼື ຮູບໂຫຼດບໍ່ຂຶ້ນ.
2. ສ້າງບັນຊີ **Staff** ແລະ **Production**. ກຳນົດສະຖານີໃຫ້ຝັ່ງຄົວຫຼືບາ. Owner ກົດ **ເປີດມື້ຂາຍ** ຈາກໜ້າຫຼັກ ແລະ ໃສ່ເງິນທອນເບື້ອງຕົ້ນ. ໜ້າຫຼັກໃຊ້ຄົ້ນຫາຊື່ໂຕະ ຫຼື ເລກບິນໄດ້. ເຂົ້າ **ເພີ່ມເຕີມ** ເພື່ອປ່ຽນພາສາ ຫຼື ເລືອກສາຂາຕາມສິດ.
3. ໃຫ້ Staff ເປີດໂຕະທົດລອງ. ກົດອາຫານດຽວກັນສອງຄັ້ງ ແລ້ວກົດ **ກະຕ່າ → ແຍກ 1 ຈານ**. ໃສ່ **ບໍ່ເຜັດ** ໃຫ້ຈານ 01. ກວດຍອດ ແລະ ສົ່ງ. ຄົວກວດໂຕະ, ເລກຈານ ແລະ ໝາຍເຫດ ກ່ອນກົດ **ເລີ່ມ → ພ້ອມ**.
4. ລອງຕັດເນັດຫຼັງເປີດບິນທີ່ມີຢູ່. ກວດອໍເດີ ແລະ ຢືນຢັນເຂົ້າຄິວ. ເປີດເນັດຄືນ, ເປີດແອັບຄ້າງໄວ້ ແລະ ກວດສະຖານະສົ່ງສຳເລັດ. ຄົວຄວນໄດ້ຮັບຄັ້ງດຽວ. ການເຂົ້າລະບົບ, ເປີດບິນໃໝ່, ອັບເດດຄົວ ແລະ ຮັບເງິນຕ້ອງໃຊ້ເນັດ.
5. ໃຫ້ Owner ແຍກບິນຕາມຈານ, ບັນທຶກເງິນສົດ, ກວດເງິນທອນ, ແລະ ກວດຍອດໃນປະຫວັດບິນຫຼັງປິດບິນ. ຖ້າທົດລອງເງິນໂອນ ໃຫ້ກວດຍອດໃນແອັບທະນາຄານກ່ອນບັນທຶກ. ຖ້າແອັບປິດກ່ອນເຫັນຜົນການບັນທຶກ ໃຫ້ເປີດປະຫວັດການຮັບເງິນ ແລະ ທຽບກັບຍອດຈິງກ່ອນເກັບເງິນອີກຄັ້ງ.
6. ລອງໂໝດສະຫວ່າງ ແລະ ມືດ, ກວດປຸ່ມໃກ້ຂອບຈໍ, ຄີບອດລາວ, ແລະ ກວດລາຄາກັບເມນູຮ້ານ. ບັນທຶກຮຸ່ນເຄື່ອງ, OS, ສາຂາ, ເລກບິນ ແລະ ເວລາເມື່ອພົບບັນຫາ.

## ປິດມື້ຂາຍໃນແຕ່ລະມື້

1. ກວດໃຫ້ພະນັກງານສົ່ງອໍເດີຄົບທຸກເຄື່ອງ. ຈົບວຽກຄົວ ແລະ ປິດບິນທີ່ຮັບເງິນແລ້ວ.
2. Owner ເຂົ້າ **ເພີ່ມເຕີມ → ຍອດມື້ຂາຍ**. ທຽບເງິນສົດທີ່ນັບໄດ້ກັບຍອດຕາມລະບົບ. ຖ້າຍອດຕ່າງ ໃຫ້ບັນທຶກເຫດຜົນ. ກວດຈຳນວນບິນຫວ່າງ ແລະຢືນຢັນວ່າກວດທຸກເຄື່ອງແລ້ວ, ບໍ່ມີອໍເດີຄ້າງຫຼືບັນທຶກຮ່າງ. ຖ້າມີເຄື່ອງທີ່ກວດບໍ່ໄດ້ ຢ່າປິດມື້.
3. ກວດຍອດມື້ນີ້ໃນປະຫວັດ **ຍອດມື້ຂາຍ**. ມື້ຖັດໄປເປີດມື້ຂາຍໃໝ່ ແລະ ໃສ່ຍອດເງິນທອນຈິງ.

ໃນ 7 ມື້ນີ້ ໃຫ້ບັນທຶກຍອດສົດ, ຍອດໂອນ, ຍອດຕ່າງ ແລະ ບັນຫາໃນແຕ່ລະມື້. ທຽບຍອດໂອນກັບແອັບທະນາຄານ. ກ່ອນໃຊ້ເຕັມຮູບແບບ ໃຫ້ກວດຍອດຄົບ 7 ມື້ ແລະ ຢືນຢັນການສຳຮອງກັບກູ້ຖານຂໍ້ມູນ.

ການຄືນເງິນແມ່ນຄືນເຕັມບິນທີ່ຮັບເງິນຄົບ ແລະປິດແລ້ວ. Owner ຕ້ອງໃສ່ເຫດຜົນ; ຍອດສົດ/ໂອນໃຊ້ຈາກການຮັບເງິນເດີມ. ຄືນຂ້າມມື້ໄດ້ໂດຍບັນທຶກໃນມື້ຂາຍທີ່ເປີດຢູ່. ບິນທີ່ເຄີຍຄືນບາງສ່ວນຕ້ອງກວດສອບກ່ອນ; ລະບົບຈະປິດການຄືນຊ້ຳ. ການພິມບິນໃນ DPDA M804 ແລະ push ໃນເຄື່ອງຈິງ ຍັງຄ້າງ.
