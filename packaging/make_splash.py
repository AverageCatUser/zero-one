from PIL import Image, ImageDraw, ImageFont
import os
W, H = 320, 170
B = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
R = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
def make(name, title, lines, bar=False, foot=None):
    im = Image.new('RGBA', (W, H), (255, 255, 255, 255)); d = ImageDraw.Draw(im)
    ft, fr, fs = ImageFont.truetype(B, 20), ImageFont.truetype(R, 12), ImageFont.truetype(R, 10)
    d.rectangle([0, 0, W, 22], fill=(0, 0, 0, 255))
    d.text((8, 4), 'ZERO-ONE', font=ImageFont.truetype(B, 13), fill=(255, 255, 255, 255))
    tw = d.textlength(title, font=ft); d.text(((W - tw) / 2, 34), title, font=ft, fill=(0, 0, 0, 255))
    y = 64
    for l in lines:
        lw = d.textlength(l, font=fr); d.text(((W - lw) / 2, y), l, font=fr, fill=(0, 0, 0, 255)); y += 16
    if bar: d.rectangle([40, 120, 280, 132], outline=(0, 0, 0, 255), width=1)
    if foot:
        fw = d.textlength(foot, font=fs); d.text(((W - fw) / 2, 150), foot, font=fs, fill=(90, 90, 90, 255))
    im.save(os.path.join('splash', name + '.png'))
make('download', 'First launch', ['Downloading the Flipper One UI', 'from github.com/flipperdevices'], True, 'Hold ESC to go back')
make('offline', 'No internet', ['Connect to Wi-Fi in the M5Stack UI,', 'then open Zero-One again.'], False, 'Hold ESC to go back  -  retrying every 10 s')
make('failed', 'Download failed', ['Could not get the Flipper One UI.', 'Retrying...'], False, 'Hold ESC to go back')
make('back', 'Back to CardputerZero', ['Starting the M5Stack UI...'], False, None)
