import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const target = process.env.API_TARGET || 'http://127.0.0.1:5055';
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': target, '/socket.io': { target, ws: true } } },
});
