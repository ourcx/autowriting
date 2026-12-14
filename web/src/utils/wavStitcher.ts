/**
 * 浏览器端 PCM WAV 音频无缝拼接工具（用于将多轮 DeepSeek TTS 双声线音频合成为单文件播客 WAV）
 */

interface ParsedWav {
  sampleRate: number
  numChannels: number
  bitsPerSample: number
  pcmBytes: Uint8Array
}

function parsePcmWav(buffer: ArrayBuffer): ParsedWav | null {
  if (buffer.byteLength < 44) return null
  const view = new DataView(buffer)
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))
  if (riff !== "RIFF" || wave !== "WAVE") return null

  let offset = 12
  let sampleRate = 24000
  let numChannels = 1
  let bitsPerSample = 16
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= buffer.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    )
    const size = view.getUint32(offset + 4, true)
    offset += 8
    if (id === "fmt " && offset + 16 <= buffer.byteLength) {
      numChannels = view.getUint16(offset + 2, true)
      sampleRate = view.getUint32(offset + 4, true)
      bitsPerSample = view.getUint16(offset + 14, true)
    } else if (id === "data") {
      dataStart = offset
      dataSize = Math.min(size, buffer.byteLength - offset)
      break
    }
    offset += size + (size % 2)
  }

  if (dataStart < 0 || dataSize <= 0) return null
  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    pcmBytes: new Uint8Array(buffer, dataStart, dataSize),
  }
}

function encodePcmWav(sampleRate: number, numChannels: number, bitsPerSample: number, chunks: Uint8Array[]): Blob {
  const totalDataBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const out = new ArrayBuffer(44 + totalDataBytes)
  const view = new DataView(out)
  const writeStr = (pos: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(pos + i, s.charCodeAt(i))
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + totalDataBytes, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, numChannels * (bitsPerSample / 8), true)
  view.setUint16(34, bitsPerSample, true)
  writeStr(36, "data")
  view.setUint32(40, totalDataBytes, true)

  const outBytes = new Uint8Array(out, 44)
  let cursor = 0
  for (const chunk of chunks) {
    outBytes.set(chunk, cursor)
    cursor += chunk.byteLength
  }
  return new Blob([out], { type: "audio/wav" })
}

/** 将多段 WAV Blob 拼接为一段带自然停顿（默认 260ms）的完整 WAV Blob */
export async function stitchWavBlobs(blobs: Blob[], pauseMs = 260): Promise<Blob> {
  if (blobs.length === 0) throw new Error("没有可合成的音频片段")
  if (blobs.length === 1) return blobs[0]

  const parsedList: ParsedWav[] = []
  for (const blob of blobs) {
    const parsed = parsePcmWav(await blob.arrayBuffer())
    if (parsed) parsedList.push(parsed)
  }

  if (parsedList.length === 0) return blobs[0]
  const base = parsedList[0]
  const bytesPerSample = Math.max(1, base.bitsPerSample / 8)
  const pauseBytes = Math.round((base.sampleRate * pauseMs) / 1000) * base.numChannels * bytesPerSample
  const silence = new Uint8Array(pauseBytes)

  const chunks: Uint8Array[] = []
  parsedList.forEach((wav, idx) => {
    if (wav.sampleRate === base.sampleRate && wav.numChannels === base.numChannels && wav.bitsPerSample === base.bitsPerSample) {
      chunks.push(wav.pcmBytes)
      if (idx < parsedList.length - 1 && silence.byteLength > 0) chunks.push(silence)
    }
  })

  return chunks.length > 0 ? encodePcmWav(base.sampleRate, base.numChannels, base.bitsPerSample, chunks) : blobs[0]
}
