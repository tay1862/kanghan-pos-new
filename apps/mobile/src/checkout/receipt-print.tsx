import { printAsync } from 'expo-print';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Label } from '../orders/components';
import { bluetoothPrint, confirmedPrinter, type PrintResult } from '../printer/bluetooth';
import { printFonts } from '../printer/fonts';
import { printerLabels } from '../printer/labels';
import { Action, useColors } from '../ui';
import { useTill } from './controls';
import { type PrintReceiptProps, printLabels, receiptHtml, printDocument, printAction } from './receipt-html';

const mayHavePrinted = new Set<string>();
let printInProgress = false;

export function ReceiptPrint(props: PrintReceiptProps) {
  const t = printLabels[props.locale];
  const printerText = printerLabels[props.locale];
  const { cashier, c, printerScope } = useTill();
  const printer = confirmedPrinter(printerScope);
  const receipt = printDocument(props)?.receipt;
  const action = printAction(props, false);
  const p = useColors();
  const [printing, setPrinting] = useState(false);
  const [failure, setFailure] = useState<'prepare' | 'audit'>();
  const [status, setStatus] = useState<PrintResult | 'dialog'>();
  const print = async (direct: boolean) => {
    if (printInProgress || !receipt) return;
    printInProgress = true;
    setPrinting(true);
    setFailure(undefined);
    setStatus(undefined);
    const auditState: { value: 'pending' | 'failed' | 'done' } = { value: 'pending' };
    const audit = async () => {
      auditState.value = 'failed';
      await cashier.recordReceiptCopy(receipt.receiptId);
      auditState.value = 'done';
    };
    try {
      const html = receiptHtml(props, await printFonts(), direct);
      if (direct && printer) {
        const result = await bluetoothPrint(printer, html, audit);
        setStatus(result);
        if (result === 'sent' || result === 'unknown') mayHavePrinted.add(receipt.receiptId);
      } else {
        await audit();
        mayHavePrinted.add(receipt.receiptId);
        setStatus('dialog');
        await printAsync({ html });
      }
    } catch {
      if (auditState.value === 'done') {
        mayHavePrinted.add(receipt.receiptId);
        setStatus(direct ? 'unknown' : 'dialog');
      } else setFailure(auditState.value === 'failed' ? 'audit' : 'prepare');
    } finally {
      printInProgress = false;
      setPrinting(false);
    }
  };
  if (!receipt) return <Label tone={p.muted}>{t.missing}</Label>;
  const requestPrint = (direct: boolean) => {
    if (printInProgress) {
      setStatus('busy');
      return;
    }
    if (!mayHavePrinted.has(receipt.receiptId)) void print(direct);
    else Alert.alert(printerText.another, printerText.unknown, [
      { text: c.back, style: 'cancel' },
      { text: printerText.another, onPress: () => void print(direct) },
    ]);
  };
  return (
    <View style={{ gap: 5 }}>
      <Action
        testID={action.id}
        icon="bill"
        label={printer ? `${action.label} · Bluetooth` : action.label}
        disabled={printing}
        onPress={() => requestPrint(!!printer)}
      />
      {printer ? <Action testID={`${action.id}-system`} icon="bill" label={printerText.system}
        secondary disabled={printing} onPress={() => requestPrint(false)} /> : null}
      {failure ? <Label tone={p.alert}>{failure === 'audit' ? t.retry : printerText.prepareError}</Label> : null}
      {status ? <Label tone={status === 'sent' || status === 'dialog' ? p.muted : p.warning}>
        {status === 'dialog' ? t.unknown : printerText[status]}
      </Label> : null}
    </View>
  );
}
