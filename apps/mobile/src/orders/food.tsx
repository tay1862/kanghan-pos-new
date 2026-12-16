import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Icon } from '../ui';

function Lime({ at }: { at: string }) {
  return (
    <G transform={at}>
      <Circle r={12} fill="#539344" />
      <Circle r={10} fill="#e3f093" />
      <Path d="M-9 0H9M0-9V9M-6-6L6 6M-6 6L6-6" stroke="#fffbc0" strokeWidth="1.5" />
    </G>
  );
}
function Basil({ at }: { at: string }) {
  return (
    <G transform={at}>
      <Path d="M0 0Q-16 4-19-10Q-7-13 0 0M-1 0Q-12-10-5-19Q4-16-1 0" fill="#2b7940" />
      <Path d="M-2 2Q5-13 19-8Q13 5-2 2" fill="#58a34c" />
      <Path d="M-13-7L0 1L12-5M0 1L-5-13" fill="none" stroke="#aad56e" strokeWidth="1.1" />
    </G>
  );
}
function Shrimp({ at }: { at: string }) {
  return (
    <G transform={at}>
      <Path
        d="M11 0Q6-8-2-6Q-16 1-2 8Q5 12 11 4"
        fill="none"
        stroke="#c35221"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <Path
        d="M11-2Q6-10-2-8Q-16-1-2 6Q5 10 11 3"
        fill="none"
        stroke="#ff8640"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <Path d="M-6-9L-3-4M-12-2L-5 0M-10 5L-5 3M0 11L1 5" stroke="#ffce8d" strokeWidth="2.5" />
      <Path d="M9 6L18 0L18 8L11 10Z" fill="#d2451c" />
    </G>
  );
}
function Drink({ id }: { id: string }) {
  const coffee = id === 'coffee',
    lime = id === 'lemon';
  return (
    <G>
      <Ellipse cx="81" cy="89" rx="37" ry="6" fill="#855334" opacity=".17" />
      <Path d="M53 24L60 83Q80 94 101 83L108 24Z" fill="#fffdf0" stroke="#d6c7b5" strokeWidth="2" />
      <Path d="M56 29L63 80Q80 89 98 80L105 29Z" fill={coffee ? '#9d5825' : lime ? '#abd454' : '#fda52b'} />
      <Path d="M56 28L60 53Q81 61 102 51L105 27Z" fill={coffee ? '#532717' : lime ? '#79a849' : '#e96a1b'} />
      <Ellipse cx="80" cy="28" rx="26" ry="7.5" fill={coffee ? '#44241b' : lime ? '#cbde63' : '#ffb834'} />
      <Path
        d="M87 47L98 10L113 6"
        stroke="#13665a"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="5"
      />
      {[
        [-10, 0],
        [3, -4],
        [16, 2],
        [-4, 17],
        [11, 28],
      ].map(([x, y]) => (
        <Rect
          key={x}
          x={x + 74}
          y={y + 21}
          width={12}
          height={13}
          rx="3"
          fill="#fff"
          opacity=".46"
          transform={`rotate(14 ${x + 79} ${y + 26})`}
        />
      ))}
      <Path d="M60 37L65 75M96 60L94 74" stroke="white" opacity=".66" strokeLinecap="round" strokeWidth="3" />
      {!coffee ? (
        <>
          <Lime at="translate(55 29) scale(1.3)" />
          <Basil at="translate(76 25) rotate(-15) scale(.73)" />
        </>
      ) : null}
    </G>
  );
}
const grains = Array.from({ length: 66 }, (_, i) => {
  const r = Math.sqrt(i / 66);
  return { x: 80 + 42 * r * Math.cos(i * 2.4), y: 48 + 24 * r * Math.sin(i * 2.4), angle: 37 * i };
});
const veg = ['#e75b28', '#ffcf51', '#378744', '#f7edbb', '#71a945', '#fb9938'];
function Plate({ id }: { id: string }) {
  const soup = id === 'soup' || id === 'noodles',
    white = id === 'sticky' || id === 'plain',
    salad = id === 'salad';
  const chicken = id === 'chicken',
    larb = id === 'larb' || id === 'beef';
  const base = white
    ? '#f3e4bc'
    : soup
      ? '#8f572a'
      : salad
        ? '#c7cf62'
        : larb
          ? '#ab5224'
          : chicken
            ? '#f3d297'
            : '#ecac44';
  return (
    <G>
      <Ellipse cx={81} cy={62} rx="63" ry="31" fill="#693926" opacity=".16" />
      <Path d="M18 47Q21 89 80 91Q139 89 142 47" fill="#c5ac88" />
      <Ellipse cx="80" cy="48" rx="63" ry="38" fill="#fffdf3" />
      <Ellipse cx="80" cy="48" rx="58" ry="34" fill="#f5eddb" stroke="#d5bea2" strokeWidth="1.3" />
      <Ellipse
        cx="80"
        cy="48"
        rx="52"
        ry="30"
        fill={base}
        stroke={soup ? '#79401f' : '#eedec1'}
        strokeWidth="2"
      />
      <Ellipse
        cx="83"
        cy="43"
        rx="42"
        ry="24"
        fill={soup ? '#ab6c2a' : white ? '#fff5db' : salad ? '#efdb76' : larb ? '#ba6736' : '#faca6b'}
      />
      {grains.map(({ x, y, angle }, i) => (
        <Path
          key={angle}
          transform={`translate(${x} ${y}) rotate(${angle})`}
          d={salad ? 'M-11 0Q0 4 11-1' : soup ? 'M-6 0H6' : larb ? 'M-3 0H3' : 'M-2 0L2 0'}
          fill="none"
          strokeLinecap="round"
          strokeWidth={larb ? 6 : salad ? 3 : 3.5}
          stroke={
            white
              ? i % 2
                ? '#fffcee'
                : '#ead8ac'
              : salad && i % 4
                ? '#fff2ab'
                : larb && i % 3
                  ? '#e18d48'
                  : soup && i % 3
                    ? '#ffe895'
                    : veg[i % 6]
          }
        />
      ))}
      {chicken
        ? [0, 1, 2, 3].map((n) => (
            <G key={n} transform={`translate(${43 + n * 23} ${n % 2 ? 52 : 42}) rotate(24)`}>
              <Path d="M-10-13Q2-27 11-14Q17 0 6 12L4 22H-4L-7 9Q-16-2-10-13" fill="#a84217" />
              <Path d="M-10-11Q2-26 10-13Q15 1 3 10Q-13 4-10-11" fill="#eb7b1a" />
              <Path d="M-6-11L4-14M-4-3L7-7M-3 4L6 0" stroke="#ffba40" strokeWidth="3" strokeLinecap="round" />
            </G>
          ))
        : null}
      {id === 'egg' ? (
        <>
          <Ellipse cx="76" cy="45" rx="28" ry="19" fill="#fffcef" />
          <Ellipse cx="75" cy="45" rx="13" ry="11" fill="#ffab12" />
        </>
      ) : null}
      {id === 'rice' ? (
        <>
          <Shrimp at="translate(65 36) rotate(-33)" />
          <Shrimp at="translate(93 48) rotate(132)" />
          <Shrimp at="translate(61 58) rotate(49) scale(.76)" />
        </>
      ) : null}
      {salad || larb || soup ? (
        <>
          {[
            [58, 34],
            [99, 58],
            [72, 63],
          ].map(([x, y]) => (
            <G key={x}>
              <Circle cx={x} cy={y} r={7} fill="#cf3520" />
              <Circle cx={x - 2} cy={y - 2} r={3} fill="#ff8c56" />
            </G>
          ))}
          <Path d="M50 53Q58 39 87 37Q75 47 50 53M84 29Q107 25 114 49Q103 38 84 29" fill="#db311c" />
        </>
      ) : null}
      <Basil at="translate(110 34) rotate(35) scale(.95)" />
      {!white ? <Lime at="translate(123 62) rotate(25) scale(.87)" /> : null}
    </G>
  );
}
export const Food = memo(function Food({ id, small = false }: { id?: string; small?: boolean }) {
  const drink = ['coffee', 'tea', 'lemon', 'juice'].includes(id ?? '');
  const bg = drink
    ? '#F6E6CF'
    : ['salad', 'larb', 'egg'].includes(id ?? '')
      ? '#E3ECD7'
      : ['chicken', 'rice'].includes(id ?? '')
        ? '#F9E3CA'
        : '#F1E8D7';
  return (
    <View
      style={{
        backgroundColor: bg,
        borderRadius: small ? 12 : 13,
        alignItems: 'center',
        justifyContent: 'center',
        width: small ? 54 : '100%',
        height: small ? 52 : 110,
      }}
    >
      {id ? (
        <Svg width="100%" height="100%" viewBox="0 0 160 100">
          {drink ? <Drink id={id} /> : <Plate id={id} />}
        </Svg>
      ) : (
        <Icon name="STAFF" color="#856237" size={small ? 24 : 42} />
      )}
    </View>
  );
});
