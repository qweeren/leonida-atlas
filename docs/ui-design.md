# GTA VI pause map UI: design document

What the pause menu's **Map** tab looks like and how it behaves, written down from what this
project has confirmed. Every value below comes from one of three sources, tagged in the text:

| Tag | Source | Trust |
|-----|--------|-------|
| **[D]** | Game data in the dump: UI prefabs (RBF0 in `data.rpf`), style sheet PSO `1c33f000`, font map PSO `01b356000`, minimap config `1c2fb000`, blip styles `1c2b9000`, text table `data.rpf@19be010`, shader cache `shaders.rpf`, exe parser metadata | Authoritative |
| **[R]** | Measured in the running game: VODKA pass recorder (constant buffers) and F6 captures (`work/vodka/capture-ui`, 1080p output, map target 3840x2160) | Authoritative for runtime values |
| **[C]** | Owner's screenshots in [`reference/ingame/`](../reference/ingame/README.md) | Comparison only; no value is taken from them |

Anything not confirmed by [D] or [R] is listed under [Open items](#9-open-items) and is not
specified here. The app's own controls (layer panel, map index blade, GPS buttons, lucide icons)
are placeholders and not part of this design.

---

## 1. Units and screen space

- **UI unit:** the game draws its UI on a **2160-line** canvas. The game outputs 1920x1080 and
  renders the map, labels and blips into a 3840x2160 target, so 2160-line units apply directly. [R]
- **Viewboxes:** each screen region is a viewbox scaled to fit the screen with the default stretch
  `STRETCH_TYPE_UNIFORM` (enum: NONE 0, FILL 1, UNIFORM 2, UNIFORM_TO_FILL 3, DYNAMIC 4). [D]

  | Viewbox | Size (units) | Anchor | Holds |
  |---------|-------------|--------|-------|
  | `VB_TopCenter` | 3840 x 480 | top centre | header tabs |
  | `VB_TopLeft` | — | top left | clock (`PRE_Clock`) |
  | `VB_LeftSide` | 2112 x 2160 | top left | map index / filter rail |
  | `VB_Center` | 2409 x 2160 | centre | tooltip card (`PAN_Center` 2160 wide) |
  | map cursor canvas | 3840 x 2160 | centre | crosshair |

- **Gradient angle:** Scaleform `Rotation` 0 runs top→bottom, -90 runs left→right
  (CSS angle = 180 + Rotation). Strokes are inset. [D]

## 2. Colour

### 2.1 UI tokens (style sheet `1c33f000`, default size class `7c3938a2 = 1`) [D]

| Token | Value | Used by |
|-------|-------|---------|
| Panel ink | `#20202c` | card, header bar, filter rail backgrounds and strokes; label strokes |
| Text neutral | `#e6e6e6` | body text, inactive tabs, district/landmark labels |
| Text bright | `#f9f9f9` | subheaders, filter rail icons and highlight |
| Theme accent | `#fd8ab4` | active tab, active tab underline |
| Selected icon | `#111111` | filter rail icon on its selected (white) highlight |
| White | `#ffffff` | city, town, county, region label fill |

### 2.2 Map label colours (`1c2fb000` table `b798585d` → style `78807d00`) [D]

| Category | Fill | Stroke |
|----------|------|--------|
| state | `#e6e6e6` @ 0.5 | `#20202c` @ 0.5 |
| county, city, region | `#ffffff` | `#20202c` |
| town | `#ffffff` | `#313131` |
| district, landmark | `#e6e6e6` | `#20202c` |
| ocean, waterway | `#aedbf2` | `#2f5c73` |
| island | `#7add95` | `#006c4d` |

Each category also has a **dim** style (`250eb718`): fill `#64687e` (water `#576b83`, stroke
`#1b1e2c`), stroke `#1b1d27`. When the game picks it is open (item 5).

### 2.3 Map palettes (`data\01c2a9000.pso`) [D]

Four themes: **night**, **day**, **radarNight**, **radarDay**. Each is a palette table of rows x
10 columns, plus fog colour and fog tint:

| Theme | Fog colour | Fog tint |
|-------|-----------|----------|
| night / radarNight | `#060514` | `#394890` |
| day / radarDay | `#131830` | `#42486a` |

The mesh's vertex colour picks the column (`COLOR1.r · 26`); the draw's constant buffer holds the
row. Periwinkle buildings at night are the palette, not lighting. [D][R]

### 2.4 Blip colours [D]

Each blip style's `Color` is a palette key (blip style table `ef169b6900000102`). Colours in use
across the 480 extracted places: `#d9e6f9`, `#ffdad5`, `#9eb6f4`, `#f9f9f9`, `#77d777`,
`#ffd464`, `#c6a0f7`, `#22e8cd`, `#5ecdff`, `#d8303a`, `#111111`.

## 3. Typography

### 3.1 Fonts [D]

From the Scaleform font library `gfxfontlib_efigs` (extracted by `pipeline/extract_fonts.py`).
Styles name fonts as `$fontN`; the font map PSO `01b356000` resolves them and gives each its bold
pair:

| Slot | Regular | Bold pair |
|------|---------|-----------|
| `$font0`, `$font1`, `$font12` | `gta_art_deco_regular` | `gta_art_deco_bold` |
| `$font11` | `gta_art_deco_condensed_bold` | — |
| `$font13` | `gta_art_deco_bold` | — |
| `$font16` | `gta_art_deco_condensed_heavy` | — |
| `$font3`, `$font19` | `pricedown` | — |
| `$font14` / `$font15` | `robin_pro_bold` / `robin_pro_regular` | — / `robin_pro_bold` |
| `$font17`, `$font18` | monospaced Art Deco regular / condensed bold | — |

The map UI uses only the **GTA Art Deco** family.

### 3.2 Text styles (struct `817f7129`) [D]

Line advance = (font ascent + descent) × size + leading.

| Style | Font | Size | Tracking | Leading | Lines | Colour |
|-------|------|------|----------|---------|-------|--------|
| `HEADER_TAB_ACTIVE` | condensed bold | 64 | 0.5 | -15 | 1 | `#fd8ab4` |
| `HEADER_TAB_INACTIVE` | condensed bold | 64 | 0.5 | -15 | 1 | `#e6e6e6` |
| `MENU_SUBHEADER` | condensed bold | 72 | 0.6 | -16 | 1, ellipsis `…` | `#f9f9f9` |
| `MENU_TEXT_NEUTRAL_ENABLED` | regular (bold pair) | 52 | -0.2 | 9 | wrap | `#e6e6e6` |
| `HUD_TOOLTIP_CARD_TEXT` | regular (bold pair) | 52 | -0.2 | 9 | wrap | `#e6e6e6` |
| filter icon highlight | condensed bold | 52 | 0.9 | -12 | 1 | per state |

Map labels (stroke drawn outside the glyphs, `Thickness` units):

| Category | Font | Size | Tracking | Stroke | Wrap |
|----------|------|------|----------|--------|------|
| state | regular | 176 | 44 | 2 | yes |
| county | condensed heavy | 112 | 1 | 6 | yes |
| city, region | bold | 88 | 0 | 6 | no |
| town | bold | 64 | 0 | 9 | no |
| district, landmark | bold | 52 | 1 | 9 | yes |
| ocean | regular | 52 | -1 | 9 | yes |
| island | regular | 52 | -1 | 9 | no |
| waterway | regular | 46 | -1 | 9 | yes |

### 3.3 Case [R]

No style field sets case and every font has lowercase, yet the captures draw these in **capitals**:
header tabs, tooltip card title, county and state labels, and the prompt list. City, town, district
and smaller labels are drawn as written. The capitals come from game code or the label element.

### 3.4 Text markup [D][R]

- `~n~` line break.
- `~b~` toggles the style's bold pair (`gta_art_deco_regular` → `gta_art_deco_bold`), same colour.
  Confirmed in F6 runs 4296–4298 (Pay 'n' Spray card).
- `~BLIP_STYLE_*~` draws an inline blip icon (seen in game; not yet used by a description we show).
- `~INPUT_FRONTEND_LB~` / `RB` etc. draw input icons (rendered by game code).

## 4. Screen anatomy

```
┌──────────────────────────────────────────────────────────────────────┐
│ clock         [Tab]  JASON & LUCIA   MAP   BRIEF   PROGRESS  [Q]  cash│  header (VB_TopCenter)
│                                  ‾‾‾                                  │  pink underline on MAP
│ ┌──┐                                                                  │
│ │▣ │  filter                                                          │
│ │▣ │  rail          map (3D / 2D)  ·  labels  ·  blips                │
│ │▣ │  (VB_LeftSide)        ╋ cursor ──► ┌──────────────────┐          │
│ │▣ │                                    │ TOOLTIP CARD      │         │
│ │▣ │                                    │ description …     │         │
│ └──┘                                    └──────────────────┘          │
│                                      prompt list (RECENTER / 2D VIEW …)│
└──────────────────────────────────────────────────────────────────────┘
```

Screens: `SCRN_Main` (`data.rpf@11ed2000`) > `SFZ_Tabs` (header) and `SUB_Map` > `SFZ_Map_Main`;
map tab body `map_scripted/screens/map_scripted_tab_map`; overlay `map_scripted_overlay`
(`11ed8000`). [D]

## 5. Components

### 5.1 Header tabs [D]

`SCRN_Main > SFZ_Tabs > VB_TopCenter` (3840 x 480, top centre).

- `GRD_HeaderTabs_Container`: top margin 56, 3840 x 368.
- `RECT_Header_Background`: `HEADER_TAB_GROUP_BACKGROUND_GRADIENT` — `#20202c` 1.0 → 0.8,
  top→bottom, 3-unit `#20202c` stroke; margins -4 left/right, Y offset -240, so it spans
  -184..184.
- `PRE_Header_Tabs > GRD_TabGroup`: columns `* | 64 | 90 | tabs | 90 | 64 | *`, centred.
  `STACK_TabGroups`: horizontal, padding 80, max width 2492.
- Each tab: `TXT_Tab` (`HEADER_TAB_ACTIVE` / `_INACTIVE`) over `RECT_Underline`, 3 units high at
  the bottom, `DIVIDER_THEME_GRADIENT_CENTRAL` (`#fd8ab4`, alpha 0 → 1 at 0.46–0.54 → 0,
  left→right). `IMG_New_Item` hidden.
- Tabs, in order: `PLYRM_TAB_CHAR` "Jason & Lucia", `PLYRM_TAB_MAP` "Map", `PLYRM_TAB_BRIEF`
  "Brief", `PLYRM_TAB_PROG` "Progress". `InitialTab` 1 = Map.
- `ICON_Left` / `ICON_right`: input icons `~INPUT_FRONTEND_LB~` / `RB` (Tab / Q on PC).

Measured residual against the captures [R]: ~15 more units between tabs (ink gaps 96–97 vs 82) and
the active underline ~19 units lower than the data alone gives; the cause is not in the UI data.

### 5.2 Filter rail (map index, collapsed) [D]

`SUB_Map > SFZ_Map_Main > VB_LeftSide` (2112 x 2160, top left).

- `PRE_Map_Index`: left 64, top/bottom 56, 1008 x 2048. `GRD_Index_Content` rows: header (auto,
  min 148), 16, rest. `GRD_FilterToolbar_and_List` left margin -26.
- `RECT_Filter_Background`: `BLADE_PANEL_BACKGROUND_GRADIENT` — `#20202c` 1.0 → 0.8 at -79°,
  3-unit stroke; shown only while the index is closed.
- `SP_Filter_Toolbar`: margins 16 top/bottom, padding 16.
- Item `map_scripted/controls/filter_toolbar_item`: 148 x 96, columns `26 | * | 26`.
  `RECT_Tab_Selected_Highlight` and `IMG_Tab_Icon` (centred, 64 x 64 `blip_index_*` sprite).
- States, from the conversions `map+filter_toolbar_highlight` / `_icon_highlight` (PSO `1c330000`):

  | State | Highlight | Icon |
  |-------|-----------|------|
  | `eae4e11a` default | none (`#f9f9f9` @ 0) | `#f9f9f9` |
  | `d54a5b42` selected | `#f9f9f9` 1.0 → 0.2 at -71°, 3-unit `#f9f9f9` stroke | `#111111` |
  | `c97b06e0` (not seen in captures) | `#f9f9f9` 0.3 → 0.1, no stroke | `#f9f9f9` |

- Item list and order are script data (`UiMapDataProvider._tabs`); the captures [R] show:
  personal, story, opportunities, activities, exploration, vehicles, weapons, customization, food.

### 5.3 Tooltip card [D]

Prefab `map_scripted/controls/tooltip_card`, placed by `map_scripted_tab_map`:
`VB_Center` 2409 x 2160 > `PAN_Center` 2160 wide > `GRD_CenterSplit` columns 1.3 : 1; the card sits
left-aligned in column 1, vertically centred. On console the cursor is fixed at screen centre, so
this places the card right of the cursor.

- **Frame:** width 1072 (`TOOLTIP_CARD_LAYOUT_PARAMS`). Background
  `TOOLTIP_CARD_HORIZONTAL_GRADIENT`: `#20202c` 1.0 → 0.7 left→right, 3-unit `#20202c` @ 0.3
  stroke.
- **Card variant `PRE_ToolTipCard`** (place has a description): columns `40 | * | 40`; `SP_Tips`
  margins 20 top/bottom.
  - `GRD_Tip_Header` (bottom 8) > `TXT_Header`: `MENU_SUBHEADER`, bottom -12, capitals [R].
  - `TXT_Info`: `HUD_TOOLTIP_CARD_TEXT`, top 8, bottom 4, max height 860.
  - `SP_Additional_Items` (info rows): `info_additional` item, 64-unit icon +
    `MENU_TEXT_NEUTRAL_ENABLED`.
  - `SP_Info_Labels` (footer): `info_label_banner`, label left / value right,
    `TOOLTIP_INFO_ITEM_TEXT_NEUTRAL_ENABLED`, 3-unit `DIVIDER_LIGHT` under it.
  - `SP_Tooltip_Action_Prompt`: action prompt (e.g. invite).
- **Label variant `PRE_TooltipLabel`** (no description): 1072 wide, `TXT_Label`
  (`MENU_TEXT_NEUTRAL_ENABLED`), 40 margins, max width 960.
- **Content:** title = the place's full name; body = its description label (`<name>_DESC`).
  Full names are chosen by the map menu script's label table (the script that uses `MAP_MENU`).
- **Fade:** `hud/animations/fade_in` / `fade_out` are named by the screen; timing unknown (item 8).

### 5.4 Map cursor [D]

- Prefab `map_scripted/controls/map_cursor`: crosshair `MAP_CROSSHAIR_TEXTURE`
  (`ttdb_ui` id `e4c7da5c5cb2476c`), 256 units on the 3840 x 2160 canvas. Shown in **2D only** and
  only when no blip is hovered.
- Hover cursor type `kHandFinger` / `kHandFingerDimmed` (texture not located, item 2).
- `uiMapCursorBehavior` (exe `0xdf6fdf71`): starts at 1920, 1080; bounds left/right 0.2 / 0.7
  (data), top/bottom 0.25 / 0.75 (exe defaults); `PanSpeed` 0.7. Motion inside the bounds is
  item 1.

### 5.5 Blips [D][R]

- **Style:** blip style table `ef169b6900000102`, key `joaat("blip_style_<name>")`, with a
  parent chain. Components: sprite, `Color` palette key, legend text, base scale `bc99cbff`
  (e.g. 0.9 for stores, plus 5 per-map override floats), scale ramp `3b62c448` (e.g. 0.7 → 1.0
  between 20 and 85; driver unknown, item 4).
- **Size:** screen height / `BlipSizeRatioHD` 40 (PauseMap view) × sprite Size / 64 × base scale.
  A store body measures 45 px at 2160 lines, matching the formula. [R]
- **Three zoom states** per style band `pip = [hideBelow, dotBelow]` (base style 0.1, 0.4): icon
  above `dotBelow`, dot between, hidden below `hideBelow`.
- **Dot:** `blip_store_pip`, 20 px of the pip's 46 at 2160 lines for every style, i.e. the pip at
  half the unscaled blip size. [R]
- **Badge:** blips with a badge draw `blip_location_bg_tail` (Size 128, so 2x the blip; a pin with
  a tail) behind the icon, tinted with the blip colour. [R]
- **Index icons:** `blip_index_*` (activities, customization, exploration, food, opportunities,
  personal, pip, story, vehicles, weapons).

### 5.6 Map labels [D][R]

- Styles per category from §3.2; positions, names (GXT2) and zoom bands (minimap config
  `11f6827d`, normalised pause-map zoom 0.04–1.2) from data.
- The hovered area's label is drawn at **1.1x** its point size (measured 1.08–1.12x). [R]
- Case per §3.3.

### 5.7 Hovered area outline [R]

- Shape: a **3 px solid white core** with a **7 px glow** each side whose alpha falls linearly
  from 0.37 to 0.09 and then stops, at 2160 lines.
- Level follows the label bands: counties (zoom 0.01–0.045), cities/towns `map_regions_40`
  (to 0.1), neighbourhoods `map_regions_50` (0.1–0.2), none closer.
- Polygons: game shapes `map_regions_20_counties` … `map_regions_90_subneighborhoods`. [D]

### 5.8 Zoom [R]

- Label/blip bands read as `zoom = 0.21 / (metres per pixel at 1080 lines)`.
- The game zooms in fixed **x1.243 steps** (all captured scales are 1.55 m/px × 1.243^n).

### 5.9 Map surface

- **Shaders** (decoded from `shaders.rpf`, RDNA2) [D]:
  - `PS_MinimapDraw`: palette × vertex colour → `ColorTint` mix (weight recorded as 0) → optional
    L0/L1 SH lighting.
  - `PS_MinimapWaterDraw`: no lighting; screen-space texture blend 0.175, dither.
  - `PS_OutlinesRender`: edge > 0.1 from |3·Δnormal + 204·Δlayer-id + depth| over diagonal pairs;
    group 1 outline = 0.6 × colour; groups 2–11 from PSO table `b200de620ab80bea`
    (`2c56582a` day, `c206ef0f` night); then fog-of-war mix.
- **Layer outline ids** (`944e83a1`): water 1, terrain 64, buildings 112, roads 160, rail 208. [D]
- **Recorded constants** [R]:
  - SH on for terrain and buildings only; same in all channels: L0 1.47164, L1 (x, y, z) =
    (-0.06825, -0.76905, 1.15814) in game z-up axes; min 0.95, add 0.1, curve 2.0.
  - Outline pass: width 1.2 px at 2160 lines, blend 0.8, strength 0.3 (PSO `f33f3919`).

## 6. Interaction model

What is confirmed:

- One tab bar; Map is the initial tab. [D]
- Hovering a place shows the card (or label variant) right of the cursor; the crosshair hides while
  a blip is hovered. [D]
- Hovering an area outlines it and enlarges its label 1.1x. [R]
- Zoom moves in x1.243 steps; blips switch icon → dot → hidden and labels show by band. [D][R]
- 2D / 3D toggle exists (`IB_USE2DMAP` / `IB_USE3DMAP`); the crosshair is 2D-only. [D]
- Hotkey items (`uiScreenHotkeyBehavior`): `IB_RESETMAPCAM` (recenter), `IB_USE2DMAP` /
  `IB_USE3DMAP`, `IB_ADD_PLAYER_MARKER`, `IB_WAYPOINT` (set destination), `IB_EXIT`. [D]

### Approved departure from 1:1

Where the console UI anchors something to the screen centre only because the cursor sits there,
the web port anchors it to the mouse instead, keeping the game's offsets: the card sits
`(2160 × 1.3 / 2.3 − 1080)` units right of the mouse, flips left at the screen edge, and stays on
screen.

## 7. Elements defined in data but filled at runtime

These are part of the design, but their content comes from game state or script code:

| Element | Defined in | Filled by |
|---------|-----------|-----------|
| Clock | `SFZ_Tabs > VB_TopLeft > PRE_Clock`, style `OVERLAY_CLOCK` | game time |
| Cash (wallet / bank) | `map_scripted_overlay > STACK_Cash_Counters_Container` (`OBJ_CashBankedCounter`) | player state |
| Prompt list | hotkey items in §6 | native list (prefab not found) |
| Filter rail bands, "new" diamonds, focus prompt | `filter_toolbar_item`, `IMG_New_Item`, `ICN_Prompt_Select` | script |
| Card info rows, footer, action prompt | `SP_Additional_Items`, `SP_Info_Labels`, `SP_Tooltip_Action_Prompt` | script (`002a66000.rsc` holds the specialty strings; link is in bytecode) |
| Card header icon, mission band | tooltip_card | script |

## 8. Reference screenshots [C]

Used only to check the result; see [`reference/ingame/`](../reference/ingame/).

| File | Shows (per file name) |
|------|-------|
| `01-robberies-menu-day.png` | map index open (robberies), day |
| `02-day-2d-shops-badges.webp` | 2D, store badges |
| `03-day-3d-marker.webp` | 3D, player marker |
| `04-night-2d-store-card-slinger.png` | 2D night, store tooltip card |
| `05-night-3d-gps-route.webp` | 3D night, GPS route |
| `06-day-2d-cursor-on-blip.png` | 2D, cursor on a blip |
| `07-day-2d-badge-blip.png` | 2D, badge blip |
| `08-night-3d-airport-blips.png` | 3D night, airport blips |
| `09-night-bar-card-fitzgerald.png` | bar card |
| `10-night-activity-card-rusty-anchor.png` | activity card |

## 9. Open items

Not specified until recorded or decoded (details in [needs-recording.md](needs-recording.md)):

1. Cursor motion and panning inside its bounds.
2. Hover hand cursor texture.
3. Distance tag under a hovered blip ("1.16 mi"): font, size, colour, units rule.
4. What drives the blip scale ramp; which `bc99cbff` slot is the pause map.
5. When labels use their dim style.
6. Label fade and overlap rules at band edges.
7. Hover card fade timing; dot→icon and outline fades.
8. Tab keycap glyphs and the header spacing residual (§5.1).
9. 3D map cursor art (not in the UI data; map_cursor hides the crosshair in 3D).
10. Script-filled card rows (needs the script VM decoded).

## 10. Where it lives in this repo

| Area | Decoder | App |
|------|---------|-----|
| Styles, prefabs, text | `pipeline/extract_ui.py` → `public/data/ui_styles.json`, `ui_text.json`, `map_label_styles.json` | `src/components/uiStyle.ts` |
| Fonts | `pipeline/extract_fonts.py` → `public/fonts` | — |
| Header tabs | — | `src/components/HeaderTabs.tsx` |
| Filter rail | — | `src/components/FilterRail.tsx` |
| Tooltip card | — | `src/components/GameTooltipCard.tsx` |
| Blips | `pipeline/extract_blips.py` | `src/components/BlipsOverlay.tsx` |
| Labels | `pipeline/extract_labels.py` | `src/components/LabelsOverlay.tsx` |
| Area outline | `pipeline/extract_regions.py` | `src/components/AreaOutlineOverlay.tsx` |
| Palettes | `pipeline/extract_palettes.py` | `src/engine/shaders.ts` |
| Zoom | — | `src/engine/gameZoom.ts` |
