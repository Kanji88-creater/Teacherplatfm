/*
  Example AI proxy for the Teacher Platform (Cloudflare Worker). The developer deploys this once.
  Your Anthropic API key stays here on the server and is never put in the app.

  It reads uploaded books and past papers (PDF, images, text) that the teacher ticks in the assistant,
  and can search the web for up-to-date information when the teacher asks for it.

  Settings (Worker environment): ANTHROPIC_API_KEY (secret), ACCESS_CODE (secret, teachers type it in Settings),
  ALLOWED_ORIGIN (your site address), MODEL (optional, defaults to claude-sonnet-5-5).
  Then each teacher pastes the Worker address into Settings > AI service address in the app.
  Pupil names and marks are never sent to it; only the subject, topic, class size, learner-need categories and the
  materials the teacher ticks.
*/
export default {
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*', 'Access-Control-Allow-Headers': 'Content-Type, x-access-code', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (env.ACCESS_CODE && req.headers.get('x-access-code') !== env.ACCESS_CODE) return new Response('Access code required', { status: 401, headers: cors });
    const { system, messages, documents, search } = await req.json();
    if (!Array.isArray(messages) || !messages.length) return new Response('No message', { status: 400, headers: cors });

    const blocks = []; let extra = '';
    for (const d of (documents || []).slice(0, 3)) {
      const mime = String(d.mime || ''), data = String(d.data || '');
      if (!data || data.length > 7e6) continue;                       // about 5 MB per file
      if (mime === 'application/pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
      else if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) blocks.push({ type: 'image', source: { type: 'base64', media_type: mime, data } });
      else if (mime.startsWith('text/')) extra += '\n\n[Material: ' + String(d.name || '') + ']\n' + new TextDecoder().decode(Uint8Array.from(atob(data), c => c.charCodeAt(0))).slice(0, 20000);
    }
    const last = messages.length - 1;
    const msgs = messages.map((m, i) => i === last && m.role === 'user' ? { role: 'user', content: [...blocks, { type: 'text', text: String(m.content) + extra }] } : m);
    const body = { model: env.MODEL || 'claude-sonnet-5-5', max_tokens: 3000, system, messages: msgs };
    if (search) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }];

    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body) });
    const d = await r.json();
    return new Response(JSON.stringify({ text: (d.content || []).filter(x => x.type === 'text').map(x => x.text || '').join('') }), { status: r.ok ? 200 : 502, headers: { ...cors, 'content-type': 'application/json' } });
  }
};
