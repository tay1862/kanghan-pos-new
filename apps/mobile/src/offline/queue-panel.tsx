import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { amount, count, linePrice } from '../orders/basket';
import { Label, Tap, useDesk } from '../orders/components';
import { money, number, problemText } from '../orders/labels';
import { Icon } from '../ui';
import type { Job } from './archive';
import { canRestore } from './queue';
import { maxAge } from './storage';

const row = { flexDirection: 'row', alignItems: 'center', gap: 9 } as const;
const spread = { ...row, flexWrap: 'wrap', justifyContent: 'space-between' } as const;

function QueueCard({ job }: { job: Job }) {
  const { s, desk, t, p, locale } = useDesk();
  const [cancel, ask] = useState(false);
  const { cart, position, no, dispatch } = job;
  const { attempts, hold, at } = dispatch;
  const stamp = new Date(at);
  const time = [stamp.getHours(), stamp.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':');
  const busy = s.outbox?.current === job.id;
  const status = busy ? 'queueSending' : hold ? 'queuePaused' : attempts ? 'queueAwait' : 'queueWaiting';
  const expired = Date.now() - at >= maxAge || Date.now() < at;
  return (
    <View
      testID={`queued-${no}`}
      style={{
        borderRadius: 14,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: p.line,
        backgroundColor: p.paper,
      }}
    >
      <View style={{ backgroundColor: p.mutedSurface, padding: 9, gap: 10 }}>
        <View style={spread}>
          <Label tone={p.ink} size={19} bold>
            {position} · {number(no)}
          </Label>
          <View
            accessibilityLiveRegion="polite"
            style={{
              ...row,
              gap: 5,
              backgroundColor: p.sand,
              borderRadius: 16,
              paddingHorizontal: 10,
              paddingVertical: 5,
            }}
          >
            <Icon name={hold ? 'lock' : 'timer'} size={16} color={p.warning} />
            <Label testID={`queue-state-${no}`} bold size={13} tone={p.warning}>
              {t(status)}
            </Label>
          </View>
        </View>
        <View style={spread}>
          <Label tone={p.muted} size={14}>
            {t('queueTime')} {time} · {count(cart)} {t('count')}
          </Label>
          <Label tone={p.ink} bold size={20}>
            {money(amount(cart))}
          </Label>
        </View>
      </View>
      <View style={{ padding: 11, gap: 8 }}>
        {cart.lines.map((line) => (
          <View key={line.id} style={row}>
            <View style={{ flex: 1 }}>
              <Label bold>
                {line.product.names[locale] || line.product.name} × {line.quantity}
              </Label>
              {line.modifierSnapshot?.map(m => <Label key={m.groupId + '/' + m.optionId} tone={p.muted} size={14}>{m.groupName}: {m.optionName}</Label>)}
              {line.note ? (
                <Label tone={p.muted} size={14}>
                  {line.note}
                </Label>
              ) : null}
            </View>
            <Label bold tone={p.accent}>
              {money(linePrice(line) * line.quantity)}
            </Label>
          </View>
        ))}
        <View style={{ borderTopColor: p.line, borderTopWidth: 1, paddingTop: 10, gap: 10 }}>
          <Label size={14} tone={hold ? p.warning : p.muted}>
            {hold === 'catalog'
              ? t('update')
              : hold === 'ticket'
                ? t('conflict')
                : hold === 'expired'
                  ? t('queueExpired')
                  : hold
                    ? t('queueHeld')
                    : attempts || busy
                      ? t('queueAwait')
                      : t('queueNotice')}
          </Label>
          {busy || s.busy ? null : canRestore(job) ? (
            <Tap
              solid
              id={`queue-edit-${no}`}
              label={t('queueEdit')}
              icon="basket"
              press={() => void desk.manageJob(job, 'review')}
            />
          ) : hold === 'unknown' ? (
            <>
              <Tap
                id={`queue-check-${no}`}
                label={t('queueCheck')}
                icon="search"
                press={() => void desk.manageJob(job, 'check')}
              />
              {!expired ? (
                <Tap
                  id={`queue-retry-${no}`}
                  label={t('queueRetry')}
                  icon="refresh"
                  press={() => void desk.manageJob(job, 'retry')}
                />
              ) : null}
            </>
          ) : !hold && attempts === 0 ? (
            cancel ? (
              <>
                <Tap
                  id={`queue-cancel-${no}`}
                  label={t('queuePark')}
                  icon="bookmark"
                  press={() => void desk.manageJob(job, 'cancel')}
                />
                <Tap
                  id={`queue-keep-${no}`}
                  label={t('queueKeep')}
                  icon="timer"
                  solid
                  press={() => ask(false)}
                />
              </>
            ) : (
              <Tap id={`queue-remove-${no}`} label={t('queueRemove')} icon="back" press={() => ask(true)} />
            )
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function QueuePanel() {
  const { desk, s, t, p, locale } = useDesk();
  const box = s.outbox;
  if (!box || (!box.jobs.length && !box.sent.length && !box.fault)) return null;
  return (
    <View style={{ gap: 12 }}>
      {box.jobs.length ? (
        <View style={spread}>
          <View style={row}>
            <Icon name="queue" color={p.accent} />
            <Label size={19} bold>
              {t('orderQueue')} · {box.jobs.length}
            </Label>
          </View>
          {!box.current && box.jobs.some((j) => !j.dispatch.hold) ? (
            <Tap id="sync-queue" icon="refresh" label={t('syncNow')} press={() => void desk.syncQueue()} />
          ) : null}
        </View>
      ) : null}
      {box.fault ? (
        <Label testID="queue-fault" tone={p.warning}>
          {box.fault === 'missing' ? t('noReceipt') : problemText(locale, box.fault)}
        </Label>
      ) : null}
      {box.jobs.map((job) => (
        <QueueCard key={job.command.key} job={job} />
      ))}
      {box.sent
        .filter((sent) => !box.jobs.some((j) => j.id === sent.id) && !s.drafts?.some((d) => d.id === sent.id))
        .map((sent) => (
          <Pressable
            key={sent.batch}
            accessibilityRole="button"
            testID={`queue-sent-${sent.no}`}
            onPress={() => void desk.detail(sent.id)}
            style={({ pressed }) => ({
              ...row,
              padding: 15,
              borderRadius: 14,
              backgroundColor: p.tint,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <View
              style={{
                borderRadius: 14,
                width: 38,
                height: 38,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: p.primary,
              }}
            >
              <Icon name="check" color={p.onPrimary} />
            </View>
            <View style={{ flex: 1, gap: 3 }} accessibilityLiveRegion="polite">
              <Label size={14} tone={p.accent} bold>
                {t('queueRecent')} · {number(sent.no)}
              </Label>
              <Label bold size={17}>
                {sent.position} · {money(sent.total)}
              </Label>
              <Label size={14}>
                {sent.portions} {t('count')} · {t('follow')}
              </Label>
            </View>
            <Icon name="arrow" color={p.accent} />
          </Pressable>
        ))}
    </View>
  );
}
