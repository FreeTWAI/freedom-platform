// Characterization pin for the response security headers. The policy is built per path
// (platformContentSecurityPolicy); other tests check single directives, this one pins the whole string for each
// kind of path, so a new path-specific rule cannot loosen an existing page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { platformContentSecurityPolicy, platformResponseHeaders } from '../../apps/platform-api/src/platform-app.js';

const head = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data: https:; connect-src 'self'; media-src 'self' blob:;";
const tail = " base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const partnerFrames = 'https://aisns.evitina.tw https://freetwai.github.io';
const githubSetup = ' https://github.com/organizations/FreeTWAI/settings/apps/new';
const broker = 'https://broker.example', payment = 'https://pay.example';

test('portal pages frame only the partner sites, safe tool origins and, when enabled, the video player', () => {
  assert.equal(platformContentSecurityPolicy('/'), `${head} frame-src ${partnerFrames};${tail}`);
  assert.equal(platformContentSecurityPolicy('/play', undefined, undefined, false, []), `${head} frame-src 'self' ${partnerFrames};${tail}`);
  assert.equal(
    platformContentSecurityPolicy('/', undefined, undefined, false, ['https://tool.example', 'http://insecure.example', 'https://freetwai.com']),
    `${head} frame-src 'self' ${partnerFrames} https://tool.example;${tail}`,
  );
  assert.equal(platformContentSecurityPolicy('/', undefined, undefined, true), `${head} frame-src ${partnerFrames} https://www.youtube-nocookie.com;${tail}`);
});

test('other paths frame nothing but the video player and post forms only to their own destination', () => {
  assert.equal(platformContentSecurityPolicy('/api/v1/health'), head + tail);
  assert.equal(platformContentSecurityPolicy('/api/v1/health', broker, payment, true), `${head} frame-src https://www.youtube-nocookie.com;${tail} ${broker}`);
  assert.equal(platformContentSecurityPolicy('/s/00000000-0000-4000-8000-000000000000', broker, payment), `${head}${tail} ${broker}`);
  assert.equal(platformContentSecurityPolicy('/admin', broker, payment, true), `${head}${tail}${githubSetup} ${broker}`);
  assert.equal(platformContentSecurityPolicy('/admin/github/callback'), head + tail + githubSetup);
  assert.equal(platformContentSecurityPolicy('/pay/ecpay/' + 'a'.repeat(43), broker, payment, true), `${head}${tail} ${payment}`);
  assert.equal(platformContentSecurityPolicy('/pay/ecpay/' + 'a'.repeat(43), broker), head + tail);
});

test('every response carries the fixed header set', () => {
  assert.deepEqual(platformResponseHeaders('/api/v1/health'), {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': head + tail,
  });
});
