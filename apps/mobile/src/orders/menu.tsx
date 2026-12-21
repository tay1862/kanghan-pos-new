import { SaveLater } from '../offline/panels';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { TextInput } from '../native-typography';
import { Action, Icon } from '../ui';
import { amount, count, orderable } from './basket';
import { Filters, Label, Panel, Search, Tap, useDesk } from './components';
import { Food } from './food';
import { money } from './labels';

export function Catalog() {
  const { p, t, desk, s, locale, demo } = useDesk();
  const { width, fontScale } = useWindowDimensions();
  const space = width >= 900 && width / fontScale >= 790 ? Math.min(width, 1300) - 366 : width;
  const cols = Math.max(1, Math.min(4, Math.floor((space - 12) / (144 * fontScale))));
  const products = s.menu;
  if (!products) return null;
  const categories = products.categories.map((row) => ({
    id: row.id,
    name:
      demo && ['rice', 'dish', 'drink'].includes(row.id) ? t(row.id as 'rice' | 'dish' | 'drink') : row.name,
  }));
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={{ gap: 13, paddingHorizontal: 14, paddingVertical: 14 }}
    >
      <Search
        label={t('findFood')}
        value={s.filter.search}
        go={(search) => void desk.menu({ ...s.filter, search })}
      />
      <Filters
        options={categories}
        active={s.filter.category}
        choose={(category) => void desk.menu({ ...s.filter, category })}
      />
      {products.products.length === 0 ? (
        <Panel>
          <Label>{t('noMatch')}</Label>
        </Panel>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 }}>
        {products.products.map((product) => {
          const name = product.names[locale] || product.name;
          const qty = s.cart.lines.reduce((n, l) => (l.product.id === product.id ? n + l.quantity : n), 0);
          const allowed = orderable(product);
          return (
            <View key={product.id} style={{ width: `${100 / cols}%`, padding: 5 }}>
              <Pressable
                testID={`add-${product.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${name} ${money(product.priceLak)}`}
                disabled={!allowed || s.needsReview}
                onPress={() => desk.add(product)}
                style={({ pressed }) => ({
                  flex: 1,
                  padding: 7,
                  borderRadius: 19,
                  borderWidth: 1.5,
                  borderColor: qty ? p.accent : p.line,
                  backgroundColor: p.paper,
                  opacity: pressed ? 0.75 : allowed ? 1 : 0.67,
                })}
              >
                <Food id={demo ? product.id : undefined} />
                {qty ? (
                  <View
                    style={{
                      position: 'absolute',
                      top: 13,
                      left: 13,
                      backgroundColor: p.primary,
                      paddingHorizontal: 9,
                      borderRadius: 10,
                      paddingVertical: 2,
                    }}
                  >
                    <Label bold size={14} tone={p.onPrimary}>
                      ×{qty}
                    </Label>
                  </View>
                ) : null}
                <View style={{ paddingHorizontal: 4, paddingTop: 8, gap: 2, flexGrow: 1 }}>
                  <Label size={16} bold>
                    {name}
                  </Label>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 3,
                      marginTop: 'auto',
                      justifyContent: 'space-between',
                      minHeight: 40,
                    }}
                  >
                    <Label size={15} bold tone={p.accent}>
                      {money(product.priceLak)}
                    </Label>
                    {allowed ? (
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: 12,
                          backgroundColor: qty ? p.primary : p.tint,
                        }}
                      >
                        <Icon name="plus" size={20} color={qty ? p.onPrimary : p.accent} />
                      </View>
                    ) : (
                      <Label size={13} tone={p.alert}>
                        {t(product.available ? 'unavailable' : 'sold')}
                      </Label>
                    )}
                  </View>
                </View>
              </Pressable>
            </View>
          );
        })}
      </View>
      {products.nextCursor ? (
        <Tap id="more" label={t('more')} icon="down" press={() => void desk.menu(s.filter, true)} />
      ) : null}
    </ScrollView>
  );
}

