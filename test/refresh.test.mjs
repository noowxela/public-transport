import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkLine, fingerprint } from '../scripts/refresh-gtfs.mjs';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8'));

describe('timetable refresh', () => {
  it('ignores source metadata but notices a timetable change', () => {
    const next = structuredClone(line);
    next.sources.gtfs.sha256 = 'x';
    expect(fingerprint(next)).toBe(fingerprint(line));
    next.service.frequencies[0].headway += 60;
    expect(fingerprint(next)).not.toBe(fingerprint(line));
  });
  it('rejects feeds that would break the site', () => {
    expect(checkLine(line, line)).toEqual([]);
    const bad = structuredClone(line);
    bad.stations.pop();
    bad.service.frequencies = bad.service.frequencies.filter((f) => f.directionId !== '1');
    bad.service.feedEnd = '2020-01-01';
    expect(checkLine(bad, line)).toHaveLength(3);
  });
});
