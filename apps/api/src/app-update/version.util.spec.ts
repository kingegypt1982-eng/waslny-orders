import { compareVersions, isValidVersion } from './version.util';

describe('version utilities', () => {
  it('compares numeric segments instead of strings', () => {
    expect(compareVersions('1.0.2', '1.0.10')).toBeLessThan(0);
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.2', '1.0.2')).toBe(0);
  });

  it('ignores build metadata and a leading v', () => {
    expect(compareVersions('v1.0.2+4', '1.0.2')).toBe(0);
    expect(compareVersions('1.0.2+5', '1.0.3')).toBeLessThan(0);
  });

  it('validates the accepted version shape', () => {
    expect(isValidVersion('1.0.2')).toBe(true);
    expect(isValidVersion('1.2')).toBe(true);
    expect(isValidVersion('1.0.2+4')).toBe(true);
    expect(isValidVersion('1.0.2-beta.1')).toBe(true);
    expect(isValidVersion('latest')).toBe(false);
    expect(isValidVersion('')).toBe(false);
  });
});
