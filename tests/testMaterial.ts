import type { MaterialPreset } from '../src/core/types';
import json from './fixtures/default-foam.json';

/** Fixed material for tests, so their numbers don't move when the team presets change. */
export const testMaterial = json as MaterialPreset;
