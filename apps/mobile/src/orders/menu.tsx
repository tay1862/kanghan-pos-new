import { useState } from 'react';
import type { MenuProduct } from '@kanghan/contracts';
import { ModifierPicker } from './modifier-picker';
import { modifierText } from './modifier-labels';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { TextInput } from '../native-typography';
import { Icon, IconButton, type IconName, touch, useColors } from '../ui';
import { amount, count, orderable, canSendLine, linePrice } from './basket';
import { Filters, Label, Search, Tap, useDesk } from './components';
import { money } from './labels';

function Thumbnail({ uri }: { uri?: string | null }) {
  const p = useColors();
  const [failed, fail] = useState(false);
  if (!uri || failed) return null;
  return (
    <Image
      source={{ uri }}
      resizeMode="cover"
      accessible={false}
      onError={() => fail(true)}
      style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: p.mutedSurface }}
    />
  );
}

export function Catalog() {
  const { p, t, desk, s, locale } = useDesk();
  const [choosing, choose] = useState<MenuProduct>();
  const products = s.menu;
  if (!products) return null;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ paddingHorizontal: 13, paddingTop: 8, gap: 3 }}>
        <Search
          label={t('findFood')}
          value={s.filter.search}
          go={(search) => void desk.menu({ ...s.filter, search, after: undefined })}
        />
        <Filters
          options={products.categories}
          active={s.filter.category}
          choose={(category) => void desk.menu({ ...s.filter, category, after: undefined })}
        />
      </View>
      <ScrollView
        testID="menu-list"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{ paddingHorizontal: 13, paddingBottom: 8 }}
      >
        {!products.products.length ? (
          <View style={{ paddingVertical: 20 }}>
            <Label tone={p.muted}>{t(s.filter.search || s.filter.category ? 'noMatch' : 'noMenu')}</Label>
          </View>
        ) : null}
        {products.products.map((product) => {
          const name = product.names[locale] || product.name;
          const qty = s.cart.lines.reduce((n, l) => (l.product.id === product.id ? n + l.quantity : n), 0);
          const allowed = orderable(product);
          return (
            <View key={product.id}>
            <Pressable
              testID={`add-${product.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${name} · ${money(product.priceLak)}${qty ? ` · ${qty} ${t('portions')}` : ''}`}
              accessibilityState={{ disabled: !allowed || s.needsReview || s.busy }}
              disabled={!allowed || s.needsReview || s.busy}
              onPress={() => product.modifierGroups?.length ? choose(product) : desk.add(product)}
              style={({ pressed }) => ({
                minHeight: 57,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderColor: p.line,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <Thumbnail key={product.imageUrl ?? product.id} uri={product.imageUrl} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Label size={15} bold>
                  {name}
                </Label>
                <Label size={13} tone={p.muted}>
                  {money(product.priceLak)}
                </Label>
                {allowed ? null : (
                  <Label size={12} bold tone={p.alert}>
                    {t('unavailable')}
                  </Label>
                )}
              </View>
              {qty ? (
                <View style={{ borderRadius: 7, backgroundColor: p.tint, paddingHorizontal: 6 }}>
                  <Label tone={p.accent} size={12} bold>
                    {qty}×
                  </Label>
                </View>
              ) : null}
              <View
                style={{ width: touch, minHeight: touch, alignItems: 'center', justifyContent: 'center' }}
              >
                {allowed ? (
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      backgroundColor: qty ? p.tint : p.mutedSurface,
                      borderRadius: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="plus" color={p.accent} size={18} />
                  </View>
                ) : null}
              </View>
            </Pressable>
            {choosing?.id === product.id ? <ModifierPicker key={`${product.id}/${products.catalogVersion}`} product={product} locale={locale}
              confirm={selection => { desk.add(product, false, selection); choose(undefined); }} cancel={() => choose(undefined)}/> : null}
            </View>
          );
        })}
        {products.nextCursor ? (
          <Tap
            id="more-menu"
            icon="down"
            label={t('more')}
            press={() => void desk.menu({ ...s.filter, after: products.nextCursor ?? undefined })}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

export function CartLines({ readonly = false }: { readonly?: boolean }) {
  const { s, p, t, desk, locale } = useDesk();
  const [editing, choose] = useState<number>();
  const [modifierEditing,setModifierEditing] = useState<number>();
  const mt=modifierText(locale);
  let ordinal = 0;
  if (!s.cart.lines.length) return <Label tone={p.muted}>{t('emptyCart')}</Label>;
  return (
    <View testID="cart-lines">
      {s.cart.lines.map((line, index) => {
        const { product, quantity, note, id, previousPrice } = line;
        const name = product.names[locale] || product.name;
        const first = ordinal + 1;
        ordinal += quantity;
        const plate = quantity > 1 ? `${first}–${ordinal}` : String(first).padStart(2, '0');
        const tagged = editing === id && !readonly;
        return (
          <View
            key={id}
            testID={`cart-line-${index}`}
            style={{ paddingVertical: 7, gap: 3, borderBottomWidth: 1, borderColor: p.line }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <View
                style={{
                  backgroundColor: p.mutedSurface,
                  borderRadius: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                }}
              >
                <Label size={12} bold tone={p.ink}>
                  {plate}
                </Label>
              </View>
              <View style={{ flex: 1, minWidth: 80 }}>
                <Label size={15} bold>
                  {name}
                  {quantity > 1 ? ` × ${quantity}` : ''}
                </Label>
              </View>
              <Label size={15} bold>
                {money(linePrice(line) * quantity)}
              </Label>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <Label size={13} tone={p.muted}>
                {product.destinationStationName ?? t('unavailable')}
              </Label>
              {previousPrice !== undefined ? (
                <Label size={13} tone={p.warning}>
                  {money(previousPrice)} → {money(linePrice(line))}
                </Label>
              ) : null}
              {!canSendLine(line) ? (
                <Label size={13} bold tone={p.alert}>
                  {orderable(product) ? mt('invalid') : t('unavailable')}
                </Label>
              ) : null}
              {line.modifierSnapshot?.map(m=><Label key={`${m.groupId}/${m.optionId}`} tone={p.muted} size={14}>{m.groupName}: {m.optionName}</Label>)}
              {note ? (
                <View style={{ backgroundColor: p.sand, borderRadius: 6, padding: 4 }}>
                  <Label size={14} bold tone={p.warning}>
                    {note}
                  </Label>
                </View>
              ) : null}
            </View>
            {!readonly ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                  <IconButton
                    id={`minus-${index}`}
                    label={`${t('minus')} · ${name}`}
                    name="minus"
                    filled
                    disabled={s.busy}
                    press={() => desk.edit(index, quantity - 1)}
                  />
                  <Label size={15} bold>
                    {quantity}
                  </Label>
                  <IconButton
                    id={`plus-${index}`}
                    label={`${t('plus')} · ${name}`}
                    name="plus"
                    filled
                    disabled={s.busy || s.needsReview || !canSendLine(line)}
                    press={() => desk.edit(index, quantity + 1)}
                  />
                  {quantity > 1 ? (
                    <Tap
                      id={`split-one-${index}`}
                      label={t('splitOne')}
                      icon="split"
                      press={() => {
                        const next = desk.splitPortion(id);
                        if (next !== undefined) choose(next);
                      }}
                    />
                  ) : null}
                  <IconButton
                    id={`edit-note-${index}`}
                    name="note"
                    label={`${t('note')} · ${name} · ${plate}`}
                    disabled={s.busy}
                    press={() => choose(tagged ? undefined : id)}
                  />
                  {(product.modifierGroups?.length || line.modifierSnapshot?.length) ? <Tap id={`edit-modifiers-${index}`} label={mt('select')} icon="note" press={()=>setModifierEditing(modifierEditing===id?undefined:id)}/> : null}
                  <View style={{ flex: 1 }} />
                  <IconButton
                    id={`remove-${index}`}
                    label={`${t('remove')} · ${name}`}
                    name="trash"
                    disabled={s.busy}
                    press={() => desk.edit(index, 0)}
                  />
                </View>
                {modifierEditing===id ? <ModifierPicker product={product} locale={locale} initial={line.modifiers} confirm={selection=>{desk.editModifiers(index,selection);setModifierEditing(undefined)}} cancel={()=>setModifierEditing(undefined)}/> : null}
                {tagged ? (
                  <View style={{ gap: 4 }}>
                    <TextInput
                      testID={`note-${index}`}
                      value={note}
                      onChangeText={(value) => desk.edit(index, quantity, value)}
                      accessibilityLabel={`${t('note')} · ${name} · ${plate}`}
                      placeholder={t('note')}
                      maxLength={250}
                      placeholderTextColor={p.muted}
                      editable={!s.busy}
                      style={{
                        color: p.ink,
                        fontSize: 15,
                        padding: 9,
                        minHeight: touch,
                        borderColor: p.line,
                        borderWidth: 1,
                        borderRadius: 9,
                        backgroundColor: p.paper,
                      }}
                    />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                      <Tap
                        id={`note-mild-${index}`}
                        label={t('noSpice')}
                        icon="note"
                        press={() => desk.edit(index, quantity, t('noSpice'))}
                      />
                      <Tap
                        id={`note-sauce-${index}`}
                        label={t('sideSauce')}
                        icon="note"
                        press={() => desk.edit(index, quantity, t('sideSauce'))}
                      />
                      <Tap
                        id={`note-done-${index}`}
                        label={t('doneNote')}
                        icon="check"
                        press={() => choose(undefined)}
                      />
                    </View>
                  </View>
                ) : null}
              </>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function SummaryBar({
  id,
  label,
  icon,
  disabled,
  onPress,
}: {
  id: string;
  label: string;
  icon: IconName;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { s, t, p } = useDesk();
  const total = money(amount(s.cart));
  const portions = count(s.cart);
  const foreground = disabled ? p.muted : p.onPrimary;
  return (
    <Pressable
      testID={id}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={`${label}, ${portions} ${t('portions')}, ${total}`}
      style={({ pressed }) => ({
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        paddingHorizontal: 9,
        paddingVertical: 5,
        gap: 5,
        backgroundColor: disabled ? p.mutedSurface : p.primary,
        borderRadius: 14,
        opacity: pressed ? 0.82 : 1,
      })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          flexGrow: 1,
          flexShrink: 1,
          minWidth: 95,
        }}
      >
        <Icon name={icon} color={foreground} size={18} />
        <View style={{ flexShrink: 1 }}>
          <Label size={14} bold tone={foreground}>
            {label}
          </Label>
          <Label size={12} tone={foreground}>
            {portions} {t('portions')}
          </Label>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Label size={17} bold tone={foreground} testID="cart-total">
          {total}
        </Label>
        <Icon name="arrow" color={foreground} size={16} />
      </View>
    </Pressable>
  );
}

export function CartFooter({ compact = false }: { compact?: boolean }) {
  const { s, t, desk } = useDesk();
  const { cart, ticket, needsReview, busy, problem, page } = s;
  const empty = !cart.lines.length;
  const offline = !!s.cachedAt || problem === 'offline';
  const canQueue = desk.canQueue && cart.lines.every(canSendLine);
  if (compact)
    return (
      <SummaryBar
        id="cart"
        label={t('cart')}
        icon="basket"
        disabled={empty || busy}
        onPress={() => desk.show('cart')}
      />
    );
  if (page === 'queueReview')
    return (
      <SummaryBar
        id="queue-confirm"
        label={t('queueOrder')}
        icon="queue"
        disabled={busy}
        onPress={() => void desk.enqueue()}
      />
    );
  if (page === 'confirm' && s.confirm?.kind === 'send')
    return (
      <SummaryBar
        id="confirm"
        label={t('sendConfirm')}
        icon="send"
        disabled={busy || !!problem}
        onPress={() => void desk.confirm()}
      />
    );
  if (offline && canQueue)
    return (
      <SummaryBar
        id="queue-review"
        label={t('queueReview')}
        icon="queue"
        disabled={busy}
        onPress={() => desk.previewQueue()}
      />
    );
  if (needsReview || (ticket && (s.checkDraft || offline)))
    return (
      <SummaryBar
        id="check-draft"
        label={t('checkDraft')}
        icon="refresh"
        disabled={empty || busy}
        onPress={() => void desk.review()}
      />
    );
  return (
    <SummaryBar
      id="review"
      label={t('review')}
      icon="basket"
      disabled={empty || !ticket || busy || cart.lines.some((line) => !canSendLine(line))}
      onPress={() => desk.preview('send')}
    />
  );
}

export function OrderAlternatives() {
  const { s, t, desk } = useDesk();
  if (
    !s.ticket ||
    s.cachedAt ||
    s.checkDraft ||
    !desk.canQueue ||
    s.problem === 'offline' ||
    !s.cart.lines.every(canSendLine)
  )
    return null;
  return <Tap id="queue-review" label={t('queueReview')} icon="queue" press={() => desk.previewQueue()} />;
}
