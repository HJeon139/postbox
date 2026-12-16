import { h } from './dom.mjs';

const KIND = {
  choice: 'Choice',
  form: 'Form',
  table: 'Table',
  progress: 'Progress',
  card: 'Card',
  confirm: 'Confirm',
  image: 'Image',
  code: 'Code',
  review: 'Review',
  app: 'App',
};

export function head(b, extra = [], kind = KIND[b.type]) {
  const id = `bt-${b.id}-${Math.random().toString(36).slice(2, 6)}`;
  return [h('div.block-head', h('span.title.grow', { id }, b.title ?? KIND[b.type]), h('span.kind', kind), ...extra), id];
}
