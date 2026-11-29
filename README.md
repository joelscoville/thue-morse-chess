# Thue–Morse Chess

Chess where whose turn it is follows the Thue–Morse sequence: W B B W B W W B …
Sometimes a side moves twice in a row, and the king can be taken: take it and you win.

Play it at **https://joelscoville.github.io/thue-morse-chess/**: against a bot (four
strengths), or two players on one device (with a board that faces both of you, and
optional clocks). Finished games can be reviewed with move grades and an eval bar.
Six variants can be played on top of the turn order, against the bot or each other.

## Rules in short

- Normal chess, except for the turn order: ply *n* is White's if the number of 1s in
  *n* in binary is even. Every aligned pair of plies has one White and one Black move.
- Taking the king wins (checkmate also wins). In the middle of a double move you may
  stand in check; the end of your turn must be legal.
- Kings must end a turn with at least two squares between them.
- Pawns always promote to a queen. Stalemate is a draw; so is reaching 300 plies.

The full rules are in the header comment of `src/engine.js`.

## Variants

Each keeps the Thue–Morse turn order. Where a rule meets double moves, it is adapted:

- **Crazyhouse**: captured pieces join your side and can be dropped on an empty square
  instead of a move. A piece dropped on the first of two moves can't move on the second
  (otherwise every double move could drop a check and then take the king).
- **King of the hill**: also win by ending your turn with your king on d4, d5, e4 or e5.
- **Fog of war**: you see only the squares your pieces can reach. No check rules at all,
  so nothing you try is refused for a reason you can't see; taking the king wins. Two
  players pass the device, with the board covered in between. The bot plays fair: it
  sees only what its own pieces see, and remembers where it last saw yours.
- **Horde**: White has 36 pawns and no king; Black wins by taking them all.
- **Racing kings**: no pawns, no move may give check; first king to the 8th rank wins.
  Reach it on the first move of a pair and the other side has that pair's second move
  to reach it too, for a draw.
- **Chess960** is a starting position, for standard chess, crazyhouse, king of the hill
  or fog of war. Castle by moving the king onto its rook.

## Development

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # rules, search, grading, notation, clocks
npm run build    # static site in dist/
```

Plain ES modules and Vite, no framework, no backend: games are kept in the browser's
localStorage, and the bot thinks in a Web Worker. `tools/screenshots.mjs` captures every
screen with headless Chrome for design review.

Pushing to `main` tests, builds and publishes the site with GitHub Actions.

## License

MIT (see [LICENSE](LICENSE)), except the piece images in `src/pieces/`: the
"cburnett" set by Colin M.L. Burnett, from
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Chess_klt45.svg), used
under the 3-clause BSD license (one of the author's offered licenses; see
[src/pieces/LICENSE](src/pieces/LICENSE)).
