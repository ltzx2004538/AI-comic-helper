// Prepared costumes, one folder each: costumes/<id>/costume.json next to AI_IMAGE_DIR.
// { name, objects: [{ id, name, views: [{ id, name, reference: [file] }] }] }; an object is a part that can be ticked (tiara, boots …).
// spotOnly: too close to the face to be repaired with the whole costume, only where it is painted green.
// Everything else in the file is only read by local_job.py.
const fs = require('fs');
const path = require('path');
const { httpError } = require('./llm.js');

const ID = /^[a-z0-9_-]{1,40}$/i;

const costumesDir = () => path.join(process.env.AI_IMAGE_DIR, '..', 'costumes');
const costumeDir = (id) => path.join(costumesDir(), id);

function readView(id, { id: viewId, name, reference = [] }) {
  return { id: viewId, name, reference: reference.length ? path.join(costumeDir(id), reference[0]) : null };
}

function readCostume(id) {
  const { name, objects } = JSON.parse(fs.readFileSync(path.join(costumeDir(id), 'costume.json'), 'utf8'));
  return { id, name, objects: objects.map((object) => ({ id: object.id, name: object.name, spotOnly: object.spotOnly, views: object.views.map((view) => readView(id, view)) })) };
}

// A folder with a mistake in it is left out, so the other costumes keep working. log gets the reason.
function readCostumes(log) {
  let ids = [];
  try {
    ids = fs.readdirSync(costumesDir()).filter((name) => ID.test(name)).sort();
  } catch {
    // No costume yet.
  }
  return ids.flatMap((id) => {
    try {
      return [readCostume(id)];
    } catch (err) {
      log('costume-unreadable', { costume: id, error: err.message });
      return [];
    }
  });
}

// For the browser: without the paths on this computer.
const publicView = ({ id, name, reference }) => ({ id, name, picture: Boolean(reference) });
const listCostumes = (log) =>
  readCostumes(log).map(({ id, name, objects }) => ({ id, name, objects: objects.map((object) => ({ ...object, views: object.views.map(publicView) })) }));

function findCostume(log, id) {
  const costume = readCostumes(log).find((item) => item.id === id);
  if (!costume) throw httpError(400, 'choose a costume from the list');
  return costume;
}

function findView(log, id, objectId, viewId) {
  const view = findCostume(log, id).objects.find((item) => item.id === objectId)?.views.find((item) => item.id === viewId);
  if (!view) throw httpError(400, 'choose objects and views from the list');
  return view;
}

// chosen: { <object id>: <view id> }, at least one.
function cleanObjects(log, id, chosen) {
  const entries = chosen && typeof chosen === 'object' && !Array.isArray(chosen) ? Object.entries(chosen) : [];
  findCostume(log, id);
  if (entries.length === 0) throw httpError(400, 'tick at least one object');
  for (const [objectId, viewId] of entries) findView(log, id, objectId, viewId);
  return Object.fromEntries(entries);
}

module.exports = { cleanObjects, costumeDir, findView, listCostumes };
