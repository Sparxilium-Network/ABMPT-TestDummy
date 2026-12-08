// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Finds the clickable parts ("buttons") of a chat component: text with a click
 * event, a hover event or an insertion, inherited from parent components the way
 * the client applies them.
 */
import { PAYLOAD_NBT } from './payload.js';
import { collectRuns, toPlainComponentText, toTaggedText, type Interact, type Language, type OutputFormat } from './format.js';

export interface Button {
  /** 1-based position in the message. */
  index: number;
  /** Plain text of the button. */
  text: string;
  /** Click action (run_command, suggest_command, custom, copy_to_clipboard, open_url, ...). */
  action?: string;
  /** Command, URL, text to copy, or custom id. */
  value?: string;
  /** Payload of a custom click action, as JSON (for display). */
  payload?: unknown;
  /** The payload's original NBT tag, when the message arrived as NBT; sent back as is. */
  payloadNbt?: unknown;
  /** Text inserted into the chat box on shift-click. */
  insertion?: string;
  /** Raw hover event. */
  hover?: Record<string, unknown>;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
}

function parseClick(click: Record<string, unknown>): Pick<Button, 'action' | 'value' | 'payload' | 'payloadNbt'> {
  const action = str(click.action) ?? 'unknown';
  if (action === 'custom') {
    const raw = (click as Record<string, unknown>)[PAYLOAD_NBT];
    return { action, value: str(click.id) ?? str(click.value), payload: click.payload, ...(raw ? { payloadNbt: raw } : {}) };
  }
  // 1.21.5+: command / url / value / page; older: value.
  return { action, value: str(click.command) ?? str(click.url) ?? str(click.value) ?? str(click.page) };
}

export function findButtons(component: unknown, lang: Language = {}): Button[] {
  const buttons: Button[] = [];
  let current: Interact | undefined;
  for (const run of collectRuns(component, lang)) {
    if (!run.interact) {
      current = undefined;
      continue;
    }
    if (run.interact === current) {
      buttons[buttons.length - 1].text += run.text;
      continue;
    }
    current = run.interact;
    const { click, hover, insertion } = run.interact;
    buttons.push({
      index: buttons.length + 1,
      text: run.text,
      ...(click ? parseClick(click) : {}),
      ...(insertion !== undefined ? { insertion } : {}),
      ...(hover ? { hover } : {}),
    });
  }
  return buttons;
}

/** Short description of a hover event: its text, or the item / entity it shows. */
export function describeHover(hover: Record<string, unknown>, lang: Language = {}, format: OutputFormat = 'plain'): string {
  const render = (v: unknown) => (format === 'tagged' ? toTaggedText(v, lang) : toPlainComponentText(v, lang));
  const action = str(hover.action);
  // 1.21.5+ puts the fields on the event itself; older versions under contents (or value).
  const contents = (hover.contents ?? hover.value) as unknown;
  if (action === 'show_text') return render(hover.value ?? hover.contents ?? hover.text);
  const data = (typeof contents === 'object' && contents !== null && !Array.isArray(contents)
    ? contents : hover) as Record<string, unknown>;
  if (action === 'show_item') {
    const id = str(data.id) ?? str(contents) ?? '?';
    const count = typeof data.count === 'number' && data.count !== 1 ? ` x${data.count}` : '';
    const components = data.components as Record<string, unknown> | undefined;
    const name = components?.['minecraft:custom_name'] ?? components?.custom_name;
    return `item ${id}${count}${name !== undefined ? ` "${render(name)}"` : ''}`;
  }
  if (action === 'show_entity') {
    const type = str(data.type) ?? str(data.id) ?? '?';
    const name = data.name !== undefined ? ` "${render(data.name)}"` : '';
    return `entity ${type}${name}`;
  }
  return `${action ?? 'hover'}`;
}

/** One line per button, e.g. `[1] "Accept" run_command /trade accept (hover: Click to accept)`. */
export function describeButton(b: Button, lang: Language = {}, format: OutputFormat = 'plain'): string {
  const parts = [`[${b.index}] "${b.text.trim()}"`];
  if (b.action) parts.push(b.value !== undefined ? `${b.action} ${b.value}` : b.action);
  if (b.action === 'custom' && b.payload !== undefined) parts.push(`payload=${JSON.stringify(b.payload)}`);
  if (b.insertion !== undefined) parts.push(`insertion=${JSON.stringify(b.insertion)}`);
  if (b.hover) parts.push(`(hover: ${describeHover(b.hover, lang, format).replace(/\n/g, ' / ')})`);
  return parts.join(' ');
}
