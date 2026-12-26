import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { copy, type Locale } from '../copy';
import { Label, Panel } from '../orders/components';
import { Action, Tab, useColors } from '../ui';
import {
  type Device, type Printer, type PrinterSettingsProps, type PrintResult, bluetoothAvailable, bluetoothPrint,
  configurePrinter, confirmedPrinter, pairedPrinters,
} from './bluetooth';
import { printFonts } from './fonts';
import { printerLabels } from './labels';

async function testSlip(locale: Locale, reference: string, width: Printer['width']) {
  const fonts = await printFonts();
  return `<!doctype html><html lang="${locale}"><meta charset="utf-8"><style>${fonts}
  @page{margin:2mm} body{font:13px KanghanLao,KanghanThai,sans-serif;margin:0;color:#000}
  section{border:1px solid;padding:3mm} p{margin:0 0 2mm;overflow-wrap:anywhere}
  </style><section><p><b>Kanghan POS</b></p><p>${printerLabels[locale].testTitle}</p>
  <p>${reference} · ${width} dots · 80 mm</p>
  <p>ກັງຫັນ · ເຄື່ອງດື່ມ · ບໍ່ເຜັດ · ນ້ຳກ້ອນ</p>
  <p>กังหัน · เครื่องดื่ม · ไม่เผ็ด · น้ำแข็ง</p>
  <p><b>0123456789 · 50,000 LAK</b></p></section></html>`;
}

export function PrinterSettings({ locale, scope }: PrinterSettingsProps) {
  const t = printerLabels[locale], p = useColors();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [verified, setVerified] = useState(() => confirmedPrinter(scope));
  const [devices, setDevices] = useState<Device[]>([]);
  const [device, selectDevice] = useState<Device>();
  const [width, setWidth] = useState<Printer['width']>(576);
  const [cut, setCut] = useState(false);
  const [sample, setSample] = useState<{ printer: Printer; reference: string }>();
  const [feedback, setFeedback] = useState<PrintResult | 'empty' | 'disabled'>();
  if (!bluetoothAvailable) return null;
  const deviceLabel = ({ name, address }: Device) => name ? `${name} · ${address.slice(-5)}` : address.slice(-5);
  const verifiedLabel = verified && `${t.verified} · ${deviceLabel(verified)} · ${verified.width}`;
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await fn();
    } catch {
      setFeedback('unsent');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const refresh = () => void run(async () => {
    setSample(undefined);
    setDevices([]);
    selectDevice(undefined);
    const results = await pairedPrinters();
    if (results === 'permission') setFeedback('permission');
    else if (!results) setFeedback('disabled');
    else if (!results.length) setFeedback('empty');
    else setDevices(results);
  });
  const runSample = () => {
    if (!device) return;
    const printer = { ...device, width, cut };
    const send = () => void run(async () => {
      setSample(undefined);
      const reference = randomUUID().slice(0, 8).toUpperCase();
      const result = await bluetoothPrint(printer, await testSlip(locale, reference, width));
      setFeedback(result);
      if (result === 'sent' || result === 'unknown') setSample({ printer, reference });
    });
    if (!sample) send();
    else Alert.alert(t.test, t.unknown, [
      { text: copy[locale].back, style: 'cancel' }, { text: t.test, onPress: send },
    ]);
  };

  return (
    <View style={{ gap: 8 }}>
      <Action testID="printer-settings" secondary icon="bill" label={t.title}
        disabled={busy} onPress={() => setOpen(!open)} />
      {open ? <Panel>
        {verified ? <>
          <Label>{verifiedLabel}</Label>
          <Action testID="printer-forget" secondary icon="close" label={t.forget}
            disabled={busy} onPress={() => {
              configurePrinter(scope);
              setVerified(undefined);
              setSample(undefined);
            }} />
        </> : <Label tone={p.muted}>{t.pairFirst}</Label>}
        <Action testID="printer-paired" secondary icon="refresh" label={t.paired} disabled={busy} onPress={refresh} />
        {devices.map((item, index) => (
          <Tab key={item.address} id={`printer-device-${index}`} label={deviceLabel(item)}
            selected={item.address === device?.address} disabled={busy} press={() => {
              selectDevice(item);
              setSample(undefined);
            }} />
        ))}
        {device ? <>
          <Label bold>{t.width}</Label>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([512, 576] as const).map(dots => (
              <Tab key={dots} id={`printer-width-${dots}`} label={`${dots} dots`} selected={width === dots}
                disabled={busy} press={() => { setWidth(dots); setSample(undefined); }} />
            ))}
          </View>
          <Label bold>{t.cutter}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Tab id="printer-feed" label={t.feed} selected={!cut} disabled={busy}
              press={() => { setCut(false); setSample(undefined); }} />
            <Tab id="printer-cut" label={t.cut} selected={cut} disabled={busy}
              press={() => { setCut(true); setSample(undefined); }} />
          </View>
          <Action testID="printer-test" icon="bill" label={t.test} disabled={busy} onPress={runSample} />
        </> : null}
        {feedback ? <Label testID="printer-feedback" tone={feedback === 'sent' ? p.accent : p.warning}>{t[feedback]}</Label> : null}
        {sample ? <>
          <Label bold>{sample.reference}</Label>
          <Label>{t.check}</Label>
          <Action testID="printer-confirm" icon="check" label={t.confirm} disabled={busy} onPress={() => {
            configurePrinter(scope, sample.printer);
            setVerified(sample.printer);
            setSample(undefined);
          }} />
        </> : null}
      </Panel> : null}
    </View>
  );
}
