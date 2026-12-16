export type Script = 'lao' | 'thai' | 'system';
export const nativeFonts = {
  lao: { regular: 'KanghanNotoLaoRegular', bold: 'KanghanNotoLaoBold' },
  thai: { regular: 'KanghanNotoThaiRegular', bold: 'KanghanNotoThaiBold' },
} as const;

export function localScript(value: string): Exclude<Script, 'system'> | undefined {
  const code = value.match(/[\u0E00-\u0EFF]/u)?.[0]?.charCodeAt(0);
  return code === undefined ? undefined : code >= 0x0e80 ? 'lao' : 'thai';
}

export function textScriptRuns(value: string): { script: Script; value: string; start: number }[] {
  const runs: { script: Script; value: string; start: number }[] = [];
  let start = 0;
  for (const char of value) {
    const last = runs.at(-1);
    // Keep joining controls next to their base rather than separating an input cluster.
    const script =
      localScript(char) ?? (char === '\u200c' || char === '\u200d' ? last?.script : undefined) ?? 'system';
    if (last?.script === script) last.value += char;
    else runs.push({ script, value: char, start });
    start += char.length;
  }
  return runs;
}

export function inputScript(value: string, placeholder: string, credential: boolean) {
  // A TextInput can only select one family; native fallback remains available for mixed input.
  return credential ? undefined : localScript(value || placeholder);
}
