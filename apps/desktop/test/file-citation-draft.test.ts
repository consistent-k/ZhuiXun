import { beforeEach, expect, it, vi } from 'vitest';

import { addReferences, prepareDraft } from '@/components/WorkspaceFiles/reuse';
import { hasComposerDraft, useComposerDraftStore } from '@/stores/composerDraftStore';

const api = vi.hoisted(() => ({
    fetchArtifactsApi: vi.fn(),
    resolveWorkspaceFileApi: vi.fn(),
    readWorkspaceFileApi: vi.fn(),
    approveWorkspaceFileApi: vi.fn()
}));
vi.mock('@/services/workspace', () => api);
vi.mock('@/services/artifact-versions', () => ({ approveVersionApi: vi.fn(), fetchVersionText: vi.fn() }));
vi.mock('@/stores', () => ({ useProjectStore: { getState: () => ({ currentProjectId: 'p' }) }, useChatStore: {} }));

const entry = {
    id: 'file',
    title: '报告',
    conversationId: 'source',
    conversationTitle: '调研',
    turnId: 'turn',
    reference: { name: '报告.md' }
};
const view = { fileId: 'ticket', preview: 'markdown', name: '报告.md', version: 'v1' };
const store = useComposerDraftStore;
const signal = new AbortController().signal;
beforeEach(() => {
    store.getState().clear();
    vi.resetAllMocks();
    api.fetchArtifactsApi.mockResolvedValue({ code: 0, data: [entry] });
    api.resolveWorkspaceFileApi.mockResolvedValue({ code: 0, data: view });
    api.readWorkspaceFileApi.mockResolvedValue(new Blob(['内容']));
});

it('引用按草稿隔离，替换同一文件的选区，超限时保留整个旧草稿', () => {
    addReferences('a', [entry]);
    addReferences('a', [{ ...entry, excerpt: '内容' }]);
    const draft = store.getState().drafts.a;
    expect(hasComposerDraft(draft)).toBe(true);
    expect(draft.citations).toHaveLength(1);
    expect(draft.citations?.[0].excerpt).toBe('内容');
    expect(store.getState().drafts.b).toBeUndefined();
    expect(() =>
        addReferences(
            'a',
            Array.from({ length: 10 }, (_, i) => ({ id: String(i), title: '文件' }))
        )
    ).toThrow('10');
    expect(store.getState().drafts.a).toBe(draft);
});
it('对话引用从来源会话读取并复核，不把临时票据复制给模型', async () => {
    const prompt = await prepareDraft([entry], '总结', vi.fn(), signal);
    expect(prompt).toContain('内容');
    expect(prompt).not.toContain('ticket');
    expect(api.readWorkspaceFileApi).toHaveBeenCalledTimes(2);
    expect(api.readWorkspaceFileApi).toHaveBeenCalledWith('source', 'ticket', signal);
});
it('用户取消确认时不读取正文', async () => {
    api.resolveWorkspaceFileApi.mockResolvedValue({ code: 0, data: { ...view, approvalRequired: true } });
    await expect(prepareDraft([entry], '总结', async () => false, signal)).rejects.toThrow('取消');
    expect(api.readWorkspaceFileApi).not.toHaveBeenCalled();
    expect(api.approveWorkspaceFileApi).not.toHaveBeenCalled();
});
it('核对任务期间内容变化会中止启动', async () => {
    await expect(
        prepareDraft([entry], '总结', vi.fn(), signal, async (prompt) => {
            expect(prompt).toContain('内容');
            api.readWorkspaceFileApi.mockResolvedValue(new Blob(['新内容']));
            return true;
        })
    ).rejects.toThrow('已变化');
});
it('对话和任务引用分别限制正文长度和完整目标长度', async () => {
    api.readWorkspaceFileApi.mockResolvedValue(new Blob(['文'.repeat(12000)]));
    await expect(prepareDraft([entry], '总结', vi.fn(), signal, async () => true)).rejects.toThrow('12000');
    api.readWorkspaceFileApi.mockResolvedValue(new Blob(['文'.repeat(64001)]));
    await expect(prepareDraft([entry], '总结', vi.fn(), signal)).rejects.toThrow('64000');
});
