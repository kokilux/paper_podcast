/**
 * WAV 音声のユーティリティ。
 * サーバー（音声合成の正規化）とクライアント（クリップ結合）の両方で使う。
 */

/** RIFF/WAVE ヘッダを解析した情報。 */
export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** PCM データの開始バイト位置 */
  dataOffset: number;
  /** PCM データの長さ（バイト） */
  dataLength: number;
  durationSec: number;
}

/** バイト列が WAV かどうか。 */
export function isWav(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 4) === 'WAVE'
  );
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = start; i < start + length && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readU32(bytes: Uint8Array, pos: number): number {
  return (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0;
}

function readU16(bytes: Uint8Array, pos: number): number {
  return bytes[pos] | (bytes[pos + 1] << 8);
}

/** WAV ヘッダを解析する。WAV でない、または壊れている場合は null。 */
export function parseWav(bytes: Uint8Array): WavInfo | null {
  if (!isWav(bytes)) return null;

  let pos = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;

  while (pos + 8 <= bytes.length) {
    const id = ascii(bytes, pos, 4);
    const size = readU32(bytes, pos + 4);
    const body = pos + 8;

    if (id === 'fmt ' && body + 16 <= bytes.length) {
      const audioFormat = readU16(bytes, body);
      channels = readU16(bytes, body + 2);
      sampleRate = readU32(bytes, body + 4);
      bitsPerSample = readU16(bytes, body + 14);
      // 1 = PCM, 0xFFFE = WAVE_FORMAT_EXTENSIBLE
      if (audioFormat !== 1 && audioFormat !== 0xfffe) {
        return null;
      }
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, bytes.length - body);
      // ストリーミング WAV は size が 0 や 0xFFFFFFFF のことがある
      if (size === 0 || size === 0xffffffff || dataLength <= 0) {
        dataLength = bytes.length - body;
      }
      break;
    }

    // チャンクは 2 バイト境界にパディングされる
    const next = body + size + (size % 2);
    if (next <= pos) break;
    pos = next;
  }

  if (dataOffset < 0 || !sampleRate || !channels || !bitsPerSample) return null;

  const bytesPerFrame = (bitsPerSample / 8) * channels;
  const durationSec = bytesPerFrame > 0 ? dataLength / bytesPerFrame / sampleRate : 0;

  return { sampleRate, channels, bitsPerSample, dataOffset, dataLength, durationSec };
}

/** 16bit PCM の WAV を生成する。 */
export function encodeWav(pcm: Uint8Array, sampleRate: number, channels: number, bitsPerSample: 16): Uint8Array {
  const headerSize = 44;
  const out = new Uint8Array(headerSize + pcm.length);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, (sampleRate * channels * bitsPerSample) / 8, true);
  view.setUint16(32, (channels * bitsPerSample) / 8, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, pcm.length, true);
  out.set(pcm, headerSize);
  return out;
}

function writeAscii(bytes: Uint8Array, start: number, text: string): void {
  for (let i = 0; i < text.length; i++) bytes[start + i] = text.charCodeAt(i);
}

/** 無音フレームを生成する（16bit PCM モノラル想定）。 */
export function makeSilence(durationSec: number, sampleRate: number, channels = 1): Uint8Array {
  const frames = Math.round(durationSec * sampleRate);
  return new Uint8Array(frames * channels * 2);
}

/**
 * base64 文字列をバイト列に復号する。
 * ブラウザ（atob）と Node.js（Buffer）の両方で動く。
 * 大きな音声でもスタックオーバーフローしないよう分割して処理する。
 */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const hasBuffer = typeof Buffer !== 'undefined';
  if (hasBuffer) {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** バイト列を base64 に変換する。 */
export function bytesToBase64(bytes: Uint8Array): string {
  const hasBuffer = typeof Buffer !== 'undefined';
  if (hasBuffer) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** mp3 / ogg / wav など、形式ごとに想定される MIME を推定する。 */
export function guessAudioMime(bytes: Uint8Array): string {
  if (isWav(bytes)) return 'audio/wav';
  if (bytes.length >= 3 && ascii(bytes, 0, 3) === 'ID3') return 'audio/mpeg';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === 'OggS') return 'audio/ogg';
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === 'fLaC') return 'audio/flac';
  return 'application/octet-stream';
}

/**
 * 同じ形式（16bit PCM の WAV）のクリップ群を、指定した間隔の無音を挟んで1本の WAV に結合する。
 * 形式が異なるクリップが含まれる場合（44.1kHz と 24kHz が混在する等）は
 * 先頭クリップの形式に合わせて簡易リサンプリングする。
 */
