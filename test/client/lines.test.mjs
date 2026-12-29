// client/src/service/lines.js: composer language split and the reorder rule shared with the server.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLineOrder, insertLine, pickedForTranslation, replaceSceneLines, splitByLanguage, translationTarget } from '../../client/src/service/lines.js';

test('translationTarget: only a line with exactly one language can be translated', () => {
  assert.equal(translationTarget({ cn: '路上有点事。', en: '' }), 'en');
  assert.equal(translationTarget({ cn: '', en: 'Something came up.' }), 'cn');
  assert.equal(translationTarget({ cn: '  ', en: 'Something came up.' }), 'cn');
  assert.equal(translationTarget({ cn: '路上有点事。', en: 'Something came up.' }), null);
  assert.equal(translationTarget({ cn: '', en: '' }), null);
});

test('pickedForTranslation: script order; lines that are gone or already bilingual drop out', () => {
  const lines = [
    { id: 'L003', cn: '三', en: '' },
    { id: 'L001', cn: '', en: 'One' },
    { id: 'L002', cn: '二', en: 'Two' },
    { id: 'L004', cn: '四', en: '' },
  ];
  assert.deepEqual(pickedForTranslation(lines, ['L001', 'L002', 'L003', 'L009']).map((l) => l.id), ['L003', 'L001']);
  assert.deepEqual(pickedForTranslation(lines, []), []);
});

test('splitByLanguage: text with Chinese goes to cn, anything else to en', () => {
  assert.deepEqual(splitByLanguage('你好 Leon'), { cn: '你好 Leon', en: '' });
  assert.deepEqual(splitByLanguage('Hello there.'), { cn: '', en: 'Hello there.' });
  assert.deepEqual(splitByLanguage('123 ...'), { cn: '', en: '123 ...' });
});

test("applyLineOrder: reorders one scene's lines in their own slots; other scenes stay put", () => {
  const lines = [
    { id: 'L001', sceneId: 'S001' },
    { id: 'L002', sceneId: 'S002' },
    { id: 'L003', sceneId: 'S001' },
    { id: 'L004', sceneId: 'S001' },
  ];
  const result = applyLineOrder(lines, 'S001', ['L004', 'L001', 'L003']);
  assert.deepEqual(
    result.map((l) => l.id),
    ['L004', 'L002', 'L001', 'L003']
  );
  assert.equal(result[0], lines[3], 'keeps the same line objects');
  assert.deepEqual(
    lines.map((l) => l.id),
    ['L001', 'L002', 'L003', 'L004'],
    'does not mutate the input'
  );
});

test('replaceSceneLines puts a restored scene in place of its old lines; other scenes keep their order', () => {
  const all = [
    { id: 'L001', sceneId: 'S001' },
    { id: 'L003', sceneId: 'S002' },
    { id: 'L004', sceneId: 'S001' },
    { id: 'L005', sceneId: 'S002' },
  ];
  const restored = [{ id: 'L002', sceneId: 'S001' }, { id: 'L001', sceneId: 'S001' }, { id: 'L004', sceneId: 'S001' }];
  const next = replaceSceneLines(all, 'S001', restored);
  assert.deepEqual(next.filter((l) => l.sceneId === 'S001'), restored);
  assert.deepEqual(next.filter((l) => l.sceneId === 'S002').map((l) => l.id), ['L003', 'L005']);
  assert.deepEqual(next.map((l) => l.id), ['L002', 'L001', 'L004', 'L003', 'L005']);
  // A scene whose lines were all in the bin.
  const empty = replaceSceneLines([{ id: 'L003', sceneId: 'S002' }], 'S001', [{ id: 'L001', sceneId: 'S001' }]);
  assert.deepEqual(empty.map((l) => l.id), ['L003', 'L001']);
});

test('insertLine puts a new line after (1) or before (-1) its anchor, or at the end without one', () => {
  const all = [{ id: 'L001' }, { id: 'L002' }];
  const created = { id: 'L009' };
  assert.deepEqual(insertLine(all, created, 'L001', 1).map((l) => l.id), ['L001', 'L009', 'L002']);
  assert.deepEqual(insertLine(all, created, 'L001', -1).map((l) => l.id), ['L009', 'L001', 'L002']);
  assert.deepEqual(insertLine(all, created).map((l) => l.id), ['L001', 'L002', 'L009']);
  assert.deepEqual(insertLine(all, created, 'L404', 1).map((l) => l.id), ['L001', 'L002', 'L009']);
  assert.equal(all.length, 2);
});
