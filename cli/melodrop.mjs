#!/usr/bin/env node
/**
 * melodrop — Zero-dependency acoustic data modem CLI (Pentatonic / Ultrasonic / Fast 16-FSK)
 *
 * Encode text into a playable .wav melody:
 *   node cli/melodrop.mjs encode "WIFI:T:WPA;S:Lab;P:secret;;" --profile pentatonic -o wifi.wav
 *
 * Decode any .wav recording back into exact text (with Hamming(7,4) ECC + CRC-16 verification):
 *   node cli/melodrop.mjs decode wifi.wav
 *
 * License: MIT
 */
import fs from 'node:fs';

const SAMPLE_RATE = 44100;
const FRAME_MAGIC = 0xa5;
const FRAME_VERSION = 0x01;
const PREAMBLE_PAIRS = 3;

const PROFILES = {
  pentatonic: {
    name: 'Pentatonic Glass Harp',
    symbolMs: 88,
    guardMs: 8,
    syncA: 493.88,
    syncB: 739.99,
    envelope: 'harp',
    freqs: [392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0, 2349.32, 2637.02, 3135.96],
  },
  ultrasonic: {
    name: 'Near-Ultrasonic Whisper',
    symbolMs: 68,
    guardMs: 6,
    syncA: 16200,
    syncB: 16400,
    envelope: 'smooth',
    freqs: Array.from({ length: 16 }, (_, i) => 16600 + i * 160),
  },
  fast: {
    name: 'High-Speed Telemetry',
    symbolMs: 44,
    guardMs: 4,
    syncA: 800,
    syncB: 1000,
    envelope: 'smooth',
    freqs: Array.from({ length: 16 }, (_, i) => 1200 + i * 240),
  },
};

function crc16(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xffff) : ((crc << 1) & 0xffff);
    }
  }
  return crc & 0xffff;
}

function hammingEncode(nibbles) {
  const out = [];
  for (let i = 0; i < nibbles.length; i += 4) {
    const d0 = (nibbles[i] ?? 0) & 0xf;
    const d1 = (nibbles[i + 1] ?? 0) & 0xf;
    const d2 = (nibbles[i + 2] ?? 0) & 0xf;
    const d3 = (nibbles[i + 3] ?? 0) & 0xf;
    out.push(d0 ^ d1 ^ d3, d0 ^ d2 ^ d3, d0, d1 ^ d2 ^ d3, d1, d2, d3);
  }
  return out;
}

function hammingDecode(symbols) {
  const data = [];
  let symbolsCorrected = 0;
  const blocks = Math.floor(symbols.length / 7);
  for (let b = 0; b < blocks; b++) {
    const blk = symbols.slice(b * 7, b * 7 + 7).map((v) => v & 0xf);
    const touched = new Set();
    for (let bit = 0; bit < 4; bit++) {
      const mask = 1 << bit;
      const g = (idx) => (blk[idx] & mask ? 1 : 0);
      const s = ((g(3) ^ g(4) ^ g(5) ^ g(6)) << 2) | ((g(1) ^ g(2) ^ g(5) ^ g(6)) << 1) | (g(0) ^ g(2) ^ g(4) ^ g(6));
      if (s >= 1 && s <= 7) {
        blk[s - 1] ^= mask;
        touched.add(s - 1);
      }
    }
    symbolsCorrected += touched.size;
    data.push(blk[2], blk[4], blk[5], blk[6]);
  }
  return { data, symbolsCorrected };
}

function writeTone(out, offset, symLen, guardLen, freq, sr, envelope, amp = 0.75) {
  const active = Math.max(16, symLen - guardLen);
  const omega = (2 * Math.PI * freq) / sr;
  const atk = Math.max(8, Math.floor(active * (envelope === 'harp' ? 0.08 : 0.14)));
  const rel = Math.max(8, Math.floor(active * 0.16));
  for (let i = 0; i < active; i++) {
    let env = 1;
    if (i < atk) env = 0.5 * (1 - Math.cos((Math.PI * i) / atk));
    else if (envelope === 'harp') {
      env = Math.exp(-1.35 * ((i - atk) / Math.max(1, active - atk)));
      if (i > active - rel) env *= 0.5 * (1 - Math.cos((Math.PI * (active - i)) / rel));
    } else if (i > active - rel) {
      env = 0.5 * (1 - Math.cos((Math.PI * (active - i)) / rel));
    }
    out[offset + i] = amp * env * Math.sin(omega * i);
  }
}

