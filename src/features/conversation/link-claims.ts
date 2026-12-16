import { parseBuzzLink } from "../navigation/buzz-links";
import {
  resolveMatch,
  type Contribution,
  type MatchOrder,
} from "../../plugins/contributions";
import {
  isBundledContribution,
  isIssuedContribution,
} from "../../plugins/provenance";

/** Lowest `order` among active matches wins, like panels; a broken matcher
 * leaves other candidates eligible and never prevents opening a link.
 *
 * A `buzz://plugin` link names the plugin whose page it opens, so only that
 * plugin may draw it, whatever its order. Host-shipped renderers draw it when
 * that plugin doesn't, so another plugin can't relabel it. Any scope can put
 * an owner with another plugin's id in `pluginOwner`, so only an entry the
 * runtime's own owner registered counts as that plugin's. */
export function resolveLink<
  E extends Contribution<{
    matches(url: string): boolean;
    order?: MatchOrder | undefined;
  }>,
>(url: string, entries: readonly E[]): E | undefined {
  const among = (list: readonly E[]) =>
    resolveMatch(list as readonly Contribution<E>[], url);
  const link = parseBuzzLink(url);
  if (link?.format !== "plugin") return among(entries);
  return (
    among(
      entries.filter(
        (entry) =>
          entry.pluginId === link.pluginId && isIssuedContribution(entry),
      ),
    ) ?? among(entries.filter(isBundledContribution))
  );
}
