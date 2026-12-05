const production = process.env.EAS_BUILD_PROFILE === 'production';
const localApi = process.env.EXPO_PUBLIC_API_URL?.startsWith('http://') &&
  !['production', 'preview'].includes(process.env.EAS_BUILD_PROFILE);

if (production) {
  const url = new URL(process.env.EXPO_PUBLIC_API_URL || 'http://localhost');
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') ||
      /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.)|\.(?:local|test|internal)$/.test(url.hostname)) {
    throw new Error('Set EXPO_PUBLIC_API_URL to the public HTTPS backend in the EAS production environment.');
  }
}

export default {
  name: 'Dukaan Khata',
  slug: 'dukaan-khata',
  version: '1.0.0',
  icon: './assets/app-icon.png',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  android: {
    package: 'com.dukaankhata.mobile',
    softwareKeyboardLayoutMode: 'resize',
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#172B23' }
  },
  ios: {
    bundleIdentifier: 'com.dukaankhata.mobile',
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    ...((localApi || production) && { infoPlist: {
      NSAppTransportSecurity: production
        ? { NSAllowsArbitraryLoads: false, NSExceptionDomains: {} }
        : { NSAllowsArbitraryLoads: true }
    } })
  },
  plugins: ['expo-secure-store', ['expo-notifications', {
    icon: './assets/notification-icon.png', color: '#B8F360', defaultChannel: 'ledger'
  }], 'expo-sqlite', 'expo-background-task', ['expo-speech-recognition', {
    microphonePermission: 'Allow Dukaan Khata to hear your ledger entry.',
    speechRecognitionPermission: 'Allow Dukaan Khata to turn your ledger entry into text.'
  }], ...((localApi || production) ? [['expo-build-properties', { android: { usesCleartextTraffic: Boolean(localApi) } }]] : [])]
};
