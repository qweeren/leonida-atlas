import React, { useEffect, useState } from 'react';
import { background, loadStyles, loadUiText, text, type Styles } from './uiStyle';

/**
 * The pause menu header, from the map menu's main screen (SCRN_Main > SFZ_Tabs > VB_TopCenter):
 *  - VB_TopCenter: a 3840 x 480 viewbox, top-centred, scaled to fit the screen.
 *  - GRD_HeaderTabs_Container: top margin 56, 3840 x 368.
 *  - RECT_Header_Background: HEADER_TAB_GROUP_BACKGROUND_GRADIENT, margins -4 left / right, raw Y
 *    offset -240, so it covers -184..184.
 *  - PRE_Header_Tabs > GRD_TabGroup: columns * | 64 | 90 | tabs | 90 | 64 | *, auto width, centred.
 *    STACK_TabGroups: horizontal, padding 80, max width 2492. Each tab: TXT_Tab (HEADER_TAB_ACTIVE
 *    when selected, else HEADER_TAB_INACTIVE) over RECT_Underline (DIVIDER_THEME_GRADIENT_CENTRAL,
 *    3 high, bottom). IMG_New_Item is hidden and takes no space. InitialTab 1 = Map.
 *  - Tab names: text keys PLYRM_TAB_CHAR / _MAP / _BRIEF / _PROG. They are drawn in capitals (VODKA
 *    captures work/vodka/capture-ui); no style field says so and the font has lowercase, so the
 *    game's code uppercases them.
 * Not drawn: ICON_Left / ICON_right (input icons ~INPUT_FRONTEND_LB~ / RB, rendered by game code;
 * their glyphs and size aren't in the UI data), so the row is only as tall as the text.
 */

const TABS = ['PLYRM_TAB_CHAR', 'PLYRM_TAB_MAP', 'PLYRM_TAB_BRIEF', 'PLYRM_TAB_PROG'];
const SELECTED = 1;

function useViewboxUnit() {
  const calc = () => Math.min(window.innerWidth / 3840, window.innerHeight / 480);
  const [u, setU] = useState(calc);
  useEffect(() => {
    const on = () => setU(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return u;
}

export const HeaderTabs: React.FC = () => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const [strings, setStrings] = useState<Record<string, string> | null>(null);
  const u = useViewboxUnit();
  useEffect(() => {
    loadStyles().then(setStyles);
    loadUiText().then(setStrings);
  }, []);
  if (!styles || !strings) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: (window.innerWidth - 3840 * u) / 2,
        width: 3840 * u,
        height: 480 * u,
        pointerEvents: 'none',
        zIndex: 34,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: -4 * u,
          right: -4 * u,
          top: (56 - 240) * u,
          height: 368 * u,
          ...background(styles.HEADER_TAB_GROUP_BACKGROUND_GRADIENT, u),
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: 56 * u,
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <div style={{ width: (64 + 90) * u }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 80 * u, maxWidth: 2492 * u }}>
          {TABS.map((key, i) => {
            const st = i === SELECTED ? styles.HEADER_TAB_ACTIVE : styles.HEADER_TAB_INACTIVE;
            return (
              <div key={key} style={{ position: 'relative' }}>
                <div style={{ ...text(st, u), textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{strings[key]}</div>
                {i === SELECTED && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: 3 * u,
                      ...background(styles.DIVIDER_THEME_GRADIENT_CENTRAL, u),
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div style={{ width: (90 + 64) * u }} />
      </div>
    </div>
  );
};
