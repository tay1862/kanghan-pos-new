import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { printAsync } from 'expo-print';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Label } from '../orders/components';
import { Action, useColors } from '../ui';
import { type PrintReceiptProps, printLabels, receiptHtml } from './receipt-html';

const fonts = [
  {
    name: 'KanghanLao',
    weight: 400,
    asset: require('@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf'),
  },
  {
    name: 'KanghanLao',
    weight: 700,
    asset: require('@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf'),
  },
  {
    name: 'KanghanThai',
    weight: 400,
    asset: require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf'),
  },
  {
    name: 'KanghanThai',
    weight: 700,
    asset: require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf'),
  },
];
let cachedFonts: Promise<string> | undefined;
const printFonts = () => {
  cachedFonts ??= Promise.all(
    fonts.map(async ({ name, weight, asset }) => {
      const file = await Asset.fromModule(asset).downloadAsync();
      if (!file.localUri) throw new Error('Missing receipt font');
      const data = await new File(file.localUri).base64();
      return `@font-face{font-family:${name};font-weight:${weight};src:url(data:font/ttf;base64,${data}) format('truetype');}`;
    }),
  )
    .then((styles) => styles.join(''))
    .catch((error: unknown) => {
      cachedFonts = undefined;
      throw error;
    });
  return cachedFonts;
};

export function ReceiptPrint(props: PrintReceiptProps) {
  const t = printLabels[props.locale];
  const p = useColors();
  const busy = useRef(false);
  const [printing, setPrinting] = useState(false);
  const [failed, setFailed] = useState(false);
  const print = async () => {
    if (busy.current) return;
    busy.current = true;
    setPrinting(true);
    setFailed(false);
    try {
      await printAsync({ html: receiptHtml(props, await printFonts()) });
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setPrinting(false);
    }
  };
  return (
    <View style={{ gap: 5 }}>
      <Action
        testID="print-receipt"
        icon="bill"
        label={t.print}
        disabled={printing}
        onPress={() => void print()}
      />
      {failed ? <Label tone={p.alert}>{t.error}</Label> : null}
    </View>
  );
}
