import { useFonts } from 'expo-font';
import type { PropsWithChildren } from 'react';
import { FontStatus } from './native-typography';
import { nativeFonts } from './typography';
const files = {
  [nativeFonts.lao.regular]: require('@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf'),
  [nativeFonts.lao.bold]: require('@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf'),
  [nativeFonts.thai
    .regular]: require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf'),
  [nativeFonts.thai.bold]: require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf'),
};
export function NativeTypography({ children }: PropsWithChildren) {
  const [loaded] = useFonts(files);
  // Rendering and sign-in never depend on the fonts loading successfully.
  return <FontStatus.Provider value={loaded}>{children}</FontStatus.Provider>;
}
