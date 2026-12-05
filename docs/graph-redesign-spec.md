# Graph Redesign Spec — questions the graph answers, not nodes it draws

Status: accepted. Layout engine: Cytoscape.js (replaces Sigma.js).
Scope: spec + full build. Home view: Explore (`apps/web/app/page.tsx`).

## Problem

The current canvas is a force-directed hairball: every node looks alike
(image badge, fixed per-type size), every edge looks alike (color by
confidence only), and exploration accumulates up to 300 nodes with no
question framing it. A useful relationship graph must encode meaning in
every pixel and start from a question (ego network), not from the whole
database.

## Conventions used in this spec

- "Loaded graph" = entities/edges fetched into the Explore workspace.
- "Visible graph" = loaded graph after client-side filters.
- Each feature lists **Behavior** (concrete, testable) then **Acceptance**
  (steps a human runs in the app to verify it).

---

## 1. Visual encoding — every visual property means something

### 1a. Node shape + color by type

Behavior:

- Shape mapping (Cytoscape shape names): Person `ellipse`, Organization
  `round-rectangle`, Family `hexagon`, Institution `diamond`,
  Location `triangle`. Unknown labels fall back to `ellipse` in gray.
- Color mapping (unchanged palette): Person `#2563eb`, Organization
  `#7c3aed`, Family `#db2777`, Institution `#059669`, Location `#0369a1`.
- Legend lists each shape + color + type name.

Acceptance:

1. Expand any node with mixed neighbors.
2. Confirm persons render as blue ellipses, orgs as purple rounded
   rectangles, families as pink hexagons, institutions as green diamonds.
3. Confirm the legend matches what is on screen.

### 1b. Node size by importance

Behavior:

- Size derives from degree within the loaded graph:
  `px = clamp(28 + 7 * sqrt(degree), 28, 80)` applied to width and height.
- A pinned node gets a 4px outline ring; selection keeps the existing
  highlight treatment.

Acceptance:

1. Expand a well-connected person to depth 2.
2. Confirm the highest-degree node is visibly largest (a node with 10+
   connections renders at least 1.5x the diameter of a leaf of the same type).
3. Collapse the branch and confirm sizes shrink back (size follows the
   loaded graph, not history).

### 1c. Edge style by relationship, thickness by strength, dash for doubt

Behavior:

- Color by relationship category (`REL_CATEGORIES` in
  `packages/shared/src/taxonomy.ts`): family `#db2777`,
  board `#7c3aed`, employment `#2563eb`, ownership `#b45309`,
  education `#059669`, partnership `#0d9488`, location `#0369a1`.
- Width by confidence weight: verified `3px`, inferred `2px`,
  unconfirmed `1px`.
- Line style by confidence: verified solid, inferred solid,
  unconfirmed `dashed`. (Dash is reserved for doubt — never for categories.)
- Directed relationships (`parent_of`, `reports_to`, `owns`,
  `subsidiary_of`, `member_of`, …) render a target arrow; symmetric ones
  (`spouse_of`, `sibling_of`, …) render no arrows.
- The exact category→color and confidence→width/dash maps live in one
  module (`components/graphStyles.ts`) so canvas and tables agree.

Acceptance:

1. Load edges with mixed types and confidences.
2. Confirm an unconfirmed edge is thin and dashed, a verified edge is thick
   and solid, and family vs employment edges differ in color.
3. Confirm `parent_of` shows an arrow and `spouse_of` does not.

### 1d. Labels appear by zoom level, not all at once

Behavior:

- Node label shows when any of: zoom level >= 1.0, node is selected, node
  is in the highlight set, or node degree >= 5. Otherwise the node renders
  unlabeled.
- Edge labels render only for the selected edge and highlighted-path edges.
- No manual labels toggle; the auto-cap rule (hide above 80 edges) is
  deleted with the Sigma renderer.

Acceptance:

1. Load 30+ nodes, zoom fully out: confirm only hubs/selected nodes show names.
2. Zoom in: confirm labels fade in without any toggle.
3. Select an edge: confirm only that edge shows its relationship name.

---

