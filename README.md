# Colour Maze

A small browser puzzle inspired by a wooden colour slider. Drag discs along the tracks, push other discs into available space, and match the pattern above the board.

## Game modes

Use the **Classic / Shapes** selector above the level heading:

- **Classic:** the original 100 puzzles, matching colours.
- **Shapes:** the same 100 boards and colour arrangements, with solid black triangles, squares, stars, and diamonds printed on the discs. Both the colour and shape must match the target. A single colour can have several different shapes.

Each mode remembers its own last level, unfinished board positions, completed levels, tutorial state, and colour-label preference. Switching modes saves the board you leave and resumes the other mode. Existing Classic progress is preserved. The game also remembers which mode you last used.

## Run locally

From this folder, run:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open **http://127.0.0.1:8000/** in a browser. Use the server rather than opening `index.html` directly, because the game uses JavaScript modules. There is no dependency installation or build step.

## Rules and test scope

- Drag with a mouse or finger; the track constrains the movement.
- Discs push other discs where the route has space. They cannot pass through one another.
- Match every target position to complete a level. Correct discs remain movable until the whole pattern is complete.
- Completion compares the colour order from top to bottom in each lane, and also the shape in Shapes mode. Discs can touch or have gaps; they do not need pixel-perfect spacing. Every lane must contain the correct number of discs, with none left in the end parking spaces.
- There is no undo button.
- Restart restores that level's original positions on **all 100 levels**, including level 100.
- The test ends after level 100. There are no live random shuffles or endless levels.
- All 100 levels are available in the level picker for playtesting. Completed levels are marked.
- Progress is saved in the current browser. Local testing and a hosted site have separate saved data, as do different browsers or devices.

The board grows from a two-lane introduction to four lanes, four positions per lane, and four colours. Four temporary parking positions provide space to rearrange the discs. A guided first-level tutorial demonstrates the controls before asking the player to perform them.

## Level validation

`src/levels.js` contains a fixed catalogue. Each level stores its starting colours, target colours, and a compressed legal solution. The solution is expanded only when that level is loaded. No level generation runs while playing.

`src/modes.js` decorates a fresh copy for Shapes mode. Each shape stays attached to its disc identity; replaying the existing solution determines the matching target shapes. All 100 combined colour/shape solutions are validated, and representative Shapes solutions also replay through the continuous movement engine. Classic level definitions and saved-game signatures are unchanged.

Every solution consists of moves along connected track edges into empty positions. Replaying it verifies the colour counts, occupancy constraints, and exact target. A chain push can be decomposed into these individual legal transfers. Automated movement checks cover continuous positions and collision behaviour. Representative solutions also replay through the continuous engine. The desktop screen was inspected in Opera GX; real-device touch playtesting remains to be done.

The first three small puzzles have shortest paths established by exhaustive search. Levels 4–30 use deliberately chosen column, row-band, diagonal, staircase, paired, and alternating target patterns to introduce increasingly involved arrangements. Their starting positions are selected from verified legal scrambles. Later levels are ordered within progressively larger boards using the minimum total distance needed to transport colours to matching targets, followed by the depth of displaced pieces. That measure is a difficulty estimate, not a proven minimum number of player gestures. Stored solution paths prove solvability and are not advertised as optimal solutions.

With Node.js available, run the automated checks:

```sh
npm test
```

Node.js is only needed for these development checks; the game itself is static browser code. The application test uses a small DOM double to exercise saves, restarts, the tutorial, and the end of level 100. It does not replace visual or real-device browser testing.

Local saves use separate keys: `colour-maze.save.v1` for Classic, `colour-maze.shapes.save.v1` for Shapes, and `colour-maze.preferences.v1` for the last selected mode. There are no accounts or cloud sync.

## Host on GitHub Pages

1. Put the project files in a GitHub repository, keeping `index.html` at the repository root.
2. In the repository's **Settings → Pages**, choose **Deploy from a branch**.
3. Select the branch containing the game, choose **/(root)**, and save.
4. Open the Pages URL GitHub provides after deployment completes.

These steps follow [GitHub's publishing-source documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

Asset paths are relative so the game works at a project URL such as `https://username.github.io/repository-name/`. The `.nojekyll` file keeps the static files served directly. No backend or account service is required.

Before publishing a release, playtest touch dragging and junction routing on a phone, check that progress survives a refresh, verify restart behaviour at levels 99 and 100, and play through the level-100 completion screen.
