import React, { useEffect, useState } from 'react';
import type { MapPoi } from '../types/map';
import { background, loadStyles, text, type Styles } from './uiStyle';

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

export const GameTooltipCard: React.FC<{ poi: MapPoi }> = ({ poi }) => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const u = useUnit();
  useEffect(() => {
    loadStyles().then(setStyles);
  }, []);
  if (!styles) return null;

  const bg = styles.TOOLTIP_CARD_HORIZONTAL_GRADIENT;
  const width = styles.TOOLTIP_CARD_LAYOUT_PARAMS.layout?.width ?? 1072;
  // PAN_Center (2160 wide, centred in the 2409 viewbox) splits 1.3 : 1 (GRD_CenterSplit); the card
  // sits left-aligned in the second column and vertically centred.
  const left = window.innerWidth / 2 + (2160 * 1.3) / 2.3 * u - (2160 / 2) * u;
  const frame: React.CSSProperties = {
    position: 'fixed',
    left,
    top: window.innerHeight / 2,
    transform: 'translateY(-50%)',
    width: width * u,
    pointerEvents: 'none',
    zIndex: 42,
    ...background(bg, u),
  };

  if (!poi.description) {
    // PRE_TooltipLabel: 1072 wide, TXT_Label (MENU_TEXT_NEUTRAL_ENABLED) with 40 margins, max 960.
    return (
      <div style={frame}>
        <div style={{ ...text(styles.MENU_TEXT_NEUTRAL_ENABLED, u), margin: 40 * u, maxWidth: 960 * u }}>
          {poi.name}
        </div>
      </div>
    );
  }

  // PRE_ToolTipCard: columns 40 | * | 40; SP_Tips (row 3) margins 20 top / bottom.
  return (
    <div style={frame}>
      <div style={{ padding: `${20 * u}px ${40 * u}px` }}>
        {/* GRD_Tip_Header (bottom 8) > TXT_Header: MENU_SUBHEADER, bottom -12 */}
        <div style={{ marginBottom: 8 * u }}>
          <div style={{ ...text(styles.MENU_SUBHEADER, u), marginBottom: -12 * u, textTransform: 'uppercase' }}>
            {poi.name}
          </div>
        </div>
        {/* TXT_Info: HUD_TOOLTIP_CARD_TEXT, top 8, bottom 4, max height 860 */}
        <div style={{ ...text(styles.HUD_TOOLTIP_CARD_TEXT, u), marginTop: 8 * u, marginBottom: 4 * u, maxHeight: 860 * u }}>
          {poi.description}
        </div>
      </div>
    </div>
  );
};
