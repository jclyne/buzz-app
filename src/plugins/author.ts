// FOUNDATION: Type-only author entry. Runtime capabilities come from injected ctx.
export type { AgentHook, AgentHookContext } from "../features/agents/hooks";
export type { PluginManifest, PluginModule } from "./api";
// Keep injected-context augmentation reachable in generated declarations.
export type * from "./status";
export type { SettingsCard, SettingsCards } from "../features/settings/service";
export type { Context } from "@deepseek-ai/cordis";
export type {
  Host,
  HostRequest,
  HostByteUpload,
  HostRequestOnceOptions,
  HostResponse,
  HostByteRequest,
  HostByteResponse,
  HostBytePostRequest,
  HostBytePostResponse,
  HostSavedBytes,
  HostMcpServer,
  HostSecretEntryButtonOptions,
  HostSecretEntryResult,
  HostSecrets,
  WebhookGatewayError,
  WebhookGatewayHost,
  McpHandler,
  SecretStatus,
} from "../features/host/service";
export type {
  IdentityNames,
  NamingPolicy,
} from "../features/identity-names/service";
export type { NamingIdentity } from "../features/identity-names/policy";
export type { Browser, BrowserViewProps } from "../features/browser/api";
export type {
  AppOverlay,
  Page,
  PagePreviewProps,
  PageSidebarProps,
  Pages,
  QuickView,
  QuickViewProps,
  SearchSupplement,
  SearchSupplementItem,
  SearchSupplementRequest,
  SearchSupplementResult,
} from "../features/pages/service";
export type { Seen } from "../features/seen/service";
export type {
  TourKind,
  TourDeclaration,
  Tours,
} from "../features/tours/service";
export type { Backdrop, Backdrops } from "../features/backdrops/service";
export type { Notices } from "../features/notices/service";
export type {
  DeviceSettings,
  SettingSchema,
  SettingState,
  SettingValue,
} from "../shared/device-settings";
export type { SubjectLift } from "../features/messages/subject-lift";
export type {
  PluginAccordionItem,
  PluginAccordionProps,
  PluginAlertDialogProps,
  PluginAvatarProps,
  PluginAvatarStackProps,
  PluginBadgeProps,
  PluginButtonProps,
  PluginCheckboxProps,
  PluginCountBadgeProps,
  PluginDialogProps,
  PluginEmptyStateProps,
  PluginFieldProps,
  PluginIconButtonProps,
  PluginIdentityRowProps,
  PluginInputProps,
  PluginKeyboardShortcutProps,
  PluginLoadingRegionProps,
  PluginMenuAction,
  PluginMenuCheckbox,
  PluginMenuGroup,
  PluginMenuItem,
  PluginMenuNote,
  PluginMenuProps,
  PluginMenuRadioGroup,
  PluginMenuSeparator,
  PluginMenuSubmenu,
  PluginMessageListRowProps,
  PluginNavigationItemProps,
  PluginPanelHeaderProps,
  PluginPopoverProps,
  PluginPreferenceRowProps,
  PluginPreviewCardProps,
  PluginRadioGroupProps,
  PluginRelativeTimeProps,
  PluginSearchFieldProps,
  PluginSelectOption,
  PluginSelectProps,
  PluginSettingsGroupExpandProps,
  PluginSettingsGroupProps,
  PluginSplitButtonProps,
  PluginSwitchPreferenceRowProps,
  PluginSwitchProps,
  PluginTab,
  PluginTabsProps,
  PluginToastOptions,
  PluginTooltipProps,
  PluginUi,
  PluginUserStatusProps,
  PluginValueChipProps,
} from "../features/plugin-ui/contract";
export type {
  SidebarRow,
  SidebarRowSortMode,
  SidebarRowSortModifier,
  SidebarRowContribution,
  SidebarRowMenuGroup,
  SidebarRowMenuItem,
  SidebarRows,
} from "../features/channel-navigation/sidebar-rows-service";
export type {
  SidebarCardBodyProps,
  SidebarCardContribution,
  SidebarCardMenuAction,
  SidebarCardRowProps,
  SidebarSectionAction,
  SidebarSectionContribution,
  SidebarSectionRow,
  SidebarSections,
} from "../features/channel-navigation/sidebar-sections-service";
export type {
  PluginInstallationArtifactHash,
  PluginInstallOutcome,
  PluginInstallSource,
  PluginInstaller,
  PluginReleaseCandidate,
  PluginReleaseComparison,
} from "./installer";
export type {
  UrlPluginUpdateOffer,
  PluginUpdateBatchOutcome,
  PluginUpdateBatchResult,
} from "./url-update-batch";
export type {
  SidebarRestriction,
  SidebarScope,
} from "../features/channel-navigation/sidebar-scope-service";
export type {
  Panel,
  Panels,
  ChannelPanelContext,
  ChannelLauncherProps,
  PanelWorkspaceItem,
  PanelWorkspaceProps,
} from "../features/panels/service";
export type { PanelSplit } from "../features/panels/usePanelSplit";
export type { MarkdownProps } from "../features/messages/PluginMarkdown";
export type { MessageBodyProps } from "../features/messages/PluginMessageBody";
export type { SmallCardProps } from "../features/messages/SmallCard";
export type { ImageViewerProps } from "../features/messages/ImageViewer";
export type { Conversation } from "../features/conversation/service";
export type { ChannelMembersDialogProps } from "../bundled/channels/ChannelMembersDialog";
export type {
  ChannelGeneralAccessProps,
  GeneralAccessPolicy,
} from "../bundled/channels/ChannelGeneralAccess";
export type { MemberChange } from "../features/channel-members/administration-protocol";
export type {
  DocumentEditorProps,
  DocumentEditorHandle,
  DocumentEditorSelection,
} from "../features/messages/DocumentEditor";
export type {
  NewChatProps,
  ConversationWorkspaceProps,
  ConversationWorkspaceHandle,
  WorkspaceMessageTarget,
  WorkspaceSlots,
  WorkspaceAsideWidth,
  PageTabTarget,
  PageTabOptions,
  PageTabsProps,
  ComposerObservation,
  CompletionContext,
  CompletionQuery,
  CompletionEdit,
  CompletionSuggestion,
  CompletionResult,
  ComposerCompletionProps,
  ComposerCompletion,
  AnnotationObservation,
  ComposerAnnotation,
  ComposerAnnotator,
  ComposerAnnotatorProps,
  ComposerReplacement,
  ComposerAccessory,
  ComposerAccessoryProps,
  ComposerChip,
  ComposerChips,
  ComposerChipProps,
  ComposerResource,
  ComposerCaptureProps,
  AttachmentRenderer,
  AttachmentRendererProps,
  FileCardAction,
  FileCardComponent,
  FileCardProps,
  ComposerToolProps,
  ComposerTool,
  InlineContent,
  InlineRange,
  InlineRenderer,
  LinkRenderer,
  GutterMark,
  MessageRenderer,
  MessageAction,
  IdentityMark,
  ConversationKind,
  ComposerDefault,
  DetailsPolicy,
  DetailsPolicyContext,
  OutgoingMessage,
  SendGate,
  TargetOpener,
} from "../features/conversation/contracts";
export type { RelayData, RelaySnapshot } from "../features/relay/service";
export type {
  ArtifactSyncFilter,
  ArtifactSyncSnapshot,
  ArtifactSyncStatus,
  ArtifactSyncView,
} from "../features/relay/artifact-sync";

