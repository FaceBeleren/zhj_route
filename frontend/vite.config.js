import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(async ({mode}) => {
  const { ROUTE_DEV_BACKEND } = loadEnv(mode, process.cwd(), 'ROUTE_')
  let target = 'http://localhost:8088'
  if (mode === 'development' && ROUTE_DEV_BACKEND) {
    try {
      const response = await fetch(ROUTE_DEV_BACKEND + '/api/work-analyses/plan', {signal: AbortSignal.timeout(5000)})
      if (response.ok) target = ROUTE_DEV_BACKEND
    } catch {
      console.warn('备用开发服务未启动，使用默认 8088 端口')
    }
  }
  return {
    plugins: [vue(), {
      name: 'driver-map-config',
      configureServer(server) {
        server.middlewares.use('/driver-map.json', (_request, response) => {
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ak: server.config.env.VITE_BAIDU_MAP_AK || ''}))
        })
      },
      generateBundle() {
        const {VITE_BAIDU_MAP_AK: ak = ''} = loadEnv(mode, process.cwd(), 'VITE_')
        this.emitFile({type: 'asset', fileName: 'driver-map.json', source: JSON.stringify({ak})})
      }
    }],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target,
          changeOrigin: true
        }
      }
    }
  }
})
