<div align="center">

![melodrop — Air-Gapped Acoustic Data Modem](assets/social-preview.png)

# melodrop

**Zero-dependency data-over-sound CLI & air-gapped acoustic modem — encodes secrets, Wi-Fi logins, and links into pentatonic melodies or near-ultrasonic audio.**

[![CI](https://github.com/GrimmReaper0/melodrop/actions/workflows/ci.yml/badge.svg)](https://github.com/GrimmReaper0/melodrop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)](#quick-start)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18.0.0-339933.svg)](package.json)

</div>

---

Most **data-over-sound** tools sound like a screeching 1990s dial-up modem or require compiling native C/C++ libraries. **`melodrop`** is a **zero-dependency Node.js acoustic data modem** that encodes any short UTF-8 payload (up to 240 bytes) into a **G-major pentatonic glass-harp melody** or a **near-ultrasonic 16.6–19.0 kHz whisper** inside a standard `.wav` file—reconstructible bit-for-bit with **zero internet, zero Bluetooth, zero pairing, and zero native builds**.

## Preview

![melodrop CLI encode/decode run and real G-major pentatonic note spectrum](assets/cli-preview.png)

## Why melodrop?

- **Air-Gapped Secret & Token Transfer**: Move a Wi-Fi QR string, 2FA/TOTP seed, SSH key snippet, or short API secret across an offline gap with zero network trace.
- **Musical or Near-Ultrasonic Modes**: Choose between an audible **G-major pentatonic** melody (pleasant in rooms and voice notes), a quiet **16.6–19.0 kHz near-ultrasonic** profile, or a **fast 16-FSK** telemetry burst.
- **Pure Deterministic DSP (No AI, No Native Deps)**: Exact **Goertzel DFT** tone bank demodulation, **Hann windowing**, 4-lane parallel **Hamming(7,4)** forward error correction, and **CRC-16/CCITT** frame verification—all in a single zero-dependency Node.js module.
- **Lightweight `ggwave` / `quiet` Alternative for JS**: Runs anywhere Node.js `>= 18` runs with zero `node_modules` or CMake toolchains.

## Quick Start

```bash
# Encode a Wi-Fi login into a playable G-major pentatonic melody (.wav)
npx melodrop encode "WIFI:T:WPA;S:StudioLab;P:harpsichord-88;;" --profile pentatonic -o wifi.wav

# Decode the .wav file back into exact UTF-8 text (verifies CRC-16 + Hamming ECC)
npx melodrop decode wifi.wav

# Encode a URL using the near-ultrasonic (16.6–19.0 kHz) profile
npx melodrop encode "https://github.com/GrimmReaper0/melodrop" --profile ultrasonic -o ultra.wav
npx melodrop decode ultra.wav
```

## Acoustic Profiles

| Profile | Frequency Band | Symbol Rate | Envelope | Best Use Case |
| :--- | :--- | ---: | :--- | :--- |
| `pentatonic` *(default)* | 392 Hz – 3,136 Hz (G4–G7 scale) | 88 ms / note | Glass-harp decay | Pleasant room broadcasts & voice-note audio |
| `ultrasonic` | 16.6 kHz – 19.0 kHz (160 Hz spacing) | 68 ms / sym | Smooth raised-cosine | Quiet offices & near-silent pairing |
| `fast` | 1.2 kHz – 4.8 kHz (240 Hz 16-FSK) | 44 ms / sym | Smooth raised-cosine | High-speed local terminal bursts |

## Protocol Architecture

```text
UTF-8 Payload (<= 240 B)
  └─► Frame [0xA5 | 0x01 | lenHi | lenLo | payload | CRC-16/CCITT]
        └─► 4-Bit Nibbles (0x0..0xF)
              └─► 4-Lane Parallel Hamming(7,4) FEC (repairs 1 corrupted symbol per 7-note block)
                    └─► 6-Tone Alternating Sync Preamble + Enveloped Sine Synthesis
                          └─► 44.1 kHz 16-Bit Mono .WAV ──► Goertzel DFT Bank ──► Exact Bytes
```

## CLI Reference

```text
Usage:
  melodrop encode "<message>" [-p pentatonic|ultrasonic|fast] [-o out.wav]
  melodrop decode <input.wav> [-p pentatonic|ultrasonic|fast]

Options:
  -p, --profile <name>   Acoustic modulation profile (default: pentatonic on encode, auto-detect on decode)
  -o, --output <file>    Output .wav path (default: melodrop.wav)
  -h, --help             Show help
```

## Local Development

```bash
git clone https://github.com/GrimmReaper0/melodrop.git
cd melodrop
node ./cli/melodrop.mjs --help
npm test
```

`npm test` syntax-checks `cli/melodrop.mjs` and runs full encode-to-WAV-and-decode round-trip verification across all three profiles (`pentatonic`, `ultrasonic`, and `fast`).

## Security & Privacy

`melodrop` runs 100% locally in your terminal with zero network calls. Because acoustic broadcasts in audible or near-ultrasonic bands can be captured by any microphone within earshot, encrypt sensitive secrets (e.g., with `age` or `gpg`) before encoding in shared environments. See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Contributing

Contributions are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md) for ideas (new musical scales, Reed-Solomon ECC modes, and cross-hardware microphone benchmarks).

## License

MIT © 2026 grimmerofhope
