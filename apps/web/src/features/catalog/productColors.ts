export function getColorSwatch(color: string) {
  const normalizedColor = color.toLowerCase();
  if (normalizedColor.includes('blue') || normalizedColor.includes('wash')) return '#536f8b';
  if (normalizedColor.includes('black') || normalizedColor.includes('charcoal')) return '#292521';
  if (normalizedColor.includes('white') || normalizedColor.includes('cream')) return '#f2eee5';
  if (normalizedColor.includes('green')) return '#687a59';
  if (normalizedColor.includes('red') || normalizedColor.includes('burgundy')) return '#8f5149';
  if (normalizedColor.includes('gray') || normalizedColor.includes('grey')) return '#858585';
  return '#c8bba8';
}
