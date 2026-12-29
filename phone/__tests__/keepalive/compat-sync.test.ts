import {readFileSync} from 'fs';
import {join} from 'path';

describe('OEM 引导数据同步', () => {
  test('RN 资源与安卓 assets 是同一份 oem-guides.json', () => {
    const rn = readFileSync(join(__dirname, '../../src/assets/oem-guides.json'), 'utf8');
    const android = readFileSync(
      join(__dirname, '../../android/app/src/main/assets/oem-guides.json'),
      'utf8',
    );

    expect(android).toBe(rn);
  });

  test('数据是 schemaVersion 1 且覆盖 11 个品牌和一个 fallback', () => {
    const parsed = JSON.parse(
      readFileSync(join(__dirname, '../../src/assets/oem-guides.json'), 'utf8'),
    );

    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.brands).toHaveLength(11);
    expect(parsed.brands.filter((brand: {fallback?: boolean}) => brand.fallback)).toHaveLength(1);
    for (const brand of parsed.brands) {
      expect(brand.steps.length).toBeGreaterThanOrEqual(4);
    }
  });
});
