import { Asset } from 'expo-asset';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Label } from '../orders/components';
import { Action, useColors } from '../ui';
import { useTill } from './controls';
import { type PrintReceiptProps, printLabels, receiptHtml, printDocument, printAction } from './receipt-html';

const fonts = [
  ['KanghanLao', 400, require('@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf')],
  ['KanghanLao', 700, require('@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf')],
  ['KanghanThai', 400, require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf')],
  ['KanghanThai', 700, require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf')],
] as const;
function fontStyles() {
  return fonts.map(([family, weight, source]) => {
    const uri = new URL(Asset.fromModule(source).uri, window.location.href);
    if (uri.origin !== window.location.origin) throw new Error('Unexpected receipt font location');
    return `@font-face{font-family:${family};font-weight:${weight};src:url(${JSON.stringify(uri.href)}) format('truetype');}`;
  }).join('');
}

export function ReceiptPrint(props: PrintReceiptProps) {
  const { cashier } = useTill();
  const p = useColors(), t = printLabels[props.locale];
  const receipt = printDocument(props)?.receipt;
  const action = printAction(props, true);
  const previewTab = useRef<Window | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => {
    // Leaving checkout/signing out releases the transient authorized preview.
    if (previewTab.current && !previewTab.current.closed) previewTab.current.close();
  }, []);
  const preview = () => {
    if (!receipt) return;
    setFailed(false);
    try {
      // Open synchronously within the owner's tap (iOS Safari otherwise blocks
      // async popups). This contains only escaped, already-authorized receipt data.
      if (previewTab.current && !previewTab.current.closed) {
        previewTab.current.focus();
        return;
      }
      const html = receiptHtml(props, fontStyles());
      const out = window.open('', '_blank');
      if (!out) throw new Error('Receipt preview blocked');
      previewTab.current = out;
      out.document.open();
      out.document.write(html);
      out.document.close();
      const toolbar = out.document.createElement('div');
      toolbar.className = 'receiptToolbar';
      const button = out.document.createElement('button');
      button.textContent = t.print;
      button.id = 'print-receipt-copy';
      const status = out.document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = t.unknown;
      toolbar.append(button, status);
      out.document.body.append(toolbar);
      button.addEventListener('click', async () => {
        if (button.disabled || out.closed) return;
        button.disabled = true;
        try {
          await out.document.fonts.ready;
          // Audit the copy request before invoking the supported browser/system
          // print facility. It never charges again, even on cancel or failure.
          await cashier.recordReceiptCopy(receipt.receiptId);
          status.textContent = t.unknown;
          if (!out.closed) out.print();
        } catch {
          status.textContent = t.retry;
        } finally {
          button.disabled = false;
        }
      });
      out.focus();
    } catch {
      setFailed(true);
    }
  };
  if (!receipt) return <Label tone={p.muted}>{t.missing}</Label>;
  return (
    <View style={{ gap: 5 }}>
      <Action testID={action.id} icon="bill" label={action.label} onPress={preview} />
      <Label tone={p.muted}>{t.unknown}</Label>
      {failed ? <Label tone={p.alert}>{t.error}</Label> : null}
    </View>
  );
}
