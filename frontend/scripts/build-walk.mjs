// 把步行测试页打包成单个 index.html。
// 妙搭会把 JS 重定向到带签名的 CDN 域名，模块间的相对引用会失效，所以全部内联。
// 用法：node scripts/build-walk.mjs <输出目录>
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const source = fileURLToPath(new URL('../public/walk/', import.meta.url))
const target = process.argv[2]
if (!target) throw Error('请指定输出目录')

const read = name => readFile(path.join(source, name), 'utf8')
const script = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>'
const bundle = await build({
  entryPoints: [path.join(source, 'app.js')], bundle: true, write: false, format: 'iife', target: 'safari15', charset: 'utf8'
})
const license = (await read('leaflet-LICENSE.txt')).replaceAll('*/', '')

let html = await read('index.html')
for (const [tag, content] of [
  ['<link rel="stylesheet" href="leaflet.css">', '<style>' + await read('leaflet.css') + '</style>'],
  ['<script src="leaflet.js"></script>', script('/*\n' + license + '*/\n' + (await read('leaflet.js')).replace(/^\uFEFF/, ''))],
  ['<script type="module" src="app.js"></script>', script(bundle.outputFiles[0].text)]
]) {
  if (!html.includes(tag)) throw Error('页面结构已变化，找不到 ' + tag)
  html = html.replace(tag, () => content)
}
await mkdir(target, {recursive: true})
await writeFile(path.join(target, 'index.html'), html)
console.log(`已生成 ${path.join(target, 'index.html')}，${Buffer.byteLength(html)} 字节`)
