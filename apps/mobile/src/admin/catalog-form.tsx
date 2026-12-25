import { adminChange, type AdminEntry, type CatalogChange } from '@kanghan/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Choices, Feedback, Field, Label, Review, Title, row } from './controls';
import type { AdminLabels } from './labels';
import type { Locale } from '../copy';
import { modifierText } from '../orders/modifier-labels';
import { ModifierForm, modifierDraft, modifierInput } from './modifier-form';

type CatalogEntry = Exclude<AdminEntry, { kind: 'staff' }>;
export type StationEntry = Extract<AdminEntry, { kind: 'station' }>;
export type CategoryEntry = Extract<AdminEntry, { kind: 'category' }>;
export type References = { stations: StationEntry[]; categories: CategoryEntry[] };
const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : NaN);
export const kip = (value: number) => `${value.toLocaleString('en-US')} ₭`;

export function CatalogForm({
  t,
  locale,
  kind,
  item,
  refs,
  version,
  busy,
  save,
  close,
  inspect,
}: {
  t: AdminLabels;
  locale: Locale;
  kind: CatalogEntry['kind'];
  item?: CatalogEntry;
  refs: References;
  version: number;
  busy: boolean;
  save: (change: CatalogChange) => void;
  close: () => void;
  inspect: () => void;
}) {
  const product = item?.kind === 'product' ? item : undefined;
  const category = item?.kind === 'category' ? item : undefined;
  const station = item?.kind === 'station' ? item : undefined;
  const [name, setName] = useState(item?.name ?? '');
  const [code, setCode] = useState(station?.code ?? '');
  const [thai, setThai] = useState(product?.names.th ?? '');
  const [english, setEnglish] = useState(product?.names.en ?? '');
  const [image, setImage] = useState(product?.imageUrl ?? '');
  const [groups,setGroups] = useState(modifierDraft(product?.modifierGroups ?? []));
  const mt = modifierText(locale);
  const [price, setPrice] = useState(product ? String(product.priceLak) : '');
  const [sort, setSort] = useState(category ? String(category.sortOrder) : '0');
  const [categoryId, setCategory] = useState(product?.categoryId ?? '');
  const [main, setMain] = useState(product?.primaryStationId ?? category?.defaultStationId ?? null);
  const [fallbacks, setFallbacks] = useState(product?.fallbackStationIds ?? []);
  const [available, setAvailable] = useState(product?.available ?? station?.active ?? true);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [review, setReview] = useState<CatalogChange>();
  const isArchived = !!(product?.archivedAt ?? category?.archivedAt);
  const target = refs.categories.find((entry) => entry.id === categoryId);
  const primary = main ?? (kind === 'product' ? (target?.defaultStationId ?? null) : null);
  const stationName = (id: string) => refs.stations.find((entry) => entry.id === id)?.name ?? id;
  const selectMain = (id: string | null, defaultId?: string | null) => {
    setMain(id);
    setFallbacks((values) => values.filter((key) => key !== (id ?? defaultId)));
  };
  const changeCategory = (entry: CategoryEntry) => {
    setCategory(entry.id);
    if (!main) setFallbacks((values) => values.filter((key) => key !== entry.defaultStationId));
  };
  function prepare(archive = false) {
    const base = { id: item?.id ?? null, expectedCatalogVersion: version, reason, name };
    let change: unknown;
    if (kind === 'station') change = { ...base, action: 'station.save', name, code, active: available };
    else if (archive)
      change = { id: item?.id, expectedCatalogVersion: version, reason, action: `${kind}.archive` };
    else if (kind === 'category')
      change = { ...base, action: 'category.save', defaultStationId: main, sortOrder: whole(sort) };
    else
      change = {
        ...base,
        action: 'product.save',
        names: { th: thai.trim() || undefined, en: english.trim() || undefined },
        categoryId,
        priceLak: whole(price),
        modifierGroups: modifierInput(groups),
        imageUrl: image.trim() || null,
        primaryStationId: main,
        fallbackStationIds: fallbacks,
        available,
      };
    const parsed = adminChange.safeParse(change);
    if (
      !parsed.success ||
      parsed.data.action === 'staff.create' ||
      parsed.data.action === 'staff.update' ||
      parsed.data.action === 'staff.reset'
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setReview(parsed.data);
    inspect();
  }

  const title =
    kind === 'product'
      ? item
        ? t.editProduct
        : t.newProduct
      : kind === 'category'
        ? item
          ? t.editCategory
          : t.newCategory
        : item
          ? t.editStation
          : t.newStation;
  if (review) {
    const facts: [string, string][] = [];
    if (review.action === 'product.save') {
      facts.push(
        [
          t.price,
          product && product.priceLak !== review.priceLak
            ? `${kip(product.priceLak)} → ${kip(review.priceLak)}`
            : kip(review.priceLak),
        ],
        [t.categoryChoice, target?.name ?? categoryId],
        [t.stationChoice, primary ? stationName(primary) : t.noRoute],
      );
      if (JSON.stringify(review.modifierGroups ?? []) !== JSON.stringify(product?.modifierGroups ?? [])) {
        facts.push([mt('groups'), (review.modifierGroups ?? []).map(g => `${g.name} (${g.minSelections}–${g.maxSelections}): ${g.options.map(o => o.name + ' + ' + kip(o.priceLak)).join(', ')}`).join('\n') || '0']);
      }
      if (review.imageUrl !== (product?.imageUrl ?? null))
        facts.push([t.image, review.imageUrl ?? t.noPhoto]);
      if (fallbacks.length) facts.push([t.fallback, fallbacks.map(stationName).join(' → ')]);
      facts.push([t.product, available ? t.available : t.unavailable]);
    }
    if (review.action === 'category.save')
      facts.push([t.defaultStation, main ? stationName(main) : t.noDefault], [t.displayOrder, sort]);
    if (review.action === 'station.save')
      facts.push([t.station, available ? t.active : t.inactive], [t.code, code]);
    facts.push([t.reasonReview, review.reason]);
    const archiving = review.action === 'product.archive' || review.action === 'category.archive';
    return (
      <Review
        t={t}
        heading={(archiving ? item?.name : name.trim()) ?? title}
        facts={facts}
        warn={archiving ? t.archivedHint : kind === 'station' && !available ? t.stationHint : undefined}
        archive={archiving}
        busy={busy}
        cancel={() => setReview(undefined)}
        confirm={() => {
          setReview(undefined);
          save(review);
        }}
      />
    );
  }

  const stations = refs.stations.filter(
    (entry) => entry.active || entry.id === primary || fallbacks.includes(entry.id),
  );
  return (
    <View testID="admin-editor" style={{ gap: 14 }}>
      <Title>{title}</Title>
      {isArchived ? <Feedback tone="warn">{t.archived}</Feedback> : null}
      <Field id="admin-name" label={t.name} value={name} change={setName} max={120} editable={!busy} />
      {kind === 'station' ? (
        <Field id="admin-code" label={t.code} value={code} change={setCode} max={32} editable={!busy} />
      ) : null}
      {kind === 'category' ? (
        <Field
          id="admin-sort"
          label={t.displayOrder}
          hint={t.range}
          keyboard="number-pad"
          value={sort}
          change={setSort}
          max={4}
          editable={!busy}
        />
      ) : null}
      {kind === 'product' ? (
        <>
          <Field
            id="admin-thai"
            label={t.thaiName}
            value={thai}
            change={setThai}
            max={120}
            editable={!busy}
          />
          <Field
            id="admin-english"
            label={t.englishName}
            value={english}
            change={setEnglish}
            max={120}
            editable={!busy}
          />
          <Field
            id="admin-price"
            label={t.price}
            hint={t.range}
            keyboard="number-pad"
            value={price}
            change={setPrice}
            max={16}
            editable={!busy}
          />
          <Field
            id="admin-image"
            label={t.image}
            keyboard="url"
            value={image}
            change={setImage}
            max={2048}
            editable={!busy}
          />
          <ModifierForm locale={locale} groups={groups} change={setGroups} busy={busy}/>
          <Choices label={t.categoryChoice}>
            {refs.categories
              .filter((entry) => !entry.archivedAt || entry.id === categoryId)
              .map((entry) => (
                <Button
                  key={entry.id}
                  id={`admin-category-${entry.id}`}
                  label={entry.name + (entry.archivedAt ? ` · ${t.archived}` : '')}
                  disabled={busy || !!entry.archivedAt}
                  selected={entry.id === categoryId}
                  press={() => changeCategory(entry)}
                />
              ))}
            {!refs.categories.some((entry) => !entry.archivedAt) ? (
              <Label tone="muted">{t.nothingToChoose}</Label>
            ) : null}
          </Choices>
        </>
      ) : null}
      {kind !== 'station' ? (
        <Choices label={kind === 'product' ? t.stationChoice : t.defaultStation}>
          <Button
            id="admin-default"
            label={kind === 'product' ? t.useDefault : t.noDefault}
            selected={!main}
            disabled={busy}
            press={() => selectMain(null, target?.defaultStationId)}
          />
          {stations.map((entry) => (
            <Button
              id={`admin-main-${entry.id}`}
              key={entry.id}
              selected={entry.id === main}
              label={entry.name + (!entry.active ? ` · ${t.inactive}` : '')}
              press={() => selectMain(entry.id)}
              disabled={busy || !entry.active}
            />
          ))}
        </Choices>
      ) : null}
      {kind === 'product' ? (
        <View style={{ gap: 6 }}>
          <Choices label={t.fallback}>
            {stations
              .filter((entry) => entry.id !== primary)
              .map((entry) => {
                const index = fallbacks.indexOf(entry.id);
                return (
                  <Button
                    key={entry.id}
                    id={`admin-fallback-${entry.id}`}
                    selected={index >= 0}
                    label={(index >= 0 ? `${String(index + 1)} · ` : '') + entry.name}
                    disabled={busy || (index < 0 && (!entry.active || fallbacks.length >= 8))}
                    press={() =>
                      setFallbacks((values) =>
                        index >= 0 ? values.filter((key) => key !== entry.id) : [...values, entry.id],
                      )
                    }
                  />
                );
              })}
          </Choices>
          {fallbacks.slice(1).map((id, index) => (
            <Button
              key={id}
              id={`admin-promote-${id}`}
              label={`${t.moveUp} ${stationName(id)}`}
              small
              disabled={busy}
              press={() =>
                setFallbacks((values) => [
                  ...values.slice(0, index),
                  values[index + 1],
                  values[index],
                  ...values.slice(index + 2),
                ])
              }
            />
          ))}
        </View>
      ) : null}
      {kind !== 'category' ? (
        <View style={row}>
          <Button
            id="admin-enabled"
            label={kind === 'product' ? t.available : t.active}
            selected={available}
            disabled={busy}
            press={() => setAvailable(true)}
          />
          <Button
            id="admin-disabled"
            label={kind === 'product' ? t.unavailable : t.inactive}
            selected={!available}
            disabled={busy}
            press={() => setAvailable(false)}
          />
        </View>
      ) : null}
      <Field
        id="admin-reason"
        label={t.reason}
        value={reason}
        change={setReason}
        max={250}
        editable={!busy}
      />
      {invalid ? <Feedback tone="bad">{t.invalid}</Feedback> : null}
      <Button
        id="admin-prepare"
        label={isArchived ? t.restore : t.operation}
        icon="check"
        primary
        disabled={busy}
        press={() => prepare()}
      />
      <View style={row}>
        {item && kind !== 'station' && !isArchived ? (
          <Button
            id="admin-archive"
            label={t.archive}
            icon="bookmark"
            disabled={busy}
            press={() => prepare(true)}
          />
        ) : null}
        <Button id="admin-edit-close" label={t.cancel} disabled={busy} press={close} />
      </View>
    </View>
  );
}
