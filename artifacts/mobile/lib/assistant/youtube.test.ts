import assert from 'node:assert';
import test from 'node:test';
import {
  buildYouTubeEmbedUrl,
  cleanSongQuery,
  extractFirstYouTubeVideoId,
  extractYouTubeIntent,
  fetchFirstYouTubeVideoId,
  getYouTubeUrls,
  isGeneralMusicRequest,
  isValidYouTubeVideoId,
} from './youtube.ts';

test('isGeneralMusicRequest - identifies general music requests in Bangla and Banglish', () => {
  assert.strictEqual(isGeneralMusicRequest('গান শোনাও'), true);
  assert.strictEqual(isGeneralMusicRequest('গান_বাজাও'), true);
  assert.strictEqual(isGeneralMusicRequest('gan shunao'), true);
  assert.strictEqual(isGeneralMusicRequest('play a song'), true);
  assert.strictEqual(isGeneralMusicRequest('gan play koro'), true);
  assert.strictEqual(isGeneralMusicRequest('আজকের আবহাওয়া কেমন'), false);
  assert.strictEqual(isGeneralMusicRequest(''), false);
  assert.strictEqual(isGeneralMusicRequest('   '), false);
});

test('cleanSongQuery - strips Banglish filler phrases and isolates song name', () => {
  assert.strictEqual(cleanSongQuery('boro boro remix'), 'boro boro remix');
  assert.strictEqual(
    cleanSongQuery('boro boro remix, surch er 1st gan ta play koro'),
    'boro boro remix',
  );
  assert.strictEqual(cleanSongQuery('Rabindra Sangeet play koro'), 'Rabindra Sangeet');
  assert.strictEqual(cleanSongQuery(' , . Rabindra Sangeet , . '), 'Rabindra Sangeet');
});

test('getYouTubeUrls - formats web and Android app URLs', () => {
  const { url, appUrl } = getYouTubeUrls('Boro Boro Remix');
  assert.strictEqual(
    url,
    'https://www.youtube.com/results?search_query=Boro%20Boro%20Remix',
  );
  assert.strictEqual(
    appUrl,
    'vnd.youtube://results?search_query=Boro%20Boro%20Remix',
  );
});

test('extractYouTubeIntent - detects English and Banglish song requests', () => {
  const intent = extractYouTubeIntent('play Rabindra Sangeet on youtube');
  assert.ok(intent);
  if (!intent) throw new Error('Intent expected');
  assert.strictEqual(intent.query, 'Rabindra Sangeet');
  assert.ok(intent.url.includes('search_query=Rabindra%20Sangeet'));
  assert.ok(intent.appUrl.includes('vnd.youtube://'));
});

test('extractYouTubeIntent - handles YouTube-prefixed Bangla song requests', () => {
  const intent = extractYouTubeIntent('youtube a Imagine Dragons গান');
  assert.ok(intent);
  if (!intent) throw new Error('Intent expected');
  assert.strictEqual(intent.query, 'Imagine Dragons');
});

test('extractYouTubeIntent - returns null for non-YouTube queries', () => {
  const intent = extractYouTubeIntent('আজকের আবহাওয়া কেমন?');
  assert.strictEqual(intent, null);
});

test('extractFirstYouTubeVideoId - returns the first videoId from search HTML', () => {
  const html = '[{"videoId":"dQw4w9WgXcQ"},{"videoId":"abcdefghijk"}]';
  assert.strictEqual(extractFirstYouTubeVideoId(html), 'dQw4w9WgXcQ');
  assert.strictEqual(extractFirstYouTubeVideoId('no results here'), null);
  assert.strictEqual(extractFirstYouTubeVideoId(''), null);
  assert.strictEqual(extractFirstYouTubeVideoId('"videoId":"short"'), null);
});

test('buildYouTubeEmbedUrl - builds nocookie autoplay embed URL', () => {
  assert.strictEqual(
    buildYouTubeEmbedUrl('dQw4w9WgXcQ'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1',
  );
  assert.strictEqual(isValidYouTubeVideoId('dQw4w9WgXcQ'), true);
  assert.strictEqual(isValidYouTubeVideoId('not a valid id!'), false);
});

test('fetchFirstYouTubeVideoId - resolves top result and fails closed', async () => {
  const okFetch = (async () => ({
    ok: true,
    text: async () => '[{"videoId":"dQw4w9WgXcQ"}]',
  })) as unknown as typeof fetch;
  assert.strictEqual(await fetchFirstYouTubeVideoId('never gonna give you up', okFetch), 'dQw4w9WgXcQ');

  const failingFetch = (async () => {
    throw new Error('network down');
  }) as unknown as typeof fetch;
  assert.strictEqual(await fetchFirstYouTubeVideoId('anything', failingFetch), null);

  const httpErrorFetch = (async () => ({ ok: false, text: async () => '' })) as unknown as typeof fetch;
  assert.strictEqual(await fetchFirstYouTubeVideoId('anything', httpErrorFetch), null);
});
