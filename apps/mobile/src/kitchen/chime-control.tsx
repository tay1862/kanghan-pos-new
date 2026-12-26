import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Locale } from '../copy';
import type { Inbox } from '../inbox/inbox';
import { IconButton } from '../ui';
import { kitchenChime } from './chime';

const words = {
  lo: ['ເປີດສຽງອໍເດີໃໝ່', 'ປິດສຽງອໍເດີ', 'ເປີດສຽງບໍ່ໄດ້. ແຕະລອງອີກ.'],
  th: ['เปิดเสียงออเดอร์ใหม่', 'ปิดเสียงออเดอร์', 'เปิดเสียงไม่ได้ แตะเพื่อลองอีกครั้ง'],
  en: ['Turn on new-order sound', 'Mute order sound', 'Sound unavailable. Tap to try again.'],
};
const subscribeEmpty = () => () => {};
const unknown = () => undefined;

export function ChimeControl({ inbox, locale }: { inbox?: Inbox; locale: Locale }) {
  const [cue] = useState(kitchenChime);
  const sequence = useSyncExternalStore(inbox?.subscribe ?? subscribeEmpty, () => inbox?.snapshot().latestNewOrder, unknown);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const [starting, setStarting] = useState(false);
  const last = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cue?.close(); };
  }, [cue]);
  useEffect(() => {
    if (!enabled || sequence === undefined || sequence <= last.current) return;
    last.current = sequence;
    void cue?.play().catch(() => {
      if (!mounted.current) return;
      cue.close();
      setEnabled(false);
      setFailed(true);
    });
  }, [cue, enabled, sequence]);
  if (!cue || sequence === undefined) return null;
  const toggle = async () => {
    if (starting) return;
    if (enabled) {
      setEnabled(false);
      setFailed(false);
      cue.close();
      return;
    }
    last.current = sequence;
    setStarting(true);
    const active = await cue.start().catch(() => false);
    if (!mounted.current) return;
    setEnabled(active);
    setFailed(!active);
    setStarting(false);
  };
  return <IconButton id="kitchen-chime" name={enabled ? 'soundOn' : 'soundOff'}
    label={words[locale][failed ? 2 : enabled ? 1 : 0]} selected={enabled}
    press={() => void toggle()} />;
}
