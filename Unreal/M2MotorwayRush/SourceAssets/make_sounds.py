"""Synthesizes the game's sound effects as 16-bit mono WAV files (stdlib only)."""
import math, random, struct, wave, os, sys
SR = 44100
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Audio")
random.seed(7)

def save(name, s):
    peak = max(1e-9, max(abs(x) for x in s))
    k = 0.89 / peak
    with wave.open(os.path.join(OUT, name + ".wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, x * k)) * 32767)) for x in s))

def env(t, a, d, total):
    if t < a: return t / a
    if t > total - d: return max(0.0, (total - t) / d)
    return 1.0

def lowpass(s, c):
    y = 0.0; o = []
    for x in s:
        y += c * (x - y); o.append(y)
    return o

def noise(n): return [random.uniform(-1, 1) for _ in range(n)]

# engine loop: 1 s, integer-Hz partials so it loops seamlessly; pitch is driven by RPM in game
n = SR; f = 50
nz = lowpass(noise(n), 0.08)
eng = []
for i in range(n):
    t = i / SR
    w = 2 * math.pi * f * t
    pulse = 1 + 0.35 * math.sin(2 * w)
    v = (0.45 * math.sin(w) + 0.9 * math.sin(2 * w) + 0.35 * math.sin(3 * w + 0.3) + 0.5 * math.sin(4 * w + 1.1)
         + 0.22 * math.sin(6 * w) + 0.12 * math.sin(8 * w + 0.5) + 0.06 * math.sin(12 * w)) * pulse
    eng.append(v + 0.35 * nz[i] * pulse)
save("engine", eng)

# siren: wail, 4 s, phase-continuous loop
n = SR * 4; T = 4.0
inst = [700 + 650 * (0.5 - 0.5 * math.cos(2 * math.pi * i / n)) for i in range(n)]
cyc = sum(inst) / SR; adj = round(cyc) / cyc
ph = 0.0; sir = []
for i in range(n):
    ph += 2 * math.pi * inst[i] * adj / SR
    sir.append(math.sin(ph) + 0.3 * math.sin(3 * ph) + 0.15 * math.sin(5 * ph))
save("siren", sir)

def tones(freqs, dur, harm=(1, .5, .3, .2), a=0.02, d=0.08, saw=False):
    n = int(SR * dur); o = []
    for i in range(n):
        t = i / SR; v = 0
        for f in freqs:
            for h, amp in enumerate(harm, 1):
                v += amp * math.sin(2 * math.pi * f * h * t) / (h if saw else 1)
        o.append(v * env(t, a, d, dur))
    return o

save("horn", tones([410, 512], 0.75, (1, .6, .4, .3, .2)))
save("truckhorn", tones([165, 208, 247], 1.3, (1, .8, .6, .5, .4, .3, .25, .2), a=0.05, d=0.15, saw=True))
save("beep", tones([880], 0.22, (1, .1), a=0.005, d=0.05))

def bark(f0, f1, dur, rough=0.6):
    n = int(SR * dur); nz = lowpass(noise(n), 0.35); o = []; ph = 0
    for i in range(n):
        t = i / SR; x = t / dur
        f = f0 + (f1 - f0) * x
        ph += 2 * math.pi * f / SR
        tone = math.sin(ph) + 0.6 * math.sin(2 * ph) + 0.4 * math.sin(3 * ph) + 0.25 * math.sin(4 * ph)
        e = (min(1, t / 0.008)) * math.exp(-t * 18)
        o.append((tone * (1 - rough) + nz[i] * 2.2 * rough) * e)
    return o

sil = lambda d: [0.0] * int(SR * d)
save("bark", bark(620, 380, 0.16) + sil(0.12) + bark(680, 400, 0.14, 0.55))

def yelp(dur):
    n = int(SR * dur); o = []; ph = 0
    for i in range(n):
        t = i / SR; x = t / dur
        f = 900 + 700 * math.sin(math.pi * x)
        ph += 2 * math.pi * f / SR
        o.append((math.sin(ph) + 0.3 * math.sin(2 * ph)) * env(t, 0.01, 0.08, dur))
    return o
save("yelp", yelp(0.28) + sil(0.08) + yelp(0.22) + sil(0.1) + yelp(0.35))

def bray():
    o = []
    for k in range(3):
        for hi, dur in ((True, 0.35), (False, 0.45)):
            n = int(SR * dur); ph = 0
            for i in range(n):
                t = i / SR
                f = (880 + 60 * math.sin(t * 30)) if hi else (290 + 25 * math.sin(t * 22))
                ph += 2 * math.pi * f / SR
                saw = 2 * ((ph / (2 * math.pi)) % 1) - 1
                o.append((saw * 0.7 + 0.3 * math.sin(ph)) * env(t, 0.03, 0.06, dur))
    return o
save("bray", bray())

def crash(dur=1.3):
    n = int(SR * dur); nz = noise(n); nzl = lowpass(nz, 0.25); o = []
    parts = [(random.uniform(700, 3200), random.uniform(3, 9), random.uniform(0.2, 0.6)) for _ in range(9)]
    for i in range(n):
        t = i / SR
        v = nz[i] * math.exp(-t * 9) * 0.8 + nzl[i] * math.exp(-t * 3) * 1.5
        v += math.sin(2 * math.pi * 55 * t) * math.exp(-t * 7) * 1.4
        for f, dcy, a in parts: v += a * math.sin(2 * math.pi * f * t) * math.exp(-t * dcy)
        o.append(v * min(1, t / 0.003))
    return o
save("crash", crash())

n = int(SR * 0.28); nzl = lowpass(noise(n), 0.1)
save("thud", [(math.sin(2 * math.pi * 70 * i / SR) * 1.5 + nzl[i] * 2) * math.exp(-i / SR * 16) for i in range(n)])

n = int(SR * 0.7); nzs = lowpass(noise(n), 0.5)
save("scrape", [nzs[i] * (0.6 + 0.4 * math.sin(i / SR * 2 * math.pi * 37)) * env(i / SR, 0.02, 0.25, 0.7) for i in range(n)])

n = int(SR * 0.65); raw = noise(n); o = []; y = 0
for i in range(n):
    t = i / SR; x = t / 0.65
    c = 0.02 + 0.25 * math.sin(math.pi * x) ** 2
    y += c * (raw[i] - y)
    o.append(y * math.sin(math.pi * x) ** 1.5)
save("whoosh", o)

cam = [random.uniform(-1, 1) * math.exp(-i / SR * 120) for i in range(int(SR * 0.05))] + tones([1760], 0.2, (1,), a=0.003, d=0.05)
save("camera", cam)

n = int(SR * 0.9); nz = lowpass(noise(n), 0.6); o = []
for i in range(n):
    t = i / SR
    blip = math.sin(2 * math.pi * 1250 * t) if (0.18 < t < 0.26 or 0.34 < t < 0.42) else 0
    sq = nz[i] * (1 if t < 0.15 or t > 0.75 else 0.15)
    o.append((blip * 0.7 + sq * 0.8) * env(t, 0.005, 0.05, 0.9))
save("radio", o)
print("sounds written to", OUT)
