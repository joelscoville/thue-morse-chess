// Make sure bold looks bold. Outfit comes from Google Fonts as one static file
// per weight (index.html), but a browser may still not give us its weights:
// iOS Lockdown Mode limits web fonts, Tor's safest level and font blockers
// block them. Then bold text set in Outfit (or whatever stands in for it) can
// look just like regular. So once fonts have settled, compare the width of a
// line set bold with the same line set regular: real bold is clearly wider.
// If it isn't, switch to the system font (San Francisco on iOS), which always
// has its weights.

const SAMPLE = 'Thue–Morse chess: take the king';

export async function checkFontWeights() {
  try {
    await Promise.race([
      Promise.allSettled(['400', '700'].map((w) => document.fonts.load(`${w} 20px Outfit`))),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch {
    // no Font Loading API: measure what is there
  }
  const width = (weight) => {
    const span = document.createElement('span');
    span.textContent = SAMPLE;
    Object.assign(span.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', font: `${weight} 20px Outfit, monospace` });
    document.body.append(span);
    const w = span.getBoundingClientRect().width;
    span.remove();
    return w;
  };
  const regular = width(400), bold = width(700);
  if (!(bold > regular * 1.02)) document.documentElement.classList.add('system-font');
}
