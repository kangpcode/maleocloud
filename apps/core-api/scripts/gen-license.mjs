// Generate a signed MaleoCloud license key.
//   npm run license:gen -- pro 365
//   node --env-file-if-exists=.env apps/core-api/scripts/gen-license.mjs enterprise 730
import { createHmac } from 'node:crypto'

const secret = process.env.MALEO_LICENSE_SECRET || process.env.MALEO_SECRET_KEY
if (!secret) {
  console.error('Set MALEO_LICENSE_SECRET (or MALEO_SECRET_KEY) in .env first')
  process.exit(1)
}
const plan = (process.argv[2] || 'pro').toLowerCase()
const days = Number(process.argv[3] || 365)
if (!['hobby', 'community', 'pro', 'plus', 'enterprise'].includes(plan)) {
  console.error('plan must be: hobby | community | pro | plus | enterprise')
  process.exit(1)
}
const expiry = Date.now() + days * 86_400_000
const sig = createHmac('sha256', secret).update(`${plan}:${expiry}`).digest('hex').slice(0, 32)
console.log(`maleo_${plan}_${expiry}_${sig}`)