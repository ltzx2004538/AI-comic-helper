// client/src/service/mannequin.js: what counts as the white mannequin of a design sheet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeMannequin } from '../../client/src/service/mannequin.js';

function sheet() {
  const width = 200;
  const image = { width, height: 200, data: new Uint8ClampedArray(width * 200 * 4).fill(255) };
  const paint = (x0, y0, x1, y1, ...rgb) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) image.data.set(rgb, (y * width + x) * 4);
  };
  const at = (x, y) => [...image.data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
  return { image, paint, at };
}

test('the mannequin goes, with the dark specks in its face', () => {
  const { image, paint, at } = sheet();
  paint(50, 20, 120, 100, 190, 190, 195);
  paint(80, 60, 83, 63, 40, 40, 40);
  removeMannequin(image);
  assert.deepEqual([at(60, 30), at(81, 61)], [[255, 255, 255], [255, 255, 255]]);
});

test('clothes, silver inside a dark edge and small white stars stay', () => {
  const { image, paint, at } = sheet();
  paint(20, 100, 180, 190, 20, 40, 120);
  paint(40, 120, 46, 126, 250, 250, 250);
  paint(100, 130, 108, 138, 170, 172, 175);
  removeMannequin(image);
  assert.deepEqual([at(30, 110), at(42, 122), at(104, 134)], [[20, 40, 120], [250, 250, 250], [170, 172, 175]]);
});
