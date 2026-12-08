// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Renders chat components as MiniMessage-like tagged text, so colors and
 * decorations can be compared with what a plugin was configured to send:
 *
 *   {"text":"Done","color":"green","bold":true}  ->  <green><bold>Done</bold></green>
 *
 * Only appearance is rendered (named and hex colors, bold, italic, underlined,
 * strikethrough, obfuscated, and legacy § codes). Gradients arrive as one hex
 * color per character and stay that way. Click/hover events and fonts are not
 * shown; use includeJson for those. A literal "<" in the text is escaped as "\<".
 */

export const OUTPUT_FORMATS = ['plain', 'tagged'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface Style {
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underlined?: boolean;
  strikethrough?: boolean;
  obfuscated?: boolean;
}

const DECORATIONS = ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'] as const;

const NAMED_COLORS = [
  'black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray',
  'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white',
];
const LEGACY_DECORATIONS: Record<string, (typeof DECORATIONS)[number]> = {
  l: 'bold', o: 'italic', n: 'underlined', m: 'strikethrough', k: 'obfuscated',
};

/** Language map: translation key -> format string with %s / %1$s placeholders. */
export type Language = Record<string, string>;

/**
 * Interaction attached to a component and inherited by its children. A new object is created
 * only where a component sets one of these, so runs from the same button share the object.
 */
export interface Interact {
  click?: Record<string, unknown>;
  hover?: Record<string, unknown>;
  insertion?: string;
}

export interface Run {
  text: string;
  style: Style;
  interact?: Interact;
}

/** Style plus the inherited interaction, passed down the component tree. */
interface Ctx extends Style {
  interact?: Interact;
}

/** Vanilla's default look of item lore (shown when the plugin does not override it). */
export const LORE_STYLE: Style = { color: 'dark_purple', italic: true };
/** Vanilla shows custom item names in italics unless italic is set to false. */
export const ITEM_NAME_STYLE: Style = { italic: true };

/**
 * Converts a component (JSON object, array, string possibly containing § codes,
 * or a number) to tagged text. `base` is the style the client applies before the
 * component's own style (e.g. LORE_STYLE).
 */
export function toTaggedText(component: unknown, lang: Language = {}, base: Style = {}): string {
  return render(collectRuns(component, lang, base));
}

/** Plain text of a component (no tags, no escaping), with translations filled in. */
export function toPlainComponentText(component: unknown, lang: Language = {}): string {
  return collectRuns(component, lang).map((r) => r.text).join('');
}

/** Flattens a component into styled text runs, each carrying its inherited interaction. */
export function collectRuns(component: unknown, lang: Language = {}, base: Style = {}): Run[] {
  const runs: Run[] = [];
  collect(component, base, lang, runs, 0);
  return runs;
}

function objectOf(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function normalizeColor(c: unknown): string | undefined {
  if (typeof c !== 'string' || c === '') return undefined;
  const lower = c.toLowerCase();
  if (NAMED_COLORS.includes(lower)) return lower;
  if (/^#[0-9a-f]{6}$/.test(lower)) return lower;
  return undefined;
}

function merge(parent: Ctx, node: Record<string, unknown>): Ctx {
  const style: Ctx = { ...parent };
  // 1.21.5+ uses snake_case keys, older versions camelCase.
  const click = objectOf(node.click_event) ?? objectOf(node.clickEvent);
  const hover = objectOf(node.hover_event) ?? objectOf(node.hoverEvent);
  const insertion = typeof node.insertion === 'string' ? node.insertion : undefined;
  if (click || hover || insertion !== undefined) {
    style.interact = {
      ...parent.interact,
      ...(click ? { click } : {}),
      ...(hover ? { hover } : {}),
      ...(insertion !== undefined ? { insertion } : {}),
    };
  }
  const color = normalizeColor(node.color);
  if (color) style.color = color;
  for (const d of DECORATIONS) {
    const v = node[d];
    if (typeof v === 'boolean') style[d] = v;
    else if (v === 1 || v === 0) style[d] = v === 1; // NBT booleans
  }
  return style;
}

function collect(node: unknown, parent: Ctx, lang: Language, out: Run[], depth: number): void {
  if (depth > 64 || node === null || node === undefined) return;
  if (typeof node === 'string') {
    legacy(node, parent, out);
    return;
  }
  if (typeof node === 'number' || typeof node === 'boolean') {
    out.push(run(String(node), parent));
    return;
  }
  if (Array.isArray(node)) {
    // In a JSON text array the first element is the parent of the rest.
    if (node.length === 0) return;
    const [first, ...rest] = node;
    const head = typeof first === 'object' && first !== null && !Array.isArray(first)
      ? { ...(first as Record<string, unknown>), extra: [...(((first as { extra?: unknown[] }).extra) ?? []), ...rest] }
      : { text: first, extra: rest };
    collect(head, parent, lang, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const style = merge(parent, obj);

  if (obj.text !== undefined) {
    collect(typeof obj.text === 'string' ? obj.text : String(obj.text), style, lang, out, depth + 1);
  } else if (obj[''] !== undefined) {
    // Simplified NBT compounds use the empty key for plain text.
    collect(obj[''], style, lang, out, depth + 1);
  } else if (typeof obj.translate === 'string') {
    translate(obj, style, lang, out, depth);
  } else if (typeof obj.keybind === 'string') {
    out.push(run(`[${obj.keybind}]`, style));
  } else if (typeof obj.selector === 'string') {
    out.push(run(obj.selector, style));
  } else if (obj.score && typeof obj.score === 'object') {
    const score = obj.score as { value?: unknown; name?: unknown };
    out.push(run(String(score.value ?? score.name ?? ''), style));
  }

  if (Array.isArray(obj.extra)) {
    for (const child of obj.extra) collect(child, style, lang, out, depth + 1);
  }
}

function translate(obj: Record<string, unknown>, style: Ctx, lang: Language, out: Run[], depth: number): void {
  const key = obj.translate as string;
  const fallback = typeof obj.fallback === 'string' ? obj.fallback : key;
  const format = lang[key] ?? fallback;
  const args = Array.isArray(obj.with) ? obj.with : Array.isArray(obj.args) ? obj.args : [];
  let next = 0;
  let last = 0;
  const re = /%(?:(\d+)\$)?([sd%])/g;
  for (let m = re.exec(format); m; m = re.exec(format)) {
    if (m.index > last) legacy(format.slice(last, m.index), style, out);
    last = re.lastIndex;
    if (m[2] === '%') {
      out.push(run('%', style));
      continue;
    }
    const index = m[1] !== undefined ? Number(m[1]) - 1 : next++;
    collect(args[index] ?? '', style, lang, out, depth + 1);
  }
  if (last < format.length) legacy(format.slice(last), style, out);
}

/** A run with the visual style separated from the interaction. */
function run(text: string, ctx: Ctx): Run {
  const { interact, ...style } = ctx;
  return interact ? { text, style, interact } : { text, style };
}

/** Splits text on legacy § codes. A color code clears decorations; §r returns to the inherited style. */
function legacy(text: string, inherited: Ctx, out: Run[]): void {
  if (!text.includes('§')) {
    out.push(run(text, inherited));
    return;
  }
  const interact = inherited.interact;
  let style: Ctx = inherited;
  let buf = '';
  const flush = () => {
    if (buf) out.push(run(buf, style));
    buf = '';
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '§' || i + 1 >= text.length) {
      buf += text[i];
      continue;
    }
    const code = text[i + 1].toLowerCase();
    // §x§R§R§G§G§B§B (Spigot hex color)
    if (code === 'x' && /^(§[0-9a-f]){6}$/i.test(text.slice(i + 2, i + 14))) {
      flush();
      let hex = '#';
      for (let j = 0; j < 6; j++) hex += text[i + 3 + j * 2].toLowerCase();
      style = { color: hex, interact };
      i += 13;
      continue;
    }
    const colorIndex = '0123456789abcdef'.indexOf(code);
    if (colorIndex >= 0) {
      flush();
      style = { color: NAMED_COLORS[colorIndex], interact };
      i++;
    } else if (LEGACY_DECORATIONS[code]) {
      flush();
      style = { ...style, [LEGACY_DECORATIONS[code]]: true };
      i++;
    } else if (code === 'r') {
      flush();
      style = inherited;
      i++;
    } else {
      buf += text[i];
    }
  }
  flush();
}

function sameStyle(a: Style, b: Style): boolean {
  return a.color === b.color && DECORATIONS.every((d) => Boolean(a[d]) === Boolean(b[d]));
}

function render(runs: Run[]): string {
  const merged: Run[] = [];
  for (const run of runs) {
    if (run.text === '') continue;
    const prev = merged[merged.length - 1];
    if (prev && sameStyle(prev.style, run.style)) prev.text += run.text;
    else merged.push({ text: run.text, style: run.style });
  }
  return merged
    .map(({ text, style }) => {
      const tags: string[] = [];
      if (style.color) tags.push(style.color);
      for (const d of DECORATIONS) if (style[d]) tags.push(d);
      const escaped = text.replace(/</g, '\\<');
      return tags.map((t) => `<${t}>`).join('') + escaped + [...tags].reverse().map((t) => `</${t}>`).join('');
    })
    .join('');
}
