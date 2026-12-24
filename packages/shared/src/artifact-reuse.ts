/** 模板仅保存可重新解析的成果 ID 和用户要求，不保存内容、选区或审批票据。 */
export interface ArtifactTemplate {
    id: string;
    name: string;
    instruction: string;
    artifactIds: string[];
    projectId?: string;
}
export type ArtifactTemplateInput = Omit<ArtifactTemplate, 'id'>;
