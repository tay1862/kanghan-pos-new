import { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Problem } from './api';
import { copy, type Locale } from './copy';
import { Text, TextInput } from './native-typography';
import type { Session } from './session';
import { Action, Icon, IconButton, Language, Top, useColors } from './ui';

type Props = {
  session: Session;
  problem?: Problem;
  locale: Locale;
  select: (v: Locale) => void;
  notices: () => void;
};

export function Login({ session, problem, locale, select, notices }: Props) {
  const p = useColors(),
    t = copy[locale];
  const [user, setUser] = useState('');
  const [secret, setSecret] = useState('');
  const [reveal, setReveal] = useState(false);
  const [focus, focusField] = useState<string>();
  const submit = () => {
    if (!user.trim() || !secret) return;
    setSecret('');
    setReveal(false);
    void session.login(user, secret);
  };
  const field = (name: 'username' | 'password') => {
    const password = name === 'password';
    return (
      <View style={{ gap: 4 }}>
        <Text style={{ fontWeight: '700', color: p.ink, fontSize: 14, lineHeight: 22 }}>{t[name]}</Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 50,
            paddingLeft: 10,
            backgroundColor: p.canvas,
            borderRadius: 11,
            borderWidth: 1,
            borderColor: focus === name ? p.accent : p.line,
          }}
        >
          <Icon name={password ? 'lock' : 'user'} color={p.muted} size={18} />
          <TextInput
            value={password ? secret : user}
            testID={name}
            accessibilityLabel={t[name]}
            onChangeText={password ? setSecret : setUser}
            onFocus={() => focusField(name)}
            onBlur={() => focusField(undefined)}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            importantForAutofill="no"
            secureTextEntry={password && !reveal}
            maxLength={password ? 128 : 64}
            onSubmitEditing={password ? submit : undefined}
            returnKeyType={password ? 'go' : 'next'}
            style={{ flex: 1, paddingVertical: 10, paddingRight: 8, color: p.ink, fontSize: 16 }}
          />
          {password ? (
            <IconButton
              id="reveal"
              label={reveal ? t.hide : t.show}
              name={reveal ? 'hide' : 'eye'}
              press={() => setReveal(!reveal)}
            />
          ) : null}
        </View>
      </View>
    );
  };
  return (
    <>
      <Top>
        <Language locale={locale} select={select} openByDefault />
      </Top>
      <View
        style={{
          alignSelf: 'center',
          width: '100%',
          maxWidth: 434,
          padding: 14,
          gap: 12,
          flex: 1,
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            gap: 12,
            backgroundColor: p.paper,
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 14,
            padding: 16,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ fontSize: 21, lineHeight: 32, fontWeight: '700', color: p.ink }}
          >
            {t.signIn}
          </Text>
          {field('username')}
          {field('password')}
          {problem ? (
            <Text accessibilityRole="alert" style={{ color: p.alert, fontSize: 14, lineHeight: 22 }}>
              {t[problem]}
            </Text>
          ) : null}
          <Action
            icon="arrow"
            testID="sign-in"
            label={t.signIn}
            disabled={!user.trim() || !secret}
            onPress={submit}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          testID="notices"
          onPress={notices}
          style={{ alignSelf: 'center', minHeight: 48, justifyContent: 'center' }}
        >
          <Text style={{ color: p.muted, fontSize: 12, lineHeight: 19, textDecorationLine: 'underline' }}>
            {t.notices}
          </Text>
        </Pressable>
      </View>
    </>
  );
}
