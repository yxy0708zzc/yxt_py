// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as chatTts from './chatTts'

const { createMp3FrameAccumulator, createMp3MediaSourcePlayer, supportsMp3MediaSource } = chatTts

const MPEG1_FRAME_LENGTH = 417
const MPEG2_FRAME_LENGTH = 192

function mp3Frame(header: number[], length: number, fill = 0x55) {
  const bytes = new Uint8Array(length).fill(fill)
  bytes.set(header, 0)
  return bytes
}

function mpeg1Frame(fill = 0x55) {
  // MPEG1 Layer III, 128 kbit/s, 44100 Hz, no padding: floor(144000 * 128 / 44100) = 417.
  return mp3Frame([0xff, 0xfb, 0x90, 0x00], MPEG1_FRAME_LENGTH, fill)
}

function mpeg2Frame() {
  // MPEG2 Layer III, 64 kbit/s, 24000 Hz, no padding: floor(72000 * 64 / 24000) = 192.
  return mp3Frame([0xff, 0xf3, 0x84, 0x00], MPEG2_FRAME_LENGTH)
}

function concatenate(...chunks: Uint8Array[]) {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

class FakeEvents {
  private listeners = new Map<string, Set<() => void>>()
  addEventListener(type: string, listener: () => void) {
    const listeners = this.listeners.get(type) ?? new Set<() => void>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }
  removeEventListener(type: string, listener: () => void) { this.listeners.get(type)?.delete(listener) }
  dispatch(type: string) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener() }
  listenerCount(type: string) { return this.listeners.get(type)?.size ?? 0 }
}

class FakeSourceBuffer extends FakeEvents {
  updating = false
  readonly appended: Uint8Array[] = []
  appendBuffer = vi.fn((chunk: Uint8Array) => {
    this.updating = true
    this.appended.push(chunk.slice())
  })
  endUpdate() { this.updating = false; this.dispatch('updateend') }
}

class FakeMediaSource extends FakeEvents {
  static supported = true
  static instances: FakeMediaSource[] = []
  static isTypeSupported = vi.fn(() => FakeMediaSource.supported)
  readyState = 'closed'
  sourceBuffer: FakeSourceBuffer | null = null
  addSourceBuffer = vi.fn(() => {
    this.sourceBuffer = new FakeSourceBuffer()
    return this.sourceBuffer
  })
  endOfStream = vi.fn(() => { this.readyState = 'ended' })
  constructor() { super(); FakeMediaSource.instances.push(this) }
  open() { this.readyState = 'open'; this.dispatch('sourceopen') }
}

class FakeAudio extends FakeEvents {
  src = ''
  paused = true
  play = vi.fn(() => { this.paused = false; return Promise.resolve() })
  pause = vi.fn(() => { this.paused = true })
  load = vi.fn()
  removeAttribute = vi.fn((name: string) => { if (name === 'src') this.src = '' })
}

function setupMse() {
  FakeMediaSource.instances = []
  FakeMediaSource.supported = true
  FakeMediaSource.isTypeSupported.mockClear()
  vi.stubGlobal('MediaSource', FakeMediaSource)
  vi.stubGlobal('Audio', FakeAudio)
  const createObjectURL = vi.fn(() => 'blob:stream-audio')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  return { createObjectURL, revokeObjectURL }
}

