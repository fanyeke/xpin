import rawGuide from '../assets/oem-guides.json';

export type GuideIntent = {
  action?: string;
  component?: string;
  data?: string;
  extras?: Record<string, string>;
};

export type GuideStep = {
  id: string;
  title: string;
  path: string;
  intent: GuideIntent | null;
  confidence: string;
  notes: string;
};

export type BrandGuide = {
  id: string;
  displayNames: string[];
  manufacturerAliases: string[];
  brandAliases?: string[];
  osNames: string[];
  fallback?: boolean;
  notes?: string;
  steps: GuideStep[];
};

/** The step that can fall back to the system battery optimisation screen. */
export const BATTERY_STEP = 'battery';

const SCHEMA_VERSION = 1;

function parseCatalog(raw: unknown): BrandGuide[] {
  const catalog = raw as {schemaVersion?: number; brands?: unknown};
  if (!catalog || catalog.schemaVersion !== SCHEMA_VERSION || !Array.isArray(catalog.brands)) {
    return [];
  }
  return catalog.brands.filter((brand): brand is BrandGuide => {
    const candidate = brand as BrandGuide;
    return (
      typeof candidate?.id === 'string' &&
      Array.isArray(candidate.steps) &&
      candidate.steps.length > 0 &&
      candidate.steps.every(step => typeof step?.id === 'string')
    );
  });
}

const BRANDS = parseCatalog(rawGuide);

export function brands(): BrandGuide[] {
  return BRANDS;
}

export function brandById(id: string): BrandGuide | null {
  return BRANDS.find(brand => brand.id === id) ?? null;
}

/** The entry with `"fallback": true`: Pixel / stock Android, used when the phone is unknown. */
export function fallbackBrand(): BrandGuide | null {
  return BRANDS.find(brand => brand.fallback === true) ?? BRANDS[0] ?? null;
}

/**
 * The guide to render for [brandId]. Brand detection happens in Kotlin (`BrandResolver`); an
 * unknown or empty id falls back to the Pixel entry, and unreadable guide data returns null so the
 * screen can say so instead of inventing steps.
 */
export function guideFor(brandId: string): BrandGuide | null {
  return brandById(brandId) ?? fallbackBrand();
}

/** Button copy: steps with an intent jump straight to the settings page, the others degrade. */
export function stepActionLabel(step: GuideStep): string {
  if (step.intent) {
    return '去设置';
  }
  return step.id === BATTERY_STEP ? '去电池优化设置' : '去应用详情';
}

/** Extra line shown when the step has no direct intent, so the user knows where they land. */
export function stepDegradedNote(step: GuideStep): string | null {
  if (step.intent) {
    return null;
  }
  return step.id === BATTERY_STEP
    ? '这个开关没有直达页面，打开电池优化设置后自己找 xpin'
    : '这个开关没有公开入口，打开应用详情后按上面的路径找';
}
