#!/usr/bin/env python3
"""Writes the loudness of the music in three bands, 30 times a second, for the sound button's bars.

    python3 scripts/music-envelope.py web/public/music/lovely-piano-song.mp3

Output: the same path with `.json` instead of `.mp3`: {"fps", "bands", "data"}, where data is base64 of the bytes
[low, mid, high] per frame (0–255, each band scaled to its own loudest moment, on a square-root curve so quiet
passages still move). JSON so that every static host serves it. Needs ffmpeg and
numpy; run it again only when the track changes (the result is committed, the build does not need it).
"""
import base64
import json
import subprocess
import sys

import numpy as np

RATE = 16000
FPS = 30
BANDS = [(40, 300), (300, 2000), (2000, 7000)]


def main(path: str) -> None:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32)
    hop = RATE // FPS
    size = 1024
    window = np.hanning(size)
    freqs = np.fft.rfftfreq(size, 1 / RATE)
    frames = len(x) // hop
    out = np.zeros((frames, len(BANDS)))
    padded = np.concatenate([np.zeros(size // 2, dtype=np.float32), x, np.zeros(size, dtype=np.float32)])
    for i in range(frames):
        spectrum = np.abs(np.fft.rfft(window * padded[i * hop : i * hop + size])) ** 2
        for b, (lo, hi) in enumerate(BANDS):
            out[i, b] = np.sqrt(spectrum[(freqs >= lo) & (freqs < hi)].sum())
    out /= np.maximum(out.max(axis=0), 1e-9)
    data = np.clip(np.sqrt(out) * 255, 0, 255).astype(np.uint8)
    target = path.rsplit(".", 1)[0] + ".json"
    with open(target, "w") as f:
        json.dump({"fps": FPS, "bands": len(BANDS), "data": base64.b64encode(data.tobytes()).decode()}, f)
    print(f"{target}: {frames} frames, {data.nbytes} bytes")


if __name__ == "__main__":
    main(sys.argv[1])
