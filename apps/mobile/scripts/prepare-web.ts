import assert from 'node:assert/strict';
import { join } from 'node:path';

const app = join(import.meta.dir, '..');
const output = join(app, 'dist-web');
const index = join(output, 'index.html');
const page = await Bun.file(index).text();
const bundle = /<script src="(\/_expo\/static\/js\/web\/[^"<>]+\.js)" defer><\/script>/.exec(page)?.[1];
assert(bundle && page.includes('</head>'), 'Missing Expo web entrypoint');
assert(await Bun.file(join(output, bundle)).exists(), 'Missing Expo web bundle');
const code = await Bun.file(join(output, bundle)).text();
for (const fixture of ['window.callApi', 'window.localSql', 'createDemo', 'demo-owner', 'Try offline'])
  assert(!code.includes(fixture), 'Test UI entered the production web export');

await Bun.write(join(output, 'kanghan-icon.png'), Bun.file(join(app, 'assets', 'icon.png')));
await Bun.write(
  join(output, 'manifest.webmanifest'),
  JSON.stringify({
    name: 'Kanghan POS',
    short_name: 'Kanghan POS',
    lang: 'lo',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#faf8f5',
    theme_color: '#faf8f5',
    icons: [{ src: '/kanghan-icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }],
  }),
);
await Bun.write(
  index,
  page
    .replace('<html lang="en">', '<html lang="lo">')
    .replace('shrink-to-fit=no', 'viewport-fit=cover')
    .replace('You need to enable JavaScript to run this app.', 'ເປີດ JavaScript ເພື່ອໃຊ້ Kanghan POS.')
    .replace(
      '</head>',
      `<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/kanghan-icon.png" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="Kanghan POS" />
<meta name="theme-color" content="#faf8f5" />
<meta name="robots" content="noindex, nofollow" />
</head>`,
    ),
);
await Bun.write(
  join(output, '_headers'),
  `/*
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' https: data: blob:; connect-src 'self' wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
/
  Cache-Control: no-store
`,
);
console.log('Verified same-origin shop web export and iPhone Home Screen metadata.');
