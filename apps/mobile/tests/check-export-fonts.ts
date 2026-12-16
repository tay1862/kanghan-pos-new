import { createHash } from 'node:crypto';
import { join } from 'node:path';

const output = join(import.meta.dir, '../dist');
const paths = ['lao', 'thai'].flatMap((script) =>
  ['400Regular', '700Bold'].map(
    (weight) =>
      `@expo-google-fonts/noto-sans-${script}/${weight}/NotoSans${script[0].toUpperCase() + script.slice(1)}_${weight}.ttf`,
  ),
);
const digest = async (file: string) =>
  createHash('sha256')
    .update(Buffer.from(await Bun.file(file).arrayBuffer()))
    .digest('hex');
const expected = await Promise.all(paths.map((path) => digest(Bun.resolveSync(path, import.meta.dir))));
const outputManifest = (await Bun.file(join(output, 'metadata.json')).json()) as {
  fileMetadata: Partial<Record<'android' | 'ios', { assets: { path: string; ext: string }[] }>>;
};
for (const platform of ['android', 'ios'] as const) {
  const assets = outputManifest.fileMetadata[platform]?.assets.filter((x) => x.ext === 'ttf') ?? [];
  const included = new Set(await Promise.all(assets.map((asset) => digest(join(output, asset.path)))));
  if (expected.some((hash) => !included.has(hash)))
    throw new Error(`${platform} export is missing at least one Noto font face.`);
  console.log(`${platform}: all four Noto Lao/Thai font assets match installed source.`);
}
