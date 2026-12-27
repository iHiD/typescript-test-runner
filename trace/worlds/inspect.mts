// Writes a value as text, for the variables panel and for console.log.

const MAX_ITEMS = 30;
const MAX_DEPTH = 3;

export function inspect(value: unknown, limit = 100): string {
  let text: string;
  try {
    text = write(value, []);
  } catch {
    text = "?";
  }
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function write(value: unknown, parents: unknown[]): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return value.name ? `[Function: ${value.name}]` : "[Function]";
  if (typeof value !== "object" || value === null) return Object.is(value, -0) ? "-0" : String(value);

  if (value instanceof Date) return isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  if (value instanceof RegExp) return String(value);
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (parents.indexOf(value) !== -1) return "[Circular]";

  const inside = [...parents, value];
  const list = (items: unknown[], each: (item: any) => string): string => {
    const written = items.slice(0, MAX_ITEMS).map(each);
    if (items.length > MAX_ITEMS) written.push("…");
    return written.join(", ");
  };
  const deep = parents.length >= MAX_DEPTH;

  if (Array.isArray(value)) return deep && value.length > 0 ? "[…]" : `[${list(value, (item) => write(item, inside))}]`;
  if (value instanceof Map) {
    const entries = list([...value], ([key, item]) => `${write(key, inside)} => ${write(item, inside)}`);
    return `Map(${value.size}) {${deep ? "…" : entries}}`;
  }
  if (value instanceof Set) return `Set(${value.size}) {${deep ? "…" : list([...value], (item) => write(item, inside))}}`;

  const name = Object.getPrototypeOf(value)?.constructor?.name;
  const label = name && name !== "Object" ? `${name} ` : "";
  const keys = Object.keys(value);
  if (deep && keys.length > 0) return `${label}{…}`;
  return `${label}{${list(keys, (key) => `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${write((value as Record<string, unknown>)[key], inside)}`)}}`;
}
