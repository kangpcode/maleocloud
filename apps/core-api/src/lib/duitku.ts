import { createHash } from 'node:crypto'
import { env, duitkuEnabled } from '../env.ts'
import { md5, sha256 } from './crypto.ts'
import { logger } from '../logger.ts'
import { unavailable } from './errors.ts'

const SANDBOX_BASE = 'https://api-sandbox.duitku.com/api/merchant'
const PRODUCTION_BASE = 'https://passport.duitku.com/api/merchant'

const baseUrl = (): string => (env.DUITKU_SANDBOX ? SANDBOX_BASE : PRODUCTION_BASE)

export interface CreateTransactionInput {
  merchantOrderId: string
  amount: number
  paymentMethod: string
  productDetails: string
  email: string
  name: string
  phone?: string
  expiryMinutes?: number
}

export interface CreateTransactionResult {
  reference: string
  paymentUrl: string | null
  vaNumber: string | null
  qrString: string | null
  statusCode: string
  statusMessage: string
  raw: Record<string, unknown>
}

export const duitkuStatus = () => ({
  enabled: duitkuEnabled,
  mode: env.DUITKU_SANDBOX ? 'sandbox' : 'production',
  merchantCode: env.DUITKU_MERCHANT_CODE ? `${env.DUITKU_MERCHANT_CODE.slice(0, 3)}***` : null,
})

function requireConfig(): { merchantCode: string; apiKey: string } {
  if (!duitkuEnabled || !env.DUITKU_MERCHANT_CODE || !env.DUITKU_API_KEY) {
    throw unavailable(
      'Duitku is not configured on this deployment. Set DUITKU_MERCHANT_CODE and DUITKU_API_KEY, or use manual bank transfer.',
      { provider: 'duitku' },
    )
  }
  return { merchantCode: env.DUITKU_MERCHANT_CODE, apiKey: env.DUITKU_API_KEY }
}

export function createInvoiceSignature(
  merchantCode: string,
  merchantOrderId: string,
  amount: number,
  apiKey: string,
): string {
  return sha256(`${merchantCode}${merchantOrderId}${amount}${apiKey}`)
}

export function callbackSignature(merchantCode: string, amount: string, merchantOrderId: string, apiKey: string): string {
  return md5(`${merchantCode}${amount}${merchantOrderId}${apiKey}`)
}

export function verifyCallbackSignature(payload: Record<string, string>): boolean {
  const { merchantCode, amount, merchantOrderId, signature } = payload
  if (!merchantCode || !amount || !merchantOrderId || !signature) return false
  const { apiKey } = requireConfig()
  return callbackSignature(merchantCode, amount, merchantOrderId, apiKey) === signature.toLowerCase()
}

async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${baseUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    if (!response.ok) {
      logger.error('duitku http error', { status: response.status, path, body: text.slice(0, 400) })
      throw unavailable(`Duitku responded with HTTP ${response.status}`, { path })
    }
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      throw unavailable('Duitku returned a non-JSON response', { path })
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw unavailable('Duitku request timed out')
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export async function createTransaction(input: CreateTransactionInput): Promise<CreateTransactionResult> {
  const { merchantCode, apiKey } = requireConfig()
  const signature = createInvoiceSignature(merchantCode, input.merchantOrderId, input.amount, apiKey)

  const result = await post('/createInvoice', {
    merchantCode,
    paymentAmount: input.amount,
    paymentMethod: input.paymentMethod,
    merchantOrderId: input.merchantOrderId,
    productDetails: input.productDetails,
    email: input.email,
    phoneNumber: input.phone ?? '',
    customerVaName: input.name,
    callbackUrl: env.DUITKU_CALLBACK_URL,
    returnUrl: env.DUITKU_RETURN_URL,
    expiryPeriod: input.expiryMinutes ?? 1440,
    signature,
    itemDetails: [
      {
        name: input.productDetails,
        price: input.amount,
        quantity: 1,
      },
    ],
    customerDetail: {
      firstName: input.name,
      email: input.email,
      phoneNumber: input.phone ?? '',
    },
  })

  const statusCode = String(result.statusCode ?? '')
  if (!statusCode.startsWith('00')) {
    logger.warn('duitku transaction rejected', { statusCode, statusMessage: result.statusMessage })
    throw unavailable(String(result.statusMessage ?? 'Duitku rejected the transaction'), {
      statusCode,
    })
  }

  return {
    reference: String(result.reference ?? ''),
    paymentUrl: (result.paymentUrl as string) ?? null,
    vaNumber: (result.vaNumber as string) ?? null,
    qrString: (result.qrString as string) ?? null,
    statusCode,
    statusMessage: String(result.statusMessage ?? ''),
    raw: result,
  }
}

export async function transactionStatus(merchantOrderId: string): Promise<Record<string, unknown>> {
  const { merchantCode, apiKey } = requireConfig()
  const signature = createHash('md5')
    .update(`${merchantCode}${merchantOrderId}${apiKey}`)
    .digest('hex')
  return post('/transactionStatus', { merchantCode, merchantOrderId, signature })
}