export function CartLines({ readonly = false }: { readonly?: boolean }) {
  const { s, p, t, desk, locale, demo } = useDesk();
  const { cart } = s;
  return (
    <View style={{ gap: 12 }}>
      {!cart.lines.length ? (
        <Panel>
          <Label tone={p.muted}>{t('empty')}</Label>
        </Panel>
      ) : null}
      {cart.lines.map(({ id, product, quantity, note, previousPrice }, i) => {
        const name = product.names[locale] || product.name;
        return (
          <Panel key={id}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <Food small id={demo ? product.id : undefined} />
              <View style={{ flex: 1 }}>
                <Label bold size={16}>
                  {name}
                </Label>
                <Label size={13} tone={p.muted}>
                  {quantity} × {money(product.priceLak)} ·{' '}
                  {product.destinationStationName ?? t('unavailable')}
                </Label>
              </View>
              {readonly ? null : (
                <Tap
                  id={`remove-${i}`}
                  label={t('remove')}
                  icon="trash"
                  iconOnly
                  warn
                  press={() => desk.edit(i, 0)}
                />
              )}
            </View>
            {previousPrice !== undefined ? (
              <Label tone={p.warning}>
                {money(previousPrice)} → {money(product.priceLak)}
              </Label>
            ) : null}
            {!orderable(product) ? (
              <Label tone={p.alert} bold>
                {t('unavailable')}
              </Label>
            ) : null}
            {readonly ? (
              note ? (
                <Label tone={p.muted}>{note}</Label>
              ) : null
            ) : (
              <>
                <View
                  style={{
                    backgroundColor: p.canvas,
                    borderRadius: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 7,
                    paddingHorizontal: 10,
                  }}
                >
                  <Icon name="note" color={p.muted} size={17} />
                  <TextInput
                    value={note}
                    onChangeText={(v) => desk.edit(i, quantity, v)}
                    maxLength={250}
                    accessibilityLabel={`${t('note')} ${name}`}
                    testID={`note-${i}`}
                    style={{ fontSize: 15, color: p.ink, paddingVertical: 9, flex: 1, minHeight: 46 }}
                    placeholderTextColor={p.muted}
                    placeholder={t('itemNote')}
                  />
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: 8,
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                  }}
                >
                  <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                    <Tap
                      id={`minus-${i}`}
                      icon="minus"
                      label={t('minus')}
                      press={() => desk.edit(i, quantity - 1)}
                      iconOnly
                    />
                    <Label size={17} bold>
                      {quantity}
                    </Label>
                    <Tap
                      id={`plus-${i}`}
                      icon="plus"
                      label={t('plus')}
                      press={() => desk.edit(i, quantity + 1)}
                      iconOnly
                    />
                  </View>
                  <Label tone={p.accent} bold size={17}>
                    {money(product.priceLak * quantity)}
                  </Label>
                </View>
                {orderable(product) ? (
                  <Tap
                    id={`separate-${i}`}
                    label={t('separate')}
                    icon="plus"
                    press={() => desk.add(product, true)}
                  />
                ) : null}
              </>
            )}
          </Panel>
        );
      })}
    </View>
  );
}
export function CartFooter({ compact = false }: { compact?: boolean }) {
  const { s, p, t, desk } = useDesk();
  const { cart } = s;
  if (!cart.lines.length)
    return compact ? null : (
      <Action testID="continue" label={t('addFood')} icon="plus" onPress={() => desk.back()} />
    );
  const sum = money(amount(cart));
  if (compact)
    return (
      <Pressable
        testID="cart"
        accessibilityRole="button"
        onPress={() => desk.show('cart')}
        style={({ pressed }) => ({
          backgroundColor: p.primary,
          opacity: pressed ? 0.8 : 1,
          paddingHorizontal: 18,
          paddingVertical: 13,
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 17,
          gap: 10,
          flexWrap: 'wrap',
        })}
      >
        <Icon name="basket" color={p.onPrimary} />
        <Label size={16} bold tone={p.onPrimary}>
          {t('cart')} · {count(cart)}
        </Label>
        <View style={{ flexGrow: 1 }} />
        <Label size={17} testID="cart-total" bold tone={p.onPrimary}>
          {sum}
        </Label>
        <Icon name="arrow" size={19} color={p.onPrimary} />
      </Pressable>
    );
  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <Label size={15} bold>
          {t('total')} ({count(cart)})
        </Label>
        <Label size={22} bold tone={p.accent} testID="cart-total">
          {sum}
        </Label>
      </View>
      {desk.canQueue &&
      cart.lines.every((l) => orderable(l.product)) &&
      (s.cachedAt || s.simulated || s.checkDraft || s.problem === 'offline') ? (
        <Action
          testID="queue-review"
          label={t('queueReview')}
          icon="queue"
          onPress={() => desk.previewQueue()}
        />
      ) : null}
      {!s.needsReview && (s.cachedAt || s.simulated || s.checkDraft) ? (
        <>
          {!desk.canQueue ? (
            <Label size={14} tone={p.muted}>
              {s.ticket ? t('restoreHint') : t('unavailableTicket')}
            </Label>
          ) : null}
          {s.simulated ? null : (
            <Action
              testID="check-draft"
              label={t('checkDraft')}
              icon="refresh"
              onPress={() => void desk.review()}
            />
          )}
        </>
      ) : !s.needsReview && cart.lines.every((l) => orderable(l.product)) ? (
        <Action testID="review" label={t('review')} icon="arrow" onPress={() => desk.preview('send')} />
      ) : null}
      {desk.canQueue &&
      !s.cachedAt &&
      !s.simulated &&
      !s.checkDraft &&
      s.problem !== 'offline' &&
      cart.lines.every((l) => orderable(l.product)) ? (
        <Tap id="queue-review" label={t('queueReview')} icon="queue" press={() => desk.previewQueue()} />
      ) : null}
      <SaveLater />
    </View>
  );
}
