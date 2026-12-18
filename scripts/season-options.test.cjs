const { test } = require('node:test');
const assert = require('node:assert/strict');
const { seasonOptions } = require('./season-options.cjs');
test('future seasons can be planned now and run when their calendar year arrives', () => {
  assert.deepEqual(seasonOptions(['2027', '--plan'], 2026).years, [2027]);
  assert.throws(() => seasonOptions(['2027'], 2026), /future years/);
  assert.deepEqual(seasonOptions(['2027'], 2027).years, [2027]);
  assert.deepEqual(seasonOptions(['2029', '2028', '2028'], 2029).years, [2028, 2029]);
});
test('publishing is opt-in and invalid options cannot silently select another year', () => {
  assert.equal(seasonOptions(['2027'], 2027).publish, false);
  assert.equal(seasonOptions(['2027', '--publish'], 2027).publish, true);
  assert.throws(() => seasonOptions([], 2027), /Provide a year/);
  assert.throws(() => seasonOptions(['2027', '--typo'], 2027), /Unknown argument/);
  assert.throws(() => seasonOptions(['2027', '--ui'], 2027), /requires/);
  assert.equal(seasonOptions(['2027', '--ui', '/tmp/example-ui'], 2027).ui, '/tmp/example-ui');
});

test('episode-page images are opt-in and combine with plan and publish', () => {
  assert.equal(seasonOptions(['2027'], 2027).episodeImages, false);
  const options = seasonOptions(['2027', '--episode-images', '--plan', '--publish'], 2026);
  assert.equal(options.episodeImages, true);
  assert.equal(options.plan, true);
  assert.equal(options.publish, true);
});
