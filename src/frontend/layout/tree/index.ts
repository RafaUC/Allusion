/**
 * Pure tree operations for the dock layout model.
 *
 * No React, no MobX, no DOM. All functions return new objects; inputs are not
 * mutated. The implementation lives in focused sibling modules; this barrel
 * keeps the historical `layout/tree` import path stable.
 */
export * from './panelState';
export * from './normalize';
export * from './collapse';
export * from './presence';
export * from './operations';
export * from './format';
export * from './nodes';
export * from './nodeNormalize';
export * from './traversal';
export * from './nodeMutations';
export type { LayoutIssue, OperationResult } from '../types';
