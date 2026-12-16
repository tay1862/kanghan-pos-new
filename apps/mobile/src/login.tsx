import type { VenueRole } from '@kanghan/contracts';
import { useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Riverside } from './art';
import type { Problem } from './api';
import { copy, type Locale } from './copy';
import { sampleName } from './demo';
import { Text, TextInput } from './native-typography';
import type { Session } from './session';
import { Action, Badge, Icon, Language, Top, Wordmark, green, useColors } from './ui';

type Props = {
  session: Session;
  problem?: Problem;
  locale: Locale;
  select: (v: Locale) => void;
  notices: () => void;
};
export function Login({ session, problem, locale, select, notices }: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  const wide = width >= 840 && width / fontScale >= 735;
  const compact = !wide && height < 765;
  const side = Math.round(width * 0.5);
  const p = useColors(),
    t = copy[locale],
    demo = session.demo;
  const [role, pick] = useState<VenueRole>('STAFF');
  const [user, setUser] = useState('');
  const [secret, setSecret] = useState('');
  const [reveal, setReveal] = useState(false);
  const [focused, focus] = useState<string>();
  const submit = () => {
    setSecret('');
    setReveal(false);
    void session.login(demo ? sampleName(role) : user, demo ? '' : secret);
  };
  const field = (name: 'username' | 'password') => {
    const password = name === 'password';
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 15, fontWeight: '700', color: p.ink, lineHeight: 24 }}>{t[name]}</Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            minHeight: compact ? 48 : 54,
            paddingLeft: 16,
            paddingRight: 6,
            backgroundColor: p.paper,
            borderRadius: 14,
            borderWidth: 1.3,
            borderColor: focused === name ? p.accent : p.line,
          }}
        >
          <Icon name={password ? 'lock' : 'user'} color={focused === name ? p.accent : p.muted} />
          {demo ? (
            <Text
              testID={name}
              style={{
                color: p.ink,
                fontSize: 16,
                letterSpacing: password ? 3 : 0.3,
                flex: 1,
                lineHeight: 24,
                paddingVertical: 12,
              }}
            >
              {password ? (reveal ? 'demo only' : '••••••••') : sampleName(role)}
            </Text>
          ) : (
            <TextInput
              testID={name}
              accessibilityLabel={t[name]}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              importantForAutofill="no"
              secureTextEntry={password && !reveal}
              maxLength={password ? 128 : 64}
              value={password ? secret : user}
              onChangeText={password ? setSecret : setUser}
              onFocus={() => focus(name)}
              onBlur={() => focus(undefined)}
              onSubmitEditing={password ? submit : undefined}
              returnKeyType={password ? 'go' : 'default'}
              style={{ flex: 1, paddingVertical: 12, color: p.ink, fontSize: 17 }}
            />
          )}
          {password ? (
            <Pressable
              testID="reveal"
              accessibilityRole="button"
              accessibilityLabel={reveal ? t.hide : t.show}
              onPress={() => setReveal((v) => !v)}
              style={{ alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 46 }}
            >
              <Icon name={reveal ? 'hide' : 'eye'} color={p.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };
  const roles: VenueRole[] = ['OWNER', 'STAFF', 'PRODUCTION'];
  const artWidth = wide ? side : Math.min(width, 560);
  return (
    <View style={{ flexGrow: 1, flexDirection: wide ? 'row' : 'column', backgroundColor: green }}>
      {wide ? (
        <View style={{ width: side, justifyContent: 'center', alignItems: 'center' }}>
          <View
            style={{
              alignItems: 'center',
              gap: 10,
              paddingBottom: Math.max(28, height * 0.072),
              paddingTop: 20,
            }}
          >
            <Wordmark big />
            <Text style={{ fontSize: 19, color: '#D4E8DC', lineHeight: 33 }}>{t.tagline}</Text>
          </View>
          <Riverside width={artWidth} />
        </View>
      ) : (
        <>
          <Top>
            <Language locale={locale} select={select} />
          </Top>
          <View style={{ alignItems: 'center', marginBottom: -26 }}>
            <Riverside width={artWidth} />
          </View>
        </>
      )}
      <View
        style={{
          flexGrow: 1,
          flexBasis: wide ? 0 : undefined,
          backgroundColor: p.canvas,
          borderTopLeftRadius: wide ? 0 : 28,
          borderTopRightRadius: wide ? 0 : 28,
          paddingHorizontal: wide ? 40 : width < 365 ? 16 : 24,
          paddingTop: wide ? 28 : compact ? 12 : 20,
          paddingBottom: 8,
        }}
      >
        {wide ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Language locale={locale} select={select} onGreen={false} />
          </View>
        ) : null}
        <View
          style={{
            flexGrow: 1,
            justifyContent: 'center',
            alignSelf: 'center',
            width: '100%',
            maxWidth: 420,
            gap: wide ? 22 : compact ? 9 : 15,
            paddingVertical: wide ? 24 : 0,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <Text
              accessibilityRole="header"
              style={{ fontSize: wide ? 35 : 28, lineHeight: wide ? 54 : 45, fontWeight: '700', color: p.ink }}
            >
              {t.signIn}
            </Text>
            {demo ? <Badge text={t.demo} gold /> : null}
          </View>
          {demo ? (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 15, lineHeight: 24, color: p.muted }}>{t.choose}</Text>
              <View style={{ flexDirection: fontScale > 1.45 ? 'column' : 'row', gap: 9 }}>
                {roles.map((key) => {
                  const active = role === key,
                    ink = active ? p.accent : p.muted;
                  return (
                    <Pressable
                      key={key}
                      testID={`role-${key}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => pick(key)}
                      style={({ pressed }) => ({
                        flexGrow: 1,
                        flexBasis: fontScale > 1.45 ? undefined : 0,
                        borderWidth: 1.5,
                        borderRadius: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        minHeight: compact ? 66 : 74,
                        paddingVertical: compact ? 6 : 9,
                        opacity: pressed ? 0.75 : 1,
                        borderColor: active ? p.accent : p.line,
                        backgroundColor: active ? p.tint : p.paper,
                      })}
                    >
                      {active ? (
                        <View
                          style={{
                            position: 'absolute',
                            right: 6,
                            top: 6,
                            width: 14,
                            height: 14,
                            borderRadius: 8,
                            backgroundColor: p.accent,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Icon name="check" size={11} color={p.paper} />
                        </View>
                      ) : null}
                      <Icon name={key} color={ink} size={23} />
                      <Text
                        style={{
                          color: ink,
                          fontSize: 14,
                          fontWeight: '700',
                          lineHeight: 23,
                          textAlign: 'center',
                        }}
                      >
                        {key === 'PRODUCTION' ? t.kitchen : t[key]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          {field('username')}
          {field('password')}
          {problem ? (
            <Text accessibilityRole="alert" style={{ color: p.alert, fontSize: 15, lineHeight: 24 }}>
              {t[problem]}
            </Text>
          ) : null}
          <View style={{ marginTop: 5, gap: 13 }}>
            <Action testID="sign-in" label={t.signIn} icon="arrow" onPress={submit} />
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="shield" color={p.muted} size={16} />
              <Text
                style={{ color: p.muted, fontSize: 13, lineHeight: 22, flexShrink: 1, textAlign: 'center' }}
              >
                {demo ? t.demoHint : t.secure}
              </Text>
            </View>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          testID="notices"
          onPress={notices}
          style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginTop: 4 }}
        >
          <Text style={{ fontSize: 12, color: p.muted, lineHeight: 20, textDecorationLine: 'underline' }}>
            {t.notices}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
