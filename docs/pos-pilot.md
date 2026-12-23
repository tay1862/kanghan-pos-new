# Kanghan POS 0.2.1 · ຄູ່ມືລົງລະບົບໃນຮ້ານ

ຖ້າຮ້ານໃຊ້ Pilot ທີ່ລົງ migration `0018_product_images.sql` ແລ້ວ ໃຫ້ deploy Worker ຮຸ່ນນີ້ດ້ວຍ D1 ເດີມ ແລະ build ແອັບ 0.2.1 ດ້ວຍ HTTPS origin ແລະ ໃບເຊັນເດີມ. ກ່ອນອັບເດດໃຫ້ກວດຮ່າງອໍເດີ ແລະ ລາຍການທີ່ກຳລັງລໍສົ່ງໃນແຕ່ລະເຄື່ອງ. ແອັບລ້າງສຳເນົາໜ້າທີ່ເກົ່າຄົບ 24 ຊົ່ວໂມງເມື່ອເປີດ ຫຼື ໃຊ້ສຳເນົາ. ຮ່າງ ແລະ ຄິວສົ່ງຈະຍັງກູ້ຄືນໄດ້ຕາມສິດເດີມ.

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
```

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

ເມື່ອອັບເດດ Worker ໃຫ້ໃຊ້ `wrangler deploy --config wrangler.pilot.local.jsonc` ເພື່ອໃຊ້ secret ເດີມ. ກ່ອນອັບເດດ D1 ທີ່ມີຂໍ້ມູນ ໃຫ້ກວດຄິວອໍເດີຄ້າງ, ສຳຮອງຖານ ແລະ ລົງ migrations ຕາມລຳດັບ. ຂ້າມການສ້າງ Owner ຖ້າຮ້ານມີບັນຊີແລ້ວ. `0018_product_images.sql` ເພີ່ມຊ່ອງຮູບໃຫ້ເມນູເດີມ. ກວດການເຂົ້າລະບົບຈາກແອັບຫຼັງ deploy.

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

Android ໃຊ້ APK ສຳລັບຕິດຕັ້ງພາຍໃນຮ້ານ. iPhone ແລະ iPad ໃຊ້ບັນຊີ Apple Developer ກັບ iOS Ad Hoc ແລະ ລົງທະບຽນເຄື່ອງກ່ອນ build. ທັງສອງແພລດຟອມໃຊ້ ID `org.kanghan.pos`. ຖ້າມີ Preview ຕິດຕັ້ງຢູ່ ແອັບນີ້ຈະຕິດຕັ້ງແຍກ. ກວດຮ່າງ ແລະ ຄິວທີ່ຍັງຄ້າງໃນເຄື່ອງ Preview ກ່ອນຍ້າຍ. ຂໍ້ມູນສ່ວນກາງຢູ່ຖານເດີມເມື່ອໃຊ້ Worker ແລະ D1 ຄູ່ເດີມ.

## ລອງ workflow ໃນຮ້ານ

1. ເຂົ້າເປັນ **Owner**. ໃນ **ຈັດການຮ້ານ** ສ້າງຈຸດຄົວຫຼືບາ, ໝວດເມນູ, ອາຫານ ແລະ ລາຄາເປັນກີບ. ຖ້າມີຮູບ ໃຫ້ໃສ່ HTTPS URL ສາທາລະນະຂອງໄຟລ໌ຮູບ. ແຖວເມນູຈະສະແດງຊື່ ແລະ ລາຄາເມື່ອບໍ່ມີຮູບ ຫຼື ຮູບໂຫຼດບໍ່ຂຶ້ນ.
2. ສ້າງບັນຊີ **Staff** ແລະ **Production**. ກຳນົດສະຖານີໃຫ້ຝັ່ງຄົວຫຼືບາ. Owner ເລືອກ **ບິນ → ເປີດມື້ຂາຍ** ແລະ ໃສ່ເງິນທອນເບື້ອງຕົ້ນ. ໜ້າຫຼັກໃຊ້ຄົ້ນຫາຊື່ໂຕະ ຫຼື ເລກບິນໄດ້. ເຂົ້າ **ເພີ່ມເຕີມ** ເພື່ອປ່ຽນພາສາ ຫຼື ເລືອກສາຂາຕາມສິດ.
3. ໃຫ້ Staff ເປີດໂຕະທົດລອງ. ກົດອາຫານດຽວກັນສອງຄັ້ງ ແລ້ວກົດ **ກະຕ່າ → ແຍກ 1 ຈານ**. ໃສ່ **ບໍ່ເຜັດ** ໃຫ້ຈານ 01. ກວດຍອດ ແລະ ສົ່ງ. ຄົວກວດໂຕະ, ເລກຈານ ແລະ ໝາຍເຫດ ກ່ອນກົດ **ເລີ່ມ → ພ້ອມ**.
4. ລອງຕັດເນັດຫຼັງເປີດບິນທີ່ມີຢູ່. ກວດອໍເດີ ແລະ ຢືນຢັນເຂົ້າຄິວ. ເປີດເນັດຄືນ, ເປີດແອັບຄ້າງໄວ້ ແລະ ກວດສະຖານະສົ່ງສຳເລັດ. ຄົວຄວນໄດ້ຮັບຄັ້ງດຽວ. ການເຂົ້າລະບົບ, ເປີດບິນໃໝ່, ອັບເດດຄົວ ແລະ ຮັບເງິນຕ້ອງໃຊ້ເນັດ.
5. ໃຫ້ Owner ແຍກບິນຕາມຈານ, ບັນທຶກເງິນສົດ, ກວດເງິນທອນ, ແລະ ກວດຍອດໃນປະຫວັດບິນຫຼັງປິດບິນ. ຖ້າທົດລອງເງິນໂອນ ໃຫ້ກວດຍອດໃນແອັບທະນາຄານກ່ອນບັນທຶກ. ຖ້າແອັບປິດກ່ອນເຫັນຜົນການບັນທຶກ ໃຫ້ເປີດປະຫວັດການຮັບເງິນ ແລະ ທຽບກັບຍອດຈິງກ່ອນເກັບເງິນອີກຄັ້ງ.
6. ລອງໂໝດສະຫວ່າງ ແລະ ມືດ, ກວດປຸ່ມໃກ້ຂອບຈໍ, ຄີບອດລາວ, ແລະ ກວດລາຄາກັບເມນູຮ້ານ. ບັນທຶກຮຸ່ນເຄື່ອງ, OS, ສາຂາ, ເລກບິນ ແລະ ເວລາເມື່ອພົບບັນຫາ.

## ຂອບເຂດເວີຊັນນີ້

ໃຊ້ຮອບທົດລອງສັ້ນກັບພະນັກງານໃນຮ້ານ ແລະ ກວດຍອດຄຽງຄູ່ລະບົບຂາຍເດີມ. ການຮັບເງິນໂອນເປັນການບັນທຶກຫຼັງກວດຍອດດ້ວຍມື. ການພິມບິນໃນ DPDA M804, ສະຫຼຸບແລະປິດຍອດປະຈຳວັນ, push ໃນເຄື່ອງຈິງ ແລະ ການທົດສອບຮັບຮອງໃນຮ້ານຍັງຄ້າງ.
