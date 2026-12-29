// 把步行测试页打包成单个 index.html。
// 妙搭会把 JS 重定向到带签名的 CDN 域名，模块间的相对引用会失效，所以全部内联。
// 产物里含百度密钥：输出目录请放在仓库外，发布时只对指定人员可见。
// 用法：node scripts/build-walk.mjs <输出目录>
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {loadEnv} from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'public/walk')
if (!process.argv[2]) throw Error('请指定输出目录')
const target = path.resolve(process.argv[2])
if (!path.relative(path.dirname(root), target).startsWith('..') && !path.isAbsolute(path.relative(path.dirname(root), target))) {
  throw Error('产物含百度密钥，请输出到仓库外')
}
const {VITE_BAIDU_MAP_AK: ak} = loadEnv('production', root, 'VITE_')
if (!ak) throw Error('没有配置 VITE_BAIDU_MAP_AK')

const script = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>'
const bundle = await build({
  entryPoints: [path.join(source, 'app.js')], bundle: true, write: false, format: 'iife', target: 'safari15', charset: 'utf8'
})
const tag = '<script type="module" src="app.js"></script>'
let html = await readFile(path.join(source, 'index.html'), 'utf8')
if (!html.includes(tag)) throw Error('页面结构已变化，找不到 ' + tag)
html = html.replace(tag, () => script(`window.WALK_BAIDU_AK=${JSON.stringify(ak)}`) + '\n' + script(bundle.outputFiles[0].text))
await mkdir(target, {recursive: true})
await writeFile(path.join(target, 'index.html'), html)
console.log(`已生成 ${path.join(target, 'index.html')}，${Buffer.byteLength(html)} 字节`)
