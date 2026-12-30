import { build } from 'esbuild'
import { copyFileSync } from 'node:fs'
await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  outfile: 'dist/app.cjs',
  format: 'cjs',
  platform: 'node',
  target: 'node24',
  external: ['bufferutil', 'utf-8-validate'],
})
copyFileSync('node_modules/ws/LICENSE', 'dist/ws.LICENSE')
await build({
  entryPoints: ['server/accounts/index.ts'],
  bundle: true,
  outfile: 'dist/accounts.cjs',
  format: 'cjs',
  platform: 'node',
  target: 'node24',
  external: ['bufferutil', 'utf-8-validate'],
})
