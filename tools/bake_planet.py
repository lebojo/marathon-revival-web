"""Bakes Tau Ceti IV into two equirectangular maps: albedo with clouds, and surface (normal xy, ocean, city lights).

Usage: python3 tools/bake_planet.py [width]   (default 4096, writes planet/*.webp at width and width/2)
"""
import multiprocessing
import os
import sys
import numpy as np
from PIL import Image

W = int(sys.argv[1]) if len(sys.argv) > 1 else 4096
H = W // 2
SEA = -0.2  # mostly dry land: water only fills the deepest basins and the rivers

GRADS = np.array([[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]], np.float32)

def hashi(x, y, z, seed):
    h = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791) ^ (seed * 2654435761)
    h &= 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 0x5BD1E995) & 0xFFFFFFFF
    h ^= h >> 15
    return h

def noise(p, seed):
    """Gradient noise in [-1, 1] roughly, p is (..., 3)."""
    i = np.floor(p)
    f = (p - i).astype(np.float32)
    i = i.astype(np.int64)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    corners = {}
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                g = GRADS[hashi(i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz, seed) % 12]
                d = f - np.array([dx, dy, dz], np.float32)
                corners[(dx, dy, dz)] = (g * d).sum(-1)
    lerp = lambda a, b, t: a + (b - a) * t
    x00 = lerp(corners[(0,0,0)], corners[(1,0,0)], u[..., 0])
    x10 = lerp(corners[(0,1,0)], corners[(1,1,0)], u[..., 0])
    x01 = lerp(corners[(0,0,1)], corners[(1,0,1)], u[..., 0])
    x11 = lerp(corners[(0,1,1)], corners[(1,1,1)], u[..., 0])
    return lerp(lerp(x00, x10, u[..., 1]), lerp(x01, x11, u[..., 1]), u[..., 2])

def fbm(p, octaves, seed, gain=0.5, lac=2.03):
    v, a = 0, 0.5
    for o in range(octaves):
        v = v + a * noise(p, seed + o * 101)
        p = p * lac + 17.3
        a *= gain
    return v

def ridged(p, octaves, seed):
    v, a = 0, 0.5
    for o in range(octaves):
        n = 1 - np.abs(noise(p, seed + o * 131))
        v = v + a * n * n
        p = p * 2.1 + 9.1
        a *= 0.5
    return v

def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

def mix(a, b, t):
    return a + (b - a) * t[..., None]

C = lambda *c: np.array(c, np.float32)

def bake_rows(y0, y1):
    ys = (np.arange(y0, y1) + 0.5) / H
    xs = (np.arange(W) + 0.5) / W
    lon = (xs * 2 * np.pi - np.pi)[None, :]
    lat = (np.pi / 2 - ys * np.pi)[:, None]
    p = np.stack(np.broadcast_arrays(np.cos(lat) * np.cos(lon), np.sin(lat) * np.ones_like(lon), np.cos(lat) * np.sin(lon)), -1).astype(np.float32)
    warp = np.stack([fbm(p * 1.4 + 3.1 * k, 4, 10 + k) for k in range(3)], -1)
    q = p + 0.45 * warp
    h = fbm(q * 1.15, 11, 1)
    lowland = smooth(SEA + 0.3, SEA + 0.12, h)
    course = np.abs(fbm(p * 2.6 + 0.35 * warp + 0.05 * fbm(p * 30, 3, 21)[..., None], 6, 20, gain=0.42))
    river = smooth(0.011, 0.005, course / (0.25 + lowland)) * lowland
    land = smooth(SEA, SEA + 0.01, h) * (1 - river)
    mount = smooth(0.5, 0.85, ridged(q * 3.6, 7, 2)) * smooth(SEA + 0.1, SEA + 0.35, h)
    elev = h + 0.25 * mount + 0.05 * fbm(p * 40, 6, 6)
    absl = np.abs(lat) / (np.pi / 2)
    temp = 1 - 0.9 * absl - 0.5 * np.maximum(elev - 0.1, 0) + 0.12 * fbm(p * 3 + 1.0, 6, 4)
    mottle = fbm(p * 48, 6, 5, gain=0.65)

    # Rust plains broken by slate and chalk, with rare crimson, sulphur and teal growth
    ocean = mix(C(0.003, 0.012, 0.016), C(0.012, 0.06, 0.068), smooth(-0.08, 0.0, h - SEA))
    rust, umber, slate, chalk = C(0.25, 0.105, 0.04), C(0.10, 0.05, 0.026), C(0.07, 0.115, 0.13), C(0.36, 0.42, 0.42)
    crimson, sulphur, teal, snow = C(0.24, 0.045, 0.035), C(0.29, 0.21, 0.04), C(0.03, 0.13, 0.115), C(0.72, 0.78, 0.80)
    patch = lambda scale, seed: fbm(p * scale + 0.5 * warp, 9, seed, gain=0.6)
    mineral = patch(3.2, 3)
    ground = mix(rust, umber, smooth(-0.15, 0.25, patch(5.0, 7)))
    ground = mix(ground, slate, smooth(-0.02, 0.08, mineral))
    ground = mix(ground, chalk, smooth(0.16, 0.36, mineral + 0.3 * mottle) * 0.75)
    for tint, seed in ((crimson, 31), (sulphur, 32), (teal, 33)):
        ground = mix(ground, tint, smooth(0.26, 0.46, patch(6.5, seed) + 0.2 * mottle) * 0.7)
    ground = ground * np.clip(1 + 1.2 * mottle, 0.25, 2)[..., None]
    albedo = mix(ocean, ground, land)
    albedo = mix(albedo, snow, smooth(0.14, 0.04, temp + 0.08 * mottle))

    band = 0.55 + 0.45 * np.cos(absl * np.pi * 3.2)
    cw = np.stack([fbm(p * 2.0 + 7.7 * k, 5, 40 + k) for k in range(3)], -1)
    cq = p + 0.6 * cw
    cq = cq * np.array([1, 2.4, 1], np.float32)
    c = fbm(cq * 2.6, 9, 50, gain=0.55)
    clouds = 0.7 * smooth(0.08, 0.45, c + 0.14 * (band - 0.55)) * (0.55 + 0.45 * smooth(-0.2, 0.3, fbm(p * 9, 4, 60)))

    coast = np.maximum(smooth(0.09, 0.0, h - SEA), smooth(0.05, 0.01, course) * lowland) * land
    cluster = smooth(0.18, 0.38, fbm(p * 22, 5, 70))
    spark = np.clip(noise(p * 420, 80) * 2.2, 0, 1) ** 3
    lights = np.clip(coast * cluster * spark * smooth(0.15, 0.4, temp) * 3.0, 0, 1)

    height = np.clip((elev - SEA) / 0.8, 0, 1) * land
    return albedo, np.stack([height, 1 - land, lights], -1), clouds

