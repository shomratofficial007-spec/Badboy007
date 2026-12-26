import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { colors } from './theme/tokens';

type Props = {
  values: number[];
  active?: boolean;
  color?: string;
  height?: number;
};

export function WaveBars({
  values,
  active = false,
  color = colors.accent,
  height = 28,
}: Props) {
  const anims = useRef(values.map(() => new Animated.Value(0.3))).current;

  useEffect(() => {
    if (!active) {
      anims.forEach((a) =>
        Animated.timing(a, {
          toValue: 0.25,
          duration: 280,
          useNativeDriver: false,
        }).start()
      );
      return;
    }

    const loops = anims.map((a, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(a, {
            toValue: values[i] ?? 0.6,
            duration: 320 + i * 40,
            useNativeDriver: false,
          }),
          Animated.timing(a, {
            toValue: 0.2 + (values[i] ?? 0.5) * 0.3,
            duration: 280 + i * 30,
            useNativeDriver: false,
          }),
        ])
      )
    );

    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [active, values, anims]);

  return (
    <View style={[styles.row, { height }]}>
      {anims.map((a, i) => (
        <Animated.View
          key={i}
          style={[
            styles.bar,
            {
              backgroundColor: color,
              height: a.interpolate({
                inputRange: [0, 1],
                outputRange: [3, height],
              }),
              opacity: active ? 1 : 0.35,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  bar: {
    width: 3,
    borderRadius: 2,
  },
});
