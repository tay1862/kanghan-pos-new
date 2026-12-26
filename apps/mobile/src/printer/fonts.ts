import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

const fonts = [
  ['KanghanLao', 400, require('@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf')],
  ['KanghanLao', 700, require('@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf')],
  ['KanghanThai', 400, require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf')],
  ['KanghanThai', 700, require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf')],
] as const;

let cached: Promise<string> | undefined;
export function printFonts() {
  cached ??= Promise.all(fonts.map(async ([name, weight, source]) => {
    const file = await Asset.fromModule(source).downloadAsync();
    if (!file.localUri) throw new Error('Missing receipt font');
    const data = await new File(file.localUri).base64();
    return `@font-face{font-family:${name};font-weight:${weight};src:url(data:font/ttf;base64,${data}) format('truetype');}`;
  })).then(styles => styles.join('')).catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
  return cached;
}
