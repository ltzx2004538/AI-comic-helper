// Takes the white mannequin out of a design sheet. The paint model copies its white skin onto the person otherwise.

// Nearly grey and not dark. Silver and white stars look the same, but are cut off from the body by their dark edges.
const GREY = 26;
const BRIGHT = 105;
// Shares of the picture: what is smaller stays (stars, silver), and specks left inside the body (nostrils) go too.
const PART_MIN = 0.002;
const SPECK_MAX = 0.0005;

// Calls onPart(pixels) for every connected group of pixels whose mask value is wanted.
function eachPart(mask, width, wanted, onPart) {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  for (let start = 0; start < mask.length; start += 1) {
    if (seen[start] || mask[start] !== wanted) continue;
    let end = 1;
    queue[0] = start;
    seen[start] = 1;
    for (let i = 0; i < end; i += 1) {
      const at = queue[i];
      const x = at % width;
      const visit = (next) => {
        if (seen[next] || mask[next] !== wanted) return;
        seen[next] = 1;
        queue[end] = next;
        end += 1;
      };
      if (x > 0) visit(at - 1);
      if (x < width - 1) visit(at + 1);
      if (at >= width) visit(at - width);
      if (at + width < mask.length) visit(at + width);
    }
    onPart(queue.subarray(0, end));
  }
}

// image: { data (RGBA), width, height }, changed in place: the mannequin and the light background become plain white.
export function removeMannequin({ data, width, height }) {
  const size = width * height;
  const light = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    const most = Math.max(r, g, b);
    if (most > BRIGHT && most - Math.min(r, g, b) < GREY) light[i] = 1;
  }
  const gone = new Uint8Array(size);
  eachPart(light, width, 1, (pixels) => {
    if (pixels.length >= size * PART_MIN) pixels.forEach((i) => (gone[i] = 1));
  });
  // Collected first: filling while searching would change what is being searched.
  const specks = [];
  eachPart(gone, width, 0, (pixels) => {
    if (pixels.length <= size * SPECK_MAX) specks.push(pixels.slice());
  });
  specks.forEach((pixels) => pixels.forEach((i) => (gone[i] = 1)));
  gone.forEach((value, i) => {
    if (value) data.fill(255, i * 4, i * 4 + 4);
  });
}

// Resolves to a new picture file; the given one stays as it is.
export async function withoutMannequin(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  // A sheet without background is see-through there, which would count as black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  removeMannequin(image);
  context.putImageData(image, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('the browser could not save the picture');
  return new File([blob], file.name.replace(/\.\w+$/, '.png'), { type: 'image/png' });
}
