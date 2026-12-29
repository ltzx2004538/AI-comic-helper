// Stands in for the image workshop's python + repair_job.py: no Claude, no GPU. It records its arguments and answers
// from "plan" files the test puts in the workshop folder.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? null : args[i + 1];
};
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const root = process.cwd();

fs.appendFileSync(path.join(root, 'calls.jsonl'), `${JSON.stringify(args)}\n`);
const planFile = path.join(root, 'plan.json');
const plan = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : {};

// Like the real program: a line on stdin means stop.
if (args.includes('--watch-stdin')) process.stdin.once('data', () => process.exit(3));

say({ stage: 'repair', current: 1, total: 2 });
setTimeout(() => {
  if (plan.error) {
    say(plan.error);
    process.exit(2);
  }
  if (plan.crash) {
    process.stderr.write('Traceback: boom');
    process.exit(1);
  }
  const out = option('--out');
  fs.mkdirSync(out, { recursive: true });
  const done = { width: 10, height: 10, seconds: 1, fixes: [], cannotFix: [] };
  // The offline program paints several pictures.
  if (args.includes('--private')) done.pictures = 2;
  const suffixes = done.pictures ? ['-1', '-2'] : [''];
  for (const suffix of suffixes) {
    fs.writeFileSync(path.join(out, `result${suffix}.png`), `result${suffix} of ${path.basename(out)}`);
    fs.writeFileSync(path.join(out, `preview${suffix}.jpg`), 'preview');
  }
  say({ done });
  // The open stdin would keep this process alive.
  process.stdin.destroy();
}, plan.delay || 0);
