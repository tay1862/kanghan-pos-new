import type { AdminChange, AdminEntry, AdminKind, AdminPage } from '@kanghan/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
  useWindowDimensions,
} from 'react-native';
import { ClientError } from '../api';
import { copy, type Locale } from '../copy';
import { Text } from '../native-typography';
import { OrderIssue } from '../orders/gateway';
import { Badge, Icon, type IconName, Language, Top, useColors } from '../ui';
import { CatalogForm, kip, type References } from './catalog-form';
import { Button, Feedback, Field, Label, Title, row } from './controls';
import { type AdminAccess, type AdminApi, type PendingChange, checkAdmin, commitAdmin } from './gateway';
import { adminLabels, type AdminLabels } from './labels';
import { StaffForm } from './staff-form';

export const adminIcons: Record<AdminKind, IconName> = {
  product: 'basket',
  category: 'stock',
  station: 'PRODUCTION',
  staff: 'user',
};
const tabs = ['product', 'category', 'station', 'staff'] as const;
const blankRefs: References = { categories: [], stations: [] };
const createLabels = {
  product: 'newProduct',
  category: 'newCategory',
  station: 'newStation',
  staff: 'newStaff',
} as const;

async function references(api: AdminApi, kind: AdminKind, expected: number): Promise<References> {
  async function pages(type: 'station' | 'category') {
    const rows: AdminEntry[] = [];
    let after: string | undefined;
    let version = kind === 'staff' ? undefined : expected;
    do {
      const page = await api.list(type, { after, limit: 50 });
      if (
        (version !== undefined && page.catalogVersion !== version) ||
        (page.nextCursor && after === page.nextCursor)
      )
        throw new OrderIssue('CATALOG_CONFLICT');
      version = page.catalogVersion;
      rows.push(...page.entries);
      after = page.nextCursor ?? undefined;
    } while (after);
    return { rows, version };
  }
  if (kind === 'station') return blankRefs;
  const [stations, categories] = await Promise.all([
    pages('station'),
    kind === 'product' ? pages('category') : undefined,
  ]);
  if (categories && stations.version !== categories.version) throw new OrderIssue('CATALOG_CONFLICT');
  return {
    stations: stations.rows.filter((entry) => entry.kind === 'station'),
    categories: categories?.rows.filter((entry) => entry.kind === 'category') ?? [],
  };
}

function issue(e: unknown): keyof AdminLabels {
  if (e instanceof ClientError)
    return e.code === 'storage'
      ? 'storage'
      : e.code === 'expired' || e.code === 'denied'
        ? 'denied'
        : 'error';
  if (e instanceof OrderIssue) {
    switch (e.code) {
      case 'CATALOG_CONFLICT':
      case 'STAFF_CONFLICT':
      case 'NOT_FOUND':
        return 'conflict';
      case 'STATION_HAS_WORK':
        return 'busyStation';
      case 'ROUTE_UNAVAILABLE':
      case 'STAFF_STATION_UNAVAILABLE':
        return 'unavailableStation';
      case 'CATEGORY_IN_USE':
        return 'categoryInUse';
      case 'INVALID_INPUT':
        return 'invalid';
    }
  }
  return 'error';
}

function entryDetails(entry: AdminEntry, locale: Locale, t: AdminLabels) {
  switch (entry.kind) {
    case 'product':
      return {
        name: entry.names[locale] ?? entry.name,
        subtitle: [entry.categoryName, entry.destinationName ?? t.noRoute].join(' · '),
        amount: kip(entry.priceLak),
        status: entry.archivedAt
          ? t.archived
          : entry.available && entry.destinationName
            ? t.available
            : t.unavailable,
        warning: !!entry.archivedAt || !entry.available || !entry.destinationName,
      };
    case 'category':
      return {
        name: entry.name,
        subtitle: `${t.displayOrder} · ${entry.sortOrder}`,
        status: entry.archivedAt ? t.archived : undefined,
        warning: !!entry.archivedAt,
      };
    case 'station':
      return {
        name: entry.name,
        subtitle: entry.code,
        status: entry.active ? t.active : t.inactive,
        warning: !entry.active,
      };
    case 'staff':
      return {
        name: entry.name,
        subtitle: [
          entry.username,
          ...entry.roles.map((role) => (role === 'STAFF' ? t.staffRole : t.productionRole)),
        ].join(' · '),
        status: entry.active ? t.active : t.inactive,
        warning: !entry.active,
      };
  }
}

