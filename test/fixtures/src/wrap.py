import sys, math
from PIL import Image, ImageFilter, ImageDraw
import numpy as np
src = np.asarray(Image.open('panel.png').convert('RGB'))
H, W, _ = src.shape
R = 470.0
def shot(c, out, rot):
    half = int(R * 0.97)
    outW = 2*half + 160; outH = H + 160
    img = np.zeros((outH, outW, 3), np.uint8); img[:] = (118, 112, 98)
    xs = np.arange(-half, half)
    s = c + R*np.arcsin(np.clip(xs/R, -1, 1))   # screen x -> arc position
    shade = (0.55 + 0.45*np.cos(np.arcsin(np.clip(xs/R, -1, 1))))  # darker toward the sides
    ok = (s >= 0) & (s < W)
    for i, x in enumerate(xs):
        if not ok[i]: continue
        col = src[:, int(s[i])].astype(np.float32) * (0.78*shade[i] + 0.1)
        img[80:80+H, x+half+80] = np.clip(col, 0, 255).astype(np.uint8)
    im = Image.fromarray(img).rotate(rot, resample=Image.BICUBIC, fillcolor=(118,112,98)).filter(ImageFilter.GaussianBlur(1.1))
    im = im.resize((im.width*3//4, im.height*3//4), Image.LANCZOS)
    im.save(out, quality=80)
import sys
for c in sys.argv[1:]: shot(int(c), f'wrap-{c}.jpg', 0.8)

