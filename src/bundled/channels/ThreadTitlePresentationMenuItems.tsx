import { useState } from "react";
import {
  setThreadTitlePresentation,
  useThreadTitlePresentation,
} from "../../features/messages/thread-title-preference";
import {
  MenuGroupLabel,
  MenuNote,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "../../shared/design-system/ui/Menu";

/** Shared local per-channel choice for thread titles and verified agent relays. */
export function ThreadTitlePresentationMenuItems({
  scope,
  channelId,
  separator = false,
}: {
  scope: string;
  channelId: string;
  separator?: boolean;
}) {
  const presentation = useThreadTitlePresentation(scope, channelId);
  const [preferenceError, setPreferenceError] = useState(false);
  return (
    <>
      {separator && <MenuSeparator />}
      <MenuRadioGroup
        value={presentation}
        onValueChange={(value) => {
          setPreferenceError(
            !setThreadTitlePresentation(
              scope,
              channelId,
              value === "gutter" ? "gutter" : "rows",
            ),
          );
        }}
      >
        <MenuGroupLabel>Thread titles and agent relays</MenuGroupLabel>
        <MenuRadioItem value="rows">Compact rows</MenuRadioItem>
        <MenuRadioItem value="gutter">Gutter marks</MenuRadioItem>
      </MenuRadioGroup>
      {preferenceError && (
        <MenuNote role="alert">
          Couldn’t save this choice on this device. Try again.
        </MenuNote>
      )}
    </>
  );
}
