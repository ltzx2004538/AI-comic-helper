// Deletes image jobs (uploads and all versions) 24 hours after their last activity. Exported pictures are never touched.
// Runs inside the server; "npm run clean-images" does the same by hand, "-- --dry-run" only lists.
const fs = require('fs');
const path = require('path');
const { logImage } = require('./aiImageLog.js');
const { developerDir, privateDir, privateProblem } = require('./aiImagePrivate.js');

const KEEP_MS = 24 * 60 * 60 * 1000;
const CLEAN_EVERY_MS = 60 * 60 * 1000;
// Only names this app creates, so anything else put into the folder stays.
const JOB_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const UPLOAD_ID = /^[0-9a-f]{24}\.(png|jpg|webp)$/;

function names(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

// A waiting or running version has a recent time of its own, so active jobs are never old enough.
function lastActivity(folder) {
  try {
    const job = JSON.parse(fs.readFileSync(path.join(folder, 'job.json'), 'utf8'));
    const times = [job.createdAt, ...job.versions.flatMap((v) => [v.createdAt, v.startedAt, v.finishedAt])];
    const last = Math.max(...times.filter(Boolean).map((time) => new Date(time).getTime()));
    if (Number.isFinite(last)) return last;
  } catch {
    // Unreadable job: the folder's own time decides.
  }
  return fs.statSync(folder).mtimeMs;
}

// Returns the names of what was (or with dryRun would be) deleted, from every space.
function cleanImages(options = {}) {
  if (!process.env.AI_IMAGE_DIR) return [];
  const deleted = cleanFolder(path.join(process.env.AI_IMAGE_DIR, 'output', 'web_jobs'), options);
  const roots = [developerDir()];
  if (!privateProblem()) roots.push(privateDir());
  for (const root of roots) deleted.push(...cleanFolder(path.join(root, 'jobs'), { ...options, logFolder: path.join(root, 'log') }));
  return deleted;
}

function cleanFolder(jobs, { dryRun = false, now = Date.now(), logFolder = null }) {
  const uploads = path.join(jobs, 'uploads');
  const found = [
    ...names(jobs).filter((name) => JOB_ID.test(name)).map((name) => ({ name, file: path.join(jobs, name), time: lastActivity })),
    // Uploaded but never submitted.
    ...names(uploads).filter((name) => UPLOAD_ID.test(name)).map((name) => ({ name, file: path.join(uploads, name), time: (file) => fs.statSync(file).mtimeMs })),
  ];
  const deleted = [];
  for (const { name, file, time } of found) {
    try {
      if (now - time(file) < KEEP_MS) continue;
      if (!dryRun) {
        fs.rmSync(file, { recursive: true, maxRetries: 3, retryDelay: 100 });
        logImage('expired', { name }, logFolder);
      }
      deleted.push(name);
    } catch (err) {
      // For example open in another program: the next round tries again.
      console.error(`Cannot delete ${file}: ${err.message}`);
    }
  }
  return deleted;
}

function startImageCleaning() {
  cleanImages();
  setInterval(() => cleanImages(), CLEAN_EVERY_MS).unref();
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  const deleted = cleanImages({ dryRun });
  console.log(`${dryRun ? 'Would delete' : 'Deleted'} ${deleted.length}`);
  for (const name of deleted) console.log(`  ${name}`);
}

module.exports = { cleanImages, startImageCleaning };
