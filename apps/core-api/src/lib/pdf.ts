import { deflateSync } from 'node:zlib'

export interface PdfLine {
  text: string
  size?: number
  bold?: boolean
  gap?: number
  color?: [number, number, number]
}

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN = 56

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

interface ContentLine {
  text: string
  x: number
  y: number
  size: number
  bold: boolean
  color: [number, number, number]
}

function layout(lines: PdfLine[], topGap = 0): ContentLine[] {
  let cursor = PAGE_HEIGHT - MARGIN - topGap
  const out: ContentLine[] = []
  for (const line of lines) {
    const size = line.size ?? 10.5
    cursor -= size * 1.25 + (line.gap ?? 2)
    if (cursor < MARGIN) break
    out.push({
      text: line.text,
      x: MARGIN,
      y: cursor,
      size,
      bold: line.bold ?? false,
      color: line.color ?? [0.05, 0.09, 0.16],
    })
  }
  return out
}

/**
 * Single-page A4 text document. Enough for invoices, receipts and audit
 * exports without pulling a PDF toolchain into the control plane.
 */
export function textPdf(lines: PdfLine[]): Buffer {
  const content = layout(lines)
  const stream = [
    'q',
    ...content.map((line) => {
      const [r, g, b] = line.color
      return [
        `BT`,
        `/${line.bold ? 'F2' : 'F1'} ${line.size.toFixed(2)} Tf`,
        `${r} ${g} ${b} rg`,
        `1 0 0 1 ${line.x.toFixed(2)} ${line.y.toFixed(2)} Tm`,
        `(${escapeText(line.text)}) Tj`,
        'ET',
      ].join('\n')
    }),
    'Q',
  ].join('\n')

  const compressed = deflateSync(Buffer.from(stream, 'latin1'))

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n__STREAM__\nendstream`,
  ]

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')]
  const offsets: number[] = []
  let position = chunks[0]!.length

  objects.forEach((body, index) => {
    offsets.push(position)
    const serialized = `${index + 1} 0 obj\n${body}\nendobj\n`
    if (body.includes('__STREAM__')) {
      const head = serialized.split('__STREAM__')[0]!
      const tail = serialized.split('__STREAM__')[1]!
      chunks.push(Buffer.from(head, 'latin1'))
      chunks.push(compressed)
      chunks.push(Buffer.from(tail, 'latin1'))
      position += Buffer.byteLength(head, 'latin1') + compressed.length + Buffer.byteLength(tail, 'latin1')
    } else {
      const buffer = Buffer.from(serialized, 'latin1')
      chunks.push(buffer)
      position += buffer.length
    }
  })

  const xrefStart = position
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
    '',
  ].join('\n')

  chunks.push(Buffer.from(xref, 'latin1'))
  return Buffer.concat(chunks)
}