## 2. Focus — start from a person or org (ego network)

### 2a. Ego root + depth 1–3

Behavior:

- The workspace still opens empty with a prompt (no whole-graph dump).
- Picking a search result sets the ego root and loads its neighborhood at
  the chosen depth. Depth selector offers 1, 2, 3 (the old 1–4 range is
  narrowed; depth 4+ is what makes hairballs).
- Toolbar shows `Ego: <name> · depth N · <visible>/<loaded> nodes`.

Acceptance:

1. Search a name, open it at depth 1: confirm only the person + direct
   connections load.
2. Switch to depth 2 and re-open: confirm second-hop nodes appear and the
   toolbar states the ego name and depth.
3. Confirm there is no action that loads "everything".

### 2b. Click to expand, collapse to prune, pin what matters

Behavior:

- Single click selects (node or edge, never both); background click clears;
  Esc clears (unchanged).
- Expand (button or double-click) adds the node's depth-filtered
  neighborhood and records provenance (unchanged).
- Collapse removes nodes introduced by expanding that node, except the ego
  root, pinned nodes, and nodes also reachable from another expanded node.
- Pin toggle lives in the node inspector. Pinned nodes survive collapse and
  are marked with a ring. Reset clears everything including pins.
- Center-on (existing) is kept.

Acceptance:

1. Expand node A, then from inside A expand node B.
2. Collapse A: confirm B's exclusive nodes leave, shared nodes stay, pinned
   nodes stay.
3. Pin a node, collapse its branch, confirm it stays; Reset, confirm it goes.

### 2c. Layouts you can control

Behavior:

- Three layouts, switchable in the toolbar: `Force` (Cytoscape `cose`,
  default), `Rings` (`concentric` by hop-distance from ego root),
  `Hierarchy` (`breadthfirst`, top-down, for ownership/family trees).
- Layout runs on demand (button) and after expand; never continuously, so
  exploration never jumps under the cursor.
- Dragging a node pins its position until the next layout run.

Acceptance:

1. Load an ego graph, switch to Rings: confirm the ego sits centered with
   hops in concentric bands.
2. Switch to Hierarchy on an ownership chain: confirm direction flows top-down.
3. Drag a node, confirm it stays where dropped; run layout, confirm it moves.

---

## 3. Filters — type, relationship, time, confidence

Behavior:

- Four filter dimensions apply to the loaded graph client-side (no refetch):
  node type checkboxes (existing), relationship type/category checkboxes
  (existing), active-since/until dates (existing inputs, now also filter
  loaded edges by `start_date`/`end_date` overlap), and confidence
  checkboxes (new: verified / inferred / unconfirmed, all on by default).
- Expand requests keep sending the same filters server-side (existing).
- The visible/loaded counters update live as filters change.

Acceptance:

1. Load a mixed graph, uncheck `unconfirmed`: confirm dashed edges vanish
   and the edge counter drops.
2. Set an `active since` date after a known ended relationship: confirm that
   edge hides without any refetch spinner.
3. Confirm turning everything back on restores the full loaded graph.

---

## 4. Insights computed from the graph

### 4a. Introduction path with evidence per hop

Behavior:

- Path investigation gains a mode switch: `Shortest` (fewest hops,
  existing) vs `Strongest` (max total confidence weight; weights
  verified=3, inferred=2, unconfirmed=1; ties break to fewer hops).
- New API: `GET /api/graph/path?from=&to=&mode=shortest|strongest`.
- The hop list shows per hop: `A —[rel, confidence]→ B`, the evidence
  title linked to `/sources`, and a click that selects the edge in the
  canvas.

Acceptance:

1. Pick two connected nodes, run Shortest then Strongest: confirm both show
   the hop list with evidence titles.
2. Confirm a case where they differ (strong avoids an unconfirmed hop) and
   the strong path's total weight is higher.
3. Click a hop: confirm the edge selects in canvas and inspector.

### 4b. Brokers — people who bridge separate clusters

Behavior:

- New pure module `lib/graph-analysis.ts` with `computeBrokers(graph)`
  (betweenness centrality over the loaded graph, exact — the 300-node cap
  keeps it cheap). No new endpoint; UI and tables share the function.
