jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
)
jest.mock('expo-crypto', () => ({ randomUUID: () => require('node:crypto').randomUUID() }))
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  getForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  getCurrentPositionAsync: jest.fn(),
}))
jest.mock('expo-symbols', () => ({ SymbolView: () => null }))
jest.mock('react-native-maps', () => {
  const React = require('react')
  const { View } = require('react-native')
  const camera = { fitToCoordinates: jest.fn(), setCamera: jest.fn(), mounted: jest.fn(), removed: jest.fn() }
  return {
    __esModule: true,
    camera,
    PROVIDER_GOOGLE: 'google',
    default: React.forwardRef(function MapView(props, ref) {
      React.useImperativeHandle(ref, () => camera, [])
      React.useEffect(() => {
        camera.mounted()
        return () => camera.removed()
      }, [])
      return React.createElement(View, { ...props, testID: 'native-map' })
    }),
    Marker: (props) => React.createElement(View, { ...props, testID: 'native-' + props.identifier }),
  }
})
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(async () => {}) }))
jest.mock('expo-glass-effect', () => ({
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
  GlassView: require('react-native').View,
}))
jest.mock('@react-native-segmented-control/segmented-control', () => {
  const React = require('react')
  const { View, Pressable, Text } = require('react-native')
  return function SegmentedControl({ values, onChange, selectedIndex }) {
    return React.createElement(
      View,
      {},
      values.map((text, index) =>
        React.createElement(
          Pressable,
          {
            key: text,
            accessibilityRole: 'tab',
            accessibilityState: { selected: selectedIndex === index },
            onPress: () => onChange({ nativeEvent: { selectedSegmentIndex: index } }),
          },
          React.createElement(Text, {}, text),
        ),
      ),
    )
  }
})
