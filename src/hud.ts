// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Scoreboards, teams, boss bars and the tab list header/footer, tracked from the raw
 * packets. mineflayer's own scoreboard keeps only the objective title text and drops the
 * 1.20.3+ per-score display names and number formats, which is how most sidebar plugins
 * draw their lines, so it cannot show what a player sees.
 *
 * Components are stored as JSON (see toComponentJson) and composed the way the vanilla
 * client draws them; rendering to plain or tagged text is left to the caller.
 */

/** Chat formatting ordinal (team color) -> named color. Same order as the § codes 0-f. */
export const FORMATTING_COLORS = [
  'black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple', 'gold', 'gray',
  'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple', 'yellow', 'white',
];
const BOSS_COLORS = ['pink', 'blue', 'red', 'green', 'yellow', 'purple', 'white'];
const BOSS_STYLES = ['progress', 'notched_6', 'notched_10', 'notched_12', 'notched_20'];
const TEAM_MODES = ['add', 'remove', 'change', 'join', 'leave'];
/** Display slots: 0 list, 1 sidebar, 2 below name, 3 + color: sidebar for members of a team with that color. */
export const SLOT_LIST = 0;
export const SLOT_SIDEBAR = 1;
export const SLOT_BELOW_NAME = 2;
const SIDEBAR_MAX_LINES = 15;

type NumberFormat = { kind: 'blank' } | { kind: 'styled'; style: Record<string, unknown> } | { kind: 'fixed'; text: unknown };

interface Score {
  value: number;
  display?: unknown;
  format?: NumberFormat;
}

interface Objective {
  title: unknown;
  format?: NumberFormat;
  scores: Map<string, Score>;
}

interface Team {
  prefix?: unknown;
  suffix?: unknown;
  color?: number;
  members: Set<string>;
}

interface BossBar {
  title: unknown;
  health: number;
  color: number;
  style: number;
  flags: number;
}

export interface SidebarLine {
  /** Score holder (player name or fake entry). */
  owner: string;
  /** What the client shows on the left: the score's display name, or the owner decorated by its team. */
  text: unknown;
  value: number;
  /** What the client shows on the right; undefined when the number is hidden (blank format). */
  number?: unknown;
}

export interface Sidebar {
  objective: string;
  title: unknown;
  lines: SidebarLine[];
}

export interface BossBarView {
  id: string;
  title: unknown;
  /** 0..1 */
  health: number;
  color: string;
  style: string;
  darkenSky: boolean;
  dragonBar: boolean;
  fog: boolean;
}

type Packet = Record<string, unknown>;

const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

export class HudTracker {
  private readonly objectives = new Map<string, Objective>();
  /** slot -> objective name */
  private readonly slots = new Map<number, string>();
  private readonly teams = new Map<string, Team>();
  private readonly bossBars = new Map<string, BossBar>();
  header: unknown = undefined;
  footer: unknown = undefined;

  /** @param toJson converts a raw protocol component (NBT, JSON string, object) to component JSON. */
  constructor(private readonly toJson: (v: unknown) => unknown) {}

  static readonly PACKETS = [
    'scoreboard_objective', 'scoreboard_score', 'reset_score', 'scoreboard_display_objective',
    'teams', 'boss_bar', 'playerlist_header',
  ] as const;

  handle(name: string, p: Packet): void {
    switch (name) {
      case 'scoreboard_objective': return this.objective(p);
      case 'scoreboard_score': return this.score(p);
      case 'reset_score': return this.reset(str(p.entity_name), p.objective_name === undefined || p.objective_name === null ? undefined : str(p.objective_name));
      case 'scoreboard_display_objective': {
        const objective = str(p.name);
        if (objective === '') this.slots.delete(num(p.position));
        else this.slots.set(num(p.position), objective);
        return;
      }
      case 'teams': return this.team(p);
      case 'boss_bar': return this.bossBar(p);
      case 'playerlist_header':
        if (p.header !== undefined) this.header = this.toJson(p.header);
        if (p.footer !== undefined) this.footer = this.toJson(p.footer);
        return;
    }
  }