function EntryCard({
  entry,
  t,
  locale,
  press,
  selected,
  disabled,
}: {
  entry: AdminEntry;
  t: AdminLabels;
  locale: Locale;
  press: () => void;
  selected: boolean;
  disabled: boolean;
}) {
  const p = useColors();
  const detail = entryDetails(entry, locale, t);
  return (
    <Pressable
      testID={`admin-record-${entry.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={[t.edit, detail.name, detail.subtitle, detail.amount, detail.status]
        .filter(Boolean)
        .join(', ')}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        padding: 13,
        minHeight: 68,
        borderWidth: 1,
        borderColor: selected ? p.accent : p.line,
        borderRadius: 14,
        backgroundColor: selected ? p.tint : p.paper,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <View style={{ padding: 9, borderRadius: 11, backgroundColor: p.tint }}>
        <Icon name={adminIcons[entry.kind]} color={p.accent} size={20} />
      </View>
      <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
        <Text style={{ color: p.ink, fontSize: 15, lineHeight: 24, fontWeight: '700' }}>{detail.name}</Text>
        <Label tone="muted">{detail.subtitle}</Label>
        <View style={row}>
          {detail.amount ? (
            <Text style={{ color: p.accent, fontSize: 15, lineHeight: 24, fontWeight: '700' }}>
              {detail.amount}
            </Text>
          ) : null}
          {detail.status ? <Badge text={detail.status} gold={detail.warning} /> : null}
        </View>
      </View>
      <Icon name="arrow" color={p.accent} size={17} />
    </Pressable>
  );
}

type Editor = { item?: AdminEntry; version: number; refs: References };
export function Administration({
  access,
  location,
  locale,
  select,
  leave,
  demo,
}: {
  access: AdminAccess;
  location: string;
  locale: Locale;
  select(value: Locale): void;
  leave(): void;
  demo: boolean;
}) {
  const p = useColors();
  const t = adminLabels[locale];
  const { width, fontScale } = useWindowDimensions();
  const wide = width / fontScale >= 880;
  const narrow = width / fontScale < 590;
  const [kind, pick] = useState<AdminKind>('product');
  const [search, filter] = useState('');
  const [request, cursor] = useState<{ after?: string }>({});
  const [page, setPage] = useState<AdminPage>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<Editor>();
  const [pending, setPending] = useState<PendingChange | null>();
  const [problem, setProblem] = useState<keyof AdminLabels>();
  const [success, setSuccess] = useState(false);
  const [missing, setMissing] = useState(false);
  const [clear, askClear] = useState(false);
  const serial = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);

  function fail(e: unknown) {
    if (!access.live()) return;
    if (e instanceof ClientError && (e.code === 'denied' || e.code === 'expired')) access.denied(e.code);
    else setProblem(issue(e));
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    setPage(undefined);
    const timer = setTimeout(
      () => {
        void access.api
          .list(kind, { search, ...request })
          .then((value) => {
            if (current && access.live()) setPage(value);
          })
          .catch((error) => {
            if (!current || !access.live()) return;
            if (error instanceof ClientError && (error.code === 'denied' || error.code === 'expired'))
              access.denied(error.code);
            else setProblem(issue(error));
          })
          .finally(() => {
            if (current && access.live()) setLoading(false);
          });
      },
      search ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [access, request, kind, search]);

  useEffect(() => {
    let current = true;
    void access.receipts
      .read()
      .then((value) => {
        if (current && access.live()) setPending(value);
      })
      .catch(() => {
        if (current && access.live()) setProblem('storage');
      });
    return () => {
      current = false;
    };
  }, [access]);

  const editable = !loading && !busy && pending === null && !!page;
  const pendingMessage = `${t.pending} · ${missing ? t.missing : t.pendingHint}`;
  const top = () => scroll.current?.scrollTo({ y: 0, animated: false });
  const refresh = () => {
    cursor({});
    setPage(undefined);
    setLoading(true);
  };
  function tab(value: AdminKind) {
    if (value === kind || busy) return;
    pick(value);
    filter('');
    cursor({});
    setPage(undefined);
    setLoading(true);
    setEditor(undefined);
    setProblem(undefined);
    setSuccess(false);
    top();
  }
  async function run(work: () => Promise<void>) {
    if (serial.current || !access.live()) return;
    serial.current = true;
    setBusy(true);
    setProblem(undefined);
    setSuccess(false);
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      serial.current = false;
      if (access.live()) setBusy(false);
    }
  }
  const openEditor = (item?: AdminEntry) => {
    if (!editable || !page) return;
    const version = page.catalogVersion;
    void run(async () => {
      const refs = await references(access.api, kind, version);
      if (access.live()) {
        setEditor({ item, version, refs });
        top();
      }
    });
  };
  const save = (data: AdminChange) => {
    if (!editable || !editor) return;
    void run(async () => {
      try {
        const ack = await commitAdmin(access, data);
        if (ack && access.live()) {
          setEditor(undefined);
          setSuccess(true);
          refresh();
          top();
        }
      } finally {
        if (access.live()) {
          const outstanding = await access.receipts.read();
          if (access.live()) {
            setPending(outstanding);
            if (outstanding) {
              setEditor(undefined);
              top();
            }
          }
        }
      }
    });
  };
  const lookup = (abandon = false) => {
    if (!pending) return;
    void run(async () => {
      const ack = await checkAdmin(access, pending);
      if (!access.live()) return;
      if (ack || abandon) {
        if (abandon && !ack) await access.receipts.clear(pending.key);
        if (!access.live()) return;
        setPending(null);
        setMissing(false);
        askClear(false);
        setSuccess(!!ack);
      } else setMissing(true);
      refresh();
    });
  };
  const back = () => (editor ? setEditor(undefined) : leave());
  const list = (
    <View style={{ flex: 1, minWidth: 0, gap: 12 }}>
      {kind === 'staff' && demo ? <Label tone="muted">{t.demoStaff}</Label> : null}
      <View style={row}>
        <Button
          id="admin-new"
          label={t[createLabels[kind]]}
          icon="plus"
          primary
          disabled={!editable}
          press={() => openEditor()}
        />
        <Button
          id="admin-reload"
          label={t.refresh}
          icon="refresh"
          disabled={busy}
          press={() => {
            setEditor(undefined);
            setProblem(undefined);
            setSuccess(false);
            askClear(false);
            refresh();
            void access.receipts
              .read()
              .then((value) => {
                if (access.live()) setPending(value);
              })
              .catch(() => {
                if (access.live()) setProblem('storage');
              });
          }}
        />
      </View>
      <Field
        id="admin-search"
        label={t.search}
        value={search}
        max={80}
        editable={!busy}
        change={(value) => {
          if (value === search) return;
          cursor({});
          setPage(undefined);
          setLoading(true);
          setProblem(undefined);
          filter(value);
        }}
      />
      {loading ? <ActivityIndicator accessibilityLabel={t.loading} color={p.accent} /> : null}
      {page?.entries.map((entry) => (
        <EntryCard
          key={entry.id}
          entry={entry}
          locale={locale}
          t={t}
          disabled={!editable}
          selected={editor?.item?.id === entry.id}
          press={() => openEditor(entry)}
        />
      ))}
      {page && !page.entries.length ? <Label tone="muted">{t.empty}</Label> : null}
      {page?.nextCursor ? (
        <Button
          id="admin-more"
          label={t.more}
          icon="arrow"
          disabled={busy}
          press={() => {
            cursor({ after: page.nextCursor ?? undefined });
            setPage(undefined);
            setLoading(true);
            top();
          }}
        />
      ) : null}
      {request.after && !loading ? (
        <Button id="admin-first" label={copy[locale].back} icon="back" disabled={busy} press={refresh} />
      ) : null}
    </View>
  );

  return (
    <ScrollView
      ref={scroll}
      testID="admin-screen"
      style={{ flex: 1, backgroundColor: p.canvas }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <Top>
        <Language locale={locale} select={select} />
      </Top>
      <View style={{ alignSelf: 'center', width: '100%', maxWidth: 1120, padding: wide ? 28 : 15, gap: 16 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            borderBottomWidth: 1,
            borderBottomColor: p.line,
            paddingBottom: 13,
          }}
        >
          <Button id="admin-back" label={copy[locale].back} icon="back" small disabled={busy} press={back} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Title size={narrow ? 22 : 27}>{t.title}</Title>
            <Label tone="muted">{location}</Label>
          </View>
          {!narrow ? <Icon name="OWNER" color={p.accent} size={27} /> : null}
        </View>
        {!editor || wide ? (
          <View accessibilityRole="tablist" style={row}>
            {tabs.map((tabKind) => (
              <View key={tabKind} style={{ flexGrow: 1, flexBasis: narrow ? '44%' : 110 }}>
                <Button
                  id={`admin-tab-${tabKind}`}
                  label={t[tabKind]}
                  icon={adminIcons[tabKind]}
                  selected={kind === tabKind}
                  tab
                  disabled={busy}
                  press={() => tab(tabKind)}
                />
              </View>
            ))}
          </View>
        ) : null}
        {success ? (
          <View testID="admin-success">
            <Feedback tone="good">{demo ? t.savedDemo : t.saved}</Feedback>
          </View>
        ) : null}
        {pending ? (
          <View testID="admin-pending" style={{ gap: 8 }}>
            <Feedback tone="warn">{pendingMessage}</Feedback>
            <View style={row}>
              <Button
                id="admin-lookup"
                label={t.lookup}
                icon="refresh"
                disabled={busy}
                press={() => lookup()}
              />
              {missing && !loading && page ? (
                <Button
                  id="admin-clear"
                  label={clear ? t.clearConfirm : t.clear}
                  disabled={busy}
                  press={() => (clear ? lookup(true) : askClear(true))}
                />
              ) : null}
            </View>
          </View>
        ) : null}
        {problem ? (
          <View testID="admin-problem">
            <Feedback tone="bad">{t[problem]}</Feedback>
          </View>
        ) : null}
        <View
          style={{
            flexDirection: wide && editor ? 'row' : 'column',
            alignItems: wide && editor ? 'flex-start' : 'stretch',
            gap: 18,
          }}
        >
          {!editor || wide ? list : null}
          {editor && (
            <View
              key={editor.item?.id ?? kind}
              style={{
                flex: wide ? 1.2 : undefined,
                minWidth: 0,
                backgroundColor: p.paper,
                borderRadius: 17,
                borderWidth: 1,
                borderColor: p.line,
                padding: wide ? 19 : 14,
              }}
            >
              {kind === 'staff' ? (
                <StaffForm
                  t={t}
                  item={editor.item?.kind === 'staff' ? editor.item : undefined}
                  stations={editor.refs.stations}
                  busy={busy || pending !== null}
                  save={save}
                  inspect={top}
                  close={() => setEditor(undefined)}
                />
              ) : (
                <CatalogForm
                  t={t}
                  kind={kind}
                  item={editor.item?.kind !== 'staff' ? editor.item : undefined}
                  refs={editor.refs}
                  version={editor.version}
                  busy={busy || pending !== null}
                  save={save}
                  inspect={top}
                  close={() => setEditor(undefined)}
                />
              )}
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
