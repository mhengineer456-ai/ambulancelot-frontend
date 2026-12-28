import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

const silenceTransientProxyErrors: ProxyOptions['configure'] = (proxy) => {
  proxy.removeAllListeners('error');
  proxy.on('error', (_err, _req, res) => {
    if (res && 'writeHead' in res && !res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'BackendRestarting', message: 'Backend is restarting...' }));
    }
  });
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
        configure: silenceTransientProxyErrors,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:5000',
        ws: true,
        changeOrigin: true,
        configure: silenceTransientProxyErrors,
      },
    },
  },
});
