import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as server from '../../api/client'

let workers
class FakeWorker {
  constructor() {
    this.sent = []
    this.terminate = vi.fn()
    workers.push(this)
  }
  postMessage(message) { this.sent.push(message) }
  reply(i, message) { this.onmessage({ data: { id: this.sent[i].id, ...message } }) }
}

let client
beforeEach(async () => {
  workers = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('CompressionStream', class {})
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:${++n}`)
  URL.revokeObjectURL = vi.fn()
  vi.resetModules()
  client = await import('../client')
})
afterEach(() => vi.unstubAllGlobals())

const mapReply = (key) => ({ result: { result: { cache_key: key }, files: { risk: 'r', hazard: 'h' } } })

it('offers everything api/client.js does', () => {
  expect(Object.keys(client).sort()).toEqual(Object.keys(server).sort())
})

describe('computeOverlayStream', () => {
  it('passes on progress and returns addresses of the files', async () => {
    const onProgress = vi.fn()
    const map = client.computeOverlayStream({}, onProgress)
    workers[0].reply(0, { progress: 'Combining…' })
    workers[0].reply(0, mapReply('map-1'))
    expect(await map).toEqual({ cache_key: '1-map-1', data_url: 'blob:1', hazard_classes_data_url: 'blob:2' })
    expect(onProgress).toHaveBeenCalledWith('Combining…')
  })
  it('keeps the files of the last two maps and releases older ones', async () => {
    const make = async (i, key) => {
      const map = client.computeOverlayStream({})
      workers[0].reply(i, mapReply(key))
      return map
    }
    const first = await make(0, 'map-1')
    expect(await make(1, 'map-1')).toEqual(first)
    await make(2, 'map-2')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    await make(3, 'map-3')
    expect(URL.revokeObjectURL.mock.calls.flat()).toEqual(['blob:1', 'blob:2'])
  })
  it('turns a failure into the error the page knows, and recovers if the worker dies', async () => {
    const failed = client.computeOverlayStream({})
    workers[0].reply(0, { error: { message: 'No data', status: 422, code: 'overlay_validation_error' } })
    await expect(failed).rejects.toMatchObject({ name: 'ApiError', message: 'No data', status: 422, code: 'overlay_validation_error' })
    const lost = client.computeOverlayStream({})
    workers[0].onerror()
    await expect(lost).rejects.toThrow(/stopped unexpectedly/)
    client.computeOverlayStream({})
    await Promise.resolve()
    expect(workers).toHaveLength(2)
  })
  it('gives a new worker\'s first map its own files, not those of an earlier map-1', async () => {
    const kathmandu = client.computeOverlayStream({})
    workers[0].reply(0, mapReply('map-1'))
    const first = await kathmandu
    const lost = client.computeOverlayStream({})
    workers[0].onerror()
    await expect(lost).rejects.toThrow()
    const kaski = client.computeOverlayStream({})
    workers[1].reply(0, mapReply('map-1'))
    const second = await kaski
    expect(second.data_url).not.toBe(first.data_url)
    expect(second.hazard_classes_data_url).not.toBe(first.hazard_classes_data_url)
    expect(second.cache_key).not.toBe(first.cache_key)
  })
  it('says at once that the browser is too old, without starting any work', async () => {
    vi.stubGlobal('CompressionStream', undefined)
    await expect(client.computeOverlayStream({})).rejects.toMatchObject({ code: 'browser_not_supported' })
    await expect(client.generateReport({})).rejects.toThrow(/too old/)
    expect(workers).toHaveLength(0)
  })
})
