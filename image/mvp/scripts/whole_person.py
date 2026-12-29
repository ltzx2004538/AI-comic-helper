"""Puts a repainted person back on the draft: lines it up, keeps the face, the background and plain skin of the draft."""
import cv2
import numpy as np
from PIL import Image


def brush(size):
    size = max(1, int(size)) | 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def grow(mask, size):
    return cv2.dilate(mask.astype(np.uint8), brush(size)) > 0


def shrink(mask, size):
    return cv2.erode(mask.astype(np.uint8), brush(size)) > 0


def soft(mask, sigma):
    return cv2.GaussianBlur(mask.astype(np.float32), (0, 0), max(0.5, sigma))[..., None]


def large(mask, smallest):
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    return np.isin(labels, [n for n in range(1, count) if stats[n, cv2.CC_STAT_AREA] >= smallest])


def similar(old_picture, new_picture, old_area=None, new_area=None):
    """The shift, size and turn that lead from the old picture to the new one, and how many points agree."""
    unit = min(old_picture.shape[:2]) / 1000

    def grey(picture):
        return cv2.createCLAHE(3, (8, 8)).apply(cv2.cvtColor(picture, cv2.COLOR_RGB2GRAY))

    finder = cv2.SIFT_create(8000, contrastThreshold=0.02)
    points_a, marks_a = finder.detectAndCompute(grey(old_picture), old_area)
    points_b, marks_b = finder.detectAndCompute(grey(new_picture), new_area)
    if marks_a is None or marks_b is None or len(points_b) < 2:
        return None, 0
    pairs = [p for p in cv2.BFMatcher().knnMatch(marks_a, marks_b, k=2) if len(p) == 2]
    good = [a for a, b in pairs if a.distance < 0.8 * b.distance]
    if len(good) < 8:
        return None, 0
    old = np.float32([points_a[m.queryIdx].pt for m in good])
    new = np.float32([points_b[m.trainIdx].pt for m in good])
    move, inside = cv2.estimateAffinePartial2D(old, new, ransacReprojThreshold=5 * unit, maxIters=5000)
    if move is None or not 0.85 < np.hypot(move[0, 0], move[1, 0]) < 1.18:
        return None, 0
    return move, int(inside.sum())


def line_up(draft, painted, face=None):
    """The painted picture laid on the draft as a whole: shifted, resized and turned, never bent. Bending it to fit the draft
    everywhere made belts, seams and stars crooked. The face decides, because the draft's own face goes back in there."""
    height, width = draft.shape[:2]
    unit = min(height, width) / 1000
    move, found = similar(draft, painted)
    # Many points: a sharp background, which must fit; the face then fits too. A blurred one says little.
    if found < 150 and face is not None and face.any():
        rough = move if move is not None and found >= 10 else np.float64([[1, 0, 0], [0, 1, 0]])
        near = grow(face, 25 * unit).astype(np.uint8)
        # The same place in the painted picture, with room for the error of the first guess.
        there = cv2.warpAffine(grow(face, 90 * unit).astype(np.uint8), rough, (width, height), flags=cv2.INTER_NEAREST)
        head, agree = similar(draft, painted, near, there)
        if head is not None and agree >= 8:
            move, found = head, max(found, agree)
    if move is None or found < 8:
        move = np.float64([[1, 0, 0], [0, 1, 0]])
    if found < 150 and face is not None and face.any():
        # She may not end above the lower edge of the picture: made a little larger around the face until she reaches it.
        rows, columns = np.nonzero(face)
        middle = np.float64([columns.mean(), rows.mean()])
        for size in np.arange(1, 1.06, 0.004):
            larger = np.column_stack([move[:, :2] / size, move[:, 2] + move[:, :2] @ (middle - middle / size)])
            if max((larger @ [x, height - 1, 1])[1] for x in (0, width - 1)) <= height - 1:
                break
        move = larger
    result = cv2.warpAffine(painted, move, (width, height), flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    covered = cv2.warpAffine(np.full((height, width), 255, np.uint8), move, (width, height), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP) > 0
    return result, covered, found


def face_area(draft, oval, skin, gold):
    """The face without hair and tiara. "oval" comes from the face finder; without one (a profile) all skin of the head counts."""
    area = draft.shape[0] * draft.shape[1]
    most, least = draft.max(2).astype(int), draft.min(2).astype(int)
    hair = large(cv2.morphologyEx(((most < 150) & (most - least < 32)).astype(np.uint8), cv2.MORPH_OPEN, brush(7)), area // 250)
    rows = np.where(oval.any(1))[0]
    if not len(rows):
        return oval, np.zeros_like(oval)
    height = rows[-1] - rows[0]
    upper = np.zeros_like(oval)
    upper[:int(rows[0] + height * 0.36)] = True
    tiara = cv2.morphologyEx((gold & upper & grow(oval, height * 0.24)).astype(np.uint8), cv2.MORPH_CLOSE, brush(height * 0.06))
    tiara = large(tiara, height * height // 50)
    face = oval & ~grow(tiara, 5) & ~grow(hair, 3)
    face = large(cv2.morphologyEx(face.astype(np.uint8), cv2.MORPH_OPEN, brush(9)), height * height // 14)
    # Eyes, brows and lips are holes in it.
    face |= ~large(~face, height * height // 24) & oval & ~tiara
    return face, tiara


def face_from(face, hair, tiara):
    """The face as SAM 3 outlines it, without hair and tiara; eyes, brows and lips belong to it."""
    area = face & ~grow(hair, 3) & ~grow(tiara, 5)
    area = large(cv2.morphologyEx(area.astype(np.uint8), cv2.MORPH_OPEN, brush(5)), max(1, area.sum() // 20))
    return area | (~large(~area, max(1, area.sum() // 10)) & ~tiara & ~hair)


def follow_light(draft, painted, same, where, sigma):
    """Gives the painted picture the smooth light of the draft, measured where both show the same thing."""
    weight = cv2.GaussianBlur(same.astype(np.float32), (0, 0), sigma)[..., None]
    difference = cv2.GaussianBlur((draft.astype(np.float32) - painted) * same[..., None], (0, 0), sigma) / np.maximum(weight, 1e-3)
    return painted + difference * soft(where, 4) * np.clip(weight * 5, 0, 1)


def combine(draft, painted, covered, person_old, person_new, skin_old, skin_new, face, tiara, hair=None):
    unit = min(draft.shape[:2]) / 1000
    if hair is None:
        person, rim_size, rim_soft = grow(person_old | person_new, 15 * unit), 9 * unit, 4 * unit
    else:
        # Exact outlines: the background stays the draft's right up to her; loose strands need a little more.
        person, rim_size, rim_soft = grow(person_old, 34 * unit) | grow(person_new, 19 * unit) | grow(hair, 17 * unit), 1, 4 * unit
    # Only a wide, slow change of light: a close one copies old shadows as dark patches.
    result = follow_light(draft, painted.astype(np.float32), shrink(skin_old & skin_new, 5), skin_new & ~tiara, 90 * unit)
    result = follow_light(draft, result, ~person, ~person_new, 30 * unit)
    result = np.clip(result, 0, 255)
    take = soft(shrink(person & covered, 3) if not covered.all() else person, (5 if hair is None else 2) * unit)
    result = result * take + draft * (1 - take)
    # The edge blends over a few pixels, so that no step shows at the jaw; the face inside it is untouched.
    rim = np.maximum(soft(grow(face, rim_size), rim_soft) * ~tiara[..., None], shrink(face, 12 * unit)[..., None])
    result = draft * rim + result * (1 - rim)
    return result.round().clip(0, 255).astype(np.uint8)