beforeEach(() => setupMse())
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('MP3 frame accumulator', () => {
  it('accepts complete and multiple MPEG1/MPEG2 Layer III frames', () => {
    const accumulator = createMp3FrameAccumulator()
    const first = mpeg1Frame(0x11)
    const second = mpeg2Frame()
    expect(accumulator.push(concatenate(first, second))).toEqual([first, second])
    accumulator.finish()
  })

  it('preserves incomplete frames across every byte boundary', () => {
    const accumulator = createMp3FrameAccumulator()
    const frame = mpeg1Frame()
    const output: Uint8Array[] = []
    for (const byte of frame) output.push(...accumulator.push(new Uint8Array([byte])))
    expect(output).toEqual([frame])
    expect(accumulator.bufferedBytes).toBe(0)
    accumulator.finish()
  })

  it('skips an ID3 tag at stream start even when its header and body are split', () => {
    const accumulator = createMp3FrameAccumulator()
    const id3 = concatenate(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 4]), new Uint8Array([1, 2, 3, 4]))
    const frame = mpeg1Frame()
    const bytes = concatenate(id3, frame)
    const output: Uint8Array[] = []
    let offset = 0
    for (const size of [1, 2, 5, 3, 8, bytes.length]) {
      output.push(...accumulator.push(bytes.slice(offset, Math.min(offset + size, bytes.length))))
      offset = Math.min(offset + size, bytes.length)
      if (offset === bytes.length) break
    }
    output.push(...accumulator.push(bytes.slice(offset)))
    expect(output).toEqual([frame])
    accumulator.finish()
  })

  it.each([
    ['invalid sync', [0x00, 0xfb, 0x90, 0x00]],
    ['reserved MPEG version', [0xff, 0xf9, 0x90, 0x00]],
    ['non-Layer-III payload', [0xff, 0xfd, 0x90, 0x00]],
    ['free bitrate', [0xff, 0xfb, 0x00, 0x00]],
    ['invalid bitrate', [0xff, 0xfb, 0xf0, 0x00]],
    ['invalid sample rate', [0xff, 0xfb, 0x8c, 0x00]],
  ])('rejects %s instead of passing it to MSE', (_name, header) => {
    const accumulator = createMp3FrameAccumulator()
    expect(() => accumulator.push(new Uint8Array(header))).toThrow()
  })

  it('retains an incomplete tail and rejects it only when the server ends the stream', () => {
    const accumulator = createMp3FrameAccumulator()
    const frame = mpeg1Frame()
    expect(accumulator.push(frame.slice(0, 30))).toEqual([])
    expect(accumulator.bufferedBytes).toBe(30)
    expect(() => accumulator.finish()).toThrow('不完整')
  })

  it('bounds retained memory across parsed frames and rejects oversized ID3 declarations', () => {
    const accumulator = createMp3FrameAccumulator()
    const frame = mpeg1Frame()
    for (let index = 0; index < 100; index += 1) {
      expect(accumulator.push(frame)).toHaveLength(1)
      expect(accumulator.bufferedBytes).toBe(0)
    }
    accumulator.push(frame.slice(0, 20))
    expect(accumulator.bufferedBytes).toBe(20)

    const oversized = createMp3FrameAccumulator({ maxId3Bytes: 32 })
    expect(() => oversized.push(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 33]))).toThrow('过大')
  })
})

