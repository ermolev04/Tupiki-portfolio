import React, { useEffect, useRef } from 'react';
import { Animated, Pressable } from 'react-native';

export default function ScreenTransition({ children }) {
  const opacity = useRef(new Animated.Value(0)).current, translateY = useRef(new Animated.Value(12)).current;
  useEffect(() => { Animated.parallel([Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    Animated.timing(translateY, { toValue: 0, duration: 180, useNativeDriver: true })]).start(); }, []);
  return h(Animated.View, { style: { flex: 1, opacity, transform: [{ translateY }] } }, children);
}
export function AnimatedPressable({ children, style, onPress, ...props }) {
  const scale = useRef(new Animated.Value(1)).current;
  return h(Pressable, { ...props, style, onPress, onPressIn: () => Animated.spring(scale, { toValue: 0.96, useNativeDriver: true }).start(),
    onPressOut: () => Animated.spring(scale, { toValue: 1, useNativeDriver: true }).start() },
    h(Animated.View, { style: { transform: [{ scale }] } }, children));
}
const h = React.createElement;
