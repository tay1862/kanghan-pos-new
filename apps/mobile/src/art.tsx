import Svg, { G, Path } from 'react-native-svg';

export const vane = 'M32 26v-7.5C32 11.1 38 5 45.5 5H55L45.7 17.3a24 24 0 0 1-10.3 7.8z';
export const rotorColor = '#FF783D';

export function Mark({ size = 32, color = rotorColor }: { size?: number; color?: string }) {
  return (
    <Svg viewBox="0 0 64 64" width={size} height={size} accessible={false} aria-hidden={true}>
      <G fill={color}>
        {[0, 90, 180, 270].map((angle) => (
          <Path key={angle} transform={`rotate(${angle} 32 32)`} d={vane} />
        ))}
      </G>
    </Svg>
  );
}
