const test = require('node:test');
const assert = require('node:assert/strict');
const { app } = require('../server');

test('unmatched API routes return a useful JSON 404', async (t) => {
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/not-a-real-endpoint`);
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.match(body.message, /endpoint not found/i);
});
