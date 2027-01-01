import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEpisodeShareUrl, isLoopbackHostname } from './shareEpisode.ts';

test('buildEpisodeShareUrl builds clean encoded /listen/<id> links', () => {
  assert.equal(
    buildEpisodeShareUrl('ep_123', 'http://192.168.1.10:10108/'),
    'http://192.168.1.10:10108/listen/ep_123'
  );
  assert.equal(
    buildEpisodeShareUrl('ep/with space', 'https://cast.example.com'),
    'https://cast.example.com/listen/ep%2Fwith%20space'
  );
});

test('isLoopbackHostname detects local-only hosts accurately', () => {
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('127.0.0.1'), true);
  assert.equal(isLoopbackHostname('[::1]'), true);
  assert.equal(isLoopbackHostname('sub.localhost'), true);
  assert.equal(isLoopbackHostname('192.168.1.88'), false);
  assert.equal(isLoopbackHostname('cast.example.com'), false);
});
