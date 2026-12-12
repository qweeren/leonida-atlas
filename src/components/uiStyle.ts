import React from 'react';

/**
 * Game UI styles resolved from the style sheet PSO 1c33f000 (default size class) by
 * pipeline/extract_ui.py into public/data/ui_styles.json, and UI strings from the text table
 * into public/data/ui_text.json. Sizes are the game's UI units; callers pass the unit scale.
 */

export type TextStyle = {
  font: string; bold?: string; size: number; tracking: number; leading: number;
  maxLines: number; wrap: boolean; ellipsis: string;
};
export type Colour = { color: string; alpha: number };
export type Style = {
  text?: TextStyle;
  fill?: Colour;
  gradient?: { rotation: number; stops: (Colour & { ratio: number })[] };
  stroke?: Colour & { thickness: number };
  layout?: { width?: number; height?: number };
};
export type Styles = Record<string, Style>;

let stylesPromise: Promise<Styles> | null = null;
export const loadStyles = () =>
  (stylesPromise ??= fetch('/data/ui_styles.json').then((r) => r.json() as Promise<Styles>));

let textPromise: Promise<Record<string, string>> | null = null;
export const loadUiText = () =>
  (textPromise ??= fetch('/data/ui_text.json').then((r) => r.json() as Promise<Record<string, string>>));

export const rgba = ({ color, alpha }: Colour) => {
  const n = parseInt(color.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

// Scaleform gradient Rotation 0 runs top->bottom, -90 left->right: CSS angle = 180 + Rotation.
export const background = (st: Style, u: number): React.CSSProperties => ({
  background: st.gradient
    ? `linear-gradient(${180 + st.gradient.rotation}deg, ${st.gradient.stops
        .map((s) => `${rgba(s)} ${s.ratio * 100}%`)
        .join(', ')})`
    : st.fill && rgba(st.fill),
  boxShadow: st.stroke ? `inset 0 0 0 ${st.stroke.thickness * u}px ${rgba(st.stroke)}` : undefined,
});

// Line advance = font ascent + descent (em, from the font) * size, plus the style's leading.
export const text = (st: Style, u: number): React.CSSProperties => {
  const t = st.text!;
  return {
    fontFamily: `'${t.font}'`,
    fontSize: t.size * u,
    letterSpacing: t.tracking * u,
    lineHeight: `calc(var(--lh-${t.font}) * ${t.size * u}px + ${t.leading * u}px)`,
    color: st.fill ? rgba(st.fill) : undefined,
    whiteSpace: t.wrap ? 'normal' : 'nowrap',
    overflow: 'hidden',
    textOverflow: t.ellipsis ? 'ellipsis' : undefined,
  };
};

/** Game text markup: ~n~ is a line break and ~b~ toggles the style's bold face (fontmap's bold pair). */
export function gameText(str: string, t: TextStyle): React.ReactNode[] {
  let bold = false;
  return str.split(/(~[nb]~)/).map((part, i) => {
    if (part === '~n~') return React.createElement('br', { key: i });
    if (part === '~b~') { bold = !bold; return null; }
    return bold && t.bold ? React.createElement('span', { key: i, style: { fontFamily: `'${t.bold}'` } }, part) : part;
  });
}
