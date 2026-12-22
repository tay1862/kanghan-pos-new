import { View } from 'react-native';
import { Search } from '../orders/components';
import { Tab } from '../ui';
import { useStation } from './context';

export function Tabs() {
  const { board, s, p, t } = useStation();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        width: '100%',
        maxWidth: 730,
        alignSelf: 'center',
        borderBottomWidth: 1,
        borderColor: p.line,
      }}
    >
      {(['queue', 'history', 'stock'] as const).map((view) => (
        <Tab
          key={view}
          id={`view-${view}`}
          label={t(view)}
          icon={view}
          grow
          selected={s.filters.view === view}
          press={() => void board.change(view)}
        />
      ))}
    </View>
  );
}

export function Filters({ showSearch }: { showSearch: boolean }) {
  const { board, s, p, t, order, c } = useStation();
  const f = s.filters;
  const history = f.view === 'history';
  const queue = f.view === 'queue';
  const counts = s.page?.counts;
  return (
    <View style={{ gap: 4 }}>
      {showSearch || f.search ? (
        <Search
          key={`${f.view}/${s.active?.id}/${f.search}`}
          label={order(f.view === 'stock' ? 'findFood' : 'findTicket')}
          value={f.search}
          go={(search) => void board.filter({ search })}
        />
      ) : null}
      {queue ? (
        <View
          accessibilityRole="tablist"
          style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: p.line }}
        >
          {([undefined, 'PENDING', 'PREPARING'] as const).map((status) => {
            const label = status ? c[status] : order('all');
            const n =
              status === 'PENDING'
                ? (counts?.pending ?? 0)
                : status === 'PREPARING'
                  ? (counts?.preparing ?? 0)
                  : (counts?.pending ?? 0) + (counts?.preparing ?? 0);
            return (
              <Tab
                key={status ?? 'all'}
                id={`filter-${status ?? 'all'}`}
                label={`${label} ${n}`}
                grow
                selected={f.status === status}
                press={() => void board.filter({ status })}
              />
            );
          })}
        </View>
      ) : null}
      {history ? (
        <>
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: p.line }}
          >
            {(['READY', 'CANCELLED'] as const).map((status) => (
              <Tab
                key={status}
                id={`filter-${status}`}
                label={order(status === 'READY' ? 'ready' : 'canceled')}
                grow
                selected={f.status === status}
                press={() => void board.filter({ status })}
              />
            ))}
          </View>
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: p.line }}
          >
            {(['24h', '7d', 'all'] as const).map((window) => (
              <Tab
                key={window}
                id={`window-${window}`}
                label={window === 'all' ? order('all') : t(window === '24h' ? 'today' : 'week')}
                grow
                selected={f.window === window}
                press={() => void board.filter({ window })}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}
