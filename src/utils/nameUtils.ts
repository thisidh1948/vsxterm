export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export function isDuplicateName(
  existing: ReadonlyArray<{ id: string; name: string }>,
  candidate: string,
  excludeId?: string
): boolean {
  const target = normalizeName(candidate);
  if (!target) return false;
  return existing.some(
    (item) => item.id !== excludeId && normalizeName(item.name) === target
  );
}

export function makeUniqueName(
  baseName: string,
  existingNames: Iterable<string>,
  style: "copy" | "number" = "number"
): string {
  const taken = new Set<string>();
  for (const n of existingNames) {
    taken.add(normalizeName(n));
  }

  const base = baseName.trim() || "Untitled";

  if (style === "copy") {
    const stem = base.replace(/\s+\(Copy(?:\s+\d+)?\)$/i, "").trim() || base;
    const first = `${stem} (Copy)`;
    if (!taken.has(normalizeName(first))) return first;
    let i = 2;
    while (taken.has(normalizeName(`${stem} (Copy ${i})`))) {
      i++;
    }
    return `${stem} (Copy ${i})`;
  }

  if (!taken.has(normalizeName(base))) return base;
  let i = 2;
  while (taken.has(normalizeName(`${base} (${i})`))) {
    i++;
  }
  return `${base} (${i})`;
}