import assert from 'node:assert/strict';
import test from 'node:test';

import {
  mediaMetadataFromTweet,
  selectMediaDownload,
  validateMediaUrl
} from '../src/services/media.js';

const tweet = {
  id: '123',
  media: [
    {
      type: 'photo',
      url: 'https://pbs.twimg.com/media/example.jpg',
      width: 1200,
      height: 800
    },
    {
      type: 'video',
      video_duration_ms: 42000,
      video_variants: [
        { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/example.m3u8' },
        { content_type: 'video/mp4', bitrate: 256000, url: 'https://video.twimg.com/ext_tw_video/low.mp4' },
        { content_type: 'video/mp4', bitrate: 2176000, url: 'https://video.twimg.com/ext_tw_video/high.mp4' }
      ]
    }
  ]
};

test('media metadata includes duration, variants, and redirect links', () => {
  const result = mediaMetadataFromTweet(tweet, '123');
  assert.equal(result.media.length, 2);
  assert.equal(result.media[1].video_duration_ms, 42000);
  assert.match(result.media[1].download_url, /media_index=1/);
});

test('media download chooses the requested safe CDN variant', () => {
  assert.match(selectMediaDownload(tweet, { media_index: 1, quality: 'highest' }).url, /high\.mp4$/);
  assert.match(selectMediaDownload(tweet, { media_index: 1, quality: 'lowest' }).url, /low\.mp4$/);
  assert.match(selectMediaDownload(tweet, { media_index: 0 }).url, /pbs\.twimg\.com/);
});

test('media redirects reject arbitrary hosts and invalid indexes', () => {
  assert.throws(() => validateMediaUrl('https://example.com/file.mp4'), (error) => error.code === 'unapproved_media_host');
  assert.throws(() => selectMediaDownload(tweet, { media_index: -1 }), (error) => error.statusCode === 400);
});
