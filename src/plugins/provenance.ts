// Host-internal; plugins cannot import it. The runtime marks the owner it
// creates for a host-shipped module. Object identity, not an id or revision a
// scope could claim through ctx.extend, establishes bundled provenance.
const owners = new WeakSet<object>();
const entries = new WeakSet<object>();
const issuedEntries = new WeakSet<object>();

export function bundledOwner<T extends object>(owner: T): T {
  owners.add(owner);
  return owner;
}
export const isBundledOwner = (owner: object) => owners.has(owner);
// Every owner the runtime creates, bundled or not. A scope can put any object
// in `pluginOwner` through ctx.extend, so a grant read from the owner counts
// only when the runtime issued that object.
const issued = new WeakSet<object>();
export function issuedOwner<T extends object>(owner: T): T {
  issued.add(owner);
  return owner;
}
export const isIssuedOwner = (owner: object | undefined) =>
  owner !== undefined && issued.has(owner);
/** Contribution registries mark an entry a bundled owner registered. */
export function bundledContribution(entry: object) {
  entries.add(entry);
}
export const isBundledContribution = (entry: object) => entries.has(entry);
/** Contribution registries mark an entry an issued owner registered, so its
 * `pluginId` is the plugin that registered it. */
export function issuedContribution(entry: object) {
  issuedEntries.add(entry);
}
export const isIssuedContribution = (entry: object) => issuedEntries.has(entry);
/** Marks a renderer component only the host may read. The conversation's
 * message registry leaves a bundled entry with this component out of what it
 * gives non-bundled callers. A plugin holding a bundled feature's context
 * still sees it. */
const hostOnly = new WeakSet<object>();
export function hostOnlyComponent<T extends object>(component: T): T {
  hostOnly.add(component);
  return component;
}
export const isHostOnlyContribution = (entry: { component: object }) =>
  isBundledContribution(entry) && hostOnly.has(entry.component);
