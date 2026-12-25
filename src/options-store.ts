import { DEFAULT_COLOR_FILTER } from "./color-filter.ts";
import { DEFAULT_ASPECT, DEFAULT_IMAGE_FILTER, DEFAULT_LIGHTING, DEFAULT_SWAP_STYLE, RECOMMENDED_CHARACTER_SIZE } from "./layout.ts";

const initial = {
  aspect: DEFAULT_ASPECT,
  swap: DEFAULT_SWAP_STYLE,
  color_filter: DEFAULT_COLOR_FILTER,
  light: DEFAULT_LIGHTING,
  filter: DEFAULT_IMAGE_FILTER,
  character: RECOMMENDED_CHARACTER_SIZE[DEFAULT_ASPECT],
};
type Options = Record<keyof typeof initial, string>;
let snap: Options = initial;
const listeners = new Set<() => void>();

export const getOptions = (): Options => snap;
export const getInitialOptions = (): Options => initial;

export function subscribeOptions(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// change を発火しない checked の更新も、実際の radio から React へ伝える。
export function syncOptions(root: HTMLElement): void {
  const next = { ...snap };
  for (const name of Object.keys(initial) as (keyof Options)[]) {
    const input = root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`);
    if (input) next[name] = input.value;
  }
  if (Object.keys(initial).every((name) => next[name as keyof Options] === snap[name as keyof Options])) return;
  snap = next;
  for (const listener of listeners) listener();
}
