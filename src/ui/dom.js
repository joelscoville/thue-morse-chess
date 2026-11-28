// h('button.btn.primary', { onclick, disabled: true }, 'start') -> <button class="btn primary">
// Props starting with "on" become listeners; class, dataset and style objects are merged;
// anything else is set as an attribute (false/null leave it off).
export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = [el.className, value].filter(Boolean).join(' ');
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') {
      for (const [k, v] of Object.entries(value)) k.startsWith('--') ? el.style.setProperty(k, v) : (el.style[k] = v);
    }
    else if (key === 'text') el.textContent = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

// Mutually exclusive choices: `options` is a row of [value, text], or a list
// of such rows, joined into one grid. Returns { el, value() }.
export function choice(label, options, value, onChange) {
  const rows = Array.isArray(options[0][0]) ? options : [options];
  const all = rows.flat();
  let current = all.some(([v]) => v === value) ? value : all[0][0];
  const buttons = [];
  const button = ([v, text]) => {
    const b = h('button.choice', {
      type: 'button',
      'aria-pressed': String(v === current),
      onclick: () => {
        current = v;
        buttons.forEach((x, i) => x.setAttribute('aria-pressed', String(all[i][0] === v)));
        onChange?.(v);
      },
    }, text);
    buttons.push(b);
    return b;
  };
  const el = h('fieldset.choices', { class: rows.length > 1 ? 'grid' : '' }, h('legend', {}, label),
    rows.map((r) => h('div.choice-row', {}, r.map(button))));
  return { el, value: () => current };
}
