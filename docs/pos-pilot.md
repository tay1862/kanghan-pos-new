# Kanghan POS 0.3.0 · ຄູ່ມືລົງລະບົບແລະລອງໃຊ້ 7 ມື້

ສ້າງ D1 ໃໝ່ສຳລັບຮອບ 7 ມື້. ລົງ migrations, ກວດຈຳນວນແຖວໃຫ້ເປັນ 0, ສ້າງບັນຊີ Owner ແລະ ເພີ່ມສະເພາະເມນູກັບພະນັກງານຈິງຂອງຮ້ານ.

## ກຽມພື້ນທີ່ທົດລອງ

ກຽມບັນຊີ Cloudflare, ໂດເມນທີ່ຢູ່ໃນ Cloudflare, ບັນຊີ Expo ແລະ ໂທລະສັບຫຼືແທັບເລັດຂອງຮ້ານ. ໃຊ້ subdomain ແລະ D1 ສະເພາະການທົດລອງ. ຈາກໂຟນເດີລະຫັດ ໃຊ້ Node 24.22.3 ແລະ Bun 1.4.5.

```bash
bun install --frozen-lockfile
bun run check
cd apps/api
bunx --no-install wrangler login
bunx --no-install wrangler d1 create kanghan-pos-pilot
cp wrangler.pilot.example.jsonc wrangler.pilot.local.jsonc
```

ແກ້ `apps/api/wrangler.pilot.local.jsonc`. ໃສ່ D1 ID ທີ່ Cloudflare ຄືນມາໃນ `database_id`. ໃສ່ subdomain ຂອງຮ້ານໃນ `routes[0].pattern` ແລະ ໃສ່ HTTPS origin ຂອງໂດເມນດຽວກັນໃນ `BETTER_AUTH_URL`. ຕົວຢ່າງ origin ແມ່ນ `https://pos-pilot.your-domain.tld`. ກວດບັນຊີ Cloudflare ແລະ ຊື່ D1 ກ່ອນລົງ migrations.

```bash
bunx --no-install wrangler d1 migrations apply DB --config wrangler.pilot.local.jsonc --remote
bunx --no-install wrangler d1 execute DB --config wrangler.pilot.local.jsonc \
  --remote --file=scripts/check-empty-trial.sql
```

ກວດໃຫ້ຖັນ `records` ເປັນ 0 ທັງ 19 ໝວດກ່ອນສ້າງ Owner. ຖ້າພົບຂໍ້ມູນ ໃຫ້ເລືອກ D1 ໃໝ່ຂອງຮອບທົດລອງ.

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

ສ້າງ Worker secret ສຳລັບ deploy ຄັ້ງທຳອິດ. ຈາກ `apps/api` ໃຊ້ Bash.

```bash
(
  set -e
  umask 077
  kanghan_secret_file=$(mktemp)
  trap 'rm -f -- "$kanghan_secret_file"' EXIT
  printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > "$kanghan_secret_file"
  bunx --no-install wrangler deploy --config wrangler.pilot.local.jsonc --secrets-file "$kanghan_secret_file"
)
curl -fsS https://pos-pilot.your-domain.tld/health
```

ສຳລັບຮ້ານທີ່ເລືອກອັບເດດ D1 ທີ່ມີຂໍ້ມູນແລ້ວ ໃຫ້ກວດຄິວອໍເດີຄ້າງ, ສຳຮອງຖານ ແລະ ລົງ migrations ຮອດ `0019_business_day_closures.sql`. ໃຊ້ Worker secret, HTTPS origin ແລະ ໃບເຊັນເດີມ. ຫຼັງ deploy ໃຫ້ກວດເຂົ້າລະບົບດ້ວຍບັນຊີຮ້ານ.

## ສ້າງແອັບເຊັນ

ຈາກໂຟນເດີລະຫັດ ປ່ຽນ origin ເປັນໂດເມນ Worker ຈິງ ແລ້ວກວດການ build.

```bash
export EXPO_PUBLIC_KANGHAN_API_ORIGIN=https://pos-pilot.your-domain.tld
bun run --cwd apps/mobile export:release
cd apps/mobile
npx eas-cli login
npx eas-cli init
```

ໃນໂຄງການ EAS ໃຫ້ເພີ່ມ `EXPO_PUBLIC_KANGHAN_API_ORIGIN` ຄ່າດຽວກັນໃນ environment `preview` ດ້ວຍ visibility `Plain text`. ວາງ Worker secret ໄວ້ໃນ Cloudflare ແລະ ເກັບໃບເຊັນແອັບໃນບັນຊີຂອງຮ້ານ.

```bash
npx eas-cli build --platform android --profile pilot
npx eas-cli device:create
npx eas-cli build --platform ios --profile pilot
```

Android ໃຊ້ APK ສຳລັບຕິດຕັ້ງພາຍໃນຮ້ານ. iPhone ແລະ iPad ໃຊ້ບັນຊີ Apple Developer ກັບ iOS Ad Hoc ແລະ ລົງທະບຽນເຄື່ອງກ່ອນ build. ກວດວ່າທຸກເຄື່ອງໃຊ້ Kanghan POS `0.3.0`, ແອັບ ID `org.kanghan.pos` ແລະ HTTPS origin ຂອງຮ້ານ.

## ລອງ workflow ໃນຮ້ານ

