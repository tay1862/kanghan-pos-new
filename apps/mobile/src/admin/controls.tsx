import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text, TextInput } from '../native-typography';
import { Icon, type IconName, useColors } from '../ui';
import type { AdminLabels } from './labels';

export const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 } as const;

export function Label({ children, tone = 'ink' }: { children: ReactNode; tone?: 'ink' | 'muted' | 'alert' }) {
  const p = useColors();
  return <Text style={{ color: p[tone], fontSize: 14, lineHeight: 23, flexShrink: 1 }}>{children}</Text>;
}

export function Title({ children, size = 18 }: { children: ReactNode; size?: number }) {
  const p = useColors();
  return (
    <Text
      accessibilityRole="header"
      style={{ color: p.ink, fontSize: size, lineHeight: size * 1.5, fontWeight: '700', flexShrink: 1 }}
    >
      {children}
    </Text>
  );
}

export function Button({
  id,
  label,
  press,
  icon,
  primary,
  selected,
  disabled,
  busy,
  small,
  tab,
  toggle,
}: {
  id: string;
  label: string;
  press: () => void;
  icon?: IconName;
  primary?: boolean;
  selected?: boolean;
  disabled?: boolean;
  busy?: boolean;
  small?: boolean;
  tab?: boolean;
  toggle?: boolean;
}) {
  const p = useColors();
  const foreground = primary ? p.onPrimary : selected ? p.accent : p.ink;
  return (
    <Pressable
      testID={id}
      // Role/station choices are stateful toggles; expose checked to VoiceOver/TalkBack/web AT.
      accessibilityRole={tab ? 'tab' : toggle ? 'checkbox' : 'button'}
      aria-checked={toggle ? !!selected : undefined}
      aria-selected={tab ? !!selected : undefined}
      accessibilityState={{
        ...(toggle ? { checked: !!selected } : { selected }),
        disabled: !!(disabled || busy),
        busy: !!busy,
      }}
      disabled={disabled || busy}
      onPress={press}
      style={({ pressed }) => ({
        minHeight: 48,
        maxWidth: '100%',
        paddingHorizontal: small ? 7 : 9,
        paddingVertical: 9,
        flexDirection: 'row',
        gap: 8,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 13,
        backgroundColor: primary ? p.primary : selected ? p.tint : p.paper,
        borderWidth: 1,
        borderColor: primary ? p.primary : selected ? p.accent : p.line,
        opacity: disabled || busy ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color={foreground} />
      ) : selected ? (
        <Icon name="check" color={foreground} size={16} />
      ) : icon ? (
        <Icon name={icon} color={foreground} size={17} />
      ) : null}
      <Text
        style={{
          color: foreground,
          fontSize: 14,
          lineHeight: 22,
          fontWeight: '700',
          flexShrink: 1,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({
  id,
  label,
  value,
  change,
  max,
  keyboard = 'default',
  editable = true,
  secure,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  change: (value: string) => void;
  max: number;
  keyboard?: 'default' | 'number-pad' | 'url';
  editable?: boolean;
  secure?: boolean;
  hint?: string;
}) {
  const p = useColors();
  return (
    <View style={{ gap: 5 }}>
      <Text style={{ color: p.ink, fontSize: 14, lineHeight: 23, fontWeight: '700' }}>{label}</Text>
      <TextInput
        testID={id}
        accessibilityLabel={label}
        accessibilityHint={hint}
        editable={editable}
        value={value}
        onChangeText={change}
        maxLength={max}
        keyboardType={keyboard}
        secureTextEntry={secure}
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        importantForAutofill="no"
        style={{
          minHeight: 48,
          paddingHorizontal: 13,
          paddingVertical: 10,
          color: p.ink,
          fontSize: 16,
          borderWidth: 1,
          borderColor: p.line,
          borderRadius: 13,
          backgroundColor: p.mutedSurface,
        }}
      />
    </View>
  );
}

export function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 7 }}>
      <Label>{label}</Label>
      <View style={row}>{children}</View>
    </View>
  );
}

export function Feedback({ children, tone }: { children: ReactNode; tone: 'warn' | 'good' | 'bad' }) {
  const p = useColors();
  return (
    <View
      style={{
        padding: 12,
        borderRadius: 13,
        gap: 8,
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: tone === 'warn' ? p.sand : tone === 'good' ? p.tint : p.paper,
        borderWidth: tone === 'bad' ? 1 : 0,
        borderColor: p.alert,
      }}
    >
      <Icon
        name={tone === 'good' ? 'check' : tone === 'warn' ? 'timer' : 'lock'}
        color={tone === 'bad' ? p.alert : tone === 'warn' ? p.warning : p.accent}
        size={19}
      />
      <Text
        accessibilityRole={tone === 'good' ? 'text' : 'alert'}
        style={{
          color: tone === 'bad' ? p.alert : tone === 'warn' ? p.warning : p.ink,
          fontSize: 14,
          lineHeight: 23,
          flex: 1,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

export function Review({
  t,
  heading,
  facts,
  warn,
  busy,
  cancel,
  confirm,
  archive,
}: {
  t: AdminLabels;
  heading: string;
  facts: [string, string][];
  warn?: string;
  busy: boolean;
  cancel: () => void;
  confirm: () => void;
  archive?: boolean;
}) {
  const p = useColors();
  return (
    <View testID="admin-review" style={{ gap: 12 }}>
      <Title>{t.operation}</Title>
      <View style={{ gap: 8, padding: 14, backgroundColor: p.tint, borderRadius: 14 }}>
        <Title size={18}>{heading}</Title>
        {facts.map(([label, value]) => (
          <View
            key={label}
            style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 12 }}
          >
            <Label tone="muted">{label}</Label>
            <Label>{value}</Label>
          </View>
        ))}
      </View>
      {warn ? <Feedback tone="warn">{warn}</Feedback> : null}
      <Button
        id="admin-confirm"
        label={archive ? t.archiveConfirm : t.confirm}
        icon="check"
        primary
        busy={busy}
        press={confirm}
      />
      <Button id="admin-review-cancel" label={t.cancel} disabled={busy} press={cancel} />
    </View>
  );
}