  private numberFormat(kind: unknown, styling: unknown): NumberFormat | undefined {
    if (kind === 0) return { kind: 'blank' };
    if (kind === 1) {
      const style = this.toJson(styling);
      return { kind: 'styled', style: style && typeof style === 'object' && !Array.isArray(style) ? (style as Record<string, unknown>) : {} };
    }
    if (kind === 2) return { kind: 'fixed', text: this.toJson(styling) };
    return undefined;
  }

  private objective(p: Packet): void {
    const name = str(p.name);
    const action = num(p.action);
    if (action === 1) {
      this.objectives.delete(name);
      for (const [slot, o] of this.slots) if (o === name) this.slots.delete(slot);
      return;
    }
    const title = this.toJson(p.displayText);
    const format = this.numberFormat(p.number_format, p.styling);
    const existing = this.objectives.get(name);
    if (action === 0 || !existing) {
      this.objectives.set(name, { title, format, scores: existing?.scores ?? new Map() });
    } else {
      existing.title = title;
      existing.format = format;
    }
  }

  private score(p: Packet): void {
    const owner = str(p.itemName);
    const objective = str(p.scoreName);
    // Before 1.20.3 removal was an action of this packet (1); newer servers send reset_score.
    if (p.action === 1) return this.reset(owner, objective === '' ? undefined : objective);
    const o = this.objectives.get(objective);
    if (!o) return;
    const display = p.display_name === undefined || p.display_name === null ? undefined : this.toJson(p.display_name);
    o.scores.set(owner, { value: num(p.value), display, format: this.numberFormat(p.number_format, p.styling) });
  }

  private reset(owner: string, objective: string | undefined): void {
    if (objective !== undefined) {
      this.objectives.get(objective)?.scores.delete(owner);
      return;
    }
    for (const o of this.objectives.values()) o.scores.delete(owner);
  }

  private team(p: Packet): void {
    const name = str(p.team);
    const mode = typeof p.mode === 'number' ? TEAM_MODES[p.mode] : str(p.mode);
    if (mode === 'remove') {
      this.teams.delete(name);
      return;
    }
    let t = this.teams.get(name);
    if (!t) {
      if (mode !== 'add') return;
      t = { members: new Set() };
      this.teams.set(name, t);
    }
    if (mode === 'add' || mode === 'change') {
      t.prefix = p.prefix === undefined ? t.prefix : this.toJson(p.prefix);
      t.suffix = p.suffix === undefined ? t.suffix : this.toJson(p.suffix);
      // Pre-1.13 servers send the color as "color"; newer ones as "formatting".
      const color = p.formatting ?? p.color;
      if (typeof color === 'number') t.color = color;
    }
    const players = Array.isArray(p.players) ? p.players.map(str) : [];
    if (mode === 'add' || mode === 'join') {
      for (const pl of players) {
        // A name belongs to one team at a time.
        for (const other of this.teams.values()) other.members.delete(pl);
        t.members.add(pl);
      }
    } else if (mode === 'leave') {
      for (const pl of players) t.members.delete(pl);
    }
  }

  private bossBar(p: Packet): void {
    const id = str(p.entityUUID);
    const action = num(p.action);
    if (action === 1) {
      this.bossBars.delete(id);
      return;
    }
    let b = this.bossBars.get(id);
    if (action === 0 || !b) {
      if (action !== 0) return;
      b = { title: undefined, health: 1, color: 0, style: 0, flags: 0 };
      this.bossBars.set(id, b);
    }
    if (action === 0 || action === 3) b.title = this.toJson(p.title);
    if (action === 0 || action === 2) b.health = num(p.health, 1);
    if (action === 0 || action === 4) {
      b.color = num(p.color);
      b.style = num(p.dividers);
    }
    if (action === 0 || action === 5) b.flags = num(p.flags);
  }

  /** The team a score holder belongs to. */
  teamOf(owner: string): Team | undefined {
    for (const t of this.teams.values()) if (t.members.has(owner)) return t;
    return undefined;
  }

