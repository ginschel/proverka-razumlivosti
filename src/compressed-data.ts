/** Hosts may already decode Content-Encoding; inspect the actual response bytes. */
export async function readJsonData<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error('The local language data could not be loaded.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  const stream = new Blob([bytes]).stream()
  const decoded = bytes[0] === 0x1f && bytes[1] === 0x8b ? stream.pipeThrough(new DecompressionStream('gzip')) : stream
  return await new Response(decoded).json() as T
}
