// Vercel Function：抓白名單頻道的最新影片。金鑰放在環境變數 YT_API_KEY。
const CHANNELS = [
  { id: 'UCa90xqK2odw1KV5wHU9WRhg', theme: '美劇' }, // The Office
  { id: 'UCijVIIfFzspulKc7yWA2Qhg', theme: '美劇' }, // Friends
  { id: 'UC084FSD0cO4ZOS5SonULRCQ', theme: '美劇' }, // Parks and Recreation
  { id: 'UCAuUUnT6oDeKwE6v1NGQxug', theme: 'TED' },
  { id: 'UC-EnprmCZ3OXyAoG7vjVNCA', theme: '演說', match: /commencement|speech|address/i }
];

const seconds = iso => {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
};

async function yt(path, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  url.search = new URLSearchParams(params);
  const r = await fetch(url, { headers: { 'x-goog-api-key': process.env.YT_API_KEY } });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}

async function fromChannel(c) {
  // 頻道 ID 開頭 UC 換成 UU 就是它的「上傳影片」清單
  const list = await yt('playlistItems', { part: 'snippet', playlistId: 'UU' + c.id.slice(2), maxResults: 50 });
  const ids = list.items.map(i => i.snippet.resourceId.videoId);
  if (!ids.length) return [];
  const videos = await yt('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') });
  return videos.items.filter(v => {
    const len = seconds(v.contentDetails.duration);
    const region = v.contentDetails.regionRestriction || {};
    const blocked = region.blocked?.includes('TW') || (region.allowed && !region.allowed.includes('TW'));
    return v.status.embeddable && !blocked && len >= 90 && len <= 1800 && (!c.match || c.match.test(v.snippet.title));
  }).slice(0, 10).map(v => ({ id: v.id, title: v.snippet.title, theme: c.theme, start: 15, end: 30 }));
}

export default async function handler(req, res) {
  if (!process.env.YT_API_KEY) return res.status(503).json({ error: 'missing YT_API_KEY' });
  const results = await Promise.allSettled(CHANNELS.map(fromChannel));
  const clips = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  if (!clips.length) return res.status(502).json({ error: 'fetch failed' });
  res.setHeader('Cache-Control', 's-maxage=43200, stale-while-revalidate=86400');
  res.status(200).json({ clips });
}
