// Fake Gemini for testing without a key
import http from 'http';
http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    const p = JSON.parse(b).contents[0].parts[0].text;
    const out = p.startsWith('Group') ? { themes: [{ label: 'T', ids: ['0-0', '0-1'] }] } : p.startsWith('Draw') ? { nodes: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], edges: [{ from: 'a', to: 'b' }] }
      : p.startsWith('Summarise') ? { summary: 'S', actions: ['A'] } : { comments: [{ id: '0-0', text: 'c' }] };
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }));
  });
}).listen(4010);
