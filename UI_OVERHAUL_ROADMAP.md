# TCG Life 2.0 — Immersion Overhaul Roadmap

A persistent plan for the redesign. Update the checkboxes and notes as phases land.

All phases ship together in the 1.0.0 release; the 0.114.0–0.124.x changelog numbers were working versions.

## Design direction

- **Feel:** a premium collector room, not a web dashboard. Card art leads; chrome stays quiet.
- **Default Midnight tokens:** background `#101217`, surface `#1B1F27`, elevated `#292F39`, border `#383E49`, accent `#E8B86D`, text `#F3F0E9`, positive `#72C69C`, negative `#E57C7C`.
- **Type:** Outfit for headings, Inter for body. Both bundled locally through `@fontsource` for offline builds.
- **Icons:** `lucide-react` SVG icons through `src/ui/icons.tsx`. New UI uses these; existing emoji remain on legacy screens until those phases migrate them.
- **Themes:** all ten palettes stay. Tokens drive every new surface, never hard-coded colours.
- **Motion:** short, purposeful feedback. Respect `prefers-reduced-motion`. Keep existing sound settings.

## Codebase audit — reuse and refactor

### Reuse as-is (do not rewrite)
- React 18 + TypeScript + Vite, Zustand store, Hono API, SQLite save (`data/tcglife.db`).
- Route hub architecture and legacy hash mappings: Collection, Market, Inventory, Events, Deals, TCG modes.
- Progression gates and lock logic in `src/App.tsx` (`NAV`, `locked`, `goalProgress`).
- Card image fallback chain in `CardImg` (printed URL → derived pokemontcg URL → Scrydex → retry) and catalog boot repairs.
- Foil renderer and printing database (`src/foil/`); fixed neutral tilt at rest.
- Pack ceremony, battle engine/animation system, prize picker, energy SVG icons, reduced-motion guards.
- Audio system, theme storage, density storage, tutorial, changelog system, installer checks.

### Reuse with new skin in Phase 1
- App shell (`src/App.tsx`): replace long sidebar with compact rail + contextual sub-nav + new HUD; keep all route guards and notifications.
- Top bar: keep DayClock logic and hover roll breakdown; rebuild markup with new tokens/icons.
- Notifications bell: keep fetch/mark-read logic; restyle panel and icons.
- Toasts: keep store toast state; render through the new ToastStack.
- Shared CSS: keep `src/styles.css` loaded and override with modular `src/styles/ui.css`. Future phases split modules out gradually.

### Refactor in later phases
- **Phase 2:** `Home.tsx` (790 lines) — replace stats-first dashboard with illustrated collector room + side activity panel.
- **Phase 3:** `Collection.tsx`, `Binders.tsx`, `SetDetail.tsx`, `Wishlist.tsx`, `CardDetail.tsx`, `CardImg` wrapper — premium gallery, tilt, full-screen inspect, binder page turns.
- **Phase 4:** `Packs.tsx`, `PackOpening.tsx` — shelf/inspection/desk theatre, rarity lighting and summaries. Preserve `po-*` ceremony classes and logic.
- **Phase 5:** `Grading.tsx`, `Trade.tsx` — grading workstation and face-to-face negotiation using existing condition/trader data.
- **Phase 6:** `Deals.tsx`, `PawnShop`, `YardSales`, `LocalDeals`, `FleaMarket`, `BidBay`, `EstateSales`, `LiveShopping`, `Auction`, `Buylist`, `Market`, `Forum`, `EventsHub`, `Calendar`, `Convention`, `CardShows`, plus Town hub.
- **Phase 7:** `Inventory.tsx` (1,805 lines), `StorageUnits.tsx`, `Shop.tsx` (3,081 lines), `Resale.tsx`, `ShipBay.tsx` — immersive storage/office with efficient bulk tables retained.
- **Phase 8:** `Tcg.tsx`, `TcgBattle.tsx` (2,364 lines), `TcgEvents.tsx`, `TcgTournament.tsx`, `PackBattles.tsx`, `Stream.tsx` — lobby, arena, broadcast studio.
- **Legacy CSS:** dozens of per-screen blocks in `styles.css` (5,073 lines). Move each into `src/styles/<area>.css` when its screen is redesigned. Never do a big-bang rewrite.

