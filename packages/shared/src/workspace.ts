import type { Task } from './task';

/** 文件引用只定位资源，不授予读取权限。 */
export type WorkspaceFileReference =
    | { kind: 'attachment'; attachmentId: string; name: string; turnId?: string }
    | { kind: 'workspace'; path: string; name: string; turnId?: string; line?: number };

/** 后端持久化并广播的单轮摘要。 */
export interface WorkspaceSummary {
    conversationId: string;
    turnId: string;
    revision: number;
    status: 'running' | 'waiting' | 'completed' | 'stopped' | 'failed';
    tasks: Task[];
    sources: { id: string; name: string; url?: string; file?: WorkspaceFileReference }[];
    artifacts: WorkspaceFileReference[];
    changedPaths: string[];
}

/** 解析后的文件描述；fileId 在服务端重启后失效。 */
export interface WorkspaceFileView {
    fileId: string;
    resourceKey: string;
    reference: WorkspaceFileReference;
    name: string;
    size: number;
    version: string;
    mediaType: string;
    /** 由后端解析的文本扩展名（含点），不包含真实路径。 */
    textExtension?: string;
    preview: 'text' | 'markdown' | 'image' | 'pdf' | 'docx' | 'xlsx' | 'unsupported';
    limit: number;
    tooLarge: boolean;
    approvalRequired: boolean;
}

/** 正式成果的来源与展示信息。引用必须在原会话重新解析，不包含文件票据。 */
export interface ArtifactEntry {
    /** 可选归档标签，不参与来源文件访问决策。 */
    linkedProjectId?: string | null;
    replacementId?: string;
    id: string;
    conversationId: string;
    conversationTitle: string;
    projectId?: string;
    taskId?: string;
    turnId: string;
    updatedAt: number;
    title: string;
    favorite: boolean;
    reference: Extract<WorkspaceFileReference, { kind: 'workspace' }>;
}

export type ArtifactPatch = Partial<Pick<ArtifactEntry, 'title' | 'favorite' | 'linkedProjectId'>>;

/** 成果快照元信息不包含磁盘路径、授权或正文。 */
export interface ArtifactVersion {
    id: string;
    createdAt: number;
    source: 'register' | 'agent' | 'external' | 'baseline' | 'restore' | 'edit';
    size: number;
}

export interface ArtifactHistory {
    versions: ArtifactVersion[];
    currentText?: string;
    maxBytes: number;
    maxCount: number;
}

export type ArtifactVersionAction =
    | { action: 'list' }
    | { action: 'read'; version: string }
    | { action: 'clear'; confirmed: true; latest: string }
    | { action: 'restore'; confirmed: true; version: string }
    | { action: 'edit'; confirmed: true; version: string; text: string };