1. ເຂົ້າເປັນ **Owner**. ໃນ **ຈັດການຮ້ານ** ສ້າງຈຸດຄົວຫຼືບາ, ໝວດເມນູ, ອາຫານ ແລະ ລາຄາເປັນກີບ. ຖ້າມີຮູບ ໃຫ້ໃສ່ HTTPS URL ສາທາລະນະຂອງໄຟລ໌ຮູບ. ແຖວເມນູຈະສະແດງຊື່ ແລະ ລາຄາເມື່ອບໍ່ມີຮູບ ຫຼື ຮູບໂຫຼດບໍ່ຂຶ້ນ.
2. ສ້າງບັນຊີ **Staff** ແລະ **Production**. ກຳນົດສະຖານີໃຫ້ຝັ່ງຄົວຫຼືບາ. Owner ກົດ **ເປີດມື້ຂາຍ** ຈາກໜ້າຫຼັກ ແລະ ໃສ່ເງິນທອນເບື້ອງຕົ້ນ. ໜ້າຫຼັກໃຊ້ຄົ້ນຫາຊື່ໂຕະ ຫຼື ເລກບິນໄດ້. ເຂົ້າ **ເພີ່ມເຕີມ** ເພື່ອປ່ຽນພາສາ ຫຼື ເລືອກສາຂາຕາມສິດ.
3. ໃຫ້ Staff ເປີດໂຕະທົດລອງ. ກົດອາຫານດຽວກັນສອງຄັ້ງ ແລ້ວກົດ **ກະຕ່າ → ແຍກ 1 ຈານ**. ໃສ່ **ບໍ່ເຜັດ** ໃຫ້ຈານ 01. ກວດຍອດ ແລະ ສົ່ງ. ຄົວກວດໂຕະ, ເລກຈານ ແລະ ໝາຍເຫດ ກ່ອນກົດ **ເລີ່ມ → ພ້ອມ**.
4. ລອງຕັດເນັດຫຼັງເປີດບິນທີ່ມີຢູ່. ກວດອໍເດີ ແລະ ຢືນຢັນເຂົ້າຄິວ. ເປີດເນັດຄືນ, ເປີດແອັບຄ້າງໄວ້ ແລະ ກວດສະຖານະສົ່ງສຳເລັດ. ຄົວຄວນໄດ້ຮັບຄັ້ງດຽວ. ການເຂົ້າລະບົບ, ເປີດບິນໃໝ່, ອັບເດດຄົວ ແລະ ຮັບເງິນຕ້ອງໃຊ້ເນັດ.
5. ໃຫ້ Owner ແຍກບິນຕາມຈານ, ບັນທຶກເງິນສົດ, ກວດເງິນທອນ, ແລະ ກວດຍອດໃນປະຫວັດບິນຫຼັງປິດບິນ. ຖ້າທົດລອງເງິນໂອນ ໃຫ້ກວດຍອດໃນແອັບທະນາຄານກ່ອນບັນທຶກ. ຖ້າແອັບປິດກ່ອນເຫັນຜົນການບັນທຶກ ໃຫ້ເປີດປະຫວັດການຮັບເງິນ ແລະ ທຽບກັບຍອດຈິງກ່ອນເກັບເງິນອີກຄັ້ງ.
6. ລອງໂໝດສະຫວ່າງ ແລະ ມືດ, ກວດປຸ່ມໃກ້ຂອບຈໍ, ຄີບອດລາວ, ແລະ ກວດລາຄາກັບເມນູຮ້ານ. ບັນທຶກຮຸ່ນເຄື່ອງ, OS, ສາຂາ, ເລກບິນ ແລະ ເວລາເມື່ອພົບບັນຫາ.

## ປິດມື້ຂາຍໃນແຕ່ລະມື້

1. ກວດໃຫ້ພະນັກງານສົ່ງອໍເດີຄົບທຸກເຄື່ອງ. ຈົບວຽກຄົວ ແລະ ປິດບິນທີ່ຮັບເງິນແລ້ວ.
2. Owner ເຂົ້າ **ເພີ່ມເຕີມ → ຍອດມື້ຂາຍ**. ທຽບເງິນສົດທີ່ນັບໄດ້ກັບຍອດຕາມລະບົບ. ຖ້າຍອດຕ່າງ ໃຫ້ບັນທຶກເຫດຜົນ. ກວດຈຳນວນບິນຫວ່າງກ່ອນຢືນຢັນປິດ.
3. ກວດຍອດມື້ນີ້ໃນປະຫວັດ **ຍອດມື້ຂາຍ**. ມື້ຖັດໄປເປີດມື້ຂາຍໃໝ່ ແລະ ໃສ່ຍອດເງິນທອນຈິງ.

ໃນ 7 ມື້ນີ້ ໃຫ້ບັນທຶກຍອດສົດ, ຍອດໂອນ, ຍອດຕ່າງ ແລະ ບັນຫາໃນແຕ່ລະມື້. ທຽບຍອດໂອນກັບແອັບທະນາຄານ. ກ່ອນໃຊ້ເຕັມຮູບແບບ ໃຫ້ກວດຍອດຄົບ 7 ມື້ ແລະ ຢືນຢັນການສຳຮອງກັບກູ້ຖານຂໍ້ມູນ.

ການຄືນເງິນໃນແອັບຮອງຮັບໃນມື້ຂາຍຂອງບິນທີ່ຍັງເປີດ. ການຄືນຂ້າມມື້, ການພິມບິນໃນ DPDA M804 ແລະ push ໃນເຄື່ອງຈິງ ຍັງຄ້າງ.