export function concatWavClips(clips: Uint8Array[], gapSec: number): Uint8Array {
  const parsed = clips.map(parseWav);
  const first = parsed.find((p) => p !== null);
  if (!first) {
    throw new Error('結合できる WAV クリップがありません。');
  }

  const targetRate = first.sampleRate;
  const targetChannels = Math.min(first.channels, 2);
  const targetBits = 16;
  const bytesPerFrame = (targetBits / 8) * targetChannels;

  const parts: Uint8Array[] = [];
  let totalData = 0;

  for (let i = 0; i < clips.length; i++) {
    const bytes = clips[i];
    const info = parseWav(bytes);
    if (!info) continue;

    const data = bytes.subarray(info.dataOffset, info.dataOffset + info.dataLength);
    let pcm = toTargetFormat(data, info, targetRate, targetChannels, targetBits);
    if (pcm.length === 0) continue;

    if (i > 0 && gapSec > 0) {
      const gap = makeSilence(gapSec, targetRate, targetChannels);
      parts.push(gap.subarray(0, gap.length - (gap.length % bytesPerFrame)));
    }
    parts.push(pcm);
  }

  for (const p of parts) totalData += p.length;

  const merged = new Uint8Array(totalData);
  let offset = 0;
  for (const p of parts) {
    merged.set(p, offset);
    offset += p.length;
  }

  return encodeWav(merged.subarray(0, totalData - (totalData % bytesPerFrame)), targetRate, targetChannels, 16);
}

function toTargetFormat(
  data: Uint8Array,
  info: WavInfo,
  targetRate: number,
  targetChannels: number,
  targetBits: number,
): Uint8Array {
  // 既にターゲット形式ならそのまま返す
  if (
    info.sampleRate === targetRate &&
    info.channels === targetChannels &&
    info.bitsPerSample === targetBits
  ) {
    return data.slice();
  }

  // 8bit / 24bit / 32bit → 16bit PCM モノラル/ステレオ
  const inputBytes = info.bitsPerSample / 8;
  const inputFrameSize = inputBytes * info.channels;
  const frameCount = Math.floor(data.length / inputFrameSize);

  // 1) ビット深度を 16bit に変換しつつチャンネル数をターゲットに合わせる
  const converted = new Uint8Array(frameCount * targetChannels * 2);
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(converted.buffer);

  for (let f = 0; f < frameCount; f++) {
    for (let c = 0; c < targetChannels; c++) {
      const srcChannel = Math.min(c, info.channels - 1);
      const pos = f * inputFrameSize + srcChannel * inputBytes;
      let sample: number;
      if (info.bitsPerSample === 8) {
        sample = (data[pos] - 128) / 128;
      } else if (info.bitsPerSample === 16) {
        sample = inView.getInt16(pos, true) / 32768;
      } else if (info.bitsPerSample === 24) {
        const v = data[pos] | (data[pos + 1] << 8) | (data[pos + 2] << 16);
        sample = (v << 8 >> 8) / 8388608;
      } else if (info.bitsPerSample === 32) {
        // 32bit は float か int かの判別が難しいが、int32 として扱う
        sample = inView.getInt32(pos, true) / 2147483648;
      } else {
        sample = 0;
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      outView.setInt16((f * targetChannels + c) * 2, Math.round(clamped * 32767), true);
    }
  }

  if (info.sampleRate === targetRate) {
    return converted;
  }

  // 2) 簡易リサンプリング（線形補間）
  const ratio = targetRate / info.sampleRate;
  const outFrames = Math.max(1, Math.floor(frameCount * ratio));
  const resampled = new Uint8Array(outFrames * targetChannels * 2);
  const resView = new DataView(resampled.buffer);
  for (let i = 0; i < resampled.length / 2; i++) {
    const outFrame = Math.floor(i / targetChannels);
    const c = i % targetChannels;
    const srcPos = outFrame / ratio;
    const i0 = Math.min(frameCount - 1, Math.floor(srcPos));
    const i1 = Math.min(frameCount - 1, i0 + 1);
    const frac = srcPos - i0;
    const s0 = outView.getInt16((i0 * targetChannels + c) * 2, true);
    const s1 = outView.getInt16((i1 * targetChannels + c) * 2, true);
    resView.setInt16(i * 2, Math.round(s0 + (s1 - s0) * frac), true);
  }
  return resampled;
}

/** 音声（WAV）の長さ（秒）を返す。解析できなければ undefined。 */
export function wavDurationSec(bytes: Uint8Array): number | undefined {
  const info = parseWav(bytes);
  return info ? info.durationSec : undefined;
}
