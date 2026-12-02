import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

export const contentHash = (text: string): string => createHash('sha256').update(text).digest('hex')
/** Both caches and snapshots are replaced atomically. */
export async function writeCache(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp-${process.pid}`
  try {
    const json = JSON.stringify(value)
    const bytes = path.endsWith('.gz') ? await promisify(gzip)(json) : json
    const { writeFile } = await import('node:fs/promises')
    await writeFile(temporary, bytes)
    await rename(temporary, path)
  } finally { await rm(temporary, { force: true }) }
}
