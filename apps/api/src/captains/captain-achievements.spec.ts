import { netEarnings, periodStarts, tierProgress } from './captain-achievements';

describe('captain achievements helpers', () => {
  it('maps lifetime trips to tiers at exact boundaries', () => {
    expect(tierProgress(0).tier.key).toBe('BASIC');
    expect(tierProgress(49).tier.key).toBe('BASIC');
    expect(tierProgress(50).tier.key).toBe('SILVER');
    expect(tierProgress(149).tier.key).toBe('SILVER');
    expect(tierProgress(150).tier.key).toBe('GOLD');
    expect(tierProgress(299).tier.key).toBe('GOLD');
    expect(tierProgress(300).tier.key).toBe('PLATINUM');
  });

  it('returns no next tier at platinum', () => {
    expect(tierProgress(300)).toMatchObject({
      nextTier: null,
      tripsToNextTier: null,
      progressPercent: 100,
    });
    expect(tierProgress(350)).toMatchObject({ nextTier: null, progressPercent: 100 });
  });

  it('calculates progress to the next tier', () => {
    expect(tierProgress(0)).toMatchObject({ tripsToNextTier: 50, progressPercent: 0 });
    expect(tierProgress(25)).toMatchObject({ tripsToNextTier: 25, progressPercent: 50 });
    expect(tierProgress(60)).toMatchObject({ tripsToNextTier: 90, progressPercent: 10 });
    expect(tierProgress(150)).toMatchObject({ tripsToNextTier: 150, progressPercent: 0 });
  });

  it('uses local calendar starts for day, week and month', () => {
    const now = new Date(2026, 11, 1, 15, 30); // Tuesday, 1 December 2026
    const starts = periodStarts(now);

    expect(starts.day).toEqual(new Date(2026, 11, 1));
    expect(starts.week).toEqual(new Date(2026, 10, 30)); // Monday
    expect(starts.month).toEqual(new Date(2026, 11, 1));
  });

  it('computes net earnings from price minus commission', () => {
    expect(netEarnings(200, 20)).toBe(180);
    expect(netEarnings('100.50', '10.25')).toBe(90.25);
    expect(netEarnings(null, null)).toBe(0);
    expect(netEarnings(undefined, 10)).toBe(-10);
  });
});