export type {
  Shortcuts,
  Shortcut,
  KeyBinding,
  KeymapScopeHandler,
  RegisteredShortcut,
} from "../features/shortcuts/service";

export type { CommandId, Commands } from "../features/commands/service";
export type {
  ActivePane,
  UiContext,
  UiContextSnapshot,
} from "../features/commands/ui-context";

export type {
  UnreadCapability,
  UnreadSnapshot,
  ThreadActivityItem,
  ThreadActivitySnapshot,
  ReadingHandle,
} from "../features/relay/unread";
export type { ReadTarget } from "../features/relay/read-state-model";
export type { Unread } from "../features/relay/unread-service";
export type {
  QuietAgentConversation,
  QuietAgentConversations,
  QuietAgentScope,
} from "../features/relay/quiet-agents";
export type {
  ReadMutationResult,
  ReadSyncSnapshot,
} from "../features/relay/read-state";

export type {
  Decisions,
  DecisionsAnswerable,
  DecisionProvider,
  DecisionProviderStatus,
  DecisionReply,
  DecisionQuestion,
  DecisionRequest,
  DecisionAnswer,
  DecisionFailure,
  DecisionResult,
} from "../features/decisions/service";

export type {
  Speech,
  SpeechProvider,
  SpeechProviderStatus,
  SpeechConnectRequest,
  SpeechConnectReply,
  SpeechFailure,
  ListenOptions,
  Listening,
  ListenState,
} from "../features/speech/service";

