// DevTools greeting for the curious.
import type { WorldData } from '../types';

export function greet(data: WorldData, email: string): void {
  const chip = [
    '        ┌─┴──┴──┴──┴──┴─┐',
    '      ──┤ ●             ├──',
    '      ──┤    S J - 0 1  ├──',
    '      ──┤               ├──',
    '        └─┬──┬──┬──┬──┬─┘',
  ].join('\n');
  const gold = 'color:#D4A84B;font-family:ui-monospace,monospace;font-size:12px';
  const plain = 'color:#9AA59F;font-family:ui-monospace,monospace;font-size:12px';
  const strong = 'color:#EDEAE0;font-family:ui-monospace,monospace;font-size:12px;font-weight:700';
  console.log(`%c${chip}`, gold);
  console.log(`%c${data.owner.name}%c · ${data.owner.headline}`, strong, plain);
  console.log(`%cHello, fellow engineer. Reading the console means we'd probably get along.\n` +
    `Email: ${email}\nOne-page résumé: ${location.origin}/plain/\n` +
    `Built with a Python content pipeline (pydantic + Jinja2) and three.js. 0 cookies, 0 trackers.`, plain);
}