describe('MP3 MediaSource player', () => {
  it('checks actual audio/mpeg MSE support before choosing streaming', () => {
    FakeMediaSource.supported = false
    expect(supportsMp3MediaSource()).toBe(false)
    expect(() => createMp3MediaSourcePlayer()).toThrow('不支持流式语音播放')
    FakeMediaSource.isTypeSupported.mockReturnValueOnce(true)
    expect(supportsMp3MediaSource()).toBe(true)
  })

  it('creates one SourceBuffer and serializes validated frame appends through updateend', () => {
    const audio = new FakeAudio()
    const onFirstAudio = vi.fn()
    const player = createMp3MediaSourcePlayer(audio as unknown as HTMLAudioElement, { onFirstAudio })
    const mediaSource = FakeMediaSource.instances[0]
    const first = mpeg1Frame(0x11)
    const second = mpeg1Frame(0x22)
    player.append(concatenate(first, second))
    expect(mediaSource.addSourceBuffer).not.toHaveBeenCalled()

    mediaSource.open()
    expect(mediaSource.addSourceBuffer).toHaveBeenCalledOnce()
    expect(mediaSource.addSourceBuffer).toHaveBeenCalledWith('audio/mpeg')
    const buffer = mediaSource.sourceBuffer!
    expect(buffer.appended).toEqual([first])
    expect(onFirstAudio).not.toHaveBeenCalled()

    player.end()
    buffer.endUpdate()
    expect(onFirstAudio).toHaveBeenCalledOnce()
    expect(buffer.appended).toEqual([first, second])
    expect(mediaSource.endOfStream).not.toHaveBeenCalled()
    buffer.endUpdate()
    expect(mediaSource.endOfStream).toHaveBeenCalledOnce()
    player.stop()
  })

  it('never appends arbitrary partial or malformed upstream chunks', () => {
    const onError = vi.fn()
    const player = createMp3MediaSourcePlayer(new FakeAudio() as unknown as HTMLAudioElement, { onError })
    const mediaSource = FakeMediaSource.instances[0]
    mediaSource.open()
    const frame = mpeg1Frame()
    player.append(frame.slice(0, 50))
    expect(mediaSource.sourceBuffer!.appended).toEqual([])
    player.append(frame.slice(50))
    expect(mediaSource.sourceBuffer!.appended).toEqual([frame])
    player.append(new Uint8Array([0, 1, 2, 3]))
    expect(onError).toHaveBeenCalledOnce()
    expect(mediaSource.sourceBuffer!.appended).toEqual([frame])
  })

  it('reports append failures and performs full cleanup', () => {
    const onError = vi.fn()
    const audio = new FakeAudio()
    const player = createMp3MediaSourcePlayer(audio as unknown as HTMLAudioElement, { onError })
    const mediaSource = FakeMediaSource.instances[0]
    mediaSource.open()
    mediaSource.sourceBuffer!.appendBuffer.mockImplementationOnce(() => { throw new Error('append failed') })
    player.append(mpeg1Frame())

    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0][0].message).toBe('append failed')
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.removeAttribute).toHaveBeenCalledWith('src')
    expect(audio.load).toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:stream-audio')
    expect(mediaSource.listenerCount('sourceopen')).toBe(0)
  })

  it('waits for server done and all appended frames before endOfStream', () => {
    const player = createMp3MediaSourcePlayer(new FakeAudio() as unknown as HTMLAudioElement)
    const mediaSource = FakeMediaSource.instances[0]
    mediaSource.open()
    player.append(mpeg1Frame())
    mediaSource.sourceBuffer!.endUpdate()
    expect(mediaSource.endOfStream).not.toHaveBeenCalled()
    player.end()
    expect(mediaSource.endOfStream).toHaveBeenCalledOnce()
    player.end()
    expect(mediaSource.endOfStream).toHaveBeenCalledOnce()
    player.stop()
  })

  it('rejects an incomplete final MP3 tail instead of ending the stream', () => {
    const onError = vi.fn()
    const player = createMp3MediaSourcePlayer(new FakeAudio() as unknown as HTMLAudioElement, { onError })
    const mediaSource = FakeMediaSource.instances[0]
    mediaSource.open()
    player.append(mpeg1Frame().slice(0, 20))
    player.end()
    expect(onError).toHaveBeenCalledOnce()
    expect(mediaSource.endOfStream).not.toHaveBeenCalled()
  })

  it('handles source and audio errors and ignores late events after stop', () => {
    const firstError = vi.fn()
    createMp3MediaSourcePlayer(new FakeAudio() as unknown as HTMLAudioElement, { onError: firstError })
    const mediaSource = FakeMediaSource.instances[0]
    mediaSource.open()
    mediaSource.sourceBuffer!.dispatch('error')
    expect(firstError).toHaveBeenCalledOnce()

    const secondError = vi.fn()
    const audio = new FakeAudio()
    const second = createMp3MediaSourcePlayer(audio as unknown as HTMLAudioElement, { onError: secondError })
    const secondSource = FakeMediaSource.instances[1]
    second.stop()
    secondSource.open()
    audio.dispatch('error')
    expect(secondSource.addSourceBuffer).not.toHaveBeenCalled()
    expect(secondError).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:stream-audio')
  })

  it('preserves NotAllowedError as an autoplay rejection rather than an MSE failure', async () => {
    const onError = vi.fn()
    const audio = new FakeAudio()
    audio.play.mockRejectedValueOnce(new DOMException('gesture required', 'NotAllowedError'))
    const player = createMp3MediaSourcePlayer(audio as unknown as HTMLAudioElement, { onError })
    await expect(player.play()).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(onError).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    player.stop()
  })
})