export type {
  Navigation,
  NavigationSnapshot,
  OpenResult,
  OpenFailure,
} from "../features/navigation/controller";
export type {
  NavigationToolbarControl,
  NavigationToolbarContentProps,
  NavigationToolbar,
} from "../features/navigation/toolbar";
export type {
  OpenTarget,
  NavigationScope,
  JsonValue,
} from "../features/navigation/targets";
export type {
  PageNavigation,
  PageReloadHandler,
} from "../features/navigation/service";

export type {
  Notifications,
  NotificationInput,
  NotificationCategoryDescriptor,
  NotificationGate,
  NotificationDockBadge,
} from "../features/notifications/service";

export type { VoiceRecording } from "../features/relay/voice-media";
export type {
  RecommendedCandidate,
  RecommendedSetup,
} from "../features/agents/recommended";

export type {
  Agents,
  AgentAddedTab,
  AgentAvatarSource,
  AgentHandle,
  AgentInstructions,
  AgentInstructionBlock,
  AgentInstructionBlocks,
  AgentInstructionSection,
  AgentType,
  AgentSession,
  AgentSessions,
  Delivery,
  GatewayHarnessSource,
  ModelSettings,
  NoteChange,
  PluginNote,
  RecommendedSource,
  StandaloneTurn,
  TurnResult,
} from "../features/agents/service";
export type {
  HarnessConversation,
  HarnessKit,
  HarnessPrompt,
  HarnessScope,
} from "../features/agent-harness/kit";

export type { ArtifactStorage } from "../features/artifact-storage/service";
export type { ChannelCreationErrorCode } from "../features/channel-templates/errors";
export type { ChannelCreationNames } from "../features/channel-templates/named";
export type {
  AgentExecution,
  AgentExecutionBinding,
  AgentExecutionProvider,
  AgentExecutionSession,
  AgentExecutionTarget,
} from "../features/agents/execution";
export type {
  ArtifactCollection,
  ArtifactCollectionDefinition,
  ArtifactEntry,
  ArtifactIndex,
  ArtifactPage,
  ArtifactPageQuery,
  ArtifactRevision,
  ArtifactAvailability,
  SavedArtifact,
  ArtifactImport,
} from "../features/artifact-storage/types";

export type {
  SoloNavigation,
  SoloWorkspaces,
  SoloWorkspaceSnapshot,
  SoloWorkspaceProps,
  SoloChannelGroupProps,
  SoloHeaderMenuAction,
  SoloHeaderCreateAction,
  SoloRegionBinding,
  SoloRegionSnapshot,
  SoloRegionAction,
  SoloRegionSource,
  SoloChatInput,
  SoloRegionHandle,
  SoloRegionProps,
  SoloConversationProps,
  SoloConversation,
  SoloConversationLinkProps,
  SoloCardProps,
  SoloDisclosureProps,
  SoloDraftStart,
  SoloWorkspaceCreateAction,
  SoloWorkspaceCreatePlace,
} from "../features/channel-navigation/solo-navigation-contract";

export type {
  FederatedIdentity,
  SessionSnapshot,
  AuthenticatedRequest,
} from "../features/federated-identity/service";

export type { AddedTool } from "../buzz-mcp/session-tools";
export type {
  AgentMessageDelivery,
  AgentMessageReceipt,
  QueueAgentMessage,
} from "../features/agents/message-delivery";
export type {
  BuzzClient,
  Media,
  Context as AddedToolContext,
} from "../buzz-mcp/client";
export type { Reply as AddedToolReply } from "../buzz-mcp/tools";
