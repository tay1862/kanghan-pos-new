import { Pressable, View } from 'react-native';
import { Label, Search } from '../orders/components';
import { Icon, type IconName } from '../ui';
import { useStation } from './context';
import { clock } from './labels';

function Choice({
  id,
  text,
  icon,
  chosen,
  onPress,
  tab = false,
}: {
  id: string;
  text: string;
  icon?: IconName;
  chosen: boolean;
  onPress: () => void;
  tab?: boolean;
}) {
  const { p } = useStation();
  const tone = chosen ? (tab ? p.accent : p.onPrimary) : p.muted;
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityState={{ selected: chosen }}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 48,
        paddingVertical: 7,
        paddingHorizontal: 4,
        borderRadius: tab ? 0 : 8,
        borderBottomWidth: tab ? 3 : 0,
        borderBottomColor: chosen ? p.accent : 'transparent',
        backgroundColor: tab ? 'transparent' : chosen ? p.primary : p.paper,
        opacity: pressed ? 0.6 : 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 6,
      })}
    >
      {icon ? <Icon name={icon} color={tone} size={19} /> : null}
      <Label bold tone={tone} size={13}>
        {text}
      </Label>
    </Pressable>
  );
}
export function Tabs() {
  const { board, s, p, t } = useStation();
  return (
    <View style={{ backgroundColor: p.paper, borderBottomWidth: 1, borderBottomColor: p.line }}>
      <View style={{ flexDirection: 'row', width: '100%', maxWidth: 730, alignSelf: 'center' }}>
        {(['queue', 'history', 'stock'] as const).map((view) => (
          <Choice
            key={view}
            tab
            id={`view-${view}`}
            icon={view}
            chosen={view === s.filters.view}
            text={t(view)}
            onPress={() => void board.change(view)}
          />
        ))}
      </View>
    </View>
  );
}
export function Filters() {
  const { board, s, p, t, order, c, wide } = useStation();
  const { filters: f, readAt } = s,
    history = f.view === 'history';
  const time = s.page?.asOf ?? readAt;
  const pending = s.page?.counts.pending ?? 0;
  const preparing = s.page?.counts.preparing ?? 0;
  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: wide ? 'row' : 'column', alignItems: 'stretch', gap: 6 }}>
        <View style={{ flex: wide ? 1 : undefined }}>
          <Search
            key={f.view + String(s.active?.id) + f.search}
            label={order(f.view === 'stock' ? 'findFood' : 'findTicket')}
            value={f.search}
            go={(search) => void board.filter({ search })}
          />
        </View>
        {f.view === 'stock' ? null : (
          <View
            style={{
              flexDirection: 'row',
              flex: wide ? 1.2 : undefined,
              gap: 3,
              backgroundColor: p.paper,
              borderRadius: 9,
              borderColor: p.line,
              borderWidth: 1,
              padding: 2,
            }}
          >
            {history
              ? (['READY', 'CANCELLED'] as const).map((status) => (
                  <Choice
                    key={status}
                    id={`filter-${status}`}
                    text={order(status === 'READY' ? 'ready' : 'canceled')}
                    chosen={f.status === status}
                    onPress={() => void board.filter({ status })}
                  />
                ))
              : ([undefined, 'PENDING', 'PREPARING'] as const).map((status) => (
                  <Choice
                    key={status ?? 'all'}
                    id={`filter-${status ?? 'all'}`}
                    chosen={f.status === status}
                    text={`${status ? c[status] : order('all')} ${status === 'PENDING' ? pending : status === 'PREPARING' ? preparing : pending + preparing}`}
                    onPress={() => void board.filter({ status })}
                  />
                ))}
          </View>
        )}
      </View>
      {history ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(['24h', '7d', 'all'] as const).map((window) => (
            <Choice
              key={window}
              id={`window-${window}`}
              text={window === 'all' ? order('all') : t(window === '24h' ? 'today' : 'week')}
              chosen={f.window === window}
              onPress={() => void board.filter({ window })}
            />
          ))}
        </View>
      ) : null}
      {time && !s.problem ? (
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: 7, paddingHorizontal: 4 }}>
          <Icon name="refresh" color={p.muted} size={14} />
          <Label size={13} tone={p.muted}>
            {t('updated')} {clock(time)}
          </Label>
        </View>
      ) : null}
    </View>
  );
}
