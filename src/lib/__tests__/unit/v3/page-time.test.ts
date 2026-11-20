import { describe, expect, it } from 'vitest';
import { listDepthRange, pageTimeRange } from '@/lib/v3/umami';

describe('pageTimeRange (settings_page_time, feed_page_time)', () => {
  it('range chaque durée dans sa tranche, bornes comprises au début', () => {
    expect(pageTimeRange(1)).toBe('1_0-10s');
    expect(pageTimeRange(9)).toBe('1_0-10s');
    expect(pageTimeRange(10)).toBe('2_10-30s');
    expect(pageTimeRange(30)).toBe('3_30s-1min');
    expect(pageTimeRange(60)).toBe('4_1-3min');
    expect(pageTimeRange(180)).toBe('5_3-10min');
    expect(pageTimeRange(600)).toBe('6_10min+');
    expect(pageTimeRange(7200)).toBe('6_10min+');
  });

  it('les tranches se trient dans l’ordre du temps', () => {
    const ranges = [5, 20, 45, 120, 300, 900].map(pageTimeRange);
    expect([...ranges].sort()).toEqual(ranges);
  });
});

describe('listDepthRange (*_depth)', () => {
  it('range le rang du post le plus bas vu, bornes comprises à la fin', () => {
    expect(listDepthRange(1)).toBe('1_1-3');
    expect(listDepthRange(3)).toBe('1_1-3');
    expect(listDepthRange(4)).toBe('2_4-10');
    expect(listDepthRange(25)).toBe('3_11-25');
    expect(listDepthRange(26)).toBe('4_26-50');
    expect(listDepthRange(100)).toBe('5_51-100');
    expect(listDepthRange(200)).toBe('6_101+');
  });

  it('les tranches se trient comme le rang', () => {
    const ranges = [2, 8, 20, 40, 80, 150].map(listDepthRange);
    expect([...ranges].sort()).toEqual(ranges);
  });
});