### New shared primitives (Phase 1)
- `src/ui/icons.tsx` — typed Lucide icon map.
- `src/ui/components.tsx` — Button, IconButton, Tabs, Tooltip, Input/Select/Textarea, Dialog, Drawer, ProgressBar, Spinner, LoadingState, EmptyState, Card, ContextMenu, StatTile, Badge.
- `src/ui/ToastStack.tsx` — reusable toast stack.
- `src/ui/Notifications.tsx` — reusable notification list used by the HUD bell and the Home mailbox.
- `src/styles/ui.css` — design-system tokens, shared components, app shell, rail, contextual sub-nav, HUD, mobile nav, immersive mode, Town/Profile base styles.
- `src/styles/home.css` — Phase 2 collector room scene, hotspots, side panel, ledger and mailbox styles.
- `public/home/collector-room-opt.jpg` — painted collector room used as the Home stage, with object crops for the mobile picture-card grid.
- `src/ui/CardInspect.tsx` — Phase 3 full-screen card inspector shared by the Collection gallery, Binder pockets, Set detail cards and Wishlist rows.
- `src/ui/PackArt.tsx` — Phase 4 shared pack and product art with product photo, set logo, set symbol and package icon fallback.
- `src/styles/collection.css` — Phase 3 Collection hub tabs, gallery, showcase shelf, binder shelf, open binder book, inspector, Sets gallery/detail, Wishlist hunt board and Card details sheet styles.
- `src/styles/packs.css` — Phase 4 Pack Shop and Pack Opening styles, scoped under `.pk-shop` and `.pk-opening`, plus theme-aware ceremony stage styles.
- `src/styles/grading.css` — Phase 5 grading workstation styles, scoped under `.gd`.
- `src/styles/trade.css` — Phase 5 Trading Post negotiation styles, scoped under `.tr`, plus the shared stance chip used by the card trade panel.

### Phase 1 review fixes
- Notification panel now portals to `document.body`, so `position: fixed` is measured from the viewport instead of the HUD and the panel no longer clips off the right edge.
- Removed the remaining lock/unlock toast emoji; all new UI copy uses plain text and Lucide icons.
- Mobile bottom-nav labels shrink slightly so "Collection" fits without an ellipsis on small phones.

### Phase 3 notes
- The Collection gallery, showcase shelf, full-screen card inspector, binder shelf, open binder book, Sets gallery, Set detail, Wishlist hunt board and Card details sheet are built on the design system and use `src/styles/collection.css`.
- Card foil still renders at the fixed neutral tilt. The old pointer tilt stays removed; the gallery uses card lift and glow only, and card art still uses the `CardImg` fallback chain.
- The old binder CSS block (`.binder-*`, page-turn keyframes and cover styles) was removed from `src/styles.css`. Legacy `.card-grid`, `.filter-row` and shared collection classes remain because other screens still use them.
- Review pass added tap-to-move for binder pockets (a touch-friendly alternative to drag-and-drop), keyboard-openable pockets and grouped toggle controls, error/retry states for the binder shelf and detail, and shared scroll lock and focus trapping for the inspector and drawer.
- `SetDetail.tsx` now has the restyled Sets gallery and Set detail page with hero stats, progress, filters, density switch, missing silhouettes, completion panel and `CardInspect` wiring.
- `Wishlist.tsx` is restyled as a hunt board with hero stats, filters, restyled rows with inline target and agent editors, Inspect buttons and the Agents panel; player-visible emoji were replaced with Lucide icons.
- `CardDetail.tsx` now uses a portal-based wide sheet (full screen on phones) with focus trap, Esc and backdrop close, focus restore, restyled sections and accessible history range buttons; toasts and overflow menus stay above the sheet.
- `CardInspect` now opens from Set detail cards and Wishlist rows, and its Full card details action opens the card sheet.
- Review pass turned Set tiles into real links, shared the inspector focus trap with `useFocusTrap`, fixed focus return from Wishlist editors and from the inspector-to-sheet handoff, fixed Escape order with the overflow menu, rejected invalid target prices, and enlarged phone touch targets.

### Phase 4 notes
- `Packs.tsx` now uses a counter-style hero with the till, gift-with-purchase panel, daily deals and history board; the toolbar has icon search, sort, era and set controls, and the shelves use PackArt with price, value and stock details. All existing buy, quote, gating and data calls are kept.
- `PackOpening.tsx` opens on a rip-room desk with sealed inventory, boxes in progress and a scrollable buy-sealed list. The ceremony header, controls, pack tear, reveal, promo and summary stages use the new styles while keeping the existing `po-*` state, timing, handlers and summary data.
- Player-visible emoji in these screens were replaced with Lucide icons (`crown`, `eye`, `flame`, `ghost`, `zap` were added to the icon map). Shop filters are real buttons with `aria-pressed`; the till and ceremony controls remain native buttons.
- `packs.css` uses the existing theme tokens for all ten themes, fixes the pack stage footer layer so hint text and the Tear it open button stay readable, and adds 320px rules for one-column shop/desk layouts, touch heights and no horizontal overflow. Reduced motion turns off the new stage motion.
- Review pass removed the old Pack Shop CSS block from `styles.css` while keeping the shared Stream lot picker and Inventory sealed-thumb rules. Legacy shared `po-*` rules remain for Pack Battles and shared components.
- Review pass added a listbox role to shop shelves, restored visible focus rings on shelf cards and pack group labels, enlarged phone shelf purchase and quantity controls, reset `PackArt` fallback state when a product art URL changes, and extended reduced-motion rules to the remaining pack sheen, torn wrapper, shockwave and binder sleeve effects.
- Review check covered the Pack Shop top/floor, Pack Opening idle/tear/reveal/summary, desktop and 320px widths, and the light theme in the preview; test pulls were made on the preview copy and the copy was restored from backup afterward.

