for (const who of ['owner', 'editor']) await fetch((process.env.BASE || 'http://localhost:3000') + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: who, email: `${who}@mirro.test`, password: 'mirro-demo-123' }) });
console.log('Seeded owner@mirro.test and editor@mirro.test');
