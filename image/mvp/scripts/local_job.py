"""Offline mode of the web page: a local model looks at the draft once, then Qwen-Image 2.1 paints it several times.

usage: local_job.py --draft PICTURE --out FOLDER --private FOLDER [--base PICTURE] [--request FILE] [--reference PICTURE | --costume FOLDER --view ID] [--rules FILE] [--pictures N] [--watch-stdin]

- Uses no Claude and no internet: the only connection is to the ComfyUI on this computer that it starts itself.
- Everything it writes stays inside --private (engine files, log, remembered checks); --out must be inside it too.
- FILE holds {"prompt": ..., "note": ...}; without it local_prompt.txt is used.
- --costume is a folder with costume.json: each view has its own prompt and reference picture, and can name a detail
  that is enlarged and painted a second time, because small shapes get lost when the whole page is painted at once.
  Its "repairs" (head, hands) are painted the same way for every view: the page prompt keeps faces and hands as they are.
- "parts" in FILE, [{"name", "picture"}], are close-ups of the user: each named place is found, enlarged and painted after its picture.
- Parts of the draft circled in pure green or red are the only ones that change; everything outside keeps its pixels.
- Tells the web page what happens with one JSON object per line, like repair_job.py.
"""
import argparse
import ast
import hashlib
import io
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent / 'rules'))
import claude_look
import content_check
import whole_person

COMFY = ROOT / 'ComfyUI_windows_portable'
PROMPT_FILE = ROOT / 'local_prompt.txt'

PAINT_PIXELS = 2048 * 1152
DETAIL_PIXELS = 1200000
PERSON_PIXELS = 1600000
REFERENCE_PIXELS = 896 * 704
CHECK_PIXELS = 1024 * 576
STEPS = 25
# A person in a box smaller than this share of the page is painted alone.
SMALL_PERSON = 0.35
# 0.83 to 0.96 in good pictures (0.67 in a very dark one), 0.44 when the person had been made smaller.
OBJECT_FIT = 0.58
# After lining up, good pictures of the whole person have 0.92 to 0.96.
TOGETHER_FIT = 0.92
# 1 mixes up the layout, 0.85 and less hardly change the costume.
TOGETHER_CHANGE = 0.95
# Overlap of the old and the new tiara; lower, a brow of the new face shows beside the old one.
TIARA_FIT = 0.75
SAM_FILE = 'sam3.1_multiplex_fp16.safetensors'

# What the comic may show. read_rules() gives what it may not.
CHECK_PROMPT = (
    'This picture is a draft page of an action comic made from a video game. '
    'Fights, injuries, some blood, defeat, tied-up hostages, strapless armour and tight costumes are normal here and allowed, unless a rule below forbids them. '
    'If the picture is fine, answer only {"ok":true}.'
)


# Holds in the offline mode whatever the user's own file says.
ALWAYS = ['sexual content or sexual violence']


class Stop(Exception):
    """Ends the job with a reason the web page can translate."""

    def __init__(self, code, text):
        super().__init__(text)
        self.code = code


def say(**message):
    print(json.dumps(message, ensure_ascii=False), flush=True)


# ---------- the local engine (ComfyUI) ----------