function encodeToSamples(text, profileKey) {
  const profile = PROFILES[profileKey] || PROFILES.pentatonic;
  const payload = Buffer.from(text, 'utf8').subarray(0, 240);
  const body = new Uint8Array(4 + payload.length);
  body[0] = FRAME_MAGIC;
  body[1] = FRAME_VERSION;
  body[2] = (payload.length >> 8) & 0xff;
  body[3] = payload.length & 0xff;
  body.set(payload, 4);
  const crc = crc16(body);
  const frame = new Uint8Array(body.length + 2);
  frame.set(body, 0);
  frame[body.length] = (crc >> 8) & 0xff;
  frame[body.length + 1] = crc & 0xff;

  const nibbles = [];
  for (const byte of frame) {
    nibbles.push((byte >> 4) & 0xf, byte & 0xf);
  }
  const symbols = hammingEncode(nibbles);
  const symLen = Math.round((profile.symbolMs / 1000) * SAMPLE_RATE);
  const guardLen = Math.round((profile.guardMs / 1000) * SAMPLE_RATE);
  const lead = Math.round(0.14 * SAMPLE_RATE);
  const trail = Math.round(0.18 * SAMPLE_RATE);
  const preambleCount = PREAMBLE_PAIRS * 2;
  const samples = new Float32Array(lead + (preambleCount + symbols.length) * symLen + trail);

  let cur = lead;
  for (let p = 0; p < preambleCount; p++) {
    writeTone(samples, cur, symLen, guardLen, p % 2 === 0 ? profile.syncA : profile.syncB, SAMPLE_RATE, 'smooth', 0.78);
    cur += symLen;
  }
  for (const sym of symbols) {
    writeTone(samples, cur, symLen, guardLen, profile.freqs[sym], SAMPLE_RATE, profile.envelope, 0.75);
    cur += symLen;
  }
  return { samples, symbols: symbols.length, durationSec: samples.length / SAMPLE_RATE, crc };
}