### Phase 5 notes
- `Grading.tsx` is now a lab workstation: a hero with the net result and gem rate, a totals strip, rush/backlog banner, candidate bench, pending queue, service ROI, grade distribution with the service tier list, and graded sales. All existing grading maths, search/sort/rush filter, submit flow, `SlabCard` thumbnails and the `GradeRevealModal` ceremony are kept.
- `Trade.tsx` is now a face-to-face negotiation scene: a hero and totals strip, shared `Tabs` for Offers, Traders and Ledger, offer cards with both sides of the swap, fairness meter and haggle slider, a trader roster beside the negotiation table, a binder browser, an offer builder, reply bubbles and ledger/log rows. Trade APIs, `ARCH_LABEL` and `StanceChip` (also used by `CardTradePanel`) are kept.
- Player-visible emoji in both views were replaced with Lucide icons (`microscope`, `scale`, `factory`, `receipt`, `inbox` and `history` were added to the icon map). Trader avatars from the server data are mapped to typed icons instead of emoji.
- Legacy grading and trade CSS blocks were removed from `src/styles.css`. The legacy `.trade-trader` rules stay for `CardTradePanel`'s inline trader picker, and `.trade-bubble` stays for shared reply bubbles on other screens; shared `seg-bar`/`seg-item` stays for other views.
- Checked in the preview at 1250×820 and 320px widths, in Midnight and Daylight, with focus rings on candidate names and no horizontal overflow. Screenshots are in `screenshots/` as `before-*-5.0.png` and `after-*-5.0.png`.
- Review pass: made the trader binder a keyboard-focusable group, added progressbar and haggle value text for screen readers, added labels to offer articles, moved ROI tone classes into the grading module, removed unused `.tr-tag.is-bad` and the extra `gd-bench`/`is-live` classes, removed a dead trader refresh call, and enlarged phone offer chips, haggle sliders and busy-button feedback.

## Phase tracker

- [x] **Phase 1 — Global design system, shared components, navigation and HUD**
  - [x] Bundled Outfit + Inter fonts and Lucide SVG icons.
  - [x] New Midnight design tokens; softer borders/shadows; grid background removed across themes.
  - [x] Reusable component primitives and CSS module `src/styles/ui.css`.
  - [x] Compact primary rail: Home, Town, Collection, Market, Business, Play, Profile.
  - [x] Contextual sub-navigation preserving hub routes, gates and deep links.
  - [x] Global HUD: Cash, net worth, game day + clock + progress, notifications, settings, theme toggle, immersive toggle.
  - [x] Mobile bottom navigation + scrollable sub-nav.
  - [x] Immersive layout option for gameplay screens (TCG, Pack Battles, Pack Opening).
  - [x] Town hub landing and Profile hub landing (functional Phase 1 versions; deeper visuals come in later phases).
  - [x] New icon/restyled notification panel and toast stack.
- [x] **Phase 2 — Collector room Home** (interactive desk, bookshelf, cabinet, shelves, computer, mail, trophies, calendar; compact activity panel).
  - [x] `src/views/Home.tsx` rebuilt around a painted collector room with eight keyboard-accessible hotspots aligned to the objects in the scene, hover glow and tooltips.
  - [x] Display cabinet shows real favorites, graded cards and top cards inside the glass door via `api.inventoryLight()` and `CardImg noZoom` (fallback chain and foil preserved); shelf/trophy/calendar labels use live counts.
  - [x] Compact side panel for Today, Upcoming events, trade offers, deliveries/grading returns and one live opportunity, plus first-move steps for new saves.
  - [x] Mailbox drawer reuses `NotificationList` for real notifications and `api.gradingPending()` return counts.
  - [x] Financial stats, net worth split, weekly chart, market watch, digest, best pull, best flip, gainers, trophy shelf, releases, activity and TCG links kept in the tabbed ledger below the room.
  - [x] Mobile layout uses a two-column picture-card grid cropped from the room art with no horizontal overflow; `prefers-reduced-motion` turns off room and hotspot motion.
  - [x] Roadmap room evolution hook (`data-stage`) and dynamic cabinet/shelf content; deeper room upgrades belong to later phases.
