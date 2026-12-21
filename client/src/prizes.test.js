import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePrize, evaluateTicket } from './prizes.js';

test('uses actual payout when the draw has one', () => {
  assert.deepEqual(
    computePrize('superLotto', 5, false, null, null, { '5_false': 8153 }),
    { amount: 8153 }
  );
});

test('falls back to estimate when prizes missing', () => {
  assert.deepEqual(computePrize('superLotto', 5, false, null, null, null), {
    amount: 28_000,
    estimated: true,
  });
  assert.deepEqual(
    computePrize('superLotto', 4, true, null, null, { '5_false': 8153 }),
    { amount: 2_000, estimated: true }
  );
});

test('jackpot unchanged even if prizes present', () => {
  assert.deepEqual(
    computePrize('superLotto', 5, true, null, null, { '5_true': 1 }),
    { amount: 0, isJackpot: true }
  );
});

test('no-prize combos still zero', () => {
  assert.deepEqual(
    computePrize('superLotto', 2, false, null, null, { '2_false': 5 }),
    { amount: 0 }
  );
});

test('MM and PB unaffected by drawPrizes', () => {
  const fake = { '4_true': 1, '3_false': 1, '5_false': 1 };
  for (const [game, w, s, tm, dm] of [
    ['megaMillions', 4, true, 3, null],
    ['megaMillions', 3, false, 2, null],
    ['powerball', 4, true, 2, 2],
    ['powerball', 5, false, 2, 5],
  ]) {
    assert.deepEqual(
      computePrize(game, w, s, tm, dm, fake),
      computePrize(game, w, s, tm, dm)
    );
    assert.equal('estimated' in computePrize(game, w, s, tm, dm, fake), false);
  }
});

test('evaluateTicket passes result.prizes through', () => {
  const t = { game: 'superLotto', numbers: [12, 14, 26, 38, 1], specialNumber: 4, multiplier: null };
  const r = {
    drawDate: '2026-12-19',
    whiteNumbers: [12, 14, 26, 38, 44],
    megaNumber: 4,
    prizes: { '4_true': 1358 },
  };
  const { prize } = evaluateTicket(t, r);
  assert.equal(prize.amount, 1358);
  assert.equal('estimated' in prize, false);
});
