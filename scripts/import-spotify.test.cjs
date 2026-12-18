const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pickTrack, analysisTrack } = require('./import-spotify.cjs');
const candidate = (id, name, artist) => ({ id, name, artists: [{ id: 'artist', name: artist }],
  album: { id: 'album', name: 'Album', images: [{ url: 'https://example.test/cover.jpg' }], release_date: '2023-01-01' }, duration_ms: 123000 });

test('matches title and artist rather than blindly accepting the first search result', () => {
  const wrong = candidate('wrong', 'Fragile', 'Someone Else');
  const correct = candidate('correct', 'Fragile - Remastered', 'Sting');
  assert.equal(pickTrack({ title: 'Fragile', artist: 'Sting' }, [wrong, correct]).id, 'correct');
  assert.equal(pickTrack({ title: 'Fragile', artist: 'Sting' }, [wrong]), null);
  assert.equal(pickTrack({ title: 'Another Song', artist: 'Sting' }, [correct]), null);
  assert.equal(pickTrack({ title: 'Fragile', artist: 'Sting' }, [{ ...correct, is_playable: false }]), null);
});
test('accents and collaborations are handled; unavailable popularity stays unknown', () => {
  const track = candidate('song', 'Sången', 'Édith Piaf');
  assert.equal(pickTrack({ title: 'Sangen', artist: 'Edith Piaf, Other Artist' }, [track]).id, 'song');
  assert.equal(analysisTrack(track).popularity, null);
  assert.equal(analysisTrack({ ...track, popularity: 0 }).popularity, 0);
  assert.deepEqual(analysisTrack(track).artists, [{ id: 'artist', name: 'Édith Piaf' }]);
});
