import { createContext, useContext } from 'react';
import { copy, type Locale } from '../copy';
import { translator } from '../orders/labels';
import { useColors } from '../ui';
import type { Board, BoardState } from './board';
import { kitchenText } from './labels';
export const StationContext = createContext<{
  board: Board;
  s: BoardState;
  locale: Locale;
  demo: boolean;
  wide: boolean;
} | null>(null);
export function useStation() {
  const self = useContext(StationContext);
  const p = useColors();
  if (!self) throw new Error('No station selected');
  const { locale } = self;
  return { ...self, p, c: copy[locale], t: kitchenText(locale), order: translator(locale) };
}