- The Insight panel gains a `Brokers` section: top 5 with score and the
  cluster pair each bridges, click to select the node.

Acceptance:

1. Load a graph spanning two clusters (e.g. depth 2 over a person with work
   and family circles).
2. Run Insight: confirm a Brokers section names the bridging person with a
   nonzero score.
3. Click the broker: confirm the node selects and centers.

### 4c. Communities shown as groups

Behavior:

- `lib/graph-analysis.ts` gains `detectCommunities(graph)` (label
  propagation, deterministic seed). Communities render as Cytoscape compound
  parent nodes (rounded container + label `Group N · <size>`).
- A `Groups` list in the left rail selects a group to highlight members and
  dim the rest (reuses the highlight mechanism).

Acceptance:

1. Load a 30+ node graph, confirm compound group containers appear.
2. Click a group in the list: confirm members light up, others dim.
3. Click empty canvas: confirm the highlight clears.

### 4d. Hidden connections between two nodes

Behavior:

- The compare flow (existing Common / Shared work buttons) groups shared
  neighbors by type: shared orgs, shared institutions, shared family links.
- `board-overlap` and `shared-employment` results merge into the same
  grouped view; no new endpoints.
- Each row cites the edges (and their evidence) behind the claim.

Acceptance:

1. Pick two people sharing an employer and a family link, run Compare.
2. Confirm both appear under separate `Shared organizations` and
   `Shared family` headings with edge citations.
