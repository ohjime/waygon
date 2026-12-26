// Plain Expo Go never needs a Firebase app. Supply only the client files for
// platforms you build natively. Service-account credentials stay on Go.
module.exports = ({ config }) => {
  const android = process.env.WAYGON_FIREBASE_ANDROID
  const ios = process.env.WAYGON_FIREBASE_IOS
  if (!android && !ios) return config
  return {
    ...config,
    ...(android && {
      android: {
        ...config.android,
        googleServicesFile: android,
        permissions: [
          ...new Set([...(config.android?.permissions ?? []), 'android.permission.POST_NOTIFICATIONS']),
        ],
      },
    }),
    ...(ios && {
      ios: {
        ...config.ios,
        googleServicesFile: ios,
        entitlements: {
          ...config.ios?.entitlements,
          'aps-environment': process.env.WAYGON_APNS_ENV === 'production' ? 'production' : 'development',
        },
      },
    }),
    extra: { ...config.extra, waygonPush: { ios: !!ios, android: !!android } },
    plugins: [
      ...(config.plugins ?? []),
      '@react-native-firebase/app',
      [
        '@react-native-firebase/messaging',
        android ? { android: { notificationIcon: 'notification_icon' } } : {},
      ],
      ...(android ? ['./dev/notification-icon.cjs'] : []),
      ...(ios ? [['expo-build-properties', { ios: { useFrameworks: 'static' } }]] : []),
    ],
  }
}