- [x] **Phase 3 — Collection gallery, binders, card inspection** (gallery, binders, full-screen inspect, Sets, Set detail, Wishlist and Card details sheet landed).
  - [x] Premium Collection gallery with showcase shelf of favorites, graded slabs and top values; filters, set grouping, streaming, prices and owned badges kept.
  - [x] Shared full-screen `CardInspect` viewer with large art, value and details button, arrow-key browsing, Esc close, focus trap and focus restore; opens from gallery tiles, showcase cards and binder pockets.
  - [x] Binder shelf and open-book redesign with cover stock picker, spine colours, ring spine, page-turn animation and Left/Right arrow keys; drag-and-drop moves/swaps, remove and add-card drawer kept and the drawer uses the shared Drawer.
  - [x] Collection hub tabs moved to the shared Tabs component with Lucide icons; old binder CSS removed from `styles.css`.
  - [x] All ten themes checked through tokens; `prefers-reduced-motion` turns off gallery hover lifts, page turns and cover sheen; fixed neutral card foil kept.
  - [x] Restyle SetDetail, Wishlist and the CardDetail modal to match the new gallery; wire the full-screen inspector into Sets/Set detail, Wishlist and Card details.
- [x] **Phase 4 — Pack shop and opening showpiece** (shelf art, inspection, rarity lighting, summaries, quick/bulk open).
  - [x] Pack Shop hero, till, gift/deals/history panels, toolbar, shelves and PackArt fallback restyled in `Packs.tsx` and `packs.css`; logic and buy flow kept.
  - [x] Pack Opening rip-room desk with sealed inventory, boxes in progress and scrollable buy-sealed list.
  - [x] Sealed pack, reveal, promo and summary stages restyled with theme-aware rarity lighting; existing `po-*` ceremony classes, timing and logic kept.
  - [x] Responsive 320px layouts, touch targets, reduced-motion rules and shared `PackArt` in place.
  - [x] Existing reveal/bulk controls kept; no new quick-open or API behavior added in this phase.
- [x] **Phase 5 — Grading workstation and trader negotiation scenes**.
  - [x] Grading workstation hero, totals, rush banner, candidate bench, pending queue, service ROI, grade distribution/tiers and graded sales restyled; search, sort, rush filter, submit flow and reveal ceremony kept.
  - [x] Trading Post negotiation hero, totals and shared Offers/Traders/Ledger tabs; offer cards, fairness meter, haggle slider, trader roster, binder browser, offer builder, replies and ledger restyled; trade logic and APIs kept.
  - [x] Player-visible emoji replaced with Lucide icons; trader avatars mapped to typed icons. Legacy grading/trade CSS removed from `styles.css` while shared `.trade-trader` and `.trade-bubble` remain for other callers.
  - [x] 320px layouts, touch targets, focus rings, reduced motion and theme tokens verified in preview.
  - [x] Review pass: keyboard-focusable trader binder, screen-reader meter and slider values, larger mobile sliders and offer chips, and dead code cleanup.
- [x] **Phase 6 — Town and physical locations; polished online apps** (Deals venues, BidBay, LocalDeals, forum, live shopping, events/conventions).
  - [x] Town hub and Deals hub restyled with illustrated location cards, typed venue icons, a gated venue bar and a next-unlock progress strip; existing hashes, gates and venue order kept.
  - [x] Deals venues restyled: Pawn Shop, Yard Sales, Local Deals, Flea Markets, BidBay, Estate Buyouts and Live Shopping use new scoped scene layouts; trade, bid, haggle, dig, timer and reveal logic kept.
  - [x] Market hub, Marketplace, Auction House and Buylist restyled with price desk, radar, auction stage and counter; buy, bid, consign and sell logic kept.
  - [x] Community forum and Events restyled: board hero, standing strip, shared tabs, month calendar with agenda, convention floor and Card Shows organizer; routes, data and actions kept.
  - [x] Player-visible emoji replaced with typed Lucide icons; legacy CSS for these screens removed from `styles.css` and `ui.css`; new scoped modules use theme tokens, focus rings, reduced motion, touch sizes and 320px layouts.
  - [x] Checked in preview at 1250 and 320 widths in dark, with light-theme checks on Town, Local Deals, Forum and Calendar; no horizontal overflow or console errors.
