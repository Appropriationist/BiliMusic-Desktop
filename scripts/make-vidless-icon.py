"""
Draw the Vidless app icon.

Concept: a play triangle whose right half dissolves into a waveform. It reads as
"this is a player" at a glance and as "the picture is gone, the sound remains" on a
second look — which is the whole pitch of the app.

The palette is inherited from the parent project (warm coral to cool cyan on a near
black rounded square) so the app still looks like it belongs to the same family, but
the mark is drawn from scratch rather than reused.

Everything is drawn at 4x and downsampled, because thin strokes and small radii are
the first things to look wrong when scaled down by a naive resampler.
"""
from PIL import Image, ImageDraw, ImageFilter
import math
import os

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'src-tauri', 'icons')
SS = 4  # supersample factor

# Palette, sampled from the parent project's icon so the family resemblance holds.
BG_TOP = (30, 41, 59)
BG_BOTTOM = (17, 24, 39)
CORAL = (255, 138, 101)
CYAN = (86, 209, 232)
WHITE = (255, 255, 255)


def rounded_mask(size, radius):
    """A rounded-square alpha mask."""
    mask = Image.new('L', (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def gradient(size, top, bottom):
    """A vertical linear gradient."""
    grad = Image.new('RGB', (1, size))
    for y in range(size):
        t = y / max(1, size - 1)
        grad.putpixel((0, y), tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return grad.resize((size, size), Image.BILINEAR)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw_icon(size):
    s = size * SS
    canvas = Image.new('RGBA', (s, s), (0, 0, 0, 0))

    # Background: rounded square with a soft vertical gradient.
    bg = gradient(s, BG_TOP, BG_BOTTOM).convert('RGBA')
    bg.putalpha(rounded_mask(s, int(s * 0.225)))
    canvas.alpha_composite(bg)

    # A very soft glow behind the mark, so it does not sit flat on the dark plate.
    glow = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = s * 0.5, s * 0.5
    gd.ellipse((cx - s * 0.30, cy - s * 0.30, cx + s * 0.30, cy + s * 0.30),
               fill=(*CYAN, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(s * 0.06))
    canvas.alpha_composite(glow)

    mark = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    md = ImageDraw.Draw(mark)

    # --- The play triangle, left half of the composition -------------------
    # A rounded triangle, built as a polygon plus corner circles so the small
    # size does not turn the tips into needles.
    tri_cx, tri_cy = s * 0.385, s * 0.5
    tri_w, tri_h = s * 0.235, s * 0.290
    p_top = (tri_cx - tri_w * 0.42, tri_cy - tri_h * 0.5)
    p_bottom = (tri_cx - tri_w * 0.42, tri_cy + tri_h * 0.5)
    p_tip = (tri_cx + tri_w * 0.58, tri_cy)
    md.polygon([p_top, p_bottom, p_tip], fill=(*WHITE, 255))
    # Round the three corners — small radius, or the tips read as separate balls
    # instead of the corners of a triangle.
    r = s * 0.016
    for px, py in (p_top, p_bottom, p_tip):
        md.ellipse((px - r, py - r, px + r, py + r), fill=(*WHITE, 255))

    # --- The waveform, right half, where the picture would have been ------
    # Five bars of varying height. Their tops trace a smooth crest; the colour
    # runs coral to cyan left to right, matching the parent palette.
    bars = 5
    region_left = s * 0.575
    region_right = s * 0.855
    bar_w = (region_right - region_left) / (bars * 1.75)
    gap = bar_w * 0.75
    heights = [0.34, 0.66, 1.00, 0.66, 0.34]  # relative crest shape
    max_h = s * 0.355

    for i in range(bars):
        cx = region_left + i * (bar_w + gap)
        h = max_h * heights[i]
        # Discrete colours, not an interpolated ramp.
        #
        # A straight RGB lerp from warm to cool passes through grey — the middle bar
        # came out desaturated every time, which reads as a printing fault rather than
        # a design. Five hand-picked stops keep every bar saturated and still tell a
        # warm-to-cool story.
        ramp = [
            (255, 122, 89),   # coral
            (255, 152, 100),  # coral-orange
            (255, 187, 130),  # warm amber
            (122, 214, 224),  # teal
            (86, 209, 232),   # cyan
        ]
        colour = ramp[i]
        x0, x1 = cx, cx + bar_w
        y0, y1 = tri_cy - h / 2, tri_cy + h / 2
        md.rounded_rectangle((x0, y0, x1, y1), radius=bar_w / 2, fill=(*colour, 255))

    # Round the bar caps fully so they read as pills, not rectangles.
    canvas.alpha_composite(mark)

    # Downsample to the requested size.
    return canvas.resize((size, size), Image.LANCZOS)


def main():
    targets = {
        '32x32.png': 32,
        '64x64.png': 64,
        '128x128.png': 128,
        '128x128@2x.png': 256,
        'icon.png': 512,
        'Square30x30Logo.png': 30,
        'Square44x44Logo.png': 44,
        'Square71x71Logo.png': 71,
        'Square89x89Logo.png': 89,
        'Square107x107Logo.png': 107,
        'Square142x142Logo.png': 142,
        'Square150x150Logo.png': 150,
        'Square284x284Logo.png': 284,
        'Square310x310Logo.png': 310,
        'StoreLogo.png': 50,
    }
    # One master render, then resize from it: rendering each size from scratch
    # produces slightly different mark positions, which shows when the icon is
    # viewed at two sizes side by side.
    master = draw_icon(512)
    for name, px in targets.items():
        out = master.resize((px, px), Image.LANCZOS) if px != 512 else master
        out.save(os.path.join(OUT, name), 'PNG', optimize=True)
        print(f'wrote {name} ({px}x{px})')


if __name__ == '__main__':
    main()
