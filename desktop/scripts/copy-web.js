// Copies the web app (docs/core + docs/<app>) into desktop/web so Electron can bundle it.
const fs = require('fs');
const path = require('path');
const app = process.env.EASYDESK_APP || 'hotel';
const root = path.resolve(__dirname, '..', '..', 'docs');
const out = path.resolve(__dirname, '..', 'web');
fs.rmSync(out, { recursive: true, force: true });
for (const dir of ['core', app]) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
fs.writeFileSync(path.join(out, 'app.json'), JSON.stringify({ app }));
console.log('Copied web files for "' + app + '" into', out);
