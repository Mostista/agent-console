import { describe, expect, it } from 'vitest';
import type { PermissionMode } from '@console/shared';
import { PERMISSION_OPTIONS, allPermissionOptions, findPermission, permissionHint, permissionLabel, switchPermissionOptions } from './models';

describe('permission labels', () => {
  it('maps every server value to its own label, one-to-one', () => {
    const expected: Record<PermissionMode, string> = {
      bypassPermissions: 'Bypass',
      manual: 'Default',
      acceptEdits: 'Accept edits',
      dontAsk: "Don't ask",
      auto: 'Auto',
      plan: 'Plan',
    };
    for (const [mode, label] of Object.entries(expected)) expect(permissionLabel(mode)).toBe(label);
    expect(PERMISSION_OPTIONS.map((o) => o.mode).sort()).toEqual(Object.keys(expected).sort());
    expect(new Set(PERMISSION_OPTIONS.map((o) => o.label)).size).toBe(PERMISSION_OPTIONS.length);
  });

  it('has a one-line hint per mode, and plan says workers run in Default', () => {
    for (const o of PERMISSION_OPTIONS) {
      expect(o.hint.length).toBeGreaterThan(10);
      expect(o.hint).not.toContain('\n');
    }
    expect(findPermission('plan')?.hint).toBe('Agents only plan until you approve; spawned workers run in Default.');
  });

  it('shows an unknown value by its raw name, never another mode label', () => {
    expect(permissionLabel('somethingNew')).toBe('somethingNew');
    expect(permissionLabel('somethingNew')).not.toBe('Default');
    expect(findPermission('somethingNew')).toBeNull();
    expect(permissionHint('somethingNew')).toMatch(/unrecognised/i);
  });
});

describe('permission switch options', () => {
  it('offers the four mockup modes for a mockup mode', () => {
    for (const mode of ['bypassPermissions', 'manual', 'acceptEdits', 'plan']) {
      expect(switchPermissionOptions(mode).map((o) => o.label)).toEqual(['Bypass', 'Default', 'Accept edits', 'Plan']);
    }
    expect(switchPermissionOptions(undefined)).toHaveLength(4);
  });

  it('adds the current mode when the switch does not normally offer it', () => {
    expect(switchPermissionOptions('dontAsk').map((o) => o.label)).toEqual(['Bypass', 'Default', 'Accept edits', 'Plan', "Don't ask"]);
    const unknown = switchPermissionOptions('somethingNew');
    expect(unknown[unknown.length - 1]).toMatchObject({ mode: 'somethingNew', label: 'somethingNew' });
  });

  it('lists every known mode in Settings, plus an unknown current one by its raw name', () => {
    expect(allPermissionOptions('plan')).toHaveLength(6);
    const unknown = allPermissionOptions('somethingNew');
    expect(unknown).toHaveLength(7);
    expect(unknown[6]?.label).toBe('somethingNew');
  });
});
