import { join } from 'node:path';

const root = import.meta.dir;
const output = process.argv[2];
if (!output) throw new Error('Supply the destination HTML path');
const built = await Bun.build({ entrypoints: [join(root, 'preview.ts')], target: 'browser', format: 'iife' });
if (!built.success) throw new AggregateError(built.logs);
const template = await Bun.file(join(root, 'payment.html')).text();
const styles = await Bun.file(join(root, 'payment.css')).text();
const styleSlot = '/* STYLES */';
if (template.split(styleSlot).length !== 2) throw new Error('Expected exactly one style slot');
const slot = '/* BUNDLE */';
if (template.split(slot).length !== 2) throw new Error('Expected exactly one bundle slot');
const script = await built.outputs[0].text();
if (/<\/script/i.test(script)) throw new Error('Unexpected script end tag in bundle');
await Bun.write(
  output,
  template.replace(styleSlot, () => styles).replace(slot, () => script),
);
