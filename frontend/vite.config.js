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
    plugins: [vue()],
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
