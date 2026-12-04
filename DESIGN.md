---
name: Episodic
description: The writers' room board. Every episode is an index card, pinned in order.
colors:
  ground: "#f1f4f3"
  card: "#ffffff"
  tint: "#e6ecf5"
  ink: "#1b1d22"
  ink-soft: "#48505e"
  line: "#d3dae4"
  line-strong: "#7d899b"
  blue: "#1f4fa0"
  blue-hover: "#173e80"
  red: "#c0372e"
  yellow: "#ffe14d"
  rate-0: "#eceff4"
  rate-1: "#dce5f4"
  rate-2: "#b9cbea"
  rate-3: "#8fadde"
  rate-4: "#3a67b5"
  rate-5: "#173e80"
  ground-dark: "#0e141f"
  card-dark: "#19212f"
  ink-dark: "#eef2f8"
  blue-dark: "#8fb4f5"
  bar-dark: "#14305f"
typography:
  display:
    fontFamily: "Archivo Variable, Archivo Fallback, system-ui, sans-serif"
    fontSize: "3.5rem"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.012em"
  headline:
    fontFamily: "Archivo Variable, Archivo Fallback, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.012em"
  title:
    fontFamily: "Archivo Variable, Archivo Fallback, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 800
    lineHeight: 1.2
  body:
    fontFamily: "Archivo Variable, Archivo Fallback, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Archivo Variable, Archivo Fallback, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.5
rounded:
  sm: "4px"
  md: "6px"
  full: "999px"
spacing:
  sm: "12px"
  md: "20px"
  lg: "32px"
  xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.md}"
    padding: "0 18px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.blue-hover}"
  button-quiet:
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "44px"
  index-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "120px"
  card-back:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.md}"
  new-pill:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
  field:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "44px"
---

# Design System: Episodic

## Overview

**Creative North Star: "The Writers' Room Board"**

A season is laid out the way its writers planned it: one index card per episode, pinned in order on a whiteboard. The card is the episode, the link to it, and its spoiler state, all at once. Nothing on the page is a decoration of television; the board is the working surface.

The screen is used one-handed, on a phone, with the TV still on. So it is plain, quick to scan, and lively only where the fans are: the thread, the live count, the rating.

**Key characteristics:**
- Cards lie face up, outlined, dashed or face down. State is always a mark first and a colour second.
- One cobalt bar, one cool pale ground, white cards.
- Archivo with its width axis: condensed for titles and codes, normal for reading.
- One motion: turning a card over.

## Colors

The source of truth is the `:root` block in `apps/web/app/globals.css`. Every token is a `light-dark()` pair; the values above are the light side unless they end in `-dark`.

- **Cobalt** (`blue`): the bar, primary buttons, links, stars, the backs of cards.
- **Marker red**: an episode that aired in the last three days, and destructive actions. Text uses a darker red than the fill.
- **Marker yellow**: new and turn-it-over, nothing else.
- **Rating ramp** (`rate-0` to `rate-5`): the card strip deepens with the community rating. In dark mode the top two steps turn light so they stay the loudest.

**The Number Rule.** A rating colour never appears without its number in the same box.

**The Marker Rule.** Red means tonight and yellow means new. Neither is used as decoration.

## Typography

One family, Archivo Variable (bundled, no outside request). Until it loads, text uses "Archivo
Fallback": a system font scaled to the same width, so nothing moves. Width carries the hierarchy:

- **Titles** (`h1`–`h3`): 800 weight at 76% width.
- **Codes and numbers** (`.code`): 800 weight at 70% width, tabular figures, so S2E9 and S2E10 line up.
- **Reading text**: 400 weight at 100% width. Posts are 16.5px with a 68-character limit.

Fixed rem sizes: 13, 14, 16, 18, 22, 28, 38 and 56px. Nothing below 13px except avatar initials.

**The Short Code Rule.** Episodes are written S2E9, never S02E09, and always in `.code`.

## Layout

- Content is at most 90rem wide. Side padding is 16, 24 or 40px.
- Show and episode pages are two columns from 64rem: the work on the left, the room's take on the right (26rem). Below that it is one column, in this order: the card, the overview, the board, the thread.
- Every grid names its columns (`grid-cols-1` first), so a wide child scrolls inside instead of widening the page.
- The top bar sticks. On phones a four-item bar sits at the bottom.
- Touch targets are at least 44px on coarse pointers.

## Elevation & Depth

Three levels: the ground, a card resting on it (1–2px shadow), and one card lifted off it (`.lifted`: a 0.4° tilt and a soft blue shadow). Hovering a card raises it 3px.

**The One Lift Rule.** One lifted card per page: the episode to talk about now.

## Shapes

Cards, panels, buttons and fields have 6px corners; small inner pieces 4px. Pills are only for live counts. Outlines carry meaning: 2px solid = current, 2px dashed = being rewritten or not enough posts yet, 1.5px dashed = not aired.

## Components

- **Index card** (`.index-card`): filled strip with the code and rating, then the title. States: `watched` (tick), `next` (ring, title hidden), `facedown` (hatched, no title, no rating), `upcoming` (dashed, with its date), `open` (nothing recorded yet).
- **Card back** (`.card-back`) and **spoiler gate**: what it hides is not sent to the browser until the reader turns it over. The button is a real link, so it opens in a new tab and shows in history.
- **Log card**: a real range input under drawn stars, Like, Log it. Review and date are one tap away.
- **Overview**: headline, consensus, an exact sentiment mark, then points with their sources. Says whether Claude or the Preview wrote it, how many posts it used, and how far it reaches.
- **Histogram**: exact bar heights, plus a table for screen readers.
- **Thread**: votes, two reply levels, a "Show 2 new posts" pill that never moves the page. J, K and R on the keyboard.
- **Spoiler text** (`.spoiler`): hatched like a card back, opens on click, Enter or Space.

Motion is 150–250ms and only ever shows a change of state. `Turned` plays only when the reader has just turned a card, never on page load. Reduced motion removes it.

## Do's and Don'ts

**Do**
- Show state as fill, outline, hatch or strike first, then colour.
- Hide titles and ratings for anything past the reader's progress, including the next episode.
- Use native controls: `<dialog>`, `popover`, `<details>`, `<select>`, range inputs.
- Say what to do next in empty and error states.

**Don't**
- Don't build a wall of posters.
- Don't put small labels above headings, or a coloured stripe down one side of a box.
- Don't use emoji or text characters as icons; draw them in `components/icons.tsx`.
- Don't set titles or labels in capitals with wide spacing.
- Don't animate anything on page load.