3. Confirm an empty case states what was checked ("no shared orgs,
   institutions, or family links"), not a blank panel.

### 4e. Stale ties, weak ties, single points of failure

Behavior:

- `lib/graph-analysis.ts` gains:
  - `weakTies(graph)`: edges with confidence `unconfirmed`, or `inferred`
    older than 2 years (`start_date`).
  - `staleTies(graph)`: edges with `end_date` in the past, or `start_date`
    older than 10 years without verification.
  - `singlePointsOfFailure(graph)`: articulation points whose removal would
    disconnect the loaded graph.
- Insight panel sections list each with counts; clicking selects the edge/node.

Acceptance:

1. On a graph containing an ended relationship and an old inferred edge,
   confirm both surface under Stale / Weak with reasons stated.
2. Remove-by-thought a listed SPOF node and confirm the claim (canvas shows
   it bridging two otherwise unconnected parts).
3. Empty graph: confirm sections state their rule ("no edges past end_date")
   instead of hiding.

---

## 5. Evidence layer — the graph is auditable, not decorative

Behavior:

- Clicking any edge opens the inspector's Relationship section (existing)
  extended with: every evidence document for `edge.source` showing title,
  quote, page ref, and date (existing `EvidenceRefs` gains quote + date
  display); plus a `Conflicting claims` subsection listing other loaded
  edges between the same node pair whose `rel_type` or `confidence`
  disagrees, each with its own evidence quote side by side.
- From a path hop (4a), one click reaches the same inspector state.

Acceptance:

1. Click an edge with evidence: confirm title, quote, and date render (not
   just the ID).
2. Seed two edges between the same pair with different `rel_type`s, click
   either: confirm both appear under Conflicting claims with their quotes.
3. Edge with no evidence: confirm it says "No linked evidence" (honest
   empty state, kept).

---

## 6. Search drives the graph

### 6a. Recenter + highlight on select

Behavior:

- Selecting a typeahead result in Explore sets the ego root, loads depth
  neighborhood, centers the canvas on it, and flashes the node (existing
  open + center-on, now one action).
- Selecting a result already in the loaded graph just centers + selects it
  (no refetch).

Acceptance:

1. With a graph loaded, search a visible node: confirm no spinner, canvas
   centers on it, inspector opens.
2. Search an unloaded node: confirm the ego graph rebuilds around it.
3. Confirm the ego toolbar names the new root.

### 6b. Typeahead with badges, fuzzy matching, recents

Behavior:

- Typeahead keeps entity-type badges (existing) and adds: fuzzy fallback —
  when full-text returns nothing, `/api/search` retries with an
  any-token-matches (`AND`→`OR`) full-text query plus a `CONTAINS`
  substring scan capped at the same limit, flagging results
  `fuzzy: true` (badge shows `~` prefix).
- Recent searches: last 8 successful picks in `localStorage` (`nw.recent`),
  shown when the input is empty, clearable.

Acceptance:

1. Search a slightly misspelled name: confirm fuzzy results appear marked `~`.
2. Pick two entities, clear the input, focus it: confirm both appear under
   Recents.
3. Clear recents, confirm the list empties and stays empty after reload.

### 6c. Faceted query — "people at org X connected to family Y"

Behavior:

- `/api/entities` gains `connected_to` (node id) and `connected_label`
  params: rows directly connected to the given node, optionally filtered to
  one label. Reuses the existing row shape (`EntityRow`).
- The Search page (`/search`) gains two pickers (anchor entity + target
  type) backed by this; each row links to profiles and offers `Open in graph`.

Acceptance:

1. Anchor org X + type Person: confirm employees list with correct counts.
2. Add family-Y constraint via a second anchor (intersection client-side):
   confirm only people connected to both remain.
3. `Open in graph` on a row: confirm Explore opens that ego graph.

### 6d. Saved views — a useful query becomes a reusable lens

Behavior:

- Views persist in `localStorage` (`nw.views`): array of
  `{ name, seedId, depth, rel[], nodeTypes[], confidence[], since, until }`.
- Left rail `Views` section: Save current (prompts name), Apply (re-runs
  expand from seed + filters), Delete. Applying a view whose seed no longer
  exists shows an honest error naming the missing node.

Acceptance:

1. Build an ego graph with filters, save as "Work circle", reload the page:
   confirm the view persists.
2. Apply it from empty: confirm the same seed, depth, and filters restore.
3. Delete the seed entity elsewhere, apply again: confirm the error names it.

---

## 7. Engine migration — Sigma.js to Cytoscape.js

Behavior:

- New `components/CytoscapeCanvas.tsx` replaces `GraphCanvas.tsx` with the
  same prop contract (nodes, edges, selection, highlight, callbacks) plus
  `layout`, `pinnedIds`, `communities`.
- Pages switch over: Explore (`/`), Relationships (`/relationships`).
  `GraphCanvas.tsx`, `graphology`, `graphology-layout-forceatlas2`, and
  `sigma` are removed from `package.json` once both pages migrate.
- `nodeIcons.ts` badge palette is reused as the color source; shape mapping
  is new (see 1a).
- Cytoscape extensions allowed: `cose-bilkent` only if stock `cose` proves
  unstable on 200+ nodes during verification; default stays stock layouts
  (`cose`, `concentric`, `breadthfirst`).

Acceptance:

1. `npm run build` passes with no `sigma`/`graphology` imports remaining.
2. Explore and Relationships behave per sections 1–6 above.
3. No layout runs continuously: expanding twice in a row never moves
   untouched nodes.

## 8. API / data changes (complete list)

- `GET /api/graph/path` gains `mode=shortest|strongest` (default `shortest`).
- `/api/entities` gains `connected_to` + `connected_label`.
- `/api/search` gains fuzzy fallback + `fuzzy` flag on hits.
- No schema changes: weights, brokers, communities, weak/stale/SPOF are all
  computed from existing fields. No migration needed.

## 9. Non-goals

- No dedicated institution/family profile pages (Phase D owns that).
- No bulk import UI (Phase F owns that).
- No server-side saved views or sharing (localStorage only; multi-user
  sharing is a later phase).
- No new graph database indexes beyond what exists.

## 10. Build order

1. `graphStyles.ts` + `graph-analysis.ts` + Cytoscape canvas (sections 1, 2, 7).
2. Filters incl. confidence (section 3).
3. Evidence inspector + conflicts (section 5).
4. Path modes + compare grouping (4a, 4d).
5. Brokers, communities, weak/stale/SPOF (4b, 4c, 4e).
6. Search fuzzy + recents + faceted + saved views (section 6).
