let context;

function measureText(text, fontSize) {
  if (!context) {
    context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('Canvas text measurement is unavailable');
  }
  context.font = `${fontSize}px Arial`;
  return context.measureText(text).width;
}

export function layoutShapeText({ type, w, h, text }, measure = measureText) {
  const factor = type === 'ellipse' ? Math.SQRT1_2 : 1;
  const width = Math.max(0, w * factor), height = Math.max(0, h * factor);
  const x = (w - width) / 2, y = (h - height) / 2;
  const padding = Math.min(10, width / 10, height / 10);
  const availableWidth = width - padding * 2, availableHeight = height - padding * 2;
  let fontSize = Math.min(20, availableHeight / 1.2);
  if (!fontSize || !availableWidth) return { x, y, width, height, padding, fontSize, lines: [] };
  const dotsWidth = measure('...', fontSize);
  if (dotsWidth > availableWidth) fontSize *= availableWidth / dotsWidth;
  const maxLines = Math.floor((availableHeight + 1e-7) / (fontSize * 1.2));
  const paragraphs = (text || '').split('\n'), lines = [];
  let truncated = false;
  const fits = chars => measure(chars.join(''), fontSize) <= availableWidth;
  const prefixLength = chars => {
    let low = 0, high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (fits(chars.slice(0, mid))) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  for (let i = 0; i < paragraphs.length; i++) {
    let remaining = Array.from(paragraphs[i]);
    if (!remaining.length) {
      if (lines.length === maxLines) { truncated = true; break; }
      lines.push('');
    }
    while (remaining.length) {
      if (lines.length === maxLines) { truncated = true; break; }
      let end = prefixLength(remaining);
      if (!end) { truncated = true; break; }
      if (end < remaining.length && !/\s/u.test(remaining[end])) {
        const space = remaining.slice(0, end).findLastIndex(c => /\s/u.test(c));
        if (space > 0) end = space + 1;
      }
      lines.push(remaining.slice(0, end).join('').trimEnd());
      remaining = Array.from(remaining.slice(end).join('').trimStart());
    }
    if (truncated) break;
    if (lines.length === maxLines && i < paragraphs.length - 1) { truncated = true; break; }
  }
  if (truncated) {
    const last = Array.from(lines.pop() || '');
    while (last.length && !fits([...last, '.', '.', '.'])) last.pop();
    lines.push(last.join('').trimEnd() + '...');
  }
  return { x, y, width, height, padding, fontSize, lines };
}
