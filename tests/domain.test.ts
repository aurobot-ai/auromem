import { describe, expect, it } from 'vitest';
import { parseDistilled } from '../src/adapters/consolidator.js';
import { packToBudget } from '../src/domain/budget.js';
import { redact } from '../src/domain/redaction.js';
import { RRF_K, rrfScore } from '../src/domain/rrf.js';
import { canReinforce, decayed, reinforced } from '../src/domain/salience.js';
import { assertAccess, canAccess, ScopeError } from '../src/domain/scope.js';

const DAY = 86_400_000;

describe('salience', () => {
  it('halves after one half-life and is idempotent before the checkpoint', () => {
    expect(decayed(0.8, 0, 90 * DAY)).toBeCloseTo(0.4);
    expect(decayed(0.8, 10, 5)).toBe(0.8);
  });
  it('decays before boosting and caps at 1', () => {
    expect(reinforced(0.8, 0, 90 * DAY)).toBeCloseTo(0.45);
    expect(reinforced(1, 0, 0)).toBe(1);
  });
  it('enforces the hourly cooldown', () => {
    expect(canReinforce(0, 59 * 60_000)).toBe(false);
    expect(canReinforce(0, 60 * 60_000)).toBe(true);
  });
});

describe('rrf', () => {
  it('appearing in both lists beats being first in one', () => {
    expect(rrfScore(2, 2, 0)).toBeGreaterThan(rrfScore(null, 1, 1));
  });
  it('salience never reorders two consecutive ranks of one list', () => {
    expect(rrfScore(1, null, 0)).toBeGreaterThan(rrfScore(2, null, 1));
    expect(1 / (RRF_K + 1)).toBeGreaterThan(0);
  });
});

describe('scope', () => {
  it('grants cover descendants only', () => {
    expect(canAccess('eng/api', ['eng'])).toBe(true);
    expect(canAccess('engineering', ['eng'])).toBe(false);
    expect(canAccess('sales', ['*'])).toBe(true);
  });
  it('rejects malformed scopes and missing grants', () => {
    expect(() => assertAccess('Eng/API', ['*'])).toThrow(ScopeError);
    expect(() => assertAccess('sales', ['eng'])).toThrow(ScopeError);
  });
});

describe('redaction', () => {
  it('removes contact data, ids, cards and secrets but keeps the sentence', () => {
    const { text, redacted } = redact(
      'Write to ana.perez@example.com or +34 612 345 678, DNI 12345678Z, card 4111 1111 1111 1111, key sk-abcdefghijklmnopqrstuvwx, IBAN ES91 2100 0418 4502 0005 1332.',
    );
    expect(text).toBe('Write to [email] or [phone], DNI [id], card [card], key [secret], IBAN [iban].');
    expect(redacted).toMatchObject({ email: 1, phone: 1, id: 1, card: 1, secret: 1, iban: 1 });
  });
  it('catches common secret formats and the CIF', () => {
    // Built by concatenation so secret scanners do not flag the fixture.
    const stripe = ['sk', 'live', 'abcdefghijklmnop1234'].join('_');
    const slack = ['xoxb', '1234567890', 'abc'].join('-');
    const { text } = redact(
      `stripe ${stripe}, pat github_pat_11ABCDEFG0123456789abc, slack ${slack}, google AIzaSyA1234567890abcdefghijklmnopqrstu, Authorization: Bearer abcdefghijklmnop.qrstu, password=hunter22, db postgres://app:s3cret@db.internal/app, CIF B12345678`,
    );
    expect(text).not.toMatch(/sk_live|github_pat|xoxb|AIza|abcdefghijklmnop\.qrstu|hunter22|s3cret|B12345678/);
  });
  it('leaves ordinary numbers alone', () => {
    expect(redact('Recall@5 went from 0.01 to 0.51 in 2026 with 40 candidates').text).toBe('Recall@5 went from 0.01 to 0.51 in 2026 with 40 candidates');
  });
});

describe('budget', () => {
  it('packs until the budget is spent but always returns the best hit', () => {
    const items = ['a'.repeat(400), 'b'.repeat(400), 'c'.repeat(400)];
    expect(packToBudget(items, (x) => x, 250)).toHaveLength(2);
    expect(packToBudget(items, (x) => x, 10)).toHaveLength(1);
  });
});

describe('consolidator output', () => {
  it('drops invalid items and ids the model invented', () => {
    const out = parseDistilled(
      JSON.stringify({ memories: [{ gist: 'Deploys go through the merge queue', kind: 'weird', subjects: ['CI'], supersedes: ['known', 'invented'], notes: ['n1', 'invented'] }, { gist: 'x' }] }),
      new Set(['known']),
      new Set(['n1']),
    );
    expect(out).toEqual([{ gist: 'Deploys go through the merge queue', kind: 'fact', subjects: ['ci'], supersedes: ['known'], notes: ['n1'] }]);
  });
});
