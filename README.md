# Thue–Morse Chess

Chess where whose turn it is follows the Thue–Morse sequence: W B B W B W W B …
Sometimes a side moves twice in a row, and the king can be taken: take it and you win.

Play it at **https://joelscoville.github.io/thue-morse-chess/**: against a bot (four
strengths), or two players on one device (with a board that faces both of you, and
optional clocks). Finished games can be reviewed with move grades and an eval bar.

## Rules in short

- Normal chess, except for the turn order: ply *n* is White's if the number of 1s in
  *n* in binary is even. Every aligned pair of plies has one White and one Black move.
- Taking the king wins (checkmate also wins). In the middle of a double move you may
  stand in check; the end of your turn must be legal.
- Kings must end a turn with at least two squares between them.
- Pawns always promote to a queen. Stalemate is a draw; so is reaching 300 plies.

The full rules are in the header comment of `src/engine.js`.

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
