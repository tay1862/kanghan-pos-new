import { join } from 'node:path';
import { nativeFonts } from '../src/typography';

const build = await Bun.build({
  entrypoints: [join(import.meta.dir, 'signed-web.tsx')],
  minify: true,
  format: 'iife',
  target: 'browser',
  define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
  plugins: [
    {
      name: 'web',
      setup(builder) {
        builder.onResolve({ filter: /^react-native$/ }, () => ({
          path: Bun.resolveSync('react-native-web/dist/index.js', import.meta.dir),
        }));
        builder.onResolve({ filter: /^react-native-svg$/ }, () => ({
          path: join(import.meta.dir, 'svg-web.ts'),
        }));
      },
    },
  ],
});
if (!build.success || build.outputs.length !== 1)
  throw new AggregateError(build.logs, 'Signed UI test build failed');
const source = await build.outputs[0].text();
const fonts: string[] = [];
for (const lang of ['lao', 'thai'] as const) {
  for (const weight of ['400Regular', '700Bold'] as const) {
    const name = lang[0].toUpperCase() + lang.slice(1);
    const file = `@expo-google-fonts/noto-sans-${lang}/${weight}/NotoSans${name}_${weight}.ttf`;
    const data = Buffer.from(await Bun.file(Bun.resolveSync(file, import.meta.dir)).arrayBuffer()).toString(
      'base64',
    );
    const face = nativeFonts[lang][weight === '700Bold' ? 'bold' : 'regular'];
    fonts.push(
      `@font-face{font-family:${face};src:url(data:font/ttf;base64,${data}) format('truetype');font-display:swap}`,
    );
  }
}
const html = `<!doctype html>
<html lang="lo"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https://media.example.test; font-src data:; base-uri 'none'; form-action 'none'">
<title>Kanghan POS</title>
<style>${fonts.join('\n')}
html,body,#root{margin:0;height:100%;background:#ffffff}#root{display:flex;flex-direction:column}
[role=button]:focus-visible{outline:3px solid #e78a26;outline-offset:2px}
</style></head><body><div id="root"></div><script>${source.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
const target = process.argv[2];
if (!target) throw new Error('Provide an output path in the temporary test directory.');
await Bun.write(target, html);
