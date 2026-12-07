'use strict';
// Discord rejects a text box whose label is over 45 characters, and the whole
// form then fails to open. Nothing at runtime catches that until someone clicks
// the button, so this reads every text box in the source and checks the plain
// text labels, form titles and placeholders against Discord's limits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (f.name === 'node_modules' || f.name === 'tests' || f.name.startsWith('.')) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out); else if (f.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const files = ['src', 'commands', 'events'].flatMap(d => fs.existsSync(path.join(root, d)) ? walk(path.join(root, d)) : []);

test('text box labels, form titles and placeholders fit Discord limits', () => {
  const bad = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const where = `${path.relative(root, file)}:${i + 1}`;
      if (line.includes('TextInputBuilder')) {
        for (const m of line.matchAll(/\.setLabel\((['"])((?:(?!\1).)*)\1\)/g)) if (m[2].length > 45) bad.push(`${where} label is ${m[2].length} characters (max 45)`);
        for (const m of line.matchAll(/\.setPlaceholder\((['"])((?:(?!\1).)*)\1\)/g)) if (m[2].length > 100) bad.push(`${where} placeholder is ${m[2].length} characters (max 100)`);
      }
      if (line.includes('ModalBuilder')) {
        for (const m of line.matchAll(/\.setTitle\((['"])((?:(?!\1).)*)\1\)/g)) if (m[2].length > 45) bad.push(`${where} form title is ${m[2].length} characters (max 45)`);
      }
    });
  }
  assert.deepEqual(bad, []);
});
