import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MapPoi } from '../types/map';
import { background, gameText, loadStyles, text, type Styles } from './uiStyle';

/**
 * The pause map's tooltip card, built from the game's UI data (no invented styling):
 *  - layout: prefab map_scripted/controls/tooltip_card, placed by map_scripted/screens/map_scripted_tab_map
 *  - styles: public/data/ui_styles.json, resolved from the style sheet PSO 1c33f000 (default size class)
 *  - fonts:  public/fonts (Scaleform font library), $fontN map from PSO 01b356000
 * Units are the game's UI units on a 2160-unit-tall screen.
 *
 * A place with a description gets the card (PRE_ToolTipCard: TXT_Header + TXT_Info); otherwise the
 * map's single-line label (PRE_TooltipLabel, the hovered name). Not shown because the data that
 * fills them comes from game code we don't have: header icon, mission band, labels, prompts, fade.
 * The title is drawn in capitals (VODKA captures work/vodka/capture-ui, shots 4 and 6); no style field
 * says so, so the game's code uppercases it, as it does for the header tabs and county labels.
 */

function useUnit() {
  // VB_Center is a 2409 x 2160 viewbox scaled to fit the screen.
  const calc = () => Math.min(window.innerWidth / 2409, window.innerHeight / 2160);
  const [u, setU] = useState(calc);
  useEffect(() => {
    const on = () => setU(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return u;
}

// Last known mouse position, shared so a newly mounted card starts at the cursor.
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
window.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

export const GameTooltipCard: React.FC<{ poi: MapPoi }> = ({ poi }) => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const u = useUnit();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    loadStyles().then(setStyles);
  }, []);

  // PAN_Center (2160 wide, centred in the 2409 viewbox) splits 1.3 : 1 (GRD_CenterSplit); the card
  // sits left-aligned in the second column, vertically centred. On console the cursor is fixed at
  // the screen centre, so that is an offset from the cursor; here it follows the mouse (a deliberate
  // departure from 1:1). It flips to the cursor's left and stays on screen near the edges.
  const offset = ((2160 * 1.3) / 2.3 - 2160 / 2) * u;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      let x = mouse.x + offset;
      if (x + w > window.innerWidth) x = mouse.x - offset - w;
      const y = Math.min(Math.max(mouse.y - h / 2, 0), Math.max(0, window.innerHeight - h));
      el.style.transform = `translate(${Math.max(0, x)}px, ${y}px)`;
    };
    place();
    window.addEventListener('pointermove', place, { passive: true });
    return () => window.removeEventListener('pointermove', place);
  });
  if (!styles) return null;

  const bg = styles.TOOLTIP_CARD_HORIZONTAL_GRADIENT;
  const width = styles.TOOLTIP_CARD_LAYOUT_PARAMS.layout?.width ?? 1072;
  const frame: React.CSSProperties = {
    position: 'fixed',
    left: 0,
    top: 0,
    width: width * u,
    pointerEvents: 'none',
    zIndex: 42,
    ...background(bg, u),
  };

  if (!poi.description) {
    // PRE_TooltipLabel: 1072 wide, TXT_Label (MENU_TEXT_NEUTRAL_ENABLED) with 40 margins, max 960.
    return (
      <div ref={ref} style={frame}>
        <div style={{ ...text(styles.MENU_TEXT_NEUTRAL_ENABLED, u), margin: 40 * u, maxWidth: 960 * u }}>
          {poi.name}
        </div>
      </div>
    );
  }

  // PRE_ToolTipCard: columns 40 | * | 40; SP_Tips (row 3) margins 20 top / bottom.
  return (
    <div ref={ref} style={frame}>
      <div style={{ padding: `${20 * u}px ${40 * u}px` }}>
        {/* GRD_Tip_Header (bottom 8) > TXT_Header: MENU_SUBHEADER, bottom -12 */}
        <div style={{ marginBottom: 8 * u }}>
          <div style={{ ...text(styles.MENU_SUBHEADER, u), marginBottom: -12 * u, textTransform: 'uppercase' }}>
            {poi.name}
          </div>
        </div>
        {/* TXT_Info: HUD_TOOLTIP_CARD_TEXT, top 8, bottom 4, max height 860 */}
        <div style={{ ...text(styles.HUD_TOOLTIP_CARD_TEXT, u), marginTop: 8 * u, marginBottom: 4 * u, maxHeight: 860 * u }}>
          {gameText(poi.description, styles.HUD_TOOLTIP_CARD_TEXT.text!)}
        </div>
      </div>
    </div>
  );
};
