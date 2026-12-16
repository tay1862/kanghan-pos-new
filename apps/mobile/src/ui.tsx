import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Locale } from './copy';
import { Mark } from './art';
import { Text } from './native-typography';

export const green = '#093D36';
export const light = {
  canvas: '#F6F8F4',
  paper: '#FFFFFF',
  ink: '#122F2A',
  muted: '#506962',
  line: '#D7E3DC',
  accent: '#066151',
  tint: '#E2F3EA',
  onPrimary: '#ffffff',
  primary: '#075B4E',
  warning: '#924608',
  sand: '#FFECCA',
  alert: '#AC321C',
};
export const dark = {
  canvas: '#102520',
  paper: '#1C352F',
  ink: '#F3FAF6',
  muted: '#B4CEC5',
  line: '#3B5850',
  accent: '#95E3BB',
  tint: '#214C41',
  onPrimary: '#10372C',
  primary: '#98E9C1',
  warning: '#FFD287',
  sand: '#51381B',
  alert: '#FFB199',
};
export const Colors = createContext(light);
export const useColors = () => useContext(Colors);
const paths = {
  user: 'M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  lock: 'M6.5 10V7.5a5.5 5.5 0 0 1 11 0V10 M5 10h14q2 0 2 2v7q0 2-2 2H5q-2 0-2-2v-7q0-2 2-2 M12 14v3',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12 M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  hide: 'M3 3l18 18 M9 5Q16 3 22 12l-3 4 M5 7l-3 5Q9 22 16 18 M9 10a3 3 0 0 0 4 5',
  arrow: 'M4 12h16M13 5l7 7-7 7',
  check: 'M4 12l5 5L20 6',
  OWNER: 'M3 7l5 4 4-7 4 7 5-4-2 11H5L3 7ZM6 21h12',
  STAFF: 'M2 18h20 M4 15a8 8 0 0 1 16 0H4ZM12 7V4m-2 0h4',
  PRODUCTION: 'M6 14C-1 13 1 4 7 6Q12-2 17 6C23 4 25 13 18 14V21H6ZM6 17h12',
  shield: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5l8-3ZM8.5 12l2.5 2.5 5-5',
  logout: 'M10 4H5q-2 0-2 2v12q0 2 2 2h5M10 12h11M16 7l5 5-5 5',
  refresh: 'M20 10A8 8 0 0 0 6 6L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
  branch: 'M3 10l2-7h14l2 7q-2 4-6 1-3 3-6 0-4 3-6-1ZM5 13v8h14v-8M10 21v-6h4v6',
  bill: 'M5 22V2l3.5 2L12 2l3.5 2L19 2v20l-3.5-2L12 22l-3.5-2L5 22ZM9 9h6m-6 5h4',
  bell: 'M5 16h14l-1.5-3V9a5.5 5.5 0 0 0-11 0v4L5 16ZM10 20q2 2 4 0',
  down: 'M6 9l6 6 6-6',
};
export type IconName = keyof typeof paths;
export function Icon({ name, color, size = 21 }: { name: IconName; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={paths[name]}
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
export function Wordmark({ big = false }: { big?: boolean }) {
  const small = useWindowDimensions().width < 358;
  const style = {
    fontSize: big ? 29 : small ? 12 : 15,
    letterSpacing: big ? 2 : 1,
    color: 'white',
    fontWeight: '800',
  } as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 12 : 5 }}>
      <Mark size={big ? 52 : small ? 24 : 30} />
      <Text style={style} maxFontSizeMultiplier={1.2}>
        KANGHAN<Text style={{ color: '#ffc36a', fontWeight: '500' }}> POS</Text>
      </Text>
    </View>
  );
}
export function Language({
  locale,
  select,
  onGreen = true,
}: {
  locale: Locale;
  select: (v: Locale) => void;
  onGreen?: boolean;
}) {
  const p = useColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: onGreen ? '#21524A' : p.paper,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: onGreen ? '#407065' : p.line,
      }}
    >
      {(['lo', 'th', 'en'] as const).map((lang) => {
        const active = locale === lang;
        const label = { lo: 'ລາວ', th: 'ไทย', en: 'EN' }[lang];
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={lang === 'en' ? 'English' : label}
            key={lang}
            testID={`lang-${lang}`}
            onPress={() => select(lang)}
            style={({ pressed }) => ({ minWidth: 44, minHeight: 44, padding: 3, opacity: pressed ? 0.7 : 1 })}
          >
            <View
              style={{
                flex: 1,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 4,
                backgroundColor: active ? (onGreen ? '#ffdd98' : p.primary) : 'transparent',
              }}
            >
              <Text
                maxFontSizeMultiplier={1.3}
                style={{
                  lineHeight: 22,
                  fontWeight: '700',
                  fontSize: 14,
                  color: active ? (onGreen ? green : p.onPrimary) : onGreen ? '#fff' : p.muted,
                }}
              >
                {label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
export function Top({ children }: { children: ReactNode }) {
  const compact = useWindowDimensions().width < 358;
  return (
    <View
      style={{
        backgroundColor: green,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        paddingHorizontal: compact ? 10 : 15,
        gap: 5,
        paddingVertical: compact ? 6 : 10,
      }}
    >
      <Wordmark />
      {children}
    </View>
  );
}
export function Badge({ text, gold = false }: { text: string; gold?: boolean }) {
  const p = useColors(),
    ink = gold ? p.warning : p.accent;
  return (
    <View
      style={{
        alignItems: 'center',
        flexDirection: 'row',
        maxWidth: '100%',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
        backgroundColor: gold ? p.sand : p.tint,
        borderRadius: 10,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: ink }} />
      <Text style={{ fontWeight: '700', color: ink, fontSize: 13, lineHeight: 22, flexShrink: 1 }}>{text}</Text>
    </View>
  );
}
export function Action({
  testID,
  label,
  icon,
  secondary = false,
  onPress,
}: {
  testID: string;
  label: string;
  icon: IconName;
  secondary?: boolean;
  onPress: () => void;
}) {
  const p = useColors(),
    ink = secondary ? p.accent : p.onPrimary;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        paddingHorizontal: 17,
        paddingVertical: 11,
        minHeight: 54,
        justifyContent: 'center',
        alignItems: 'center',
        gap: 10,
        flexDirection: 'row',
        borderRadius: 15,
        backgroundColor: secondary ? p.paper : p.primary,
        borderColor: secondary ? p.line : p.primary,
        borderWidth: 1,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <Text style={{ fontWeight: '700', fontSize: 17, lineHeight: 28, color: ink, flexShrink: 1 }}>
        {label}
      </Text>
      <Icon name={icon} color={ink} />
    </Pressable>
  );
}
