import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.kalki.rahu',
  appName: 'Rahu',
  webDir: 'dist',
  server: { androidScheme: 'https' },
};

export default config;