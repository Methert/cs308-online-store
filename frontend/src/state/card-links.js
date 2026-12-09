export function cardStockKey(card) {
  // Keep normal stock codes readable and preserve case, since serials are unique as written.
  // Escape path separators and dot segments without sending percent escapes through the router.
  return encodeURIComponent(card.serial)
    .replaceAll('~', '%7E')
    .replace(/^\.{1,2}$/, dots => dots.replaceAll('.', '%2E'))
    .replaceAll('%', '~');
}

export function cardPath(card) {
  const name = card.name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card';
  return `/cards/${name}/${cardStockKey(card)}`;
}
