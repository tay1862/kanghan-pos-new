import type { ReactNode } from 'react';
import { createContext, useContext, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { copy, type Locale } from './copy';
import { Mark, rotorColor } from './art';
import { Text } from './native-typography';

export const light = {
  canvas: '#FAF8F5',
  paper: '#FFFDFA',
  ink: '#1D1B19',
  muted: '#615D57',
  line: '#E3DED6',
  accent: '#923511',
  tint: '#FFEDE2',
  onPrimary: '#1D1B19',
  primary: rotorColor,
  warning: '#813619',
  sand: '#FBEBDD',
  alert: '#983524',
  mutedSurface: '#F4F1EC',
};
export const dark: typeof light = {
  canvas: '#191817',
  paper: '#23211F',
  ink: '#F9F4ED',
  muted: '#C9BFB3',
  line: '#453D36',
  accent: '#FFBA95',
  tint: '#362A23',
  onPrimary: '#1D1B19',
  primary: rotorColor,
  warning: '#FFD1AA',
  sand: '#3D2D23',
  alert: '#FFB8A8',
  mutedSurface: '#2C2723',
};
export const Colors = createContext(light);
export const useColors = () => useContext(Colors);
export const touch = 48;
export const radius = 14;
const paths = {
  bookmark: 'M5 4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v18l-7-5-7 5z',
  wifi: 'M2 8Q12-1 22 8M5 12Q12 5 19 12M8 16Q12 12 16 16M12 20h.01',
  offline: 'M2 2l20 20M2 8q1-1 3-2M9 4q7-2 13 4M5 12q2-2 4-2.6M14 9.3q3 .7 5 2.7M8 16q2-2 5-1.8M12 20h.01',
  wallet: 'M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7M21 12h-5a2 2 0 0 0 0 4h5M16 14h.1',
  cash: 'M2 5h20v14H2zM2 9q4 0 4-4M2 15q4 0 4 4M22 9q-4 0-4-4M22 15q-4 0-4 4M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  split: 'M12 21v-5L4 8V3m0 0v6M4 3h6M12 16l8-8V3m0 0h-6',
  bank: 'M2 8l10-6 10 6H2ZM3 21h18M4 18h16M6 11v5M12 11v5M18 11v5',
  refund: 'M9 5L3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
  timer: 'M12 7v5l3 2M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20',
  history: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2',
  play: 'M7 4l12 8-12 8Z',
  stock: 'M4 3h16v18H4zM8 8h8M8 12h8M8 16h4',
  select: 'M3 8h13v13H3zM8 5V3h13v13h-2M6 14l2 2 5-5',
  queue: 'M10 5h11M10 12h11M10 19h11M3 5h1M3 12h1M3 19h1',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  back: 'M20 12H4m7-7-7 7 7 7',
  close: 'M5 5l14 14M5 19L19 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
  basket: 'M2 9h20l-3 12H5L2 9ZM6 9l4-6M18 9l-4-6M9 13v4m6-4v4',
  home: 'M2 11L12 3l10 8M5 9v12h5v-7h4v7h5V9',
  send: 'M3 4l18 8-18 8 3-8-3-8ZM6 12h15',
  move: 'M3 7h17l-4-4m5 14H4l4 4',
  merge: 'M4 3v4l8 6v8M20 3v4l-8 6m-4 4 4 4 4-4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  note: 'M4 17l13-13q2-2 4 2L8 20l-5 1 1-4ZM15 6l4 4',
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
  menu: 'M5 6h14M5 12h14M5 18h14',
  bell: 'M5 16h14l-1.5-3V9a5.5 5.5 0 0 0-11 0v4L5 16ZM10 20q2 2 4 0',
  soundOn: 'M3 9h4l5-4v14l-5-4H3zM16 9q4 3 0 6M19 6q7 6 0 12',
  soundOff: 'M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5',
  down: 'M6 9l6 6 6-6',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c4 5 4 13 0 18-4-5-4-13 0-18Z',
  more: 'M5 12h.01m7 0h.01m7 0h.01',
  image: 'M3 4h18v16H3zM3 17l5-5 4 4 3-6 6 7M8 8h.01',
};
export type IconName = keyof typeof paths;
export function Icon({ name, color, size = 21 }: { name: IconName; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} aria-hidden={true}>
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
export function Wordmark() {
  const p = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }}>
      <Mark size={31} color={p.accent} />
      <Text style={{ fontSize: 16, letterSpacing: 0.3, color: p.ink, fontWeight: '800' }}>KANGHAN POS</Text>
    </View>
  );
}
export function IconButton({
  id,
  label,
  name,
  press,
  disabled,
  filled = false,
  framed = false,
  selected,
}: {
  id: string;
  label: string;
  name: IconName;
  press: () => void;
  disabled?: boolean;
  filled?: boolean;
  framed?: boolean;
  selected?: boolean;
}) {
  const p = useColors();
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      accessibilityState={{ disabled, selected }}
      onPress={press}
      style={({ pressed }) => ({
        width: touch,
        minHeight: touch,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 34,
          height: 34,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 11,
          borderWidth: framed ? 1 : 0,
          borderColor: p.line,
          backgroundColor: filled ? p.tint : 'transparent',
        }}
      >
        <Icon name={name} size={19} color={filled ? p.accent : p.ink} />
      </View>
    </Pressable>
  );
}
export function Language({
  locale,
  select,
  openByDefault = false,
}: {
  locale: Locale;
  select: (v: Locale) => void;
  openByDefault?: boolean;
}) {
  const p = useColors();
  const [open, expand] = useState(openByDefault);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
      {open
        ? (['lo', 'th', 'en'] as const).map((lang) => {
            const active = locale === lang;
            const label = { lo: 'ລາວ', th: 'ไทย', en: 'EN' }[lang];
            return (
              <Pressable
                key={lang}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={lang === 'en' ? 'English' : label}
                testID={`lang-${lang}`}
                onPress={() => {
                  select(lang);
                  if (!openByDefault) expand(false);
                }}
                style={{ minWidth: touch, minHeight: touch, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text
                  maxFontSizeMultiplier={1.4}
                  style={{
                    paddingHorizontal: 6,
                    borderRadius: 8,
                    fontSize: 13,
                    lineHeight: 24,
                    fontWeight: '700',
                    backgroundColor: active ? p.tint : 'transparent',
                    color: active ? p.accent : p.muted,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })
        : null}
      {openByDefault ? null : (
        <IconButton id="languages" label={copy[locale].language} name="globe" press={() => expand(!open)} />
      )}
    </View>
  );
}
export function Top({ children }: { children: ReactNode }) {
  const p = useColors();
  return (
    <View
      style={{
        backgroundColor: p.paper,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        minHeight: 56,
        paddingHorizontal: 13,
        borderBottomWidth: 1,
        borderColor: p.line,
      }}
    >
      <Wordmark />
      {children}
    </View>
  );
}
export function PageHeader({
  title,
  detail,
  titleId,
  start,
  end,
  language,
}: {
  title: ReactNode;
  detail?: string;
  titleId?: string;
  start?: ReactNode;
  end?: ReactNode;
  language?: { locale: Locale; select: (value: Locale) => void };
}) {
  const p = useColors();
  const [expanded, expand] = useState(false);
  return (
    <View
      testID="page-header"
      style={{ backgroundColor: p.paper, borderBottomWidth: 1, borderColor: p.line }}
    >
      <View style={{ width: '100%', maxWidth: 1160, alignSelf: 'center', paddingHorizontal: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 61, gap: 1 }}>
          {start}
          <View style={{ minWidth: 0, flex: 1, paddingLeft: start ? 3 : 7, paddingVertical: 6 }}>
            {typeof title === 'string' ? (
              <Text
                accessibilityRole="header"
                testID={titleId}
                style={{ color: p.ink, fontSize: 19, lineHeight: 29, fontWeight: '700' }}
              >
                {title}
              </Text>
            ) : (
              title
            )}
            {detail ? (
              <Text numberOfLines={2} style={{ color: p.muted, fontSize: 12, lineHeight: 19 }}>
                {detail}
              </Text>
            ) : null}
          </View>
          {end}
          {language ? (
            <IconButton
              id="languages"
              label={copy[language.locale].language}
              name="globe"
              selected={expanded}
              filled={expanded}
              press={() => expand(!expanded)}
            />
          ) : null}
        </View>
        {expanded && language ? (
          <View style={{ alignItems: 'flex-end', borderTopColor: p.line, borderTopWidth: 1 }}>
            <Language
              locale={language.locale}
              openByDefault
              select={(value) => {
                language.select(value);
                expand(false);
              }}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function BottomBar({ children }: { children: ReactNode }) {
  const p = useColors();
  return (
    <View
      style={{
        backgroundColor: p.paper,
        borderTopWidth: 1,
        borderColor: p.line,
        boxShadow: '0px -4px 14px rgba(28, 20, 12, 0.07)',
      }}
    >
      <View style={{ width: '100%', maxWidth: 680, alignSelf: 'center', padding: 8, gap: 5 }}>
        {children}
      </View>
    </View>
  );
}

export function Tab({
  id,
  label,
  selected,
  press,
  icon,
  grow = false,
  disabled = false,
}: {
  id: string;
  label: string;
  selected: boolean;
  press: () => void;
  icon?: IconName;
  grow?: boolean;
  disabled?: boolean;
}) {
  const p = useColors();
  const tone = selected ? p.accent : p.muted;
  return (
    <Pressable
      testID={id}
      accessibilityRole="tab"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => ({
        flex: grow ? 1 : undefined,
        minWidth: 48,
        minHeight: touch,
        paddingHorizontal: 9,
        paddingVertical: 6,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 5,
        borderBottomWidth: 2,
        borderBottomColor: selected ? p.primary : 'transparent',
        backgroundColor: pressed ? p.mutedSurface : 'transparent',
        opacity: disabled ? 0.55 : 1,
      })}
    >
      {icon ? <Icon name={icon} color={tone} size={16} /> : null}
      <Text
        style={{
          color: tone,
          fontSize: 13,
          lineHeight: 20,
          fontWeight: selected ? '700' : '400',
          flexShrink: 1,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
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
        gap: 4,
        paddingHorizontal: 7,
        paddingVertical: 2,
        backgroundColor: gold ? p.sand : p.mutedSurface,
        borderRadius: 7,
      }}
    >
      <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: ink }} />
      <Text style={{ fontWeight: '700', color: ink, fontSize: 12, lineHeight: 19, flexShrink: 1 }}>
        {text}
      </Text>
    </View>
  );
}
export function Action({
  testID,
  label,
  icon,
  secondary = false,
  disabled = false,
  onPress,
}: {
  testID: string;
  label: string;
  icon: IconName;
  secondary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const p = useColors(),
    ink = secondary ? p.ink : p.onPrimary;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => ({
        minHeight: touch,
        paddingHorizontal: 11,
        paddingVertical: 7,
        justifyContent: 'center',
        alignItems: 'center',
        gap: 7,
        flexDirection: 'row',
        borderRadius: radius,
        backgroundColor: secondary ? p.paper : p.primary,
        borderColor: secondary ? p.line : p.primary,
        borderWidth: 1,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} color={ink} size={18} />
      <Text style={{ fontWeight: '700', fontSize: 15, lineHeight: 23, color: ink, flexShrink: 1 }}>
        {label}
      </Text>
    </Pressable>
  );
}
