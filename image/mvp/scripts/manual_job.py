"""Manual mode of the web page: paints exactly what the user wrote, with up to ten pictures of the user (MiniMax H3-Image).

usage: manual_job.py --request FILE --out FOLDER --private FOLDER [--rules FILE] [--llm claude] [--pictures N] [--watch-stdin]

- FILE holds {"prompt": ..., "images": [PICTURE, ...], "ratio": "auto" or "16:9", "size": "1K", "2K" or "4K"}.
- "keepFace": true finds the face on picture 1 and holds it: not painted, and its pixels are put back afterwards.
- Not a word is added to the prompt. The model knows the pictures as <Picture 1>, <Picture 2>, ... in the order of the list.
- Engine, content check and messages are those of local_job.py: everything stays in --private, and nothing leaves
  this computer unless --llm claude lets Claude do the check.
"""
import argparse
import io
import json
import os
import random
import sys
import threading
import time
from pathlib import Path

from PIL import Image, ImageOps

import cv2
import numpy as np

import local_job
from local_job import Engine, Stop, say

MODEL = 'minimax_h3_image_pruned_int8_convrot.safetensors'
TEXT_MODEL = 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'
VAE = 'minimax_h3_image_vae_fp16.safetensors'
# The model is distilled to exactly these.
STEPS = 6
SIDES = {'1K': 1024, '2K': 2048, '4K': 4096}
# What these names mean on a 16:9 screen; other ratios have no such fixed size.
SCREENS = {'2K': (2560, 1440), '4K': (3840, 2160)}
MAX_IMAGES = 10
# The canvas grid of the model.
GRID = 32


def canvas(ratio, size, first=None):
    """Width and height of the result: the screen size for 16:9 and 9:16, else the area of a square of that size."""
    if ratio == 'auto':
        wide, high = first.size if first else (1, 1)
    else:
        wide, high = (int(n) for n in ratio.split(':'))
    # A draft is often a few pixels off 16:9.
    if size in SCREENS and abs(max(wide, high) / min(wide, high) * 9 / 16 - 1) < 0.01:
        return SCREENS[size] if wide > high else SCREENS[size][::-1]
    side = SIDES[size]
    return tuple(max(GRID, round(side * (a / b) ** 0.5 / GRID) * GRID) for a, b in ((wide, high), (high, wide)))


