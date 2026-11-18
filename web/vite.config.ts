import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Two pages: the patient app (index.html) and the front-desk console (desk.html).
// In development, API and SMART Health Link calls go to the server on port 3000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000', '/shl': 'http://localhost:3000' }
  },
  build: {
    rollupOptions: {
      input: { main: resolve(__dirname, 'index.html'), desk: resolve(__dirname, 'desk.html') }
    }
  }
});