function goertzel(samples, start, len, freq, sr) {
  if (len <= 4 || start < 0 || start + len > samples.length) return 0;
  const omega = (2 * Math.PI * freq) / sr;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0, s1 = 0, s2 = 0;
  const inv = 1 / (len - 1);
  for (let i = 0; i < len; i++) {
    const hann = 0.5 * (1 - Math.cos(2 * Math.PI * i * inv));
    s0 = samples[start + i] * hann + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const pwr = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return pwr > 0 ? pwr / (len * len) : 0;
}

function decodeSamples(samples, sr, preferredKey) {
  const keys = preferredKey ? [preferredKey, ...Object.keys(PROFILES).filter((k) => k !== preferredKey)] : Object.keys(PROFILES);
  for (const key of keys) {
    const profile = PROFILES[key];
    const symLen = Math.round((profile.symbolMs / 1000) * sr);
    const preambleCount = PREAMBLE_PAIRS * 2;
    const preambleLen = preambleCount * symLen;
    if (samples.length < preambleLen + symLen * 14) continue;

    const evalOff = Math.floor(symLen * 0.14);
    const evalLen = Math.floor(symLen * 0.68);
    const step = Math.max(32, Math.floor(symLen / 8));

    const scoreAt = (pos) => {
      let ratio = 0, minE = Infinity;
      for (let p = 0; p < preambleCount; p++) {
        const seg = pos + p * symLen + evalOff;
        const pA = goertzel(samples, seg, evalLen, profile.syncA, sr);
        const pB = goertzel(samples, seg, evalLen, profile.syncB, sr);
        const exp = p % 2 === 0 ? pA : pB;
        const opp = p % 2 === 0 ? pB : pA;
        if (exp < 1e-7) return 0;
        if (exp < minE) minE = exp;
        ratio += exp / (opp + 1e-9);
      }
      const avg = ratio / preambleCount;
      return avg >= 3.2 ? Math.min(avg, 500) * Math.sqrt(minE) : 0;
    };

    let bestPos = -1, bestScore = 0;
    const maxStart = samples.length - preambleLen - symLen * 14;
    for (let pos = 0; pos <= maxStart; pos += step) {
      const sc = scoreAt(pos);
      if (sc > bestScore) { bestScore = sc; bestPos = pos; }
    }
    if (bestPos < 0) continue;

    const fineStep = Math.max(8, Math.floor(symLen / 32));
    let refPos = bestPos, refScore = bestScore;
    for (let pos = Math.max(0, bestPos - step); pos <= Math.min(maxStart, bestPos + step); pos += fineStep) {
      const sc = scoreAt(pos);
      if (sc > refScore) { refScore = sc; refPos = pos; }
    }

    const dataStart = refPos + preambleLen;
    const pick = (idx) => {
      const seg = dataStart + idx * symLen + evalOff;
      if (seg + evalLen > samples.length) return -1;
      let best = 0, maxP = -1;
      for (let f = 0; f < 16; f++) {
        const p = goertzel(samples, seg, evalLen, profile.freqs[f], sr);
        if (p > maxP) { maxP = p; best = f; }
      }
      return best;
    };

    const raw = [];
    for (let i = 0; i < 14; i++) raw.push(pick(i));
    if (raw.includes(-1)) continue;
    const hdrNib = hammingDecode(raw).data;
    const magic = (hdrNib[0] << 4) | hdrNib[1];
    const ver = (hdrNib[2] << 4) | hdrNib[3];
    const len = (((hdrNib[4] << 4) | hdrNib[5]) << 8) | ((hdrNib[6] << 4) | hdrNib[7]);
    if (magic !== FRAME_MAGIC || ver !== FRAME_VERSION || len > 240) continue;

    const totalNib = (4 + len + 2) * 2;
    const totalSym = Math.ceil(totalNib / 4) * 7;
    for (let i = 14; i < totalSym; i++) raw.push(pick(i));
    if (raw.includes(-1)) continue;

    const { data, symbolsCorrected } = hammingDecode(raw);
    const bytes = new Uint8Array(4 + len + 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (data[i * 2] << 4) | data[i * 2 + 1];
    const rxCrc = (bytes[4 + len] << 8) | bytes[4 + len + 1];
    const calcCrc = crc16(bytes.subarray(0, 4 + len));
    if (rxCrc === calcCrc) {
      return {
        ok: true,
        profile: key,
        text: Buffer.from(bytes.subarray(4, 4 + len)).toString('utf8'),
        symbolsCorrected,
        crcHex: '0x' + rxCrc.toString(16).toUpperCase().padStart(4, '0'),
      };
    }
  }
  return { ok: false, error: 'No valid melodrop signal decoded.' };
}

function writeWav(filePath, samples, sr) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function readWav(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a valid RIFF/WAVE file');
  }
  let off = 12, ch = 1, sr = 44100, bits = 16, dataOff = -1, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    off += 8;
    if (id === 'fmt ') {
      ch = buf.readUInt16LE(off + 2);
      sr = buf.readUInt32LE(off + 4);
      bits = buf.readUInt16LE(off + 14);
    } else if (id === 'data') {
      dataOff = off;
      dataLen = Math.min(sz, buf.length - off);
      break;
    }
    off += sz + (sz % 2);
  }
  const bps = bits / 8;
  const frames = Math.floor(dataLen / (bps * ch));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < ch; c++) {
      const p = dataOff + (i * ch + c) * bps;
      sum += bits === 16 ? buf.readInt16LE(p) / 32768 : buf.readFloatLE(p);
    }
    samples[i] = sum / ch;
  }
  return { samples, sampleRate: sr };
}

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === '-h' || cmd === '--help') {
  console.log(`melodrop — Air-gapped musical acoustic data modem (zero dependencies)

Usage:
  melodrop encode "<message>" [-p pentatonic|ultrasonic|fast] [-o out.wav]
  melodrop decode <input.wav> [-p pentatonic|ultrasonic|fast]
`);
  process.exit(0);
}

const flag = (shortF, longF, fallback) => {
  const idx = args.findIndex((a) => a === shortF || a === longF);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};

if (cmd === 'encode') {
  const message = args[1];
  if (!message) {
    console.error('Error: provide a text message to encode.');
    process.exit(1);
  }
  const profile = flag('-p', '--profile', 'pentatonic');
  const outPath = flag('-o', '--output', 'melodrop.wav');
  const { samples, symbols, durationSec, crc } = encodeToSamples(message, profile);
  writeWav(outPath, samples, SAMPLE_RATE);
  console.error(`[melodrop] Encoded ${Buffer.byteLength(message)} bytes (${symbols} notes, ${durationSec.toFixed(2)}s, ${profile}, CRC 0x${crc.toString(16).toUpperCase().padStart(4, '0')}) -> ${outPath}`);
} else if (cmd === 'decode') {
  const inPath = args[1];
  if (!inPath) {
    console.error('Error: provide a .wav file to decode.');
    process.exit(1);
  }
  const profile = flag('-p', '--profile', '');
  const { samples, sampleRate } = readWav(inPath);
  const res = decodeSamples(samples, sampleRate, profile || undefined);
  if (!res.ok) {
    console.error(`[melodrop] Decode failed: ${res.error}`);
    process.exit(2);
  }
  process.stdout.write(res.text + '\n');
  console.error(`[melodrop] Decoded OK (${res.profile}, CRC ${res.crcHex}, ${res.symbolsCorrected} symbols repaired)`);
} else {
  console.error(`Unknown command "${cmd}". Use "encode" or "decode".`);
  process.exit(1);
}
