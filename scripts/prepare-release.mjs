import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const client = [
  'tweetnacl',
  'react',
  'react-dom',
  'scheduler',
  '@fontsource-variable/montserrat',
  '@fontsource-variable/open-sans',
  '@fontsource-variable/caveat',
  '@tabler/icons-react',
  '@tabler/icons',
  'perfect-freehand',
  'pdfjs-dist',
  'pdf-lib',
  '@pdf-lib/standard-fonts',
  '@pdf-lib/upng',
  'pako',
  'tslib',
]
const notices = client.map((name) => {
  const dir = join('node_modules', name)
  const { version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const files = readdirSync(dir).filter((n) => /license|copying|notice/i.test(n))
  if (!files.length) throw Error('Missing license for ' + name)
  return [
    name + ' ' + version + ' (' + license + ')',
    ...files.map((n) => readFileSync(join(dir, n), 'utf8').trim()),
  ].join('\n\n')
})
writeFileSync('dist/client/licenses.txt', notices.join('\n\n' + '='.repeat(68) + '\n\n') + '\n')
for (const name of ['board.caddy', 'sht-board.service', 'publish-frontend.sh', 'sht-accounts.service']) {
  if (!existsSync('deploy/' + name)) continue
  const text = readFileSync('deploy/' + name, 'utf8')
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
  writeFileSync('dist/' + name, text)
}
const files = [
  'client/index.html',
  'client/licenses.txt',
  ...readdirSync('dist/client/assets').map((file) => 'client/assets/' + file),
].sort()
const checksum = (file) =>
  createHash('sha256')
    .update(readFileSync('dist/' + file))
    .digest('hex') +
  '  ' +
  file
writeFileSync('dist/manifest.sha256', files.map(checksum).join('\n') + '\n')
