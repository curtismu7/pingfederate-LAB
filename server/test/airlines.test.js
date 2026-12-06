import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { tempSettingsFile } from './helpers.js';
import { renderStory, loadStories, tokensIn, verticalList } from '../src/stories.js';
import { DEFAULTS, VERTICALS, CAST_KEYS, validateConfig, loadCustomerConfig } from '../src/customer.js';
import { AIRLINE, findRetiredNames } from '../src/brand/airlineBrand.js';
import { OVERRIDE_BRAND } from './brandFixtures.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Brands of the other packs and of the airline names the shared brand replaced: none may show in the airline run.
const OTHER_BRANDS = ['Fabrikam', 'Northwind', 'Contoso', 'Harbor', 'Vellum', 'Ridgeview', 'Copperline', 'Ledger', 'Ridge Utilities', 'Triage', 'Scout', 'Dana', 'Sam', 'Alex'];
const RETIRED_AIRLINES = ['Meridian Air', 'Meridian Journeys', 'Skyline Air', 'Northwind Air', 'Contoso Air', 'Tessera Travel'];
const hits = (text, words) => words.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));

// A lab on its own temp ports with an optional customer.config.json, built the way the other tests do.
async function labWith(customer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pflab-air-'));
  const customerFile = path.join(dir, 'customer.json');
  if (customer !== undefined) fs.writeFileSync(customerFile, typeof customer === 'string' ? customer : JSON.stringify(customer));
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const app = createApp({ port, settingsFile: tempSettingsFile(), webDist: path.join(dir, 'no-dist'), customerFile });
  server.on('request', app);
  const get = async (route) => { const res = await fetch(`http://127.0.0.1:${port}${route}`); const text = await res.text(); return { status: res.status, text, data: JSON.parse(text) }; };
  return { get, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

test(`the default vertical is airlines and a fresh run with no config tells the ${AIRLINE.name} story`, async () => {
  assert.equal(DEFAULTS.vertical, 'airlines');
  assert.equal(validateConfig({}).config.vertical, 'airlines');
  assert.equal(loadCustomerConfig({ file: path.join(os.tmpdir(), 'pflab-no-such-config.json'), env: {} }).config.vertical, 'airlines');
  const lab = await labWith();
  try {
    assert.equal((await lab.get('/api/stories')).data.default, 'airlines');
    const run = await lab.get('/api/stories/airlines');
    assert.equal(run.data.cast.company, AIRLINE.name);
    assert.match(run.data.intro[0], new RegExp(`^${AIRLINE.name} lets Skye`));
    assert.deepEqual(verticalList().map((v) => v.id), ['airlines', 'banking', 'healthcare', 'retail']);
  } finally { await lab.close(); }
});

test('the airline run names no other brand and no retired airline name', async () => {
  const lab = await labWith();
  try {
    const run = await lab.get('/api/stories/airlines');
    const config = await lab.get('/api/config');
    const everything = [run.text, config.text, JSON.stringify(renderStory('airlines')), read('stories/airlines.json'), read('stories/common.json')].join('\n');
    assert.deepEqual(hits(everything, OTHER_BRANDS), []);
    assert.deepEqual(hits(everything, RETIRED_AIRLINES), []);
    assert.deepEqual(findRetiredNames(everything), []);
  } finally { await lab.close(); }
  // The shipped example config and the docs name the airline default, and never a retired airline name.
  const example = JSON.parse(read('customer.config.example.json'));
  assert.equal(example.vertical, 'airlines');
  assert.deepEqual(validateConfig(example).warnings, []);
  assert.equal(example.cast.company, undefined);
  assert.equal(example.name, `${AIRLINE.name} Agent Lab`);
  for (const file of ['customer.config.example.json', 'README.md', 'CLAUDE.md', 'docs/talk-track.md', 'content-pack.json', 'docs/shelf-entry.json', 'stories/airlines.json']) {
    assert.deepEqual(hits(read(file), RETIRED_AIRLINES), [], file);
  }
  for (const file of ['customer.config.example.json', 'stories/airlines.json']) assert.deepEqual(hits(read(file), OTHER_BRANDS), [], file);
  for (const file of ['customer.config.example.json', 'README.md', 'CLAUDE.md']) {
    assert.deepEqual(findRetiredNames(read(file)), [], file);
    assert.ok(read(file).includes(AIRLINE.name), file);
  }
});

test('the airlines pack tells every card with only defined tokens, and is not the banking pack under a new label', () => {
  const stories = loadStories();
  const pack = stories.packs.airlines;
  assert.equal(pack.label, 'Airlines');
  assert.deepEqual(Object.keys(pack.cards).sort(), [...stories.common.cards].sort());
  for (const text of Object.values(pack.cards)) for (const k of tokensIn(text)) assert.ok(CAST_KEYS.includes(k) || ['agentWord', 'userWord', 'serviceWord'].includes(k), k);
  for (const k of CAST_KEYS) assert.ok(pack.cast[k], `airlines cast.${k}`);
  assert.notEqual(pack.cast.company, stories.packs.banking.cast.company);
});

test('a colleague cast.company override still replaces the shared airline brand', async () => {
  const lab = await labWith({ cast: { company: OVERRIDE_BRAND } });
  try {
    const run = await lab.get('/api/stories/airlines');
    assert.equal(run.data.cast.company, OVERRIDE_BRAND);
    assert.ok(run.data.intro[0].startsWith(`${OVERRIDE_BRAND} lets Skye`));
    assert.equal(run.data.cast.agent, 'Skye');
  } finally { await lab.close(); }
});

test('the three older packs still work, each in its own brand, when selected by config', async () => {
  const brands = { banking: 'Harbor Mutual', healthcare: 'Ridgeview Clinic', retail: 'Copperline Outfitters' };
  for (const [vertical, brand] of Object.entries(brands)) {
    const lab = await labWith({ vertical });
    try {
      assert.equal((await lab.get('/api/stories')).data.default, vertical);
      const run = await lab.get(`/api/stories/${vertical}`);
      assert.equal(run.data.cast.company, brand);
      assert.deepEqual(findRetiredNames(run.text), [], vertical);
    } finally { await lab.close(); }
  }
});

test('an unknown vertical in the config falls back to airlines with a warning, and does not crash', async () => {
  for (const vertical of ['finance', '__proto__', 'airline', 42, null]) {
    const { config, warnings } = validateConfig({ vertical });
    assert.equal(config.vertical, 'airlines', String(vertical));
    assert.ok(warnings.some((w) => w.startsWith('vertical')), String(vertical));
  }
  const lab = await labWith({ vertical: 'finance' });
  try {
    assert.equal((await lab.get('/api/stories')).data.default, 'airlines');
    assert.equal((await lab.get('/api/stories/finance')).status, 404);
    assert.equal((await lab.get('/api/stories/airlines')).data.cast.company, AIRLINE.name);
  } finally { await lab.close(); }
  // A config file that cannot be parsed keeps the airline default too.
  const broken = await labWith('{ not json');
  try { assert.equal((await broken.get('/api/stories')).data.default, 'airlines'); } finally { await broken.close(); }
});

test('a story that names a cast token the airline cast does not define fails loudly', () => {
  const stories = loadStories();
  const broken = structuredClone(stories);
  broken.packs.airlines.cards.dcr = '{{cast.nobody}} registers.';
  assert.throws(() => renderStory('airlines', undefined, broken), /undefined cast token: nobody/);
  assert.ok(VERTICALS.includes('airlines'));
});
