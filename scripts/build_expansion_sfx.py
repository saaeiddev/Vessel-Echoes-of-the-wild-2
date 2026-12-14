import os
import math
import wave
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


def make_expansion_sfx():
    rng = np.random.default_rng(108)

    # 1. Car Engine Start (crank + warm ignition rumble, 1.05s)
    dur = 1.05
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    crank_env = np.where(t < 0.38, np.sin(np.pi * t / 0.38) * (0.55 + 0.45 * np.sin(2 * np.pi * 14 * t)), 0.0)
    crank = lowpass(rng.standard_normal(len(t)), 520.0) * crank_env * 0.45
    rev_freq = np.where(t < 0.32, 35.0, 72.0 + 55.0 * np.exp(-3.8 * (t - 0.32)))
    rev_phase = 2 * np.pi * np.cumsum(rev_freq) / SR
    rev_env = np.where(t < 0.28, 0.0, (1 - np.exp(-18 * (t - 0.28))) * np.exp(-1.1 * (t - 0.28)))
    rev = (0.50 * np.sin(rev_phase) + 0.28 * np.sin(2 * rev_phase) + 0.14 * np.sin(3 * rev_phase)) * rev_env
    save_wav("sfx_car_start.wav", (crank + rev) * 0.8)

    # 2. Car Engine Loop (seamless 2.0s warm off-road engine purr, integer cycles)
    dur = 2.0
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f0 = 42.0  # 84 cycles in 2.0s -> seamless!
    eng = (
        0.44 * np.sin(2 * np.pi * f0 * t)
        + 0.28 * np.sin(2 * np.pi * (f0 * 2) * t + 0.3)
        + 0.16 * np.sin(2 * np.pi * (f0 * 3) * t + 0.8)
        + 0.09 * np.sin(2 * np.pi * (f0 * 4) * t)
    )
    rumble = lowpass(rng.standard_normal(len(t)), 280.0) * 0.28
    # Crossfade edges for seamless noise loop
    xf = int(0.08 * SR)
    ramp = np.linspace(0, 1, xf)
    rumble[:xf] = rumble[:xf] * ramp + rumble[-xf:] * (1 - ramp)
    save_wav("sfx_car_engine.wav", (eng * 0.58 + rumble) * 0.72)

    # 3. Tire Skid / Gravel Brake Loop (seamless 1.5s)
    dur = 1.5
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    n = rng.standard_normal(len(t))
    band = lowpass(n, 1650.0) - lowpass(n, 380.0)
    gravel = band * (0.65 + 0.2 * np.sin(2 * np.pi * 6 * t))
    xf = int(0.08 * SR)
    ramp = np.linspace(0, 1, xf)
    gravel[:xf] = gravel[:xf] * ramp + gravel[-xf:] * (1 - ramp)
    save_wav("sfx_tire_skid.wav", gravel * 0.65)

    # 4. Vehicle Impact Thud (0.38s)
    dur = 0.38
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    thud = np.sin(2 * np.pi * (105 * np.exp(-9 * t)) * t) * np.exp(-11 * t) * 0.75
    crunch = lowpass(rng.standard_normal(len(t)), 850.0) * np.exp(-16 * t) * 0.55
    save_wav("sfx_vehicle_impact.wav", (thud + crunch) * 0.85)

    # 5. Motorcycle Start (snappy twin rev, 0.85s)
    dur = 0.85
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f = 68.0 + 95.0 * np.exp(-5.0 * np.maximum(0, t - 0.12)) * (1 - np.exp(-25 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    env = (1 - np.exp(-35 * t)) * np.exp(-1.8 * t)
    sig = (0.45 * np.sin(ph) + 0.32 * np.sin(2 * ph) + 0.18 * np.sin(3 * ph) + 0.10 * np.sin(5 * ph)) * env
    save_wav("sfx_moto_start.wav", sig * 0.82)

    # 6. Motorcycle Engine Loop (seamless 2.0s throaty scrambler twin)
    dur = 2.0
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f0 = 64.0  # higher, punchier twin-cylinder character
    moto = (
        0.38 * np.sin(2 * np.pi * f0 * t)
        + 0.30 * np.sin(2 * np.pi * (f0 * 2) * t + 0.4)
        + 0.20 * np.sin(2 * np.pi * (f0 * 3) * t)
        + 0.12 * np.sin(2 * np.pi * (f0 * 5) * t)
    )
    pulse = 0.82 + 0.18 * np.sin(2 * np.pi * 16.0 * t)
    exhaust = lowpass(rng.standard_normal(len(t)), 420.0) * 0.22
    xf = int(0.08 * SR)
    ramp = np.linspace(0, 1, xf)
    exhaust[:xf] = exhaust[:xf] * ramp + exhaust[-xf:] * (1 - ramp)
    save_wav("sfx_moto_engine.wav", (moto * pulse * 0.55 + exhaust) * 0.72)

    # 7. Drone Rotor Startup (electronic boot chime + 4-rotor spin-up, 0.9s)
    dur = 0.9
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    beep = (
        np.where((t > 0.02) & (t < 0.10), np.sin(2 * np.pi * 1180 * t), 0.0)
        + np.where((t > 0.13) & (t < 0.22), np.sin(2 * np.pi * 1560 * t), 0.0)
    ) * 0.25
    rf = 90.0 + 210.0 * (t / dur) ** 1.4
    rph = 2 * np.pi * np.cumsum(rf) / SR
    renv = np.clip((t - 0.10) / 0.5, 0, 1) * np.exp(-0.4 * t)
    spin = (0.35 * np.sin(rph) + 0.22 * np.sin(2 * rph) + lowpass(rng.standard_normal(len(t)), 1400.0) * 0.18) * renv
    save_wav("sfx_drone_start.wav", (beep + spin) * 0.78)

    # 8. Drone Rotor Hover Loop (seamless 2.0s quadcopter hum)
    dur = 2.0
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f0 = 186.0
    # Slight harmonic beating of 4 brushless rotors (all integer cycles in 2.0s!)
    rot = (
        0.24 * np.sin(2 * np.pi * f0 * t)
        + 0.22 * np.sin(2 * np.pi * (f0 + 2.0) * t)
        + 0.18 * np.sin(2 * np.pi * (f0 * 2.0) * t)
        + 0.10 * np.sin(2 * np.pi * (f0 * 3.0) * t)
    )
    air = (lowpass(rng.standard_normal(len(t)), 1900.0) - lowpass(rng.standard_normal(len(t)), 500.0)) * 0.22
    xf = int(0.08 * SR)
    ramp = np.linspace(0, 1, xf)
    air[:xf] = air[:xf] * ramp + air[-xf:] * (1 - ramp)
    save_wav("sfx_drone_rotor.wav", (rot * 0.48 + air) * 0.65)

    # 9. Bird Wing Flap (organic feathered air whoosh, 0.32s)
    dur = 0.32
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.sin(np.pi * t / dur) ** 1.4
    n = rng.standard_normal(len(t))
    whoosh = (lowpass(n, 950.0) - lowpass(n, 160.0)) * env * 0.75
    thump = np.sin(2 * np.pi * (95 - 35 * t / dur) * t) * env * 0.32
    save_wav("sfx_bird_flap.wav", (whoosh + thump) * 0.85)

    # 10. Bird Hawk Call (majestic valley falcon cry, 0.75s)
    dur = 0.75
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.sin(np.pi * t / dur) ** 0.7 * np.exp(-1.1 * t)
    freq = 2850.0 - 950.0 * (t / dur) ** 1.3 + 45.0 * np.sin(2 * np.pi * 24 * t)
    ph = 2 * np.pi * np.cumsum(freq) / SR
    cry = (0.48 * np.sin(ph) + 0.22 * np.sin(2 * ph) + 0.10 * np.sin(3 * ph)) * env
    save_wav("sfx_bird_call.wav", cry * 0.68)

    # 11. Bird Gliding Wind Ambience Loop (seamless 2.0s high-altitude breeze)
    dur = 2.0
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    n = rng.standard_normal(len(t))
    wind = (lowpass(n, 1100.0) - lowpass(n, 220.0)) * (0.45 + 0.12 * np.sin(2 * np.pi * t / dur))
    xf = int(0.1 * SR)
    ramp = np.linspace(0, 1, xf)
    wind[:xf] = wind[:xf] * ramp + wind[-xf:] * (1 - ramp)
    save_wav("sfx_bird_glide.wav", wind * 0.6)

    # 12. Aerial / Eagle Vision Scan Pulse (0.65s)
    dur = 0.65
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = (1 - np.exp(-35 * t)) * np.exp(-3.4 * t)
    pulse = (
        0.38 * np.sin(2 * np.pi * (620 + 260 * t) * t)
        + 0.24 * np.sin(2 * np.pi * 1240 * t)
        + 0.14 * np.sin(2 * np.pi * 1860 * t)
    ) * env
    save_wav("sfx_vision_scan.wav", pulse * 0.75)


if __name__ == "__main__":
    make_expansion_sfx()
    print("All expansion SFX synthesized successfully.")
