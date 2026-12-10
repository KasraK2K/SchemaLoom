import { z } from 'zod';

/**
 * A user's appearance: a theme (layout, density, type and colour family), one of that
 * theme's colour variants, and the light/dark mode. Stored on the user so it follows them
 * across devices; the browser keeps a copy so the first paint needs no request.
 *
 * The first variant of each theme is its default.
 */
export const APPEARANCE_THEMES = {
  studio: ['jade', 'cobalt', 'amber', 'rose'],
  blueprint: ['blue', 'graphite', 'olive'],
  float: ['mist', 'dusk', 'moss'],
  compact: ['phosphor', 'amber', 'ice'],
  pulse: ['violet', 'synth', 'aqua'],
} as const;

export type AppearanceTheme = keyof typeof APPEARANCE_THEMES;
export const APPEARANCE_THEME_IDS = Object.keys(APPEARANCE_THEMES) as AppearanceTheme[];

export const APPEARANCE_MODES = ['system', 'light', 'dark'] as const;
export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

/**
 * How a link being drawn looks in Pulse (designpass NodeGraph's three wire styles):
 * crackling lightning, streaming pulses, or a swinging rope. Saved with every theme, used
 * only by Pulse, so switching themes and back keeps it.
 */
export const WIRE_STYLES = ['electric', 'pulse', 'rope'] as const;
export type WireStyle = (typeof WIRE_STYLES)[number];

export interface Appearance {
  readonly theme: AppearanceTheme;
  readonly variant: string;
  readonly wire: WireStyle;
  readonly mode: AppearanceMode;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'studio',
  variant: 'jade',
  wire: 'electric',
  mode: 'system',
};

/** A variant belongs to its theme: `blueprint` + `jade` is not a combination. */
export function isAppearanceVariant(theme: AppearanceTheme, variant: string): boolean {
  return (APPEARANCE_THEMES[theme] as readonly string[]).includes(variant);
}

/** What a client may write. Strict: an unknown key is a 400, not silently dropped. */
export const appearanceInputSchema = z
  .object({
    theme: z.enum(APPEARANCE_THEME_IDS as [AppearanceTheme, ...AppearanceTheme[]]),
    variant: z.string().min(1).max(32),
    // Optional so a value saved before wires existed (an org default) still reads back.
    wire: z.enum(WIRE_STYLES).default('electric'),
    mode: z.enum(APPEARANCE_MODES),
  })
  .strict()
  .refine((a) => isAppearanceVariant(a.theme, a.variant), {
    message: 'That colour variant does not belong to that theme',
    path: ['variant'],
  });

/** Reading a stored value back: anything unrecognisable becomes the default, never an error. */
export function readAppearance(raw: unknown): Appearance {
  const parsed = appearanceInputSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
}
