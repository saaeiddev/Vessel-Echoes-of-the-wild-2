import os
import math
import wave
import struct
import numpy as np

OUT_DIR = "/workspace/assets/audio"
os.makedirs(OUT_DIR, exist_ok=True)
SR = 44100


def save_wav(filename, samples):
    samples = np.clip(samples, -1.0, 1.0)
    pcm = (samples * 32767.0).astype(np.int16)
    path = os.path.join(OUT_DIR, filename)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    print(f"Saved {path} ({len(samples)/SR:.2f}s)")


def lowpass(x, cutoff_hz):
    rc = 1.0 / (2.0 * math.pi * cutoff_hz)
    dt = 1.0 / SR
    alpha = dt / (rc + dt)
    y = np.zeros_like(x)
    prev = 0.0
    for i in range(len(x)):
        prev = prev + alpha * (x[i] - prev)
        y[i] = prev
    return y


def make_all_sfx():
    rng = np.random.default_rng(42)

    # 1. Forest Ambience Loop (gentle wind + babbling river + distant bird chirps, 8s seamless)
    dur = 8.0
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = rng.standard_normal(len(t))
    wind = lowpass(noise, 320.0) * (0.20 + 0.08 * np.sin(2 * np.pi * t / dur))
    water = lowpass(rng.standard_normal(len(t)), 1400.0) - lowpass(rng.standard_normal(len(t)), 450.0)
    water *= 0.09 * (0.85 + 0.15 * np.sin(2 * np.pi * 2 * t / dur))
    amb = wind + water
    # Add 3 gentle distant bird chirps
    for start_s, f0, f1 in [(1.4, 2400, 3100), (4.2, 2800, 2200), (6.5, 2600, 3400)]:
        i0 = int(start_s * SR)
        clen = int(0.18 * SR)
        ct = np.linspace(0, 0.18, clen, endpoint=False)
        freq = np.linspace(f0, f1, clen)
        env = np.sin(np.pi * ct / 0.18) ** 2
        amb[i0:i0 + clen] += 0.055 * env * np.sin(2 * np.pi * np.cumsum(freq) / SR)
    save_wav("amb_forest.wav", amb * 0.7)

    # 2. Possess Whoosh & Ethereal Chime (1.1s)
    dur = 1.1
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.sin(np.pi * t / dur) ** 0.7 * np.exp(-1.5 * t)
    whoosh = lowpass(rng.standard_normal(len(t)), 900.0) * np.sin(np.pi * t / dur) * 0.45
    # Shimmering harmonic chord (D5, A5, E6, F#6)
    chime = (
        0.35 * np.sin(2 * np.pi * (587.33 + 60 * t) * t)
        + 0.25 * np.sin(2 * np.pi * 880.0 * t)
        + 0.18 * np.sin(2 * np.pi * 1318.5 * t)
        + 0.12 * np.sin(2 * np.pi * 1480.0 * t)
    ) * env
    save_wav("sfx_possess.wav", (whoosh + chime) * 0.75)

    # 3. Exit Host / Spirit Release (0.7s)
    dur = 0.7
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-3.5 * t) * (1 - np.exp(-40 * t))
    sweep = np.sin(2 * np.pi * (880 * np.exp(-0.9 * t)) * t) * 0.38
    airy = lowpass(rng.standard_normal(len(t)), 1600.0) * env * 0.35
    save_wav("sfx_exit.wav", (sweep + airy) * env * 0.85)

    # 4. Fox Footstep (light agile paw on moss, 0.12s)
    dur = 0.12
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-32 * t)
    step = lowpass(rng.standard_normal(len(t)), 1100.0) * env * 0.45 + np.sin(2 * np.pi * 160 * t) * env * 0.25
    save_wav("sfx_step_fox.wav", step * 0.8)

    # 5. Human Footstep (boot on dirt/stone, 0.16s)
    dur = 0.16
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-24 * t)
    step = lowpass(rng.standard_normal(len(t)), 650.0) * env * 0.55 + np.sin(2 * np.pi * 115 * np.exp(-8 * t) * t) * env * 0.45
    save_wav("sfx_step_human.wav", step * 0.85)

    # 6. Stoneback Footstep (deep heavy thud, 0.35s)
    dur = 0.35
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-10 * t)
    sub = np.sin(2 * np.pi * (72 * np.exp(-4 * t)) * t) * env * 0.75
    gravel = lowpass(rng.standard_normal(len(t)), 340.0) * np.exp(-14 * t) * 0.5
    save_wav("sfx_step_stoneback.wav", (sub + gravel) * 0.85)

    # 7. Fox Scent Vision + Dash (0.65s)
    dur = 0.65
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-4.0 * t) * (1 - np.exp(-60 * t))
    dash = lowpass(rng.standard_normal(len(t)), 1800.0) * np.exp(-9 * t) * 0.45
    ping = (np.sin(2 * np.pi * 740 * t) + 0.5 * np.sin(2 * np.pi * 1108.7 * t)) * env * 0.38
    save_wav("sfx_fox_ability.wav", (dash + ping) * 0.8)

    # 8. Human Rune Activation + Stone Gate Rumble (1.5s)
    dur = 1.5
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    chime_env = np.exp(-2.2 * t) * (1 - np.exp(-50 * t))
    chime = (np.sin(2 * np.pi * 523.25 * t) + 0.6 * np.sin(2 * np.pi * 783.99 * t) + 0.4 * np.sin(2 * np.pi * 1046.5 * t)) * chime_env * 0.35
    rumble_env = np.sin(np.pi * t / dur)
    rumble = lowpass(rng.standard_normal(len(t)), 180.0) * rumble_env * 0.65
    save_wav("sfx_rune_gate.wav", (chime + rumble) * 0.85)

    # 9. Stoneback Heavy Ground Smash + Wall Shatter (1.2s)
    dur = 1.2
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    boom = np.sin(2 * np.pi * (95 * np.exp(-6 * t)) * t) * np.exp(-5 * t) * 0.85
    crack = lowpass(rng.standard_normal(len(t)), 1400.0) * np.exp(-6 * t) * 0.65
    # Secondary crumbling rocks
    crumb = lowpass(rng.standard_normal(len(t)), 500.0) * np.maximum(0, np.sin(np.pi * (t - 0.15) / 1.0)) * 0.35
    save_wav("sfx_smash.wav", (boom + crack + crumb) * 0.85)

    # 10. Sanctuary Awakening Fanfare (2.4s)
    dur = 2.4
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.sin(np.pi * t / dur) ** 0.55
    # Lush ascending mystical chord (D4, A4, D5, F#5, A5, D6)
    freqs = [293.66, 440.0, 587.33, 739.99, 880.0, 1174.66]
    chord = np.zeros_like(t)
    for idx, f in enumerate(freqs):
        delay = idx * 0.12
        local = np.maximum(0.0, t - delay)
        e = np.where(t >= delay, np.exp(-0.9 * local) * (1 - np.exp(-12 * local)), 0.0)
        chord += (0.28 / (1 + idx * 0.18)) * e * np.sin(2 * np.pi * f * t)
    save_wav("sfx_awakening.wav", chord * env * 0.9)

    # 11. UI Click (0.07s)
    dur = 0.07
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    click = np.sin(2 * np.pi * 680 * t) * np.exp(-48 * t) * 0.45
    save_wav("sfx_ui_click.wav", click)


if __name__ == "__main__":
    make_all_sfx()
    print("All SFX synthesized successfully.")