  /** Team info shown in the tab list / name tags: prefix, suffix and color name. */
  teamView(owner: string): { prefix?: unknown; suffix?: unknown; color?: string } | undefined {
    const t = this.teamOf(owner);
    if (!t) return undefined;
    return {
      ...(t.prefix !== undefined ? { prefix: t.prefix } : {}),
      ...(t.suffix !== undefined ? { suffix: t.suffix } : {}),
      ...(t.color !== undefined && FORMATTING_COLORS[t.color] ? { color: FORMATTING_COLORS[t.color] } : {}),
    };
  }

  /** The owner as the vanilla client decorates it: team prefix + name in team color + team suffix. */
  decorated(owner: string): unknown {
    const t = this.teamOf(owner);
    if (!t) return { text: owner };
    const color = t.color !== undefined ? FORMATTING_COLORS[t.color] : undefined;
    const extra: unknown[] = [];
    if (t.prefix !== undefined && t.prefix !== '') extra.push(t.prefix);
    extra.push(color ? { text: owner, color } : { text: owner });
    if (t.suffix !== undefined && t.suffix !== '') extra.push(t.suffix);
    return { text: '', extra };
  }

  /** Number shown for a score. Without a format the client styles it per slot: sidebar red, tab list yellow, below name plain. */
  private numberOf(o: Objective, s: Score, slot: number): unknown {
    const format = s.format ?? o.format;
    if (!format) {
      const color = slot === SLOT_LIST ? 'yellow' : slot === SLOT_BELOW_NAME ? undefined : 'red';
      return color ? { text: String(s.value), color } : { text: String(s.value) };
    }
    if (format.kind === 'blank') return undefined;
    if (format.kind === 'fixed') return format.text;
    return { ...format.style, text: String(s.value) };
  }

  /** Name of the objective shown in a slot. */
  objectiveIn(slot: number): string | undefined {
    return this.slots.get(slot);
  }

  /**
   * The sidebar as the given player sees it: the team-colored sidebar of the player's team
   * when there is one, else the normal sidebar. Sorted and cut like the vanilla client.
   */
  sidebar(viewer?: string): Sidebar | undefined {
    const color = viewer !== undefined ? this.teamOf(viewer)?.color : undefined;
    const name = (color !== undefined ? this.slots.get(3 + color) : undefined) ?? this.slots.get(SLOT_SIDEBAR);
    const o = name !== undefined ? this.objectives.get(name) : undefined;
    if (name === undefined || !o) return undefined;
    const lines = [...o.scores.entries()]
      .filter(([owner]) => !owner.startsWith('#'))
      .sort(([a, x], [b, y]) => y.value - x.value || a.toLowerCase().localeCompare(b.toLowerCase()))
      .slice(0, SIDEBAR_MAX_LINES)
      .map(([owner, s]): SidebarLine => {
        const number = this.numberOf(o, s, SLOT_SIDEBAR);
        return { owner, text: s.display ?? this.decorated(owner), value: s.value, ...(number !== undefined ? { number } : {}) };
      });
    return { objective: name, title: o.title, lines };
  }

  /** Objective in a slot (list / below name) with each holder's value and rendered number. */
  scoresIn(slot: number): { objective: string; title: unknown; scores: Map<string, { value: number; number?: unknown }> } | undefined {
    const name = this.slots.get(slot);
    const o = name !== undefined ? this.objectives.get(name) : undefined;
    if (name === undefined || !o) return undefined;
    const scores = new Map<string, { value: number; number?: unknown }>();
    for (const [owner, s] of o.scores) {
      const number = this.numberOf(o, s, slot);
      scores.set(owner, { value: s.value, ...(number !== undefined ? { number } : {}) });
    }
    return { objective: name, title: o.title, scores };
  }

  bossBarList(): BossBarView[] {
    return [...this.bossBars.entries()].map(([id, b]) => ({
      id,
      title: b.title,
      health: Math.round(b.health * 1000) / 1000,
      color: BOSS_COLORS[b.color] ?? String(b.color),
      style: BOSS_STYLES[b.style] ?? String(b.style),
      darkenSky: (b.flags & 1) !== 0,
      dragonBar: (b.flags & 2) !== 0,
      fog: (b.flags & 4) !== 0,
    }));
  }
}
