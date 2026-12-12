import React, { useEffect, useState } from 'react';
import { background, loadStyles, rgba, type Styles } from './uiStyle';

/**
 * The map index filter rail, shown on the map while the index is closed. From the map menu's main
 * screen (SCRN_Main > SUB_Map > SFZ_Map_Main > VB_LeftSide):
 *  - VB_LeftSide: a 2112 x 2160 viewbox, top-left, scaled to fit the screen.
 *  - PRE_Map_Index: left 64, top / bottom 56, 1008 x 2048. GRD_Index_Content rows: header (auto,
 *    min 148), 16, rest. GRD_FilterToolbar_and_List (row 2) has left margin -26.
 *  - PAN_Filter_and_Background: RECT_Filter_Background (BLADE_PANEL_BACKGROUND_GRADIENT, only while
 *    the index is closed) behind SP_Filter_Toolbar (margins 16 top / bottom, padding 16).
 *  - Each item: map_scripted/controls/filter_toolbar_item, 148 x 96, columns 26 | * | 26.
 *    RECT_Tab_Selected_Highlight (column 1, stretched) and IMG_Tab_Icon (column 1, centred, the
 *    texture at its own size) take their styles from the conversions map+filter_toolbar_highlight
 *    and map+filter_toolbar_icon_highlight: state eae4e11a by default, d54a5b42 when selected.
 *  - Icons: the blip_index_* sprites (64 x 64).
 * The item list (UiMapDataProvider._tabs) and each icon (tabTexture) are set by script; the order
 * below is the one in the VODKA captures (work/vodka/capture-ui). Not drawn, also script state:
 * mission-type bands, "new" markers (IMG_New_Item) and the focus prompt (ICN_Prompt_Select).
 */

const RAIL: { id: string; sprite: string }[] = [
  { id: 'personal', sprite: 'blip_index_personal' },
  { id: 'story', sprite: 'blip_index_story' },
  { id: 'opportunities', sprite: 'blip_index_opportunities' },
  { id: 'activities', sprite: 'blip_index_activities' },
  { id: 'exploration', sprite: 'blip_index_exploration' },
  { id: 'vehicles', sprite: 'blip_index_vehicles' },
  { id: 'weapons', sprite: 'blip_index_weapons' },
  { id: 'customization', sprite: 'blip_index_customization' },
  { id: 'food', sprite: 'blip_index_food' },
];

const ITEM_W = 148;
const ITEM_H = 96;
const GAP = 16;
const ICON = 64;

function useViewboxUnit() {
  const calc = () => Math.min(window.innerWidth / 2112, window.innerHeight / 2160);
  const [u, setU] = useState(calc);
  useEffect(() => {
    const on = () => setU(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return u;
}

interface FilterRailProps {
  activeTab: string;
  onSelect: (tab: string) => void;
}

export const FilterRail: React.FC<FilterRailProps> = ({ activeTab, onSelect }) => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const u = useViewboxUnit();
  useEffect(() => {
    loadStyles().then(setStyles);
  }, []);
  if (!styles) return null;

  const height = GAP + RAIL.length * ITEM_H + (RAIL.length - 1) * GAP + GAP;
  return (
    <div
      style={{
        position: 'fixed',
        left: (64 - 26) * u,
        top: (56 + 148 + 16) * u,
        width: ITEM_W * u,
        height: height * u,
        zIndex: 24,
        ...background(styles.BLADE_PANEL_BACKGROUND_GRADIENT, u),
      }}
    >
      {RAIL.map((item, i) => {
        const state = item.id === activeTab ? 'd54a5b42' : 'eae4e11a';
        const icon = styles[`map+filter_toolbar_icon_highlight/${state}`].fill!;
        const url = `url(/data/blips/${item.sprite}.png)`;
        return (
          <button
            key={item.id}
            onClick={() => onSelect(item.id)}
            title={item.id}
            style={{
              position: 'absolute',
              left: 26 * u,
              top: (GAP + i * (ITEM_H + GAP)) * u,
              width: (ITEM_W - 52) * u,
              height: ITEM_H * u,
              padding: 0,
              border: 'none',
              cursor: 'pointer',
              ...background(styles[`map+filter_toolbar_highlight/${state}`], u),
            }}
          >
            <span
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: ICON * u,
                height: ICON * u,
                transform: 'translate(-50%, -50%)',
                backgroundColor: rgba(icon),
                WebkitMaskImage: url,
                maskImage: url,
                WebkitMaskSize: '100% 100%',
                maskSize: '100% 100%',
              }}
            />
          </button>
        );
      })}
    </div>
  );
};
