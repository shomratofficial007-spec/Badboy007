import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { colors } from './theme/tokens';

type Props = {
  active?: boolean;
  gender?: 'female' | 'male' | 'neutral';
  size?: number;
};

export function VoiceOrb({ active = false, gender = 'neutral', size = 52 }: Props) {
  const pulse = useRef(new Animated.Value(1)).current;
  const glow = useRef(new Animated.Value(0.3)).current;

  const tint =
    gender === 'female'
      ? colors.female
      : gender === 'male'
        ? colors.male
        : colors.accent;

  useEffect(() => {
    if (!active) {
      Animated.parallel([
        Animated.timing(pulse, { toValue: 1, duration: 200, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.25, duration: 200, useNativeDriver: true }),
      ]).start();
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          Animated.timing(pulse, {
            toValue: 1.12,
            duration: 700,
            useNativeDriver: true,
          }),
          Animated.timing(glow, {
            toValue: 0.7,
            duration: 700,
            useNativeDriver: true,
          }),
        ]),
        Animated.parallel([
          Animated.timing(pulse, {
            toValue: 1,
            duration: 700,
            useNativeDriver: true,
          }),
          Animated.timing(glow, {
            toValue: 0.35,
            duration: 700,
            useNativeDriver: true,
          }),
        ]),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse, glow]);

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Animated.View
        style={[
          styles.glow,
          {
            backgroundColor: tint,
            opacity: glow,
            transform: [{ scale: pulse }],
            width: size * 1.35,
            height: size * 1.35,
            borderRadius: size,
          },
        ]}
      />
      <View
        style={[
          styles.core,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.elevated,
            borderColor: tint,
          },
        ]}
      >
        <View
          style={[
            styles.dot,
            { backgroundColor: tint, width: size * 0.28, height: size * 0.28 },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  glow: {
    position: 'absolute',
  },
  core: {
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    borderRadius: 99,
  },
});
