// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import { once } from 'node:events';
import type { Bot } from 'mineflayer';

/**
 * Click types of click-window, named after what the player does. Each maps to the
 * container_click mode and button the vanilla client sends; the comment is the
 * Bukkit ClickType a plugin sees.
 */
export const CLICK_ACTIONS = [
  'left', // LEFT
  'right', // RIGHT
  'shift-left', // SHIFT_LEFT
  'shift-right', // SHIFT_RIGHT
  'middle', // MIDDLE (the vanilla client sends it only in creative)
  'number', // NUMBER_KEY (keys 1-9 swap with a hotbar slot)
  'offhand', // SWAP_OFFHAND (F)
  'drop', // DROP (Q)
  'drop-stack', // CONTROL_DROP (Ctrl+Q)
  'double', // DOUBLE_CLICK
] as const;
export type ClickAction = (typeof CLICK_ACTIONS)[number];

export const DRAG_BUTTONS = ['left', 'right', 'middle'] as const;
export type DragButton = (typeof DRAG_BUTTONS)[number];

/** Slot number meaning "outside the window" (drops the cursor item). */
export const OUTSIDE = -999;

export type RawClick = { slot: number; mouseButton: number; mode: number };

/** The container_click packet for one click action (double clicks send more; see the tool). */
export function clickPacket(action: ClickAction, slot: number, hotbar = 0): RawClick {
  switch (action) {
    case 'left': return { slot, mouseButton: 0, mode: 0 };
    case 'right': return { slot, mouseButton: 1, mode: 0 };
    case 'shift-left': return { slot, mouseButton: 0, mode: 1 };
    case 'shift-right': return { slot, mouseButton: 1, mode: 1 };
    case 'number': return { slot, mouseButton: hotbar, mode: 2 };
    case 'offhand': return { slot, mouseButton: 40, mode: 2 };
    case 'middle': return { slot, mouseButton: 2, mode: 3 };
    case 'drop': return { slot, mouseButton: 0, mode: 4 };
    case 'drop-stack': return { slot, mouseButton: 1, mode: 4 };
    case 'double': return { slot, mouseButton: 0, mode: 6 };
  }
}

/** The packets of a drag (quick craft): start, one per slot, end outside the window. */
export function dragPackets(button: DragButton, slots: number[]): RawClick[] {
  const base = button === 'left' ? 0 : button === 'right' ? 4 : 8;
  return [
    { slot: OUTSIDE, mouseButton: base, mode: 5 },
    ...slots.map((slot) => ({ slot, mouseButton: base + 1, mode: 5 })),
    { slot: OUTSIDE, mouseButton: base + 2, mode: 5 },
  ];
}

/** True for clicks a vanilla client only sends in creative mode. */
export function needsCreative(action: ClickAction | 'drag', dragButton?: DragButton): boolean {
  return action === 'middle' || (action === 'drag' && dragButton === 'middle');
}

type ItemLike = Bot['inventory']['slots'][number];
const itemLoader = createRequire(import.meta.url)('prismarine-item') as (registry: unknown) => {
  toNotch(item: ItemLike): unknown;
};

/**
 * Sends container_click directly, for click modes mineflayer does not implement
 * (swap with off hand, double click, drag). The packet claims no changed slots and
 * an impossible stateId, so the server applies the click and then sends the full
 * window state back, which keeps the bot's copy of the window correct.
 */
export async function sendRawClicks(bot: Bot, clicks: RawClick[], timeoutMs = 2000): Promise<void> {
  const window = bot.currentWindow;
  if (!window) throw new Error('No window is open.');
  const Item = itemLoader(bot.registry);
  const client = bot._client as unknown as { write(name: string, data: unknown): void };
  const synced = once(bot as unknown as NodeJS.EventEmitter, `setWindowItems:${window.id}`, {
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined);
  for (const c of clicks) {
    const selected = (window as unknown as { selectedItem: ItemLike }).selectedItem;
    if (bot.supportFeature('stateIdUsed')) {
      client.write('window_click', {
        windowId: window.id, stateId: -1, slot: c.slot, mouseButton: c.mouseButton, mode: c.mode,
        changedSlots: [], cursorItem: Item.toNotch(selected),
      });
    } else {
      throw new Error('This click type needs a 1.17.1 or newer server protocol.');
    }
  }
  await synced;
}
