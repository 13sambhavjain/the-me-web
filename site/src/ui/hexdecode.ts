// Panel title "decode": a bus-monitor line types out the title as CAN-style hex bytes,
// then each character of the title resolves from a random hex digit into the real letter.
// Purely visual; skipped with reduced motion. Screen readers get the real title via aria-label.

const HEX = '0123456789ABCDEF';

export function decodeTitle(heading: HTMLElement, frameId: string, reduced: boolean): void {
  const finalText = (heading.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (reduced || !finalText || finalText.length > 80) return;

  const bytes = [...finalText].slice(0, 8).map((ch) => ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0').slice(-2));
  const bus = document.createElement('p');
  bus.className = 'meta bus-line';
  bus.setAttribute('aria-hidden', 'true');
  const busText = `can0  ${frameId}  [${bytes.length}]  ${bytes.join(' ')}`;
  heading.before(bus);

  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; text: string }[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push({ node: n as Text, text: n.nodeValue ?? '' });
  const total = nodes.reduce((s, n) => s + n.text.length, 0);

  heading.setAttribute('aria-label', finalText);
  const t0 = performance.now();
  const typeMs = 260;
  const decodeMs = 520;

  const frame = (now: number) => {
    const t = now - t0;
    bus.textContent = busText.slice(0, Math.ceil((Math.min(1, t / typeMs)) * busText.length));
    const revealed = Math.floor(Math.max(0, (t - typeMs * 0.4) / decodeMs) * total);
    let i = 0;
    for (const { node, text } of nodes) {
      let out = '';
      for (const ch of text) {
        out += i < revealed || ch === ' ' ? ch : HEX[(Math.random() * 16) | 0];
        i++;
      }
      node.nodeValue = out;
    }
    if (revealed < total) requestAnimationFrame(frame);
    else {
      nodes.forEach(({ node, text }) => { node.nodeValue = text; });
      heading.removeAttribute('aria-label');
    }
  };
  requestAnimationFrame(frame);
}
