import { expect,test } from 'bun:test';
import { contrastRatio,livePalette } from './palette';

test('active label and placeholder palettes meet normal text contrast on both session backgrounds',()=>{
  expect(contrastRatio('#FFFFFF','#000000')).toBe(21);
  for(const theme of Object.values(livePalette)){
    for(const background of [theme.page,theme.panel]){
      expect(contrastRatio(theme.ink,background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.muted,background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(theme.selectedInk,theme.brand)).toBeGreaterThanOrEqual(4.5);
  }
});
