from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import imageio_ffmpeg
import math

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).with_name("social-data-api-demo.mp4")
W, H, FPS, DURATION = 1280, 720, 24, 24
BG = (7, 17, 36)
BLUE = (42, 99, 255)
CYAN = (34, 211, 238)
CORAL = (255, 108, 95)
WHITE = (245, 249, 255)
MUTED = (157, 177, 204)

font_path = Path("C:/Windows/Fonts/segoeui.ttf")
bold_path = Path("C:/Windows/Fonts/seguisb.ttf")
mono_path = Path("C:/Windows/Fonts/consola.ttf")

def font(size, bold=False, mono=False):
    path = mono_path if mono else (bold_path if bold else font_path)
    return ImageFont.truetype(str(path), size)

hero = Image.open(ROOT / "marketing-site/public/social-data-api-hero.png").convert("RGB")
hero = hero.resize((1280, 720))

def ease(x):
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3

def rounded(draw, box, radius, fill, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)

def base():
    image = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(image)
    for x in range(0, W, 64):
        draw.line((x, 0, x, H), fill=(12, 28, 53), width=1)
    for y in range(0, H, 64):
        draw.line((0, y, W, y), fill=(12, 28, 53), width=1)
    return image, draw

def title(draw, small, large, body, y=122):
    draw.text((90, y), small.upper(), font=font(18, bold=True), fill=CYAN)
    draw.text((90, y + 42), large, font=font(58, bold=True), fill=WHITE)
    draw.text((92, y + 124), body, font=font(25), fill=MUTED)

