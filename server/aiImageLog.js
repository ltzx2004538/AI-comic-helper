// Log of the image enhancement page: one JSON object per line, only the last 24 hours are kept.
const fs = require('fs');
const path = require('path');
const { developerDir, privateDir, privateProblem } = require('./aiImagePrivate.js');

const KEEP_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

// Beside the workshop folder like export/: notes and file names don't belong in this repository.
function logFile() {
  const dir = process.env.AI_IMAGE_LOG_DIR || (process.env.AI_IMAGE_DIR && path.join(process.env.AI_IMAGE_DIR, '..', 'log', 'log'));
  return dir ? path.join(dir, 'ai-image.jsonl') : null;
}

function isRecent(row, now) {
  try {
    return now - new Date(JSON.parse(row).time).getTime() < KEEP_MS;
  } catch {
    return false;
  }
}

function prune(file) {
  if (!file || !fs.existsSync(file)) return;
  try {
    const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const now = Date.now();
    const recent = rows.filter((row) => isRecent(row, now));
    if (recent.length === rows.length) return;
    fs.writeFileSync(`${file}.tmp`, recent.map((row) => `${row}\n`).join(''), 'utf8');
    fs.renameSync(`${file}.tmp`, file);
  } catch (err) {
    console.error(`Cannot clean ${file}: ${err.message}`);
  }
}

// A full disk or a locked file must never stop a repair, so problems only go to the console.
// folder: the log folder of one of the offline spaces; without it the entry goes to the common log.
function logImage(event, details = {}, folder = null) {
  const file = folder ? path.join(folder, 'ai-image.jsonl') : logFile();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), event, ...details })}\n`, 'utf8');
  } catch (err) {
    console.error(`Cannot write ${file}: ${err.message}`);
  }
}

// Also without new entries, so nothing stays longer than a day (plus an hour) while the server runs.
function pruneAll() {
  prune(logFile());
  if (process.env.AI_IMAGE_DIR) prune(path.join(developerDir(), 'log', 'ai-image.jsonl'));
  if (!privateProblem()) prune(path.join(privateDir(), 'log', 'ai-image.jsonl'));
}

function startImageLog() {
  pruneAll();
  logImage('server-start');
  setInterval(pruneAll, PRUNE_EVERY_MS).unref();
}

module.exports = { logImage, startImageLog };
