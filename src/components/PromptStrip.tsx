import React, { useEffect, useState } from 'react';
import { loadStyles, loadUiText, rgba, text, type Styles } from './uiStyle';

export type MapPrompt = {
  /** ui_text.json key of the label (the map screen's hotkey hints, from the text table). */
  label: string;
  /** Keyboard key, as the PC build's prompt shows it. */
  keyName: string;
  enabled: boolean;
  onPress: () => void;
};

/**
 * The pause map's prompt strip (bottom right). Each entry is notification_input_prompt: a
 * PROMPT_STRIP_ENTRY row (height 104) of a right-aligned label then the key icon.
 *
 * The strip itself is laid out by game code (no prefab), so its placement is measured from the PC
 * F6 capture (frame 4296, 1920 x 1080 = 0.5 units per pixel): icons end 80 units from the right
 * edge, the last row ends 35 units from the bottom, the label ends 24 units before the icon.
 * Label font: the capture's labels (enabled and disabled alike) are gta_art_deco_condensed_heavy at
 * 52, the spec of BUTTON_PROMPT_TEXT_NEUTRAL_DISABLED; the _ENABLED style's default variant
 * (machine_pro 64) does not match, so both use the disabled spec with their own colour.
 * Key icons: input icons are drawn by game code and no keycap texture was found; the capture
 * shows a 56-unit rounded square, #f9f9f9 (BUTTON_PROMPT_ICON_ENABLED), #676767 when disabled,
 * with the key name in black. The label font inside the keycap is a stand-in.
 */
export const PromptStrip: React.FC<{ prompts: MapPrompt[] }> = ({ prompts }) => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const [strings, setStrings] = useState<Record<string, string> | null>(null);
  const [u, setU] = useState(() => Math.min(window.innerWidth / 3840, window.innerHeight / 2160));
  useEffect(() => {
    loadStyles().then(setStyles);
    loadUiText().then(setStrings);
    const on = () => setU(Math.min(window.innerWidth / 3840, window.innerHeight / 2160));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  if (!styles || !strings) return null;

  const spec = styles.BUTTON_PROMPT_TEXT_NEUTRAL_DISABLED;
  const on = styles.BUTTON_PROMPT_TEXT_NEUTRAL_ENABLED.fill!;
  const off = spec.fill!;
  const rowH = styles.PROMPT_STRIP_ENTRY.layout?.height ?? 104;

  return (
    <div
      style={{
        position: 'fixed',
        right: 80 * u,
        bottom: 35 * u,
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
      }}
    >
      {prompts.map((p) => {
        const colour = rgba(p.enabled ? on : off);
        const single = p.keyName.length === 1;
        return (
          <div
            key={p.label}
            onClick={p.enabled ? p.onPress : undefined}
            style={{
              height: rowH * u,
              display: 'flex',
              alignItems: 'center',
              cursor: p.enabled ? 'pointer' : 'default',
            }}
          >
            <span style={{ ...text(spec, u), color: colour, textTransform: 'uppercase', marginRight: 24 * u }}>
              {strings[p.label]}
            </span>
            <span
              style={{
                width: 56 * u,
                height: 56 * u,
                borderRadius: 8 * u,
                background: colour,
                color: '#111111',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: "'Segoe UI', Arial, sans-serif",
                fontWeight: 700,
                fontSize: (single ? 38 : p.keyName.length <= 4 ? 24 : 20) * u,
                lineHeight: 1,
              }}
            >
              {p.keyName}
            </span>
          </div>
        );
      })}
    </div>
  );
};