def to8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)

albedo = np.zeros((H, W, 3), np.uint8); surface = np.zeros((H, W, 3), np.uint8); clouds = np.zeros((H, W), np.uint8)
step = 64
def bake_strip(y):
    return bake_rows(y, min(H, y + step))
land_px = 0
rows = range(0, H, step)
# fork: the workers must not run this script again; half the cores leaves the machine usable
pool = multiprocessing.get_context("fork").Pool(max(1, os.cpu_count() // 2))
for y, (a, s, c) in zip(rows, pool.imap(bake_strip, rows)):
    albedo[y:y + step] = to8(a ** (1 / 2.2))
    surface[y:y + step] = to8(s)
    clouds[y:y + step] = to8(c)
    land_px += (s[..., 1] < 0.5).sum()
    print(f"\r{100 * (y + step) / H:5.1f}%", end="", flush=True)
print(f"\nland {100 * land_px / (W * H):.1f}%")
# Pre-bake everything the browser would otherwise compute each frame:
# clouds and their soft shadows go into the albedo, relief becomes a normal map,
# and the ocean and city-light masks lose what the clouds cover.
from PIL import ImageFilter
h = surface[..., 0] / 255.0
ocean, lights = surface[..., 1] / 255.0, surface[..., 2] / 255.0
c = clouds / 255.0
lat = (np.pi / 2 - (np.arange(H) + 0.5) / H * np.pi)[:, None]
dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 / np.maximum(np.cos(lat), 0.08)
dy = (np.pad(h, ((1, 1), (0, 0)), mode="edge")[:-2] - np.pad(h, ((1, 1), (0, 0)), mode="edge")[2:]) / 2
k = 0.012 * W  # relief strength scales with resolution, one texel is a smaller slope at 4K
n = np.stack([-dx * k, -dy * k, np.ones_like(h)], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
n = n * (1 - c[..., None]) + np.array([0, 0, 1.0]) * c[..., None]
n /= np.linalg.norm(n, axis=-1, keepdims=True)
blur = np.asarray(Image.fromarray(clouds).filter(ImageFilter.GaussianBlur(W / 900)), np.float32) / 255
ground = (albedo / 255.0) ** 2.2 * (1 - 0.5 * blur)[..., None]
cloud_col = np.array([0.86, 0.88, 0.92]) * (0.85 + 0.15 * c)[..., None]
final = ground * (1 - c[..., None]) + cloud_col * c[..., None]
albedo = to8(final ** (1 / 2.2))
surface = np.dstack([to8(n[..., 0] * 0.5 + 0.5), to8(n[..., 1] * 0.5 + 0.5), to8(ocean * (1 - c)), to8(lights * (1 - c))])
for name, arr in (("albedo", albedo), ("surface", surface)):
    img = Image.fromarray(arr)
    for w in (W, W // 2):
        size = "4k" if w == 4096 else "2k" if w == 2048 else str(w)
        # resize channel by channel: Pillow premultiplies RGBA, which would wipe the normals under zero alpha
        out = img if w == W else Image.merge(img.mode, [band.resize((w, w // 2), Image.LANCZOS) for band in img.split()])
        out.save(f"planet/{name}-{size}.webp", quality=72, alpha_quality=90, method=6, exact=True)  # exact: keep RGB under transparent texels, the normals live there
