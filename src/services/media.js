const APPROVED_MEDIA_HOSTS = new Set([
  'pbs.twimg.com',
  'video.twimg.com'
]);

export function mediaMetadataFromTweet(tweet, tweetId) {
  const media = Array.isArray(tweet?.media) ? tweet.media : [];
  return {
    tweet_id: String(tweet?.id || tweetId || ''),
    media: media.map((item, index) => ({
      ...item,
      index,
      downloadable: downloadableVariants(item).length > 0,
      download_url: downloadableVariants(item).length > 0
        ? `/media/download?tweet_id=${encodeURIComponent(tweet?.id || tweetId)}&media_index=${index}&quality=highest`
        : undefined
    }))
  };
}

export function selectMediaDownload(tweet, options = {}) {
  const media = Array.isArray(tweet?.media) ? tweet.media : [];
  const index = nonNegativeInteger(options.media_index ?? options.mediaIndex ?? 0, 'media_index');
  const item = media[index];

  if (!item) {
    throw httpError(404, 'media_not_found', `No media exists at index ${index}.`);
  }

  const variants = downloadableVariants(item);
  if (variants.length === 0) {
    throw httpError(422, 'media_not_downloadable', 'The selected media has no downloadable X CDN URL.');
  }

  const quality = String(options.quality || 'highest').toLowerCase();
  const selected = selectVariant(variants, quality);
  const url = validateMediaUrl(selected.url);

  return {
    url,
    media_index: index,
    type: item.type || selected.type,
    content_type: selected.content_type,
    bitrate: selected.bitrate
  };
}

export function validateMediaUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw httpError(422, 'invalid_media_url', 'The selected media URL is invalid.');
  }

  if (url.protocol !== 'https:' || !APPROVED_MEDIA_HOSTS.has(url.hostname.toLowerCase())) {
    throw httpError(422, 'unapproved_media_host', 'The selected URL is not hosted by an approved X media CDN.');
  }

  url.username = '';
  url.password = '';
  return url.toString();
}

function downloadableVariants(item) {
  if (['video', 'animated_gif'].includes(item?.type)) {
    const mp4 = (item.video_variants || [])
      .filter((variant) => variant?.url && String(variant.content_type || '').toLowerCase() === 'video/mp4')
      .map((variant) => ({
        ...variant,
        bitrate: Number(variant.bitrate) || 0,
        type: item.type
      }));
    if (mp4.length > 0) return mp4;
  }

  const url = item?.url || item?.preview_url;
  return url ? [{ url, content_type: imageContentType(url), bitrate: 0, type: item?.type || 'photo' }] : [];
}

function selectVariant(variants, quality) {
  const sorted = [...variants].sort((left, right) => left.bitrate - right.bitrate);
  if (quality === 'lowest') return sorted[0];
  if (quality === 'highest' || quality === 'original') return sorted.at(-1);

  const requestedBitrate = Number(quality);
  if (Number.isFinite(requestedBitrate) && requestedBitrate >= 0) {
    return sorted.reduce((best, candidate) => (
      Math.abs(candidate.bitrate - requestedBitrate) < Math.abs(best.bitrate - requestedBitrate)
        ? candidate
        : best
    ));
  }

  throw httpError(400, 'invalid_quality', 'quality must be highest, lowest, original, or a numeric bitrate.');
}

function imageContentType(value) {
  const pathname = new URL(value).pathname.toLowerCase();
  if (pathname.endsWith('.png')) return 'image/png';
  if (pathname.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function nonNegativeInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw httpError(400, 'bad_request', `${name} must be a non-negative integer.`);
  }
  return parsed;
}

function httpError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}
