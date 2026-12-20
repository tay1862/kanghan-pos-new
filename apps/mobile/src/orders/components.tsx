import { createContext, type ReactNode, useContext, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { type Locale, copy } from '../copy';
import { Text, TextInput } from '../native-typography';
import { Icon, type IconName, useColors } from '../ui';
import type { Desk, DeskState } from './desk';
import { translator } from './labels';

export const Context = createContext<{
  desk: Desk;
  s: DeskState;
  locale: Locale;
  demo: boolean;
  checkout?: () => void;
} | null>(null);
export function useDesk() {
  const context = useContext(Context);
  const p = useColors();
  if (!context) throw new Error('Missing desk');
  return { ...context, p, t: translator(context.locale), c: copy[context.locale] };
}
export function Label({
  children,
  bold = false,
  size = 15,
  tone,
  testID,
}: {
  children: ReactNode;
  bold?: boolean;
  size?: number;
  tone?: string;
  testID?: string;
}) {
  const p = useColors();
  return (
    <Text
      testID={testID}
      style={{
        fontSize: size,
        lineHeight: Math.ceil(size * 1.55),
        flexShrink: 1,
        fontWeight: bold ? '700' : '400',
        color: tone ?? p.ink,
      }}
    >
      {children}
    </Text>
  );
}
export function Panel({ children }: { children: ReactNode }) {
  const p = useColors();
  return (
    <View
      style={{
        gap: 12,
        padding: 15,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: p.line,
        backgroundColor: p.paper,
      }}
    >
      {children}
    </View>
  );
}
export function Tap({
  id,
  icon,
  label,
  press,
  solid = false,
  warn = false,
  iconOnly = false,
}: {
  id: string;
  icon: IconName;
  label: string;
  press: () => void;
  solid?: boolean;
  warn?: boolean;
  iconOnly?: boolean;
}) {
  const p = useColors(),
    ink = solid ? p.onPrimary : warn ? p.alert : p.accent;
  return (
    <Pressable
      accessibilityRole="button"
      testID={id}
      accessibilityLabel={label}
      onPress={press}
      style={({ pressed }) => ({
        minWidth: 44,
        maxWidth: '100%',
        minHeight: 44,
        paddingHorizontal: iconOnly ? 0 : 9,
        paddingVertical: 6,
        justifyContent: 'center',
        alignItems: 'center',
        flexDirection: 'row',
        gap: 6,
        borderRadius: 12,
        opacity: pressed ? 0.62 : 1,
        backgroundColor: solid ? p.primary : iconOnly || warn ? 'transparent' : p.tint,
      })}
    >
      <Icon name={icon} color={ink} size={19} />
      {iconOnly ? null : (
        <Label bold size={14} tone={ink}>
          {label}
        </Label>
      )}
    </Pressable>
  );
}
export function Field({
  id,
  title,
  value,
  set,
  placeholder,
  numeric = false,
  max = 80,
}: {
  id: string;
  title: string;
  value: string;
  set: (s: string) => void;
  placeholder?: string;
  numeric?: boolean;
  max?: number;
}) {
  const { p, t } = useDesk();
  return (
    <View style={{ gap: 5 }}>
      <Label bold>{title}</Label>
      <TextInput
        value={value}
        testID={id}
        accessibilityLabel={title}
        placeholder={placeholder ?? t('optional')}
        maxLength={max}
        keyboardType={numeric ? 'number-pad' : 'default'}
        autoCorrect={false}
        placeholderTextColor={p.muted}
        onChangeText={set}
        style={{
          fontSize: 16,
          color: p.ink,
          paddingHorizontal: 13,
          paddingVertical: 10,
          minHeight: 50,
          borderWidth: 1,
          borderColor: p.line,
          backgroundColor: p.paper,
          borderRadius: 12,
        }}
      />
    </View>
  );
}
export function Search({ label, value, go }: { label: string; value?: string; go: (q: string) => void }) {
  const [text, set] = useState(value ?? '');
  const p = useColors();
  return (
    <View
      style={{
        paddingHorizontal: 5,
        minHeight: 50,
        alignItems: 'center',
        flexDirection: 'row',
        backgroundColor: p.paper,
        borderColor: p.line,
        borderRadius: 14,
        borderWidth: 1,
      }}
    >
      <Tap id="search-go" icon="search" label={label} iconOnly press={() => go(text.trim())} />
      <TextInput
        testID="search"
        accessibilityLabel={label}
        autoCorrect={false}
        placeholderTextColor={p.muted}
        style={{ color: p.ink, fontSize: 16, paddingVertical: 10, flex: 1 }}
        placeholder={label}
        maxLength={80}
        returnKeyType="search"
        value={text}
        onChangeText={set}
        onSubmitEditing={() => go(text.trim())}
      />
      {text ? (
        <Tap
          id="search-clear"
          icon="close"
          label={label}
          iconOnly
          press={() => {
            set('');
            go('');
          }}
        />
      ) : null}
    </View>
  );
}
export function Filters({
  options,
  active,
  choose,
}: {
  options: { id: string; name: string }[];
  active?: string;
  choose: (id?: string) => void;
}) {
  const { p, t } = useDesk();
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 7 }}
    >
      {[{ id: '', name: t('all') }, ...options].map((o) => {
        const current = (active ?? '') === o.id;
        return (
          <Pressable
            key={o.id}
            testID={`filter-${o.id || 'all'}`}
            accessibilityState={{ selected: current }}
            accessibilityRole="button"
            onPress={() => choose(o.id || undefined)}
            style={{
              justifyContent: 'center',
              borderRadius: 22,
              minHeight: 44,
              paddingHorizontal: 15,
              borderWidth: 1,
              borderColor: current ? p.primary : p.line,
              backgroundColor: current ? p.primary : p.paper,
            }}
          >
            <Label size={14} bold tone={current ? p.onPrimary : p.muted}>
              {o.name}
            </Label>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
