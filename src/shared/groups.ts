// Names are unique across the installation, including existing flat groups.
export function groupTree(names: Iterable<string>, parents: Record<string, string> = {}) {
  const groups = new Set(names);
  const links = new Map(Object.entries(parents));
  const paths = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const name of groups) {
    const path = [name];
    let parent = links.get(name);
    while (parent && groups.has(parent) && !path.includes(parent)) {
      path.unshift(parent);
      parent = links.get(parent);
    }
    // Treat invalid links from old or malformed backups as top-level groups.
    if (parent) path.splice(0, path.length - 1);
    paths.set(name, path);
    const key = path[path.length - 2] ?? '';
    if (!children.has(key)) children.set(key, []);
    children.get(key)!.push(name);
  }
  const order: string[] = [];
  const stack = [...(children.get('') ?? [])].reverse();
  while (stack.length) {
    const name = stack.pop()!;
    order.push(name);
    stack.push(...[...(children.get(name) ?? [])].reverse());
  }
  return { order, children, paths };
}
