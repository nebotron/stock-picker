---
name: history
description: Show a table of saved Beat the Market game sessions from Firebase (start time, player, the player's value vs. investing every dollar and vs. always 150% leveraged, months played). Use when the user asks to see play history, saved sessions or how players are doing.
---

# Game session history

Show every saved game session as a table.

1. From the repository root, run:

   ```bash
   node scripts/sessions_table.js --markdown
   ```

   Reads need the database secret in `FIREBASE_DB_SECRET`. If it is not set, say so and stop; do not
   try other ways to read the database. If the user passed a file path as an argument, add
   `--file <path>` instead of fetching from Firebase. If they asked for a CSV, add `--csv <path>`.

2. Show the Markdown table the script prints, unchanged, in your reply, followed by its footer line.
   Don't add columns, round differently or reorder rows.

3. After the table, add at most two short sentences on anything notable: for example, a session
   that beat both strategies, a bankruptcy, or a player with many sessions. If there are no sessions,
   just say so.

Notes:
- Columns: Started (UTC), Player (first 10 characters of the anonymous browser id), You,
  100% invested (every $1 invested on arrival, no debt), 150% leveraged (rebalanced to 1.5x
  every month), Months. A Note column appears only when a session went bankrupt or falls outside
  the current data.
- Every session is replayed with the current data and rates, so values can differ slightly from what
  the player saw if the rates model changed after the game was played.