- [x] **Phase 7 — Inventory, storage, shipping, business management** (visual storage/office, keep table and bulk tools).
  - [x] Inventory hub and Inventory restyled as a stockroom with shared tabs, hero stats, a shelf capacity strip, scoped tables and restyled bulk, grading, authentication, supplies and insurance dialogs; data and APIs kept.
  - [x] Raw cards default view groups identical copies into a card gallery with art, value, P/L, cost and status on each tile, and opens a full-width copy list below the grid; picking, search, sort, compact and list views, by-set view and bulk actions kept.
  - [x] Storage & Auctions restyled with progress bar capacity meters, locker tiers, overflow policy, vault rider, auction cards, haul sorting and history; policy and auction logic kept.
  - [x] Card Shop restyled as a storefront and back office with hero stats, Floor/Products/Money/Office/Chain tabs, lease chooser, cases, pickers, P&L, tax, property, finance, bulk, repacks, bags and staff; bag reveal uses the shared Dialog.
  - [x] Resale Desk and Ship Bay restyled with office heroes, shared tabs, ledger tape, deal cards, shelf flips, section panels and a shared Dialog with pressed-state choices for shipping; gates and routes unchanged.
  - [x] Player-visible emoji replaced with typed Lucide icons; legacy CSS removed from `styles.css`; new scoped modules use theme tokens, focus rings, reduced motion, touch sizes and 320px layouts.
  - [x] Checked in preview at 1250 and 320 widths in dark, with a light-theme check on Storage; no horizontal overflow or console errors.
  - [x] Review pass: fixed focus trapping in the shared Dialog, signed value display on Inventory and Resale, Ship Bay icon matching, clickable tray hover, and removed unused CSS, hooks and icons.
- [x] **Phase 8 — TCG lobby/arena, Pack Battles, streaming studio** (keep battle rules, inspect-only actions, prize picker, energy icons, reduced motion).
  - [x] TCG lobby, events and tournament tabs restyled with shared tabs, weekly event cards, deck pickers, active tournament facts, bracket and result panels; hashes, data and flow kept.
  - [x] TCG Battle restyled: hub header, deck builder, ranked ladder and history plus full-screen arena, HUD, hand fan, inspect panel, coin flip, setup prompts, log and menu drawers, result sheet and prize picker. Battle rules, blocked inspect attacks, energy icons and effect classes kept.
  - [x] Pack Battles and the streaming studio restyled with hero stats, two-step setup, gold duel slip, ceremonies, bracket and chat; studio broadcast desk, live on-air bar, lot picker, chat, sponsors, analytics and history. Duel, tournament, stream, break and lot logic kept.
  - [x] Player-visible emoji replaced with typed Lucide icons; legacy CSS removed from `styles.css` (shared mobile app rules and base energy icon kept); new scoped modules use theme tokens, focus rings, reduced motion, touch sizes and 320px layouts.
  - [x] Checked in preview at 1250 and 320 widths in dark, with a light-theme check on Stream; checked arena setup, inspect panel, blocked attacks, menu/log drawers and a live stream room in a scratch save copy; no horizontal overflow or console errors.
- [x] **Phase 9 — Animation, sound, accessibility, performance and final polish**.
  - [x] Restored shared motion keyframes for screen changes, dialogs, toasts, the pack ceremony, the day clock and the trophy shelf; added a Reduce motion switch that follows the system setting until changed.
  - [x] Added a header sound toggle, soft toast cues, a Test sound button and a Settings Motion panel; reduced motion also skips Pack Battles and Pack Opening reveal timers.
  - [x] Added a skip link, route focus and scroll reset, a screen-reader route announcer, keyboard-openable day clock, pressed-state theme and pace buttons, and a real button for the Filter chip.
  - [x] Replaced remaining player-visible emoji in Settings, Tutorial, Academy, Achievements, Portfolio, Pull History and the sell-door rows with typed icons; card and pack images decode asynchronously.
  - [x] Checked Settings at 1250 and 320 widths, theme and motion toggles, sound toggle, route focus, screen animation, day-clock keyboard open and Escape close, and console output; no horizontal overflow or errors.

## Guard rails for every phase

- Do not change API action shapes, DB schema or save semantics without a migration plan.
- Do not modify `data/tcglife.db` in tests; use `tmp/save-copy.mjs` copies.
- Preserve all ten themes, foil legality rules, card image fallback and boot repairs.
- Keep `CHANGELOG.json` entries short and simple; bump `package.json` on every player-visible change.
- Run `npm run typecheck`, `npm run build`, `npm run check:changelog`; run `npm run check:tcg` and `npm run check:battle` for battle-affecting work.
