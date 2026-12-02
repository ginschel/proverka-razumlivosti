export function encodeCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((row) => row.map((value) => {
    const text = String(value ?? '')
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }).join(',')).join('\n') + '\n'
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += char
  }
  if (quoted) throw new Error('Unclosed quoted CSV field')
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  return rows
}

export function csvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) return []
  header[0] = header[0].replace(/^\uFEFF/, '')
  if (header.some((h) => !h.trim()) || new Set(header).size !== header.length) throw new Error('CSV header contains empty or duplicate columns')
  return rows.filter((row) => row.some(Boolean)).map((row, index) => {
    if (row.length !== header.length) throw new Error(`CSV row ${index + 2}: expected ${header.length} fields, received ${row.length}`)
    return Object.fromEntries(header.map((name, i) => [name, row[i]]))
  })
}
