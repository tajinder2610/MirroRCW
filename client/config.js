const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const apiUrl = path => `${apiBase}${path}`;

const wsUrl = new URL(apiBase || location.origin);
wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
wsUrl.pathname = '/ws';
wsUrl.search = '';
wsUrl.hash = '';

export const WS_URL = import.meta.env.VITE_WS_URL || wsUrl.href;
