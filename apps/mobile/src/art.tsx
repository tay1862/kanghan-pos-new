import Svg, { Circle, G, Path } from 'react-native-svg';

function Petals() {
  return (
    <G fill="#FF783D">
      {[0, 90, 180, 270].map((angle) => (
        <Path key={angle} transform={`rotate(${angle} 20 20)`} d="M19.3 19C9 20 5 12 7 3.5Q21 3 19.3 19" />
      ))}
      <Circle cx={20} cy={20} r={2.1} />
    </G>
  );
}
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <Svg viewBox="0 0 40 40" width={size} height={size} accessible={false} aria-hidden={true}>
      <Petals />
    </Svg>
  );
}
