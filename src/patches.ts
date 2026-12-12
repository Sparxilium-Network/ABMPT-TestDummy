// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Optional fixes for upstream bugs, chosen with the `patches` setting in config.conf.
// Each patch replaces one mineflayer internal plugin with a fixed copy kept in patches/
// at the repository root. A patch only applies to the mineflayer version it was made
// from; with any other version it is skipped with a warning, since a newer release may
// already contain the fix and the copy would undo the release's other changes.
import { createRequire } from 'node:module';
import type { Logger } from './logger.js';

interface PatchDefinition {
  /** One line for logs and docs. */
  description: string;
  /** mineflayer internal plugin the patch replaces. */
  plugin: string;
  /** mineflayer version the replacement was made from. */
  mineflayerVersion: string;
  /** Replacement plugin, relative to this file (dist/patches.js). */
  file: string;
}

export const PATCHES = {
  'tick-end': {
    description: 'Send tick_end after every client tick (PrismarineJS/mineflayer#4137); without it 26.3+ servers kick the bot for invalid movement',
    plugin: 'physics',
    mineflayerVersion: '4.39.0',
    file: '../patches/mineflayer-tick-end/physics.cjs',
  },
} as const satisfies Record<string, PatchDefinition>;

export type PatchName = keyof typeof PATCHES;
export const PATCH_NAMES = Object.keys(PATCHES) as PatchName[];

/** `patches=` value: comma separated names, or empty / "none" for none. Unknown names are errors. */
export function parsePatches(raw: string): PatchName[] {
  const value = raw.trim();
  if (value === '' || value.toLowerCase() === 'none') return [];
  const out: PatchName[] = [];
  for (const part of value.split(',')) {
    const name = part.trim();
    if (name === '') continue;
    if (!(name in PATCHES)) {
      throw new Error(`Unknown patch "${name}" in patches (known: ${PATCH_NAMES.join(', ')})`);
    }
    if (!out.includes(name as PatchName)) out.push(name as PatchName);
  }
  return out;
}

export type MineflayerPlugin = (...args: unknown[]) => void;

/**
 * mineflayer `plugins` option for the enabled patches: replaced internal plugin name to the
 * fixed copy. Patches made for another mineflayer version are left out and logged.
 */
export function loadPatchPlugins(
  enabled: readonly PatchName[],
  logger: Logger,
  installedVersion: string = mineflayerVersion(),
): Record<string, MineflayerPlugin> {
  const plugins: Record<string, MineflayerPlugin> = {};
  for (const name of enabled) {
    const patch: PatchDefinition = PATCHES[name];
    if (installedVersion !== patch.mineflayerVersion) {
      logger.warn(
        `Patch ${name} skipped: it was made for mineflayer ${patch.mineflayerVersion}, installed is ${installedVersion}. ` +
          'Check whether this release already contains the fix, then remove the patch from config.conf.',
      );
      continue;
    }
    plugins[patch.plugin] = requireHere(patch.file) as MineflayerPlugin;
    logger.info(`Patch ${name} enabled: ${patch.description}`);
  }
  return plugins;
}

const requireHere = createRequire(import.meta.url);

function mineflayerVersion(): string {
  return (requireHere('mineflayer/package.json') as { version: string }).version;
}
