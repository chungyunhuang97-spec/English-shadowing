// Vercel Function：請 Gemini 從影片挑一段適合跟讀的內容並附逐句台詞。金鑰放在環境變數 GEMINI_API_KEY。
export const config = { maxDuration: 300 };

const toSec = t => {
  const p = String(t).trim().split(':').map(Number);
  return p.length && p.every(Number.isFinite) ? p.reduce((a, n) => a * 60 + n, 0) : NaN;
};

export default async function handler(req, res) {
  const fail = (code, error) => { res.setHeader('Cache-Control', 'no-store'); return res.status(code).json({ error }); };
  const id = String(req.query.id || '');
  const len = req.query.len === '180' ? 180 : 60;
  if (!/^[\w-]{11}$/.test(id)) return fail(400, 'bad id');
  if (!process.env.GEMINI_API_KEY) return fail(503, 'missing GEMINI_API_KEY');

  const prompt = `This video is used for English speaking shadowing practice.
Pick ONE continuous passage of about ${len} seconds with clear, continuous American English speech. Skip intros, theme songs, ads and long silences. It must start at the beginning of a sentence and end at the end of a sentence.
Return every spoken sentence in that passage in order, with its real start time and the exact words said. Also return the end time of the passage. Times are MM:SS from the start of the video.`;

  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent', {
      method: 'POST',
      signal: AbortSignal.timeout(280000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [
          // 只看前面一段影片，省用量
          { fileData: { fileUri: `https://www.youtube.com/watch?v=${id}` }, videoMetadata: { endOffset: `${len + 240}s` } },
          { text: prompt }
        ] }],
        generationConfig: {
          mediaResolution: 'MEDIA_RESOLUTION_LOW',
          thinkingConfig: { thinkingLevel: 'low' },
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT', required: ['end', 'lines'],
            properties: {
              end: { type: 'STRING' },
              lines: { type: 'ARRAY', items: { type: 'OBJECT', required: ['time', 'text'], properties: { time: { type: 'STRING' }, text: { type: 'STRING' } } } }
            }
          }
        }
      })
    });
    if (!r.ok) {
      console.error('gemini', r.status, (await r.text()).slice(0, 500));
      return fail(r.status === 429 ? 429 : 502, `gemini ${r.status}`);
    }
    const data = await r.json();
    const out = JSON.parse(data.candidates[0].content.parts.filter(p => !p.thought).map(p => p.text || '').join(''));
    const lines = out.lines.map(l => ({ t: toSec(l.time), text: String(l.text) }));
    const start = lines[0]?.t, end = toSec(out.end);
    const ordered = lines.every((l, i) => Number.isFinite(l.t) && (!i || l.t >= lines[i - 1].t));
    if (!ordered || !(end > lines.at(-1).t) || end - start < len * 0.5 || end - start > len * 1.6) return fail(502, 'bad segment');
    res.setHeader('Cache-Control', 's-maxage=2592000, stale-while-revalidate=86400');
    res.status(200).json({ start, end, lines });
  } catch (e) {
    console.error('segment', e.message);
    if (e.name === 'TimeoutError') return fail(504, 'gemini timeout');
    fail(502, 'segment failed');
  }
}
