// The two folders of the offline mode. Everything it writes stays inside the one the user chose with the developer switch.
const path = require('path');

const privateDir = () => path.resolve(process.env.AI_IMAGE_PRIVATE_DIR);

// Developer switch on: at the top of the workshop, easy to find, where Claude works, so prompts and results can be looked at together.
const developerDir = () => path.join(process.env.AI_IMAGE_DIR, '..', 'developer');

function isInside(folder, parent) {
  const relative = path.relative(parent, folder);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// '' when the folder can be used, otherwise the reason. The workshop is where Claude works and this repository is
// public, so a private folder inside either would not be separate.
function privateProblem() {
  if (!process.env.AI_IMAGE_PRIVATE_DIR) return 'AI_IMAGE_PRIVATE_DIR is not set in .env';
  if (!path.isAbsolute(process.env.AI_IMAGE_PRIVATE_DIR)) return 'AI_IMAGE_PRIVATE_DIR must be a full path';
  const shared = [path.join(__dirname, '..')];
  if (process.env.AI_IMAGE_DIR) shared.push(path.resolve(process.env.AI_IMAGE_DIR, '..'));
  if (shared.some((parent) => isInside(privateDir(), parent))) return 'AI_IMAGE_PRIVATE_DIR must be outside the workshop and this project';
  return '';
}

module.exports = { developerDir, privateDir, privateProblem };
