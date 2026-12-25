import { Drafts, MissingList } from '../offline/panels';
import { cashText } from '../checkout/labels';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Action, Badge, BottomBar, Icon } from '../ui';
import { Field, Filters, Label, Panel, Search, Tap, useDesk } from './components';
import type { Filter } from './gateway';
import { money, number } from './labels';

export function TicketList() {
  const { desk, s, t, c, p } = useDesk();
  const merge = s.page === 'merge';
  const list = s.list;
  const historical = s.query.status === 'CLOSED' && desk.owner && !merge;
  const [date, setDate] = useState(s.query.date ?? '');
  const dateValid = date === '' || (/^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date);
  if (!list)
    return (
      <>
        <Drafts />
        <MissingList />
      </>
    );
  const offline = !!s.cachedAt;
  if (!list.businessDay && !historical)
    return (
      <>
        <Drafts />
        <Panel>
          <Label>{t('closed')}</Label>
          {desk.owner && !offline ? (
            <Action testID="day" icon="branch" label={t('day')} onPress={() => desk.show('day')} />
          ) : null}
          {desk.owner && !offline ? (
            <Action testID="closed-history" secondary icon="history" label={t('closedHistory')}
              onPress={() => { setDate(''); void desk.tickets({ status: 'CLOSED' }); }} />
          ) : null}
          <Tap id="reload" label={c.refresh} icon="refresh" press={() => void desk.tickets()} />
        </Panel>
      </>
    );
  const options: Filter[] = ['OPEN', 'READY', 'BILL_REQUESTED', 'CHECKOUT'];
  if (desk.owner && !merge && !offline) options.push('CLOSED');
  const rows = merge
    ? list.tickets.filter((ticket) => ticket.id !== s.ticket?.id && ticket.status !== 'CHECKOUT')
    : list.tickets;
  return (
    <>
      <Drafts />
      {merge ? (
        <Label bold size={18}>
          {t('destination')}
        </Label>
      ) : null}
      {historical ? (
        <>
          <Label bold size={19}>{t('closedHistory')}</Label>
          <Panel>
            <Field id="history-date" title={t('businessDate')} value={date} set={setDate}
              max={10} placeholder="YYYY-MM-DD" />
            <Action testID="history-date-apply" secondary icon="search" label={t('applyDate')}
              disabled={!dateValid || s.busy}
              onPress={() => void desk.tickets({ ...s.query, date: date || undefined })} />
            <Tap id="history-all-dates" icon="refresh" label={t('allDates')}
              press={() => { setDate(''); void desk.tickets({ ...s.query, date: undefined }); }} />
          </Panel>
          <Tap id="history-open-tickets" icon="back" label={t('openTickets')}
            press={() => { setDate(''); void desk.tickets(); }} />
        </>
      ) : null}
      <Search
        value={s.query.search}
        label={t(historical ? 'findReceipt' : 'findTicket')}
        go={(search) => void desk.tickets({ ...s.query, search }, merge)}
      />
      {!historical ? <Filters
        active={s.query.status}
        options={options
          .filter((id) => !merge || id !== 'CHECKOUT')
          .map((id) => ({ id, name: id === 'READY' ? t('ready') : c[id] }))}
        choose={(status) => void desk.tickets({ ...s.query, date: undefined, status: status as Filter | undefined }, merge)}
      /> : null}
      {rows.length === 0 ? (
        <Panel>
          <Label tone={p.muted}>{t('noMatch')}</Label>
        </Panel>
      ) : null}
      {rows.map((ticket) => (
        <Pressable
          key={ticket.id}
          testID={`ticket-${ticket.ticketNo}`}
          accessibilityRole="button"
          onPress={() => (merge ? desk.preview('merge', ticket) : void desk.detail(ticket.id))}
          style={({ pressed }) => ({
            borderBottomWidth: 1,
            borderColor: p.line,
            minHeight: 65,
            paddingHorizontal: 3,
            paddingVertical: 7,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <View style={{ minWidth: 0, flex: 1, gap: 1 }}>
            <Label bold size={16}>
              {ticket.position}
            </Label>
            <Label size={12} tone={p.muted}>
              {[
                number(ticket.ticketNo),
                historical ? ticket.businessDate : undefined,
                ticket.guestName,
                ticket.guestCount ? `${t('people')} ${ticket.guestCount}` : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Label>
            {ticket.samePositionCount > 1 ? (
              <Label size={12} tone={p.warning}>
                {t('same')} ×{ticket.samePositionCount}
              </Label>
            ) : null}
          </View>
          <View style={{ alignItems: 'flex-end', maxWidth: '52%' }}>
            <Label bold size={15}>
              {money(ticket.itemSubtotalLak)}
            </Label>
            <Label size={12} tone={p.muted}>
              {t('ready')} {ticket.readyCount}/{ticket.portionCount}
            </Label>
            <Badge
              text={
                ticket.status === 'MERGED'
                  ? t('merged')
                  : ticket.status === 'CANCELLED'
                    ? t('canceled')
                    : c[ticket.status]
              }
              gold={ticket.status === 'BILL_REQUESTED'}
            />
          </View>
          <Icon name="arrow" color={p.muted} size={16} />
        </Pressable>
      ))}
      {list.nextCursor ? (
        <Tap id="more" label={t('more')} icon="down" press={() => void desk.tickets(s.query, merge, true)} />
      ) : null}
    </>
  );
}
export function Entry() {
  const { desk, s, t, c, p } = useDesk();
  const [position, set] = useState(''),
    [guests, setGuests] = useState(''),
    [name, setName] = useState(''),
    [note, setNote] = useState('');
  const [details, showDetails] = useState(false);
  const isNew = s.page === 'new';
  if (s.page === 'day')
    return (
      <Panel>
        <Field
          id="float"
          title={t('float')}
          numeric
          value={guests}
          set={setGuests}
          placeholder="0"
          max={16}
        />
        <Action testID="open-day" icon="branch" label={t('day')} onPress={() => void desk.openDay(guests)} />
      </Panel>
    );
  if (s.page === 'void' && s.unit)
    return (
      <Panel>
        <Label bold size={18}>
          {s.unit.name} · {money(s.unit.unitPriceLak)}
        </Label>
        <Field id="reason" title={`${t('reason')} *`} value={note} set={setNote} max={250} />
        <Tap
          id="void-preview"
          icon="trash"
          label={t('void')}
          warn
          press={() => desk.preview('void', undefined, note)}
        />
      </Panel>
    );
  if (s.duplicate)
    return (
      <Panel>
        <Label bold size={17} tone={p.warning}>
          {t('same')} · {number(s.duplicate)}
        </Label>
        <Label>{position}</Label>
        <Action testID="duplicate" icon="check" label={t('anyway')} onPress={() => void desk.duplicate()} />
        <Action testID="change" secondary icon="back" label={c.back} onPress={() => desk.cancelDuplicate()} />
      </Panel>
    );
  return (
    <Panel>
      <Field id="position" title={`${t('position')} *`} value={position} set={set} />
      {isNew ? (
        <>
          <Field id="guests" title={t('people')} value={guests} set={setGuests} numeric max={3} />
          <Tap
            id="ticket-fields"
            label={t('moreDetails')}
            icon={details ? 'close' : 'note'}
            press={() => showDetails(!details)}
          />
          {details ? (
            <>
              <Field id="guest-name" title={t('guest')} value={name} set={setName} />
              <Field id="ticket-note" title={t('note')} value={note} set={setNote} max={250} />
            </>
          ) : null}
        </>
      ) : null}
      <Action
        testID="save"
        icon={isNew ? 'plus' : 'move'}
        label={isNew ? t('new') : t('move')}
        disabled={!position.trim() || s.busy}
        onPress={() => void desk.savePosition(position, guests, name, note)}
      />
    </Panel>
  );
}

export function Ticket() {
  const { desk, s, t, p, c, locale } = useDesk();
  const row = s.ticket;
  if (!row) return null;
  if (row.mergedInto)
    return (
      <Panel>
        <Label>
          {t('merged')} {row.mergeTarget?.position}
        </Label>
        <Tap
          id="destination"
          label={t('follow')}
          icon="arrow"
          press={() => void desk.detail(row.mergedInto ?? '')}
        />
      </Panel>
    );
  const live = !s.cachedAt;
  const open = row.status === 'OPEN' || row.status === 'BILL_REQUESTED';
  return (
    <>
      <View style={{ backgroundColor: p.mutedSurface, padding: 11, borderRadius: 12, gap: 5 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Label tone={p.muted}>{t('subtotal')}</Label>
          <Label tone={p.accent} bold>
            {row.status === 'CLOSED'
              ? c.CLOSED
              : open
                ? row.status === 'OPEN'
                  ? c.OPEN
                  : c.BILL_REQUESTED
                : t('locked')}
          </Label>
        </View>
        <Label testID="subtotal" size={22} tone={p.ink} bold>
          {money(row.itemSubtotalLak)}
        </Label>
        <Label tone={p.muted}>
          {[row.guestName, row.guestCount ? `${t('people')} ${row.guestCount}` : '', row.note]
            .filter(Boolean)
            .join(' · ') || row.position}
        </Label>
      </View>
      <View
        style={{
          flexDirection: 'row',
          gap: 8,
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Label bold size={17}>
          {t('ready')} {row.readyCount}/{row.portionCount}
        </Label>
        <Tap id="reload" label={c.refresh} icon="refresh" press={() => void desk.detail(row.id)} />
      </View>
      {!row.portions.length ? (
        <Panel>
          <Label>{t('empty')}</Label>
        </Panel>
      ) : null}
      {row.portions.map((unit, index) => (
        <View
          key={unit.unitId}
          style={{ borderBottomWidth: 1, borderColor: p.line, gap: 5, paddingVertical: 8 }}
        >
          <View testID="portion" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            {unit.batchOrdinal ? (
              <View
                style={{
                  backgroundColor: p.mutedSurface,
                  borderRadius: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                }}
              >
                <Label bold size={12}>
                  {String(unit.batchOrdinal).padStart(2, '0')}
                </Label>
              </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Label bold size={16}>
                {unit.names[locale] || unit.name}
              </Label>
              <Label size={13} tone={p.muted}>
                {unit.destinationStationName} · {money(unit.unitPriceLak)}
              </Label>
              {unit.modifiers?.map(m => <Label key={`${m.groupId}/${m.optionId}`} size={14} tone={p.warning}>{m.groupName}: {m.optionName}</Label>)}
              {unit.note ? (
                <Label size={14} tone={p.warning}>
                  {unit.note}
                </Label>
              ) : null}
            </View>
          </View>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Badge
              text={
                unit.status === 'READY'
                  ? t('ready')
                  : unit.status === 'CANCELLED'
                    ? t('canceled')
                    : c[unit.status]
              }
              gold={unit.status === 'PENDING'}
            />
            {live && open && unit.status === 'PENDING' ? (
              <Tap
                id={`void-${index}`}
                icon="trash"
                warn
                label={t('void')}
                press={() => desk.show('void', unit)}
              />
            ) : null}
          </View>
        </View>
      ))}
      {open && live ? (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <View style={{ flexGrow: 1 }}>
              <Tap id="move" label={t('move')} icon="move" press={() => desk.show('move')} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Tap id="merge" label={t('merge')} icon="merge" press={() => void desk.tickets({}, true)} />
            </View>
          </View>
          {row.status === 'OPEN' ? (
            <Action
              testID="request-bill"
              icon="bill"
              secondary
              label={t('bill')}
              onPress={() => desk.preview('bill')}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

export function TicketActions() {
  const { desk, s, t, locale, checkout } = useDesk();
  if (s.page === 'tickets' && s.list?.businessDay && !s.cachedAt && s.query.status !== 'CLOSED')
    return (
      <BottomBar>
        <Action
          testID="create"
          icon="plus"
          label={t('new')}
          disabled={s.busy}
          onPress={() => desk.create()}
        />
      </BottomBar>
    );
  const ticket = s.ticket;
  if (s.page !== 'detail' || !ticket || ticket.mergedInto) return null;
  const open = ticket.status === 'OPEN' || ticket.status === 'BILL_REQUESTED';
  const canCollect =
    !s.cachedAt && ticket.portionCount > 0 && ticket.status !== 'CANCELLED' ? checkout : undefined;
  if (!open && !canCollect) return null;
  return (
    <BottomBar>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {open ? (
          <View style={{ flexGrow: 1, flexBasis: 125 }}>
            <Action
              testID="menu"
              icon="plus"
              label={t('addFood')}
              disabled={s.busy}
              secondary={!!canCollect && ticket.status === 'BILL_REQUESTED'}
              onPress={() => void desk.menu()}
            />
          </View>
        ) : null}
        {canCollect ? (
          <View style={{ flexGrow: 1, flexBasis: 125 }}>
            <Action
              testID="checkout"
              icon="wallet"
              disabled={s.busy}
              secondary={ticket.status === 'OPEN'}
              label={cashText(locale)(ticket.status === 'CLOSED' ? 'history' : 'title')}
              onPress={canCollect}
            />
          </View>
        ) : null}
      </View>
    </BottomBar>
  );
}
