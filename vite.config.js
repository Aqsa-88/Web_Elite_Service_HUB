import { defineConfig } from 'vite';

export default defineConfig({
  // ✅ GitHub Pages subfolder path — assets load correctly from /Web_Elite_Service_HUB/
  base: '/Web_Elite_Service_HUB/',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/@firebase/auth') ||
            id.includes('node_modules/firebase/auth')
          ) {
            return 'firebase-auth';
          }
          if (
            id.includes('node_modules/firebase') ||
            id.includes('node_modules/@firebase')
          ) {
            return 'firebase-vendor';
          }
        },
      },
    },
  },
});
