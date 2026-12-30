// Local or single-process deployment. The two components can also run separately.
import { resolve } from 'node:path'
const dev = process.argv.includes('--dev')
process.env.ACCOUNT_CONFIG ||= resolve(process.env.BOARD_WEB || 'dist/client', 'assets/accounts-v1.txt')
process.env.ACCOUNT_DATA ||= resolve(process.env.BOARD_DATA || 'data', 'accounts')
await import(dev ? '../server/index.ts' : '../dist/app.cjs')
await import(dev ? '../server/accounts/index.ts' : '../dist/accounts.cjs')