class Engine:
    """A ComfyUI of our own. Its input, output, temp and user folders are all in the private folder."""

    def __init__(self, private):
        self.folder = private / 'engine' / uuid.uuid4().hex[:12]
        self.log_file = private / 'log' / 'engine.log'
        self.process = None
        self.url = ''

    def start(self):
        for name in ('input', 'output', 'temp', 'user'):
            (self.folder / name).mkdir(parents=True)
        self.log_file.parent.mkdir(parents=True, exist_ok=True)
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        self.url = f'http://127.0.0.1:{port}'
        command = [
            str(COMFY / 'python_embeded' / 'python.exe'), '-s', 'ComfyUI/main.py',
            '--windows-standalone-build', '--disable-auto-launch', '--listen', '127.0.0.1', '--port', str(port),
            '--disable-all-custom-nodes', '--offline', '--disable-metadata', '--database-url', 'sqlite:///:memory:',
            '--extra-model-paths-config', str(ROOT / 'models.yaml'),
            '--input-directory', str(self.folder / 'input'), '--output-directory', str(self.folder / 'output'),
            '--temp-directory', str(self.folder / 'temp'), '--user-directory', str(self.folder / 'user'),
        ]
        temp = str(self.folder / 'temp')
        env = {**os.environ, 'TEMP': temp, 'TMP': temp, 'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1', 'HF_HUB_DISABLE_TELEMETRY': '1'}
        with open(self.log_file, 'wb') as log:
            self.process = subprocess.Popen(command, cwd=COMFY, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        for _ in range(180):
            if self.process.poll() is not None:
                break
            try:
                self.call('/system_stats')
                return
            except OSError:
                time.sleep(1)
        raise Stop('engine', 'ComfyUI did not start; see log/engine.log in the private folder')

    def close(self):
        if self.process:
            self.process.kill()
            self.process.wait(20)
        # Windows can hold a file for a moment after the program is gone.
        for _ in range(20):
            shutil.rmtree(self.folder, ignore_errors=True)
            if not self.folder.exists():
                return
            time.sleep(0.25)

    def call(self, path, body=None):
        headers = {'Content-Type': 'application/json'} if body else {}
        # No proxy: a system proxy must never see these requests.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        return opener.open(urllib.request.Request(self.url + path, data=body, headers=headers), timeout=60).read()

    def add_picture(self, picture):
        name = uuid.uuid4().hex[:12] + '.png'
        picture.save(self.folder / 'input' / name)
        return name

    def run(self, graph, output_node):
        try:
            answer = json.loads(self.call('/prompt', json.dumps({'prompt': graph}).encode()))
        except urllib.error.HTTPError as err:
            raise Stop('engine', err.read().decode(errors='replace')[:400])
        while True:
            entry = json.loads(self.call('/history/' + answer['prompt_id'])).get(answer['prompt_id'])
            if entry and entry['status'].get('status_str') == 'error':
                raise Stop('engine', json.dumps(entry['status'], ensure_ascii=False)[-400:])
            if entry and entry['status'].get('completed'):
                return entry['outputs'] if output_node is None else entry['outputs'][output_node]
            if self.process.poll() is not None:
                raise Stop('engine', 'ComfyUI stopped')
            time.sleep(0.5)


def scaled(picture, pixels):
    zoom = (pixels / (picture.width * picture.height)) ** 0.5
    size = (max(32, round(picture.width * zoom / 32) * 32), max(32, round(picture.height * zoom / 32) * 32))
    return picture.resize(size, Image.LANCZOS)


# Reads pictures and answers questions. The text model of MiniMax cannot: its last layers were cut off.
CHECK_MODEL = 'qwen3vl_8b_int8_convrot.safetensors'


# Who looks at the pictures: 'local' or 'claude'. The offline mode never sets 'claude'.
llm = 'local'


def can_check():
    return llm == 'claude' or (ROOT / 'models' / 'text_encoders' / CHECK_MODEL).exists()


def text_model():
    return {'class_type': 'CLIPLoader', 'inputs': {'clip_name': CHECK_MODEL, 'type': 'qwen_image', 'device': 'default'}}


# ---------- step 1: look at the draft once ----------

def read_rules(file):
    """ALWAYS plus the RULES list of the user's own file. The file is only read, not run, and may be missing."""
    if not file or not file.exists():
        return ALWAYS
    try:
        for part in ast.parse(file.read_text(encoding='utf-8-sig')).body:
            if isinstance(part, ast.Assign) and any(getattr(name, 'id', '') == 'RULES' for name in part.targets):
                own = ast.literal_eval(part.value)
                if isinstance(own, list) and all(isinstance(rule, str) for rule in own):
                    return ALWAYS + [rule for rule in own if rule.strip() and rule not in ALWAYS]
    except (SyntaxError, ValueError):
        pass
    # A rule the user wrote must not be dropped silently.
    raise Stop('rules', '')


def check_prompt(request, rules=ALWAYS):
    # The words count too: they can ask for something the draft does not show.
    prompt = CHECK_PROMPT + ' It will be repainted with this instruction; judge it as if the picture already showed the result: '
    return content_check.with_rule(prompt + json.dumps(request, ensure_ascii=False), rules)


def read_answer(text):
    """The JSON object in the model's answer, or None when there is no usable one."""
    found = re.search(r'\{.*\}', text, re.S)
    try:
        answer = json.loads(found.group(0)) if found else None
    except ValueError:
        return None
    if isinstance(answer, dict) and (answer.get('ok') is True or content_check.refusal(answer)):
        return answer
    return None


def look(engine, pictures, prompt):
    if llm == 'claude':
        try:
            # The local model counts places like this by itself.
            return claude_look.ask([scaled(picture, CHECK_PIXELS) for picture in pictures], prompt + '\nCoordinates run from 0 to 1000 across the width and from 0 to 1000 down the height of the picture.', engine.folder)
        except claude_look.ClaudeError as err:
            raise Stop('claude', str(err)) from None
    graph = {
        '1': text_model(),
        '3': {'class_type': 'TextGenerateV2', 'inputs': {'clip': ['1', 0], 'prompt': prompt, 'max_length': 200, 'sampling_mode': 'off', 'thinking': False}},
        '4': {'class_type': 'PreviewAny', 'inputs': {'source': ['3', 0]}},
    }
    for number, picture in enumerate(pictures, start=1):
        graph[str(10 + number)] = {'class_type': 'LoadImage', 'inputs': {'image': engine.add_picture(scaled(picture, CHECK_PIXELS))}}
        graph['3']['inputs'][f'images.image{number}'] = [str(10 + number), 0]
    return engine.run(graph, '4')['text'][0]


class CheckMemory:
    """Remembers the answer for each picture, so painting it again needs no second look."""

    def __init__(self, private):
        self.file = private / 'checks.json'
        try:
            self.answers = json.loads(self.file.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.answers = {}

    @staticmethod
    def key(picture_files, prompt):
        # The prompt holds the rules and the user's words: changing either means looking again.
        digest = hashlib.sha256(prompt.encode())
        for file in picture_files:
            digest.update(hashlib.sha256(Path(file).read_bytes()).digest())
        return digest.hexdigest()

    def save(self, key, answer):
        self.answers[key] = answer
        self.file.write_text(json.dumps(self.answers, ensure_ascii=False), encoding='utf-8')


def check(engine, private, picture_files, request, rules):
    prompt = check_prompt(request, rules)
    memory = CheckMemory(private)
    key = memory.key(picture_files, prompt)
    answer = memory.answers.get(key)
    if answer is None:
        say(stage='check')
        text = look(engine, [Image.open(file).convert('RGB') for file in picture_files], prompt)
        answer = read_answer(text)
        # No clear answer is not a yes.
        if answer is None:
            raise Stop('badCheck', text[:400])
        memory.save(key, answer)
    reason = content_check.refusal(answer)
    if reason:
        raise Stop('declined' if llm == 'claude' else 'declinedLocal', reason)


# ---------- step 2: paint ----------

def paint(engine, pictures, prompt, seed, change=1.0):
    """"change" below 1 starts from the first picture instead of from nothing, so shapes stay where they are."""
    graph = {
        '1': {'class_type': 'UNETLoader', 'inputs': {'unet_name': 'qwen_image_2.1_int8_convrot.safetensors', 'weight_dtype': 'default'}},
        '2': text_model(),
        '3': {'class_type': 'VAELoader', 'inputs': {'vae_name': 'qwen_image_2.1_vae_bf16.safetensors'}},
        '4': {'class_type': 'QwenImage21Cache', 'inputs': {'model': ['1', 0], 'device': 'auto', 'dtype': 'default'}},
        '5': {'class_type': 'TextEncodeQwenImage21', 'inputs': {'clip': ['2', 0], 'vae': ['3', 0], 'prompt': prompt, 'negative_prompt': '', 'resolution': 0}},
        '6': {'class_type': 'KSampler', 'inputs': {'model': ['4', 0], 'positive': ['5', 0], 'negative': ['5', 1], 'latent_image': ['5', 2], 'seed': seed, 'steps': STEPS, 'cfg': 1.0, 'sampler_name': 'euler', 'scheduler': 'simple', 'denoise': 1.0}},
        '7': {'class_type': 'VAEDecode', 'inputs': {'samples': ['6', 0], 'vae': ['3', 0]}},
        '8': {'class_type': 'SaveImage', 'inputs': {'images': ['7', 0], 'filename_prefix': 'paint'}},
    }
    if change < 1:
        graph['9'] = {'class_type': 'VAEEncode', 'inputs': {'pixels': ['11', 0], 'vae': ['3', 0]}}
        graph['6']['inputs'].update(latent_image=['9', 0], denoise=change)
    for number, name in enumerate(pictures, start=1):
        graph[str(10 + number)] = {'class_type': 'LoadImage', 'inputs': {'image': name}}
        graph['5']['inputs'][f'images.image_{number}'] = [str(10 + number), 0]
    image = engine.run(graph, '8')['images'][0]
    file = engine.folder / 'output' / image['subfolder'] / image['filename']
    picture = Image.open(io.BytesIO(file.read_bytes())).convert('RGB')
    file.unlink()
    return picture


def read_view(options):
    """The chosen view of the costume, with full paths, or None."""
    # Without a view the objects of the request are repaired one by one.
    if not options.costume or not options.view:
        return None
    costume = json.loads((options.costume / 'costume.json').read_text(encoding='utf-8'))
    view = next((v for v in costume['views'] if v['id'] == options.view), None)
    if not view:
        raise Stop('internal', f'the costume has no view {options.view}')
    # Those of the view first: head and hands lie on top of the costume.
    return {**view, 'person': costume.get('person'), 'repairs': view.get('repairs', []) + costume.get('repairs', [])}


# ---------- finding things in a picture ----------

def read_boxes(text, picture):
    """Every [x1,y1,x2,y2] in the model's answer, in pixels of the picture. The model counts from 0 to 1000."""
    boxes = []
    for found in re.findall(r'\[([\d.,\s]+)\]', text):
        numbers = [float(n) for n in re.findall(r'[\d.]+', found)]
        if len(numbers) == 4 and numbers[2] > numbers[0] and numbers[3] > numbers[1]:
            x0, x1 = (n * picture.width / 1000 for n in numbers[0::2])
            y0, y1 = (n * picture.height / 1000 for n in numbers[1::2])
            boxes.append((x0, y0, x1, y1))
    return boxes


def with_room(box, share, picture):
    room_x, room_y = share * (box[2] - box[0]), share * (box[3] - box[1])
    return (max(0, int(box[0] - room_x)), max(0, int(box[1] - room_y)), min(picture.width, int(box[2] + room_x)), min(picture.height, int(box[3] + room_y)))


def join_boxes(boxes):
    """Overlapping boxes become one, so nothing is painted twice."""
    joined = []
    for box in boxes:
        while True:
            hit = next((b for b in joined if box[0] < b[2] and b[0] < box[2] and box[1] < b[3] and b[1] < box[3]), None)
            if not hit:
                break
            joined.remove(hit)
            box = (min(box[0], hit[0]), min(box[1], hit[1]), max(box[2], hit[2]), max(box[3], hit[3]))
        joined.append(box)
    return joined


# ---------- the circles of the user ----------

class Region:
    """One circled part of the page: the box that is painted, the mask (in that box) of what may change, and the colour of the line."""

    def __init__(self, box, mask, colour):
        self.box = box
        self.mask = mask
        self.colour = colour


# How a line of the prompt starts that is only for the circles of one colour.
CIRCLE_WORDS = {'green': r'\s*(?:绿圈|green)\s*[:：]\s*', 'red': r'\s*(?:红圈|red)\s*[:：]\s*'}


def prompt_for(prompt, colour):
    """Red circles get only the lines that start with 红圈; everything else is for the green ones, or for the whole picture."""
    own, other = [], []
    target = other
    for line in prompt.splitlines():
        for name, word in CIRCLE_WORDS.items():
            start = re.match(word, line, re.IGNORECASE)
            if start:
                target = own if name == 'red' else other
                line = line[start.end():]
                break
        target.append(line)
    return '\n'.join(own if colour == 'red' else other).strip()


def fill_circle(outline, shape):
    """The circled area. A person at the edge of the picture is often circled up to the edge only: the edge then closes the
    line, and the smaller side is the inside. With three sides nobody can tell which one is meant."""
    filled = cv2.drawContours(np.zeros(shape, np.uint8), [outline], -1, 1, cv2.FILLED)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(1 - filled, connectivity=4)
    sides = [n for n in range(1, count) if stats[n, cv2.CC_STAT_AREA] > filled.size * 0.001]
    if len(sides) > 2:
        raise Stop('circle', '')
    if len(sides) == 2:
        filled[labels == min(sides, key=lambda n: stats[n, cv2.CC_STAT_AREA])] = 1
    return filled


def find_lines(picture):
    """The drawn lines per colour. Only strong pure colours count, so plants and red cloth are not mistaken for a circle."""
    pixels = np.asarray(picture).astype(int)
    red, green, blue = pixels[..., 0], pixels[..., 1], pixels[..., 2]
    lines = {
        'green': (green > 170) & (green - np.maximum(red, blue) > 110),
        'red': (red > 225) & (np.maximum(green, blue) < 60),
    }
    # Closes small gaps of a line drawn by hand, and the gap where a circle of the other colour runs across it.
    gap = max(3, picture.width // 200) | 1
    near = np.ones((gap * 3, gap * 3), np.uint8)
    closed = {}
    for colour, line in lines.items():
        other = lines['red' if colour == 'green' else 'green']
        across = other & (cv2.dilate(line.astype(np.uint8), near) > 0)
        closed[colour] = cv2.morphologyEx((line | across).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((gap, gap), np.uint8))
    return closed


LINES_PROMPT = (
    'Remove the bright green and bright red lines that were drawn by hand over <image1>. Where a line was, show what is behind it, '
    'continuing the surfaces, edges and people beside it. Change nothing else: same people, faces, clothes, objects, light, colours, blur and framing.'
)


def remove_lines(engine, picture, regions, lines):
    """The model knows what was behind a line; filling from the neighbouring pixels only smears them.
    It repaints everything, so only the narrow strip of the lines is taken from it."""
    result = picture.copy()
    for region in regions:
        part = result.crop(region.box)
        pixels = min(PAINT_PIXELS, max(DETAIL_PIXELS, part.width * part.height))
        painted = paint(engine, [engine.add_picture(scaled(part, pixels))], LINES_PROMPT, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS)
        strip = lines.crop(region.box)
        result.paste(same_light(painted, part, strip), region.box[:2], strip)
    return result


def read_circles(picture, colours=('green', 'red')):
    """Returns one Region per circle, the green ones first, and the mask of the drawn lines."""
    all_drawn = np.zeros((picture.height, picture.width), np.uint8)
    found = []
    halo = max(9, picture.width // 90) | 1
    for colour, line in find_lines(picture).items():
        if colour not in colours:
            continue
        outlines, _ = cv2.findContours(line, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        for outline in outlines:
            if max(cv2.boundingRect(outline)[2:]) <= picture.width * 0.03:
                continue
            drawn = line & cv2.drawContours(np.zeros_like(line), [outline], -1, 1, cv2.FILLED)
            try:
                filled = fill_circle(outline, line.shape)
                if filled.sum() < 2.5 * drawn.sum():
                    raise Stop('circle', '')
            except Stop:
                # Something red in the picture that is no circle, such as shiny cloth.
                if colour == 'red':
                    continue
                raise
            all_drawn |= drawn
            found.append((colour, filled))
    if not found:
        return [], None
    # The edge of the brush is soft, and JPEG spreads its colour further.
    lines = Image.fromarray(cv2.dilate(all_drawn, np.ones((halo, halo), np.uint8)) * 255).filter(ImageFilter.GaussianBlur(2))

    regions = []
    for colour, filled in found:
        # The whole line is inside the mask: what was under it has to be painted anew.
        mask = Image.fromarray(cv2.dilate(filled, np.ones((halo + 4, halo + 4), np.uint8)) * 255).filter(ImageFilter.GaussianBlur(3))
        x, y, width, height = cv2.boundingRect(filled)
        box = with_room((x, y, x + width, y + height), 0.12, picture)
        regions.append(Region(box, mask.crop(box), colour))
    return regions, lines


def same_light(painted, before, mask):
    """The model often makes the picture a little lighter or darker; measured where nothing should change, and undone."""
    outside = np.asarray(mask) == 0
    if outside.sum() < 1000:
        return painted
    new, old = np.asarray(painted).astype(float), np.asarray(before).astype(float)
    # A large difference is not light but a wrong picture; shifting that far would only add false colours.
    shift = np.clip(np.median((old - new)[outside], axis=0), -30, 30)
    return Image.fromarray(np.clip(new + shift, 0, 255).round().astype(np.uint8))


# ---------- step 3: the detail of a costume ----------

def find_detail(engine, picture, what):
    """Asks the local model where the detail is. Returns its box with some room around it, or None."""
    text = look(engine, [picture], f'Find {what}. Answer only {{"bbox_2d":[x1,y1,x2,y2]}}, or {{"bbox_2d":null}} when it is not visible.')
    boxes = read_boxes(text, picture)
    return with_room(boxes[0], 0.2, picture) if boxes else None


def put_back(page, patch, box):
    """Pastes the detail with soft edges; no soft edge where the box touches the border of the page."""
    width, height = patch.size
    fade = max(8, min(width, height) // 14)
    inner = (0 if box[0] == 0 else fade, 0 if box[1] == 0 else fade, width if box[2] == page.width else width - fade, height if box[3] == page.height else height - fade)
    # Padded, so the blur does not darken the sides that must stay sharp.
    mask = Image.new('L', (width + 4 * fade, height + 4 * fade), 0)
    outer = [inner[0] + 2 * fade, inner[1] + 2 * fade, inner[2] + 2 * fade, inner[3] + 2 * fade]
    if inner[0] == 0:
        outer[0] = 0
    if inner[1] == 0:
        outer[1] = 0
    if inner[2] == width:
        outer[2] = mask.width
    if inner[3] == height:
        outer[3] = mask.height
    mask.paste(255, tuple(outer))
    mask = mask.filter(ImageFilter.GaussianBlur(fade / 2.5)).crop((2 * fade, 2 * fade, 2 * fade + width, 2 * fade + height))
    result = page.copy()
    result.paste(patch, box[:2], mask)
    return result


def paint_detail(engine, page, detail, folder):
    box = find_detail(engine, page, detail['find'])
    if not box:
        return page
    part = page.crop(box)
    names = [engine.add_picture(scaled(part, DETAIL_PIXELS)), engine.add_picture(scaled(Image.open(folder / detail['reference']).convert('RGB'), REFERENCE_PIXELS))]
    prompt = (folder / detail['prompt']).read_text(encoding='utf-8').strip()
    return put_back(page, paint(engine, names, prompt, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS), box)


def shows(engine, picture, what):
    return look(engine, [picture], f'Is {what} visible in this picture? Answer only yes or no.').strip().lower().startswith('yes')


def find_repairs(engine, picture, repair):
    # Asked where something is, the model names a place even when it is not there; "only" asks first whether it is.
    if repair.get('only') and not shows(engine, picture, repair['only']):
        return []
    form = '[{"bbox_2d":[x1,y1,x2,y2]}, ...]' if repair.get('all') else '{"bbox_2d":[x1,y1,x2,y2]}'
    text = look(engine, [picture], f'Find {repair["find"]}. Answer only {form}, or {{"bbox_2d":null}} when it is not visible.')
    boxes = read_boxes(text, picture)
    if repair.get('shows'):
        # Told to repair a hand where there is only an elbow, the model paints a new hand.
        boxes = [box for box in boxes if shows(engine, picture.crop(with_room(box, 0.1, picture)), repair['shows'])]
    return join_boxes([with_room(box, repair['room'], picture) for box in (boxes if repair.get('all') else boxes[:1])])


PART_PROMPT = (
    '<image1> is a close-up of a picture, <image2> is the design of one thing in it: {name}. '
    'Redraw this thing in <image1> so that it matches <image2>: same shape, parts, pattern, colours and material. '
    'It keeps the place, size, direction, pose and light it has in <image1>, seen from the camera angle of <image1>; what is hidden there stays hidden. '
    'Take nothing else from <image2>: not its background, light, framing or person. '
    'Keep everything else exactly as in <image1>. Do not add any person or object that is not in <image1>.'
)


def part_repairs(engine, parts):
    """The close-ups of the user, in the same form as the repairs of a costume."""
    return [{
        'name': part['name'],
        'find': f'every visible "{part["name"]}"',
        'text': PART_PROMPT.format(name=part['name']),
        'picture': engine.add_picture(scaled(Image.open(part['picture']).convert('RGB'), REFERENCE_PIXELS)),
        'room': 0.35,
        'all': True,
    } for part in parts]


def paint_repair(engine, page, repair, folder, missing, draft):
    prompt = repair.get('text') or (folder / repair['prompt']).read_text(encoding='utf-8').strip()
    references = [repair['picture']] if repair.get('picture') else []
    if repair.get('reference'):
        names = repair['reference'] if isinstance(repair['reference'], list) else [repair['reference']]
        references = [engine.add_picture(scaled(Image.open(folder / name).convert('RGB'), REFERENCE_PIXELS)) for name in names]
    # The page may already show things the draft does not have, so a costume is looked for on the draft.
    boxes = find_repairs(engine, page if repair.get('name') else draft, repair)
    if not boxes and repair.get('name'):
        missing.add(repair['name'])
    for box in boxes:
        part = page.crop(box)
        # "draft" adds the same place of the draft as the last picture, for what the page may have moved.
        before = [engine.add_picture(scaled(draft.crop(box), DETAIL_PIXELS))] if repair.get('draft') else []
        own = prompt
        if repair.get('ask'):
            # Left to itself the model closes an open mouth, so what the draft shows is asked and written into the prompt.
            answer = look(engine, [draft.crop(box)], repair['ask']['question']).strip().lower()
            own = prompt.replace('{ask}', next((text for word, text in repair['ask'].items() if word != 'question' and word in answer), ''))
        painted = paint(engine, [engine.add_picture(scaled(part, DETAIL_PIXELS))] + references + before, own, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS)
        # Only the rim should look the same as before, so the light is measured there.
        rim = max(4, min(part.size) // 14)
        inside = Image.new('L', part.size, 0)
        inside.paste(255, (rim, rim, part.width - rim, part.height - rim))
        page = put_back(page, same_light(painted, part, inside), box)
    return page


def enlarged(picture):
    """A small draft would lose the painted details again when the result is shrunk to its size."""
    if picture.width * picture.height >= PAINT_PIXELS:
        return picture
    zoom = (PAINT_PIXELS / (picture.width * picture.height)) ** 0.5
    return picture.resize((round(picture.width * zoom), round(picture.height * zoom)), Image.LANCZOS)


def read_request(file):
    """The whole instruction for the painting (the prompt, and the change asked for a finished picture), and the close-ups."""
    parts = []
    if file:
        request = json.loads(file.read_text(encoding='utf-8'))
        parts = request.get('parts') or []
    else:
        request = {'prompt': PROMPT_FILE.read_text(encoding='utf-8').strip()}
    text = request['prompt']
    if request.get('note'):
        text += '\nThe user also asks for this change; it matters more than the instructions above: ' + request['note']
    return text, parts


# ---------- the form: chosen objects of a costume ----------

# Fixed on purpose: the user only ticks objects, and words about a face or an expression made the model paint its own.
OBJECT_PROMPT = (
    'Turn <image1> into a high-quality realistic 3D render. {repair}: design, colours and materials of <image2>{design}. '
    'Same place, size, outline and covered area as in <image1>; add nothing that <image1> does not show.{note} '
    'Do not repaint the face. Face, skin, pose, hands, everything she carries, everything else, the light, the background and the framing stay as in <image1>.'
)


def read_objects(options):
    """The objects of the costume that were ticked, each with its chosen view, in the order of costume.json."""
    chosen = json.loads(options.request.read_text(encoding='utf-8')).get('objects') if options.request else None
    if not chosen:
        return []
    known = json.loads((options.costume / 'costume.json').read_text(encoding='utf-8'))['objects']
    return [{**item, 'view': next(v for v in item['views'] if v['id'] == chosen[item['id']])} for item in known if item['id'] in chosen]


def object_prompt(item):
    view = item['view']
    design = view.get('design', item.get('design'))
    note = view.get('note')
    return OBJECT_PROMPT.format(repair=item['repair'], design=f': {design}' if design else '', note=f' {note}' if note else '')


def person_box(engine, picture):
    """The whole person: shown only her clothes, the model does not know how they are worn and leaves some out."""
    text = look(engine, [picture], 'Find the black-haired woman, all of her that is visible, from the hair to the feet. Answer only {"bbox_2d":[x1,y1,x2,y2]}.')
    boxes = read_boxes(text, picture)
    if not boxes:
        return (0, 0, *picture.size)
    x0, y0, x1, y1 = with_room(boxes[0], 0.08, picture)
    # A very narrow strip is painted badly.
    room = max(0, int((y1 - y0) * 0.55) - (x1 - x0)) // 2
    return max(0, x0 - room), y0, min(picture.width, x1 + room), y1


def big_parts(mask, smallest):
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    return np.isin(labels, [n for n in range(1, count) if stats[n, cv2.CC_STAT_AREA] >= smallest])


def bare_skin(picture):
    """Where skin (or a thin stocking) shows. Autumn leaves may be found too; that does no harm, they stay as they are."""
    part = np.asarray(picture)
    hue, strength, light = cv2.split(cv2.cvtColor(part, cv2.COLOR_RGB2HSV))
    red, green, blue = cv2.split(part.astype(np.int16))
    skin = (red - blue > 10) & (red > green) & (light > 40) & ((hue < 15) | (hue > 172)) & (strength < 150) & (strength > 25)
    skin = cv2.morphologyEx(skin.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    skin = cv2.morphologyEx(skin, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    return big_parts(skin, skin.size * 0.001)


def cloth_colours(picture):
    """The strong red, gold and blue of the costume."""
    hue, strength, light = cv2.split(cv2.cvtColor(np.asarray(picture), cv2.COLOR_RGB2HSV))
    red = ((hue < 7) | (hue > 168)) & (strength > 150) & (light > 35)
    gold = (hue >= 11) & (hue < 32) & (strength > 95) & (light > 60)
    blue = (hue > 98) & (hue < 128) & (strength > 90) & (light > 22)
    return red, gold, blue


def person_shape(picture):
    """Which pixels belong to the person, so that golden leaves are not taken for gold."""
    scale = 700 / max(picture.size)
    small = np.asarray(picture.resize((round(picture.width * scale), round(picture.height * scale)), Image.LANCZOS))
    height, width = small.shape[:2]
    marks = np.full((height, width), cv2.GC_PR_BGD, np.uint8)
    marks[int(height * 0.03):, int(width * 0.12):int(width * 0.88)] = cv2.GC_PR_FGD
    marks[:, :int(width * 0.03)] = cv2.GC_BGD
    marks[:, int(width * 0.97):] = cv2.GC_BGD
    skin = cv2.erode(cv2.resize(bare_skin(picture).astype(np.uint8), (width, height), interpolation=cv2.INTER_NEAREST), np.ones((5, 5), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(skin)
    if count > 1:
        marks[labels == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))] = cv2.GC_FGD
    cv2.grabCut(small[..., ::-1].copy(), marks, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK)
    shape = ((marks == cv2.GC_FGD) | (marks == cv2.GC_PR_FGD)).astype(np.uint8)
    return cv2.resize(cv2.dilate(shape, np.ones((5, 5), np.uint8)), picture.size, interpolation=cv2.INTER_NEAREST) > 0


def cloth_mask(draft, painted, shape, gold_over_skin=False):
    """Where the new costume may be taken over. The model draws it too large on some sides; the draft decides the covered area:
    what is bare in the draft stays bare, and stockings, hair and background are not touched."""
    mask = np.logical_or.reduce(cloth_colours(draft) + cloth_colours(painted)).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    mask = cv2.dilate(cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)), np.ones((9, 9), np.uint8)) > 0
    allowed = shape & ~bare_skin(draft)
    # Skin the model painted where the draft has a stocking; between the red and the gold of the costume.
    hue, strength, _ = cv2.split(cv2.cvtColor(np.asarray(painted), cv2.COLOR_RGB2HSV))
    new_skin = cv2.morphologyEx(((hue >= 5) & (hue < 17) & (strength > 25)).astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    mask &= allowed & ~(cv2.dilate(new_skin, np.ones((7, 7), np.uint8)) > 0)
    # Small holes inside the cloth are highlights.
    holes = ~mask & ~big_parts(~mask, mask.size * 0.003)
    mask |= holes & allowed
    # Brows, lips and leaves have colours of the costume too, but only as small pieces of their own.
    _, _, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    largest = stats[1:, cv2.CC_STAT_AREA].max() if len(stats) > 1 else 0
    mask = big_parts(mask, max(1, largest * 0.03))
    # The tiara has the same gold: small pieces above the costume belong to the head and are never touched here.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    if count > 1:
        main = stats[1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))]
        for n in range(1, count):
            if stats[n, cv2.CC_STAT_AREA] < 0.12 * main[cv2.CC_STAT_AREA] and stats[n, cv2.CC_STAT_TOP] + stats[n, cv2.CC_STAT_HEIGHT] <= main[cv2.CC_STAT_TOP]:
                mask[labels == n] = False
    if gold_over_skin:
        # The head and wings of the eagle stand above the edge of the corset, on the skin.
        size = max(9, min(draft.size) // 7) | 1
        near = cv2.dilate(mask.astype(np.uint8), np.ones((size, size), np.uint8)) > 0
        _, _, light = cv2.split(cv2.cvtColor(np.asarray(painted), cv2.COLOR_RGB2HSV))
        gold = (hue >= 15) & (hue < 34) & (strength > 95) & (light > 60) & near & shape
        gold = cv2.morphologyEx(gold.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
        gold = cv2.morphologyEx(gold, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)) > 0
        count, labels, _, _ = cv2.connectedComponentsWithStats((gold | mask).astype(np.uint8))
        mask = np.isin(labels, np.unique(labels[mask & (labels > 0)]))
        # Where the new edge lies a little further in, a strip of the old costume would stay beside it. Stockings are darker.
        red, old_gold, _ = cloth_colours(draft)
        _, old_strength, old_light = cv2.split(cv2.cvtColor(np.asarray(draft), cv2.COLOR_RGB2HSV))
        old = red | (old_gold & (old_light > 105)) | ((old_light > 150) & ~bare_skin(draft) & (old_strength > 40))
        old = cv2.morphologyEx(old.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
        old = cv2.dilate(cv2.morphologyEx(old, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)), np.ones((7, 7), np.uint8)) > 0
        beside = max(9, min(draft.size) // 24) | 1
        old &= cv2.dilate(mask.astype(np.uint8), np.ones((beside, beside), np.uint8)) > 0
        strip = old & ~cv2.erode(bare_skin(draft).astype(np.uint8), np.ones((7, 7), np.uint8)).astype(bool) & ~mask
        count, labels, _, _ = cv2.connectedComponentsWithStats((strip | mask).astype(np.uint8))
        mask = np.isin(labels, np.unique(labels[mask & (labels > 0)]))
        # Bright gold is as pale as skin in places: closes the notches and holes that leaves.
        size = max(9, min(draft.size) // 40) | 1
        mask = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))) > 0
        mask |= ~big_parts(~mask, mask.size * 0.001)
    return Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(1.6))


def face_and_skin(picture):
    """Skin with everything inside it (eyes, brows, lips, teeth) and the shadows next to it."""
    part = np.asarray(picture)
    hue, strength, light = cv2.split(cv2.cvtColor(part, cv2.COLOR_RGB2HSV))
    red, green, blue = cv2.split(part.astype(np.int16))
    lit = (red - blue > 14) & (red > green) & (light > 95) & ((hue < 16) | (hue > 165)) & (strength < 150) & (strength > 25)
    # Cold light turns skin in the shadow purple; black hair is grey or bluish.
    dark = (red - green > 3) & (red >= blue - 2) & (light > 20) & ((hue < 17) | (hue > 140)) & (strength > 18)
    size = max(5, min(picture.size) // 22) | 1

    def round_brush(width):
        return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width))

    lit = big_parts(cv2.morphologyEx(lit.astype(np.uint8), cv2.MORPH_OPEN, round_brush(3)), lit.size * 0.0006)
    # Brown hair has the colour of dark skin, so shadows only count beside lit skin.
    # Half a face can lie in shadow, so this reaches far; hair kept by mistake only stays as it was.
    near = cv2.dilate(lit.astype(np.uint8), round_brush(4 * size + 1)) > 0
    skin = cv2.morphologyEx((lit | (dark & near)).astype(np.uint8), cv2.MORPH_CLOSE, round_brush(size))
    skin = cv2.morphologyEx(skin, cv2.MORPH_OPEN, round_brush(5)) > 0
    skin |= ~big_parts(~skin, skin.size * 0.02)
    return cv2.dilate(skin.astype(np.uint8), round_brush(5)) > 0


def cloth_fit(draft, painted, shape):
    """How many outlines of the person (without the costume) are found again in the new picture, 0 to 1; low when the model
    moved or resized the person."""
    height = 420
    width = round(height * draft.width / draft.height)

    def outlines(picture):
        grey = cv2.cvtColor(np.asarray(picture.resize((width, height), Image.LANCZOS)), cv2.COLOR_RGB2GRAY)
        return cv2.Canny(cv2.GaussianBlur(cv2.equalizeHist(grey), (0, 0), 1), 60, 150) > 0

    def small(mask):
        return cv2.resize(mask.astype(np.uint8), (width, height), interpolation=cv2.INTER_NEAREST)

    costume = cv2.dilate(small(np.logical_or.reduce(cloth_colours(draft))), np.ones((9, 9), np.uint8)) > 0
    old = outlines(draft) & (small(shape) > 0) & ~costume
    found = old & (cv2.dilate(outlines(painted).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0)
    return found.sum() / max(1, old.sum())


def hair_mask(draft, shape):
    """Only what is hair in the draft. The face is safe whether or not the model can say where it is (it often cannot)."""
    pixels = np.asarray(draft).astype(np.int16)
    most, least = pixels.max(axis=2), pixels.min(axis=2)
    red, gold, _ = cloth_colours(draft)
    metal = cv2.dilate((red | gold).astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    face = face_and_skin(draft)
    hair = (most < 165) & (most - least < 45) & shape & ~face & ~metal
    # Brows and lashes are small dark pieces of their own, joined to the hair by a few strands at most.
    size = max(5, min(draft.size) // 28) | 1
    core = cv2.morphologyEx(hair.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size)))
    core = big_parts(core, hair.size * 0.004).astype(np.uint8)
    hair = hair & (cv2.dilate(core, np.ones((size, size), np.uint8)) > 0)
    mask = np.array(Image.fromarray(big_parts(hair, hair.size * 0.01).astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(1)))
    # The soft edge must not reach the face either.
    mask[face] = 0
    return Image.fromarray(mask)


def boots_fit(draft, painted):
    """Overlap of the old and the new boots, 0 to 1; low when a boot cut off by the picture was made smaller to show all of it."""
    size = max(9, min(draft.size) // 14) | 1

    def area(picture):
        red, _, _ = cloth_colours(picture)
        red = cv2.morphologyEx(red.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))
        return big_parts(red, red.size * 0.01)

    old, new = area(draft), area(painted)
    return (old & new).sum() / max(1, (old | new).sum())


def boots_mask(draft, painted):
    """The red and gold of the old and the new boots with a rim around them, so the background between the legs stays."""
    def metal_and_leather(picture):
        hue, strength, light = cv2.split(cv2.cvtColor(np.asarray(picture), cv2.COLOR_RGB2HSV))
        # Stricter than the gold elsewhere: the stocking above the cuff is brown.
        return cloth_colours(picture)[0] | ((hue >= 16) & (hue < 32) & (strength > 135) & (light > 70))

    boots = (metal_and_leather(draft) | metal_and_leather(painted)).astype(np.uint8)
    size = max(9, min(draft.size) // 14) | 1
    boots = cv2.morphologyEx(cv2.morphologyEx(boots, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)), cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))
    boots = big_parts(boots, boots.size * 0.02).astype(np.uint8)
    rim = max(5, min(draft.size) // 45) | 1
    return Image.fromarray(cv2.dilate(boots, np.ones((rim, rim), np.uint8)) * 255).filter(ImageFilter.GaussianBlur(rim / 5))


TOGETHER_PROMPT = (
    'Turn <image1> into a high-quality realistic 3D render. {things}. '
    'Same place, size, outline and covered area as in <image1>; add nothing that <image1> does not show. The picture ends where <image1> ends. '
    'Do not repaint the face. Face, skin, stockings, pose, hands, everything she carries, everything else, the light, the background and the framing stay as in <image1>.'
)


def find_oval(engine, page, person):
    """The outline of the face on the whole page, or None: the face finder does not know every profile."""
    source, target = engine.folder / 'temp' / 'face.png', engine.folder / 'temp' / 'face.json'
    page.save(source)
    try:
        subprocess.run([str(COMFY / 'python_embeded' / 'python.exe'), '-s', str(ROOT / 'scripts' / 'landmarks.py'), str(target), str(source)],
                       cwd=COMFY, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
        found = json.loads(target.read_text(encoding='utf-8'))
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    best = None
    for face in next(iter(found['faces'].values()), []):
        points = np.array(face['pts'], float)[:, :2]
        middle = points.mean(0)
        if face['score'] < 0.6 or face['presence'] < 0 or not (person[0] < middle[0] < person[2] and person[1] < middle[1] < person[3]):
            continue
        if best is None or face['score'] > best[0]:
            best = face['score'], points[found['rings']['face_oval'][0]]
    if not best:
        return None
    oval = np.zeros((page.height, page.width), np.uint8)
    cv2.fillPoly(oval, [best[1].astype(np.int32)], 1)
    return oval > 0


def head_skin(engine, part):
    """Stands in for the oval in a profile: all skin in the box of the face."""
    boxes = read_boxes(look(engine, [part], 'Find the face of the black-haired woman, from the forehead to the chin. Answer only {"bbox_2d":[x1,y1,x2,y2]}.'), part)
    area = np.zeros((part.height, part.width), bool)
    if boxes:
        x0, y0, x1, y1 = with_room(boxes[0], 0.15, part)
        area[y0:y1, x0:x1] = face_and_skin(part.crop((x0, y0, x1, y1)))
    return area


def outlines(engine, picture, words):
    """What SAM 3 finds for each word, as masks of the picture's size; None when its file was not downloaded."""
    if not (ROOT / 'models' / 'checkpoints' / SAM_FILE).exists():
        return None
    graph = {
        '1': {'class_type': 'CheckpointLoaderSimple', 'inputs': {'ckpt_name': SAM_FILE}},
        '2': {'class_type': 'LoadImage', 'inputs': {'image': engine.add_picture(picture)}},
    }
    for number, word in enumerate(words):
        graph[f'{number}a'] = {'class_type': 'CLIPTextEncode', 'inputs': {'clip': ['1', 1], 'text': word}}
        graph[f'{number}b'] = {'class_type': 'SAM3_Detect', 'inputs': {'model': ['1', 0], 'image': ['2', 0], 'conditioning': [f'{number}a', 0], 'threshold': 0.4, 'refine_iterations': 2, 'individual_masks': False}}
        graph[f'{number}c'] = {'class_type': 'MaskToImage', 'inputs': {'mask': [f'{number}b', 0]}}
        graph[f'{number}d'] = {'class_type': 'SaveImage', 'inputs': {'images': [f'{number}c', 0], 'filename_prefix': 'mask'}}
    outputs = engine.run(graph, None)
    found = {}
    for number, word in enumerate(words):
        image = outputs[f'{number}d']['images'][0]
        file = engine.folder / 'output' / image['subfolder'] / image['filename']
        found[word] = np.asarray(Image.open(io.BytesIO(file.read_bytes())).convert('L')) > 127
        file.unlink()
    return found


def own_side(engine, part, item):
    """The view of the hair: the head often looks another way than the body."""
    text = look(engine, [part], 'How is the face of the black-haired woman seen: from the front (both eyes visible), in profile (one eye visible), or from behind (no face visible)? Answer only front, profile or behind.').lower()
    side = 'side' if 'profile' in text else 'back' if 'behind' in text else 'front'
    return next((view for view in item['views'] if view['id'] == side), item['view'])


def paint_together(engine, page, objects, folder, note, missing):
    """The whole person painted once with the design of every object. Painted one by one, the objects did not fit each other."""
    person = person_box(engine, page)
    part = page.crop(person)
    references, things = [], []
    for item in objects:
        # Hair and costume are always there; the rest is only named when it can be seen, or the model adds it.
        if item.get('only') and not shows(engine, part, item.get('seen', item['only'])):
            missing.add(item['name'])
            continue
        if item.get('asDrawn'):
            # The draft already shows it right; with a design sheet the model arranges its parts anew.
            things.append(item['asDrawn'])
            continue
        view = own_side(engine, part, item) if item.get('ownSide') else item['view']
        cut = view.get('cut')
        if cut and not cut.get('atBottom') and shows(engine, part, cut['only']):
            cut = None
        elif cut and cut.get('atBottom') and person[3] < page.height - 4:
            cut = None
        files = cut['reference'] if cut else view['reference']
        numbers = []
        for name in files:
            references.append(engine.add_picture(scaled(Image.open(folder / name).convert('RGB'), REFERENCE_PIXELS)))
            numbers.append(f'<image{len(references) + 1}>')
        design = cut['design'] if cut else view.get('design', item.get('design'))
        things.append(f'{cut["repair"] if cut else item["repair"]}: design, colours and materials of {" and ".join(numbers)}' + (': ' + design.replace('<image2>', numbers[0]) if design else ''))
        if view.get('note'):
            things.append(view['note'].replace('<image2>', numbers[0]).rstrip('.'))
        if item.get('keep') and shows(engine, part, item['keep']['only']):
            things.append(item['keep']['text'].rstrip('.'))
    prompt = TOGETHER_PROMPT.format(things='. '.join(things)) + (f'\nThe user also asks for this change: {note}' if note else '')
    old = np.asarray(part)
    shape = person_shape(part)
    before = outlines(engine, part, ['person', 'hair', 'face', 'tiara', 'rope'])
    best, fit = None, 0
    for _ in range(3):
        attempt = paint(engine, [engine.add_picture(scaled(part, PERSON_PIXELS))] + references, prompt, random.randrange(2 ** 32), TOGETHER_CHANGE).resize(part.size, Image.LANCZOS)
        moved, covered, _ = whole_person.line_up(old, np.asarray(attempt), before['face'] if before else None)
        new_fit = cloth_fit(part, Image.fromarray(moved), shape)
        if before and before['tiara'].sum() > part.width * part.height * 0.001:
            tiara = outlines(engine, Image.fromarray(moved), ['tiara'])['tiara']
            overlap = (tiara & before['tiara']).sum() / max(1, (tiara | before['tiara']).sum())
            new_fit *= min(1, overlap / TIARA_FIT)
        if new_fit > fit:
            best, fit = (moved, covered), new_fit
        if fit >= TOGETHER_FIT:
            break
    if fit < OBJECT_FIT:
        missing.update(item['name'] for item in objects)
        return page
    moved, covered = best
    painted = Image.fromarray(moved)
    after = outlines(engine, painted, ['person', 'hair', 'rope']) if before else None
    if before and before['person'].any() and before['face'].any() and after['person'].any():
        face = whole_person.face_from(before['face'], before['hair'], before['tiara'])
        tiara, sharp = before['tiara'], before['hair'] | after['hair']
        shapes = before['person'] | before['hair'] | before['rope'], after['person'] | after['hair'] | after['rope']
    else:
        oval = find_oval(engine, page, person)
        oval = head_skin(engine, part) if oval is None else oval[person[1]:person[3], person[0]:person[2]]
        face, tiara = whole_person.face_area(old, oval, None, cloth_colours(part)[1])
        shapes, sharp = (shape, person_shape(painted)), None
    result = whole_person.combine(old, moved, covered, *shapes, bare_skin(part), bare_skin(painted), face, tiara, sharp)
    page = page.copy()
    page.paste(Image.fromarray(result), person[:2])
    return page


def paint_objects(engine, page, objects, folder, note, missing):
    """Repairs one object after the other. The model repaints everything it is shown; "limit" says what is taken over."""
    result = page
    person = shape = None
    if any(item['limit'] in ('cloth', 'hair') for item in objects):
        person = person_box(engine, page)
        shape = np.zeros((page.height, page.width), bool)
        shape[person[1]:person[3], person[0]:person[2]] = person_shape(page.crop(person))
    for item in objects:
        boxes = find_repairs(engine, page, item)
        if not boxes:
            missing.add(item['name'])
            continue
        cut = item['view'].get('cut')
        # Boots: whether they reach the lower edge of the picture; the model answers wrongly when asked for the heels.
        if cut and (max(box[3] for box in boxes) >= page.height - 4 if cut.get('atBottom') else not shows(engine, page, cut['only'])):
            # Shown more of a costume than the picture has room for, the model makes the person smaller to fit it in.
            item = {**item, 'repair': cut['repair'], 'view': {**item['view'], 'design': cut['design'], 'reference': cut['reference']}}
        references = [engine.add_picture(scaled(Image.open(folder / name).convert('RGB'), REFERENCE_PIXELS)) for name in item['view']['reference']]
        # What hangs over the costume is easily left out.
        kept = item['keep'] if 'keep' in item and shows(engine, page, item['keep']['only']) else None
        prompt = object_prompt(item) + (f' {kept["text"]}' if kept else '') + (f'\nThe user also asks for this change: {note}' if note else '')
        for box in boxes:
            # Painted with more around it than is pasted back.
            if item.get('whole'):
                # The found box often ends in the middle of the briefs; cloth_mask leaves out what is not cloth.
                box = (box[0], box[1], box[2], min(page.height, box[3] + (box[3] - box[1]) * 2 // 5))
            shown = join_boxes([person, box])[0] if item.get('whole') else box
            part = result.crop(shown)
            pixels = PERSON_PIXELS if item.get('whole') else DETAIL_PIXELS
            checked = item['limit'] in ('cloth', 'boots')
            painted, fit = None, 0
            for _ in range(3 if checked else 1):
                attempt = paint(engine, [engine.add_picture(scaled(part, pixels))] + references, prompt, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS)
                if not checked:
                    painted = attempt
                    break
                if kept and not shows(engine, attempt, kept['only']):
                    continue
                old = page.crop(shown)
                new_fit = boots_fit(old, attempt) if item['limit'] == 'boots' else cloth_fit(old, attempt, shape[shown[1]:shown[3], shown[0]:shown[2]])
                if new_fit > fit:
                    painted, fit = attempt, new_fit
                if fit >= OBJECT_FIT:
                    break
            if checked and fit < OBJECT_FIT:
                # The old object is better than one that does not sit on the person; the user is told.
                missing.add(item['name'])
                continue
            inner = (box[0] - shown[0], box[1] - shown[1], box[2] - shown[0], box[3] - shown[1])
            patch, before = painted.crop(inner), result.crop(box)
            # Only the rim should look the same as before, so the light is measured there.
            rim = max(4, min(before.size) // 14)
            inside = Image.new('L', before.size, 0)
            inside.paste(255, (rim, rim, before.width - rim, before.height - rim))
            patch = same_light(patch, before, inside)
            limit, old = item['limit'], page.crop(box)
            if limit == 'cloth':
                mask = cloth_mask(page.crop(shown), painted, shape[shown[1]:shown[3], shown[0]:shown[2]], item['view'].get('goldOverSkin', False))
                patch = Image.composite(painted, part, mask).crop(inner)
            elif limit == 'hair':
                patch = Image.composite(patch, before, hair_mask(old, shape[box[1]:box[3], box[0]:box[2]]))
            elif limit == 'boots':
                patch = Image.composite(patch, before, boots_mask(old, patch))
            else:
                skin = Image.fromarray(bare_skin(old).astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(1))
                patch = Image.composite(before, patch, skin)
            result = put_back(result, patch, box)
    return result


# ---------- the form: one object where the user painted green ----------

SPOT_PROMPT = (
    'In <image1> a part of the picture is covered with bright green paint. Replace the green paint by what belongs there: {repair}, '
    'with the design, colours and materials of <image2>{design}. Continue the edges, light and shadows of what is still visible around the paint, '
    'same size and direction. No green is left. Everything outside the paint stays exactly as in <image1>.'
)


def read_paint(picture):
    """The painted-over part as a mask, with the soft edge of a spray; None without paint."""
    pixels = np.asarray(picture).astype(np.int16)
    more = pixels[..., 1] - np.maximum(pixels[..., 0], pixels[..., 2])
    sure = big_parts((pixels[..., 1] > 170) & (more > 110), picture.width * picture.height * 0.00005)
    if not sure.any():
        return None
    # Weak green counts only where it touches the paint: leaves elsewhere are green too.
    near = cv2.dilate(sure.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=max(8, picture.width // 100)) > 0
    paint_area = (sure | (near & (more > 18))).astype(np.uint8)
    size = max(5, picture.width // 250) | 1
    paint_area = cv2.dilate(cv2.morphologyEx(paint_area, cv2.MORPH_CLOSE, np.ones((size, size), np.uint8)), np.ones((size, size), np.uint8))
    return Image.fromarray(paint_area * 255)


def paint_spot(engine, page, item, folder, note, mask):
    """Only the painted part is new; every other pixel stays."""
    view = item['view']
    design = view.get('design', item.get('design'))
    prompt = SPOT_PROMPT.format(repair=item['repair'][0].lower() + item['repair'][1:], design=f': {design}' if design else '')
    prompt += f'\nThe user also asks for this change: {note}' if note else ''
    references = [engine.add_picture(scaled(Image.open(folder / name).convert('RGB'), REFERENCE_PIXELS)) for name in view['reference']]
    count, _, stats, _ = cv2.connectedComponentsWithStats(np.asarray(mask))
    boxes = []
    for x, y, width, height, _ in stats[1:count].tolist():
        # Enough around it to see whose arm it is.
        room = max(width, height, page.height // 8)
        boxes.append((max(0, x - room), max(0, y - room), min(page.width, x + width + room), min(page.height, y + height + room)))
    result = page
    for box in join_boxes(boxes):
        part, area = result.crop(box), mask.crop(box)
        painted = paint(engine, [engine.add_picture(scaled(part, DETAIL_PIXELS))] + references, prompt, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS)
        result = result.copy()
        result.paste(same_light(painted, part, area), box[:2], area.filter(ImageFilter.GaussianBlur(2)))
    return result


# ---------- the whole job ----------

def paint_part(engine, part, references, prompt, view, folder, pixels, repairs, missing):
    """One picture, or one circled part of it, painted at its own size."""
    names = [engine.add_picture(scaled(part, pixels))] + references
    for repair in repairs:
        if repair.get('present'):
            prompt += '\n' + repair['present' if shows(engine, part, repair['only']) else 'absent']
    result = paint(engine, names, prompt, random.randrange(2 ** 32)).resize(part.size, Image.LANCZOS)
    if view and view.get('detail'):
        result = paint_detail(engine, result, view['detail'], folder)
    for repair in repairs:
        # "page_only" gives the page its sentence but no close-up: the model copied the whole reference into it.
        if repair.get('page_only'):
            continue
        result = paint_repair(engine, result, repair, folder, missing, part)
    return result


def find_small_person(engine, page, who):
    """Her box when she fills only a small part of the page: painted with the whole page, her costume would be a few pixels."""
    text = look(engine, [page], f'Find {who}, the whole body from the hair to the feet. Answer only {{"bbox_2d":[x1,y1,x2,y2]}}, or {{"bbox_2d":null}} when she is not visible.')
    boxes = read_boxes(text, page)
    if not boxes:
        return None
    x0, y0, x1, y1 = with_room(boxes[0], 0.08, page)
    # A very narrow strip is painted badly.
    room = max(0, int((y1 - y0) * 0.6) - (x1 - x0)) // 2
    x0, x1 = max(0, x0 - room), min(page.width, x1 + room)
    if (x1 - x0) * (y1 - y0) > SMALL_PERSON * page.width * page.height:
        return None
    return x0, y0, x1, y1


def paint_page(engine, page, regions, references, prompt, view, folder, repairs, missing):
    box = find_small_person(engine, page, view['person']) if view and view.get('person') and not regions else None
    if box:
        part = page.crop(box)
        painted = paint_part(engine, enlarged(part), references, prompt, view, folder, PAINT_PIXELS, repairs, missing)
        return put_back(page, painted.resize(part.size, Image.LANCZOS), box)
    if not regions:
        return paint_part(engine, page, references, prompt, view, folder, PAINT_PIXELS, repairs, missing)
    result = page.copy()
    for region in regions:
        # Only the circled part is shown to the model: it is larger there, and nobody else can be changed by mistake.
        part = result.crop(region.box)
        pixels = min(PAINT_PIXELS, max(DETAIL_PIXELS, part.width * part.height))
        own = prompt_for(prompt, region.colour)
        if region.colour == 'red':
            # Picture 2, the costume and the close-ups belong to the person in the green circle.
            painted = paint_part(engine, part, [], own, None, folder, pixels, [], missing)
        else:
            painted = paint_part(engine, part, references, own, view, folder, pixels, repairs, missing)
        result.paste(same_light(painted, part, region.mask), region.box[:2], region.mask)
    return result


def inside_circles(result, page, regions):
    allowed = Image.new('L', page.size, 0)
    for region in regions:
        allowed.paste(255, region.box[:2], region.mask)
    return Image.composite(result, page, allowed)


def run(options, engine):
    started = time.time()
    source = options.base or options.draft
    say(stage='prepare')
    # The circles are on the draft, also when a finished picture is changed further.
    draft = enlarged(Image.open(options.draft).convert('RGB'))
    request = json.loads(options.request.read_text(encoding='utf-8')) if options.request else {}
    spot = None
    if request.get('spot'):
        spot = read_paint(draft)
        if not spot:
            raise Stop('noPaint', '')
    regions, lines = ([], None) if spot else read_circles(draft)
    page = Image.open(options.base).convert('RGB') if options.base else draft
    if page.size != draft.size:
        # The circles are measured on the draft.
        page = page.resize(draft.size, Image.LANCZOS)
    view = read_view(options)
    prompt, parts = read_request(options.request)
    rules = read_rules(options.rules)
    if request.get('needsCircle') and not regions:
        raise Stop('noCircle', '')
    if not request.get('objects') and any(not prompt_for(prompt, region.colour) for region in regions):
        raise Stop('circleText', '')

    say(stage='engine')
    engine.start()
    # A picture the user adds is looked at like the draft; those of a costume are known.
    to_check = [source] + ([options.reference] if options.reference else []) + [Path(part['picture']) for part in parts]
    # The names of the close-ups are words the user wrote, so they are looked at too.
    asked = prompt + ''.join(f'\nClose-up to follow: {part["name"]}' for part in parts)
    check(engine, options.private, to_check, asked, rules)

    references = []
    # One side of a costume does not show all of it: "more" gives <image3>, <image4> ...
    reference_files = [options.costume / name for name in [view['reference'], *view.get('more', [])]] if view else [options.reference]
    for reference_file in filter(None, reference_files):
        references.append(engine.add_picture(scaled(Image.open(reference_file).convert('RGB'), REFERENCE_PIXELS)))
    options.out.mkdir(parents=True, exist_ok=True)
    if regions and not options.base:
        say(stage='lines')
        page = remove_lines(engine, page, regions, lines)
    repairs = (view['repairs'] if view else []) + part_repairs(engine, parts)
    objects = read_objects(options)
    note = request.get('note', '')
    # Names of close-ups that were found in no picture are told to the user.
    lost = {part['name'] for part in parts} | {item['name'] for item in objects}
    for number in range(1, options.pictures + 1):
        say(stage='paint', current=number, total=options.pictures)
        missing = set()
        if spot:
            result = paint_spot(engine, page, objects[0], options.costume, note, spot)
        elif any(item.get('whole') for item in objects):
            result = paint_together(engine, page, objects, options.costume, note, missing)
            if regions:
                result = inside_circles(result, page, regions)
        elif objects:
            result = paint_objects(engine, page, objects, options.costume, note, missing)
            if regions:
                result = inside_circles(result, page, regions)
        else:
            result = paint_page(engine, page, regions, references, prompt, view, options.costume, repairs, missing)
        lost &= missing
        result.save(options.out / f'result-{number}.png')
        preview = result.copy()
        preview.thumbnail((1600, 1600), Image.LANCZOS)
        preview.save(options.out / f'preview-{number}.jpg', quality=90)
    say(done={'width': page.width, 'height': page.height, 'seconds': round(time.time() - started), 'pictures': options.pictures, 'circles': len(regions), 'fixes': [], 'cannotFix': sorted(lost)})


def stop_on_message(engine):
    """A line, or the web server going away, means stop: nothing may keep using the graphics card."""
    sys.stdin.readline()
    claude_look.stop()
    engine.close()
    os._exit(3)


def read_options():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--draft', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--private', required=True, type=Path)
    parser.add_argument('--base', type=Path, help='finished picture to change further')
    parser.add_argument('--request', type=Path, help='JSON file with the prompt and the note')
    parser.add_argument('--reference', type=Path, help='picture for <image2>')
    parser.add_argument('--costume', type=Path, help='folder with costume.json')
    parser.add_argument('--rules', type=Path, help='Python file with the RULES list of the user')
    parser.add_argument('--llm', choices=['local', 'claude'], default='local', help='who looks at the pictures')
    parser.add_argument('--view', help='id of the view in costume.json')
    parser.add_argument('--pictures', type=int, default=3)
    parser.add_argument('--watch-stdin', action='store_true')
    options = parser.parse_args()
    if not options.out.resolve().is_relative_to(options.private.resolve()):
        parser.error('--out must be inside --private')
    return options


def main():
    global llm
    # Windows gives a pipe the old code page, which cannot hold Chinese names.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8')
    options = read_options()
    llm = options.llm
    engine = Engine(options.private)
    if options.watch_stdin:
        threading.Thread(target=stop_on_message, args=(engine,), daemon=True).start()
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
