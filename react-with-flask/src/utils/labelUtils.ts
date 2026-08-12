export function lowestUnusedLabel(base: string, existingLabels: string[]): string {
  if (!existingLabels.includes(base)) return base;
  const prefix = base + ' ';
  const used = new Set(
    existingLabels
      .filter(l => l.startsWith(prefix))
      .map(l => parseInt(l.slice(prefix.length)))
      .filter(n => Number.isInteger(n) && n > 0)
  );
  let i = 1;
  while (used.has(i)) i++;
  return `${base} ${i}`;
}
