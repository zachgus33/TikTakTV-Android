import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../../dist/sports-matching.js', import.meta.url), 'utf8'), context);
const match = context.window.SportsMatch;
test('Liga MX team names match provider nicknames and accented guide descriptions', () => {
  const text = match.guideText({ name: 'Fútbol', subtitle: 'Liga MX', description: 'Chivas frente a los Rayados de Monterrey.' });
  assert.ok(match.mentioned(text, { name: 'Guadalajara' }));
  assert.ok(match.mentioned(text, { name: 'Monterrey' }));
  assert.equal(match.mentioned('Highlights from elsewhere', { name: 'Guadalajara' }), false);
});
test('network spellings match numbered and regional provider names without conflating ESPN with ESPN2', () => {
  assert.ok(match.networkMatches({ name: 'US | FOX SPORTS 1 FHD' }, 'FS1'));
  assert.ok(match.networkMatches({ name: 'CA | TSN1 HD' }, 'TSN'));
  assert.ok(match.networkMatches({ name: 'US | ESPN 2 FHD' }, 'ESPN2'));
  assert.ok(match.networkMatches({ name: 'UK | SKY SPORTS PREM HD' }, 'Sky Sports Premier League'));
  assert.equal(match.networkMatches({ name: 'US | ESPN2 HD' }, 'ESPN'), false);
});