def on_grid(length):
    return -(-length // GRID) * GRID


def with_margin(picture):
    """The picture on the canvas of the model, its edges repeated outwards; take_margin_off() is the way back."""
    x, y = on_grid(picture.width) - picture.width, on_grid(picture.height) - picture.height
    if not x and not y:
        return picture
    return Image.fromarray(np.pad(np.asarray(picture), ((y // 2, y - y // 2), (x // 2, x - x // 2), (0, 0)), 'edge'))


def take_margin_off(picture, width, height):
    x, y = (picture.width - width) // 2, (picture.height - height) // 2
    return picture.crop((x, y, x + width, y + height))


def around_face(engine, picture):
    """Two masks of what may change: for painting, and a wider one with a soft edge for putting the face back. None without a face."""
    found = local_job.outlines(engine, picture, ['face', 'hair', 'tiara'])
    if not found or found['face'].mean() < 0.0005:
        return None
    size = max(3, picture.width // 200) | 1
    brush = np.ones((size, size), np.uint8)
    # Hair and tiara lie over the face and are often what is to change.
    over = cv2.dilate((found['hair'] | found['tiara']).astype(np.uint8), brush) > 0
    face = (found['face'] & ~over).astype(np.uint8)
    soft = cv2.GaussianBlur(cv2.erode(face, brush).astype(np.float32), (0, 0), size / 2)
    return Image.fromarray((1 - face) * 255), Image.fromarray(((1 - soft) * 255).round().astype(np.uint8))


def graph_for(names, prompt, width, height, seed, change=None):
    graph = {
        '1': {'class_type': 'UNETLoader', 'inputs': {'unet_name': MODEL, 'weight_dtype': 'default'}},
        '2': {'class_type': 'CLIPLoader', 'inputs': {'clip_name': TEXT_MODEL, 'type': 'minimax', 'device': 'default'}},
        '3': {'class_type': 'VAELoader', 'inputs': {'vae_name': VAE}},
        '4': {'class_type': 'MiniMaxH3ImageConditioning', 'inputs': {'clip': ['2', 0], 'vae': ['3', 0], 'prompt': prompt, 'width': width, 'height': height}},
        # The sampler wants a negative; at cfg 1 it is never read.
        '5': {'class_type': 'ConditioningZeroOut', 'inputs': {'conditioning': ['4', 0]}},
        '6': {'class_type': 'KSampler', 'inputs': {'model': ['1', 0], 'positive': ['4', 0], 'negative': ['5', 0], 'latent_image': ['4', 1], 'seed': seed, 'steps': STEPS, 'cfg': 1.0, 'sampler_name': 'euler', 'scheduler': 'simple', 'denoise': 1.0}},
        '7': {'class_type': 'VAEDecode', 'inputs': {'samples': ['6', 0], 'vae': ['3', 0]}},
        '8': {'class_type': 'SaveImage', 'inputs': {'images': ['7', 0], 'filename_prefix': 'paint'}},
    }
    for number, name in enumerate(names, start=1):
        graph[str(10 + number)] = {'class_type': 'LoadImage', 'inputs': {'image': name}}
        graph['4']['inputs'][f'images.image_{number}'] = [str(10 + number), 0]
    if change:
        # The rest is held while painting, so the new part has to fit it.
        graph['30'] = {'class_type': 'LoadImage', 'inputs': {'image': change}}
        graph['31'] = {'class_type': 'ImageToMask', 'inputs': {'image': ['30', 0], 'channel': 'red'}}
        graph['32'] = {'class_type': 'VAEEncode', 'inputs': {'pixels': ['11', 0], 'vae': ['3', 0]}}
        graph['33'] = {'class_type': 'SetLatentNoiseMask', 'inputs': {'samples': ['32', 0], 'mask': ['31', 0]}}
        graph['6']['inputs']['latent_image'] = ['33', 0]
    return graph


def paint(engine, names, prompt, width, height, change=None):
    image = engine.run(graph_for(names, prompt, width, height, random.randrange(2 ** 32), change), '8')['images'][0]
    file = engine.folder / 'output' / image['subfolder'] / image['filename']
    picture = Image.open(io.BytesIO(file.read_bytes())).convert('RGB')
    file.unlink()
    return picture


def read_request(file):
    request = json.loads(file.read_text(encoding='utf-8'))
    images = [Path(name) for name in request.get('images', [])]
    if not request.get('prompt', '').strip() or len(images) > MAX_IMAGES or request.get('size') not in SIDES:
        raise Stop('internal', 'the request is not complete')
    return request, images


def run(options, engine):
    started = time.time()
    say(stage='prepare')
    request, files = read_request(options.request)
    # A phone keeps "turned" beside the pixels; without this the picture lies on its side.
    images = [ImageOps.exif_transpose(Image.open(file)).convert('RGB') for file in files]
    keep_face = bool(images) and request.get('keepFace') is True
    # The face is taken from picture 1, so the result needs its shape.
    width, height = canvas('auto' if keep_face else request['ratio'], request['size'], images[0] if images else None)
    if keep_face:
        images[0] = with_margin(images[0].resize((width, height), Image.LANCZOS))
    rules = local_job.read_rules(options.rules)
    if not local_job.can_check():
        raise Stop('noChecker', local_job.CHECK_MODEL)
    say(stage='engine')
    engine.start()
    local_job.check(engine, options.private, files, request['prompt'], rules)
    names = [engine.add_picture(image) for image in images]
    masks = around_face(engine, images[0]) if keep_face else None
    changed_part = engine.add_picture(masks[0].convert('RGB')) if masks else None
    options.out.mkdir(parents=True, exist_ok=True)
    for number in range(1, options.pictures + 1):
        say(stage='paint', current=number, total=options.pictures)
        result = paint(engine, names, request['prompt'], on_grid(width), on_grid(height), changed_part)
        if masks:
            result = Image.composite(result, images[0], masks[1])
        result = take_margin_off(result, width, height)
        result.save(options.out / f'result-{number}.png')
        result.thumbnail((1600, 1600), Image.LANCZOS)
        result.save(options.out / f'preview-{number}.jpg', quality=90)
    say(done={'width': width, 'height': height, 'seconds': round(time.time() - started), 'pictures': options.pictures, 'fixes': [], 'cannotFix': [], 'noFace': keep_face and not masks})


def read_options():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--request', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--private', required=True, type=Path)
    parser.add_argument('--rules', type=Path, help='Python file with the RULES list of the user')
    parser.add_argument('--llm', choices=['local', 'claude'], default='local', help='who checks the content')
    parser.add_argument('--pictures', type=int, default=1)
    parser.add_argument('--watch-stdin', action='store_true')
    options = parser.parse_args()
    if not options.out.resolve().is_relative_to(options.private.resolve()):
        parser.error('--out must be inside --private')
    return options


def main():
    # Windows gives a pipe the old code page, which cannot hold Chinese.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8')
    options = read_options()
    local_job.llm = options.llm
    engine = Engine(options.private)
    if options.watch_stdin:
        threading.Thread(target=local_job.stop_on_message, args=(engine,), daemon=True).start()
    try:
        run(options, engine)
        code = 0
    except Stop as err:
        say(error=str(err), code=err.code)
        code = 2
    except Exception as err:
        say(error=repr(err)[:400], code='internal')
        code = 1
    finally:
        engine.close()
    # The waiting stdin thread would otherwise delay the end.
    sys.stdout.flush()
    os._exit(code)


if __name__ == '__main__':
    main()