def render(t):
    if t < 4:
        image = hero.copy().filter(ImageFilter.GaussianBlur(max(0, 8 - t * 3)))
        overlay = Image.new("RGBA", (W, H), (3, 10, 25, int(150 - ease(t / 2) * 65)))
        image = Image.alpha_composite(image.convert("RGBA"), overlay)
        draw = ImageDraw.Draw(image)
        p = ease(t / 1.2)
        draw.text((70, 505 - int(20 * p)), "55 endpoints. One API.", font=font(54, bold=True), fill=WHITE)
        draw.text((73, 578), "Profiles · Posts · Search · Trends · Communities · Media", font=font(22), fill=(198, 224, 245))
        rounded(draw, (72, 630, 260, 679), 12, BLUE)
        draw.text((96, 642), "START FREE", font=font(17, bold=True), fill=WHITE)
        return image.convert("RGB")
    if t < 8:
        image, draw = base()
        title(draw, "Broad endpoint coverage", "Build more with one API.", "Six product-ready families, normalized behind one gateway.")
        names = ["USERS", "POSTS", "SEARCH", "TRENDS", "COMMUNITIES", "MEDIA"]
        for i, name in enumerate(names):
            row, col = divmod(i, 3)
            delay = i * .12
            p = ease((t - 4 - delay) / .7)
            x, y = 90 + col * 370, 330 + row * 135
            rounded(draw, (x, y + int(24 * (1-p)), x + 330, y + 105 + int(24 * (1-p))), 18, (15, 35, 64), (32, 73, 122), 2)
            rounded(draw, (x + 18, y + 19, x + 64, y + 65), 12, BLUE if i % 2 == 0 else CORAL)
            draw.text((x + 82, y + 24), name, font=font(19, bold=True), fill=WHITE)
            draw.text((x + 82, y + 55), "Ready in the playground", font=font(14), fill=MUTED)
        return image
    if t < 13:
        image, draw = base()
        title(draw, "Developer quickstart", "Copy. Add your key. Run.", "cURL, JavaScript, and Python examples are ready.")
        rounded(draw, (85, 298, 1195, 640), 20, (5, 14, 29), (38, 78, 125), 2)
        draw.ellipse((112, 320, 126, 334), fill=CORAL); draw.ellipse((136, 320, 150, 334), fill=(241, 190, 73)); draw.ellipse((160, 320, 174, 334), fill=(47, 207, 121))
        lines = [
            ("GET", CYAN), (" /user/by-username?username=elonmusk", WHITE),
            ("x-rapidapi-host", CYAN), (": twitter-x-api8.p.rapidapi.com", MUTED),
            ("x-rapidapi-key", CYAN), (": YOUR_RAPIDAPI_KEY", MUTED),
            ("200 OK", (82, 235, 155)), ('  { "data": { "username": "elonmusk" } }', WHITE),
        ]
        y = 375
        for i in range(0, len(lines), 2):
            visible = ease((t - 8 - i * .12) / .8)
            if visible <= 0: continue
            draw.text((122, y), lines[i][0], font=font(20, mono=True), fill=lines[i][1])
            draw.text((122 + draw.textlength(lines[i][0], font=font(20, mono=True)), y), lines[i+1][0], font=font(20, mono=True), fill=lines[i+1][1])
            y += 58
        return image
    if t < 18:
        image, draw = base()
        title(draw, "Useful response shapes", "Evaluate before integrating.", "Pre-filled playground inputs and meaningful data.")
        rounded(draw, (90, 305, 1190, 625), 22, (12, 29, 52), (36, 76, 120), 2)
        json_lines = [
            '{',
            '  "data": {',
            '    "username": "elonmusk",',
            '    "name": "Elon Musk",',
            '    "source": "x_graphql"',
            '  },',
            '  "meta": { "cache": "hit", "result_count": 1 }',
            '}',
        ]
        for i, line in enumerate(json_lines):
            if t - 13 > i * .18:
                color = CYAN if '"' in line and ":" in line else WHITE
                draw.text((135, 340 + i * 32), line, font=font(19, mono=True), fill=color)
        rounded(draw, (920, 345, 1125, 400), 28, (21, 76, 54))
        draw.text((957, 360), "200 OK", font=font(18, bold=True), fill=(105, 245, 170))
        return image
    if t < 21:
        image, draw = base()
        title(draw, "Plans that scale", "Start free. Grow when ready.", "RapidAPI handles subscriptions, keys, and usage metering.")
        plans = [("BASIC", "$0", "Evaluate"), ("PRO", "$19", "200K"), ("ULTRA", "$49", "500K"), ("MEGA", "$99", "1.5M")]
        for i, (name, price, quota) in enumerate(plans):
            x = 75 + i * 300
            selected = i == 2
            rounded(draw, (x, 315, x + 260, 595), 18, (20, 45, 79) if not selected else (27, 61, 138), BLUE if selected else (37, 74, 115), 3 if selected else 1)
            draw.text((x + 25, 345), name, font=font(17, bold=True), fill=CYAN if selected else MUTED)
            draw.text((x + 25, 395), price, font=font(49, bold=True), fill=WHITE)
            draw.text((x + 25, 475), quota + " requests", font=font(18, bold=True), fill=WHITE)
            draw.text((x + 25, 525), "/ month", font=font(15), fill=MUTED)
        return image
    image, draw = base()
    glow = Image.new("RGBA", (W, H), (0,0,0,0)); gd = ImageDraw.Draw(glow)
    gd.ellipse((380, 50, 900, 570), fill=(32, 93, 255, 80))
    image = Image.alpha_composite(image.convert("RGBA"), glow.filter(ImageFilter.GaussianBlur(80)))
    draw = ImageDraw.Draw(image)
    draw.text((90, 155), "SOCIAL DATA API", font=font(20, bold=True), fill=CYAN)
    draw.text((90, 220), "Ship your social-data", font=font(64, bold=True), fill=WHITE)
    draw.text((90, 292), "feature today.", font=font(64, bold=True), fill=WHITE)
    draw.text((94, 392), "55 endpoints · verified examples · plans from $0", font=font(25), fill=MUTED)
    rounded(draw, (92, 475, 410, 544), 14, BLUE)
    draw.text((133, 495), "OPEN ON RAPIDAPI  →", font=font(20, bold=True), fill=WHITE)
    draw.text((94, 620), "Independent developer API · Not affiliated with X Corp.", font=font(14), fill=(118, 139, 168))
    return image.convert("RGB")

writer = imageio_ffmpeg.write_frames(
    str(OUT), (W, H), fps=FPS, codec="libx264", quality=8,
    output_params=["-pix_fmt", "yuv420p", "-movflags", "+faststart"],
)
writer.send(None)
for frame in range(FPS * DURATION):
    writer.send(render(frame / FPS).tobytes())
writer.close()
print(OUT)
