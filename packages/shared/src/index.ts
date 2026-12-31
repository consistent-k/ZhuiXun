/**
 * @zhuixun/shared —— 前后端共享的 HTTP 契约类型（纯类型，零运行时、零依赖）。
 * 仅收「跨 HTTP、两端本就该一字不差」的 DTO；后端内部 domain / 落盘类型不在此列。
 */
export type { ApiResponse } from './response';
export type {
    AskUserQuestionOption,
    AskUserQuestion,
    AskUserQuestionInput,
    AskUserQuestionAnswer,
    AskUserQuestionOutput
} from './interaction';
export type { CompactionMarker, CompactionMetadata } from './compaction';
export type {
    CommandDetail,
    CommandExpandResult,
    CommandPartData,
    CommandSummary,
    CommandUpsertInput
} from './command';
export type { Task, TaskStatus } from './task';
export type {
    AutomationCreateRequest,
    AutomationDispatchStatus,
    AutomationEvent,
    AutomationKind,
    AutomationLifecycleStatus,
    AutomationRunOutcome,
    AutomationRunView,
    AutomationSchedule,
    AutomationUpdateRequest,
    AutomationView
} from './automation';
export type { JobCreateRequest, JobStatus, JobView } from './job';
export type {
    GoalArmRequest,
    GoalStatus,
    GoalView,
    TaskCenterView,
    GoalDetail,
    GoalProgress,
    GoalLimits,
    GoalOptions,
    GoalRound
} from './goal';
export type { DeliveryDeferReason, SessionEvent, SessionEventSource, SessionTurnOutcome } from './session';
export type { ToolLabelItem } from './tool';
export type { AttachmentFailure, RetryNotice, TurnStopReason } from './turn';
export type { HookAuditEntry, HookEventName, HooksStatus, HooksView } from './hooks';
export type {
    MemoryManifestItem,
    MemoryOverview,
    MemoryProjectSummary,
    MemoryRecord,
    MemoryScope,
    MemoryType
} from './memory';
export type {
    ApprovalMode,
    BaselineSource,
    BashRule,
    PermissionData,
    PermissionRuleSet,
    PolicyDecision,
    PolicyDecisionKind,
    PolicyEvaluateResult,
    PolicyRulesView,
    PolicySource,
    RememberResult,
    RememberScope,
    WriteRule
} from './permission';
export type {
    MarketInstallResult,
    MarketSearchResult,
    MarketSkillCard,
    MarketSkillDetail,
    MarketVersion,
    SkillHubSecurity,
    SkillHubSecurityReport,
    SkillHubSecurityStatus
} from './skillhub';
export type { ModelMeta, ModelConfigView, ReasoningEffort, ProviderKind, ProviderView } from './model';
export type { AgentMode, AppSettingsView, AppSettingsPatch } from './app';
export type { PersonaConfigView, PersonaCreateInput, PersonaKind, PersonaUpdateInput, PersonaView } from './persona';
export type {
    WebApprovalPolicy,
    WebSettingsPatch,
    WebSettingsView,
    SearchKind,
    SearchMapping,
    SearchProviderView,
    SearchSettingsView,
    SearchSettingsInput
} from './web';
export type {
    ArtifactVersion,
    ArtifactHistory,
    ArtifactVersionAction,
    ArtifactEntry,
    ArtifactPatch,
    WorkspaceFileReference,
    WorkspaceSummary,
    WorkspaceFileView
} from './workspace';

export type {
    ConnectorApp,
    ConnectorField,
    ConnectorConnection,
    ConnectorStatus,
    ConnectorConnectInput
} from './connector';

export type { SkillSource, SkillListItem, SkillDetail, SkillUpsertBody } from './skill';

export type {
    MCPTransport,
    MCPAuthType,
    MCPServerStatusType,
    MCPServerOAuthView,
    MCPServerOAuthInput,
    MCPServerUpsertInput,
    MCPServerItem,
    MCPToolItem
} from './mcp';

export type { ProjectDetail, ProjectMeta, ProjectRoot, ProjectUpsertInput } from './project';
export type {
    ConversationExportPackage,
    ConversationMeta,
    ConversationSearchHit,
    RewindPreview,
    ConversationOrigin,
    ConversationSaveResult
} from './conversation';
export type {
    ChannelItem,
    ChannelMessageEvent,
    ChannelStatus,
    ChannelsSettings,
    QrStartResult,
    QrStatusResult
} from './channel';
export type { AgentProfile, AgentRun, AgentProgressEvent } from './delegation';

export type { ExecutionUsage } from './execution';
export type { SandboxStatus } from './sandbox';
export type { DeliveryDecision, DeliveryRequest, DeliveryCheck } from './delivery';

/** 仅回传环境变量名与空占位状态。 */
export interface EnvKeysView {
    keys: string[];
    pendingKeys: string[];
}
