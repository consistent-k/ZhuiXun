import { beforeEach, expect, it, vi } from 'vitest';

const fetchSummary = vi.hoisted(() => vi.fn());
vi.mock('@/services/workspace', () => ({ fetchWorkspaceApi: fetchSummary }));
vi.mock('@/utils/antdStatic', () => ({ staticApi: {} }));
vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
const { useWorkspacePanelStore: store, EMPTY_PANEL } = await import('@/stores/workspacePanelStore');
const state = store.getState;
const turn = (revision: number, turnId = 't') => ({
    conversationId: 'a',
    turnId,
    revision,
    status: 'completed' as const,
    tasks: [],
    sources: [],
    artifacts: [],
    changedPaths: []
});
beforeEach(() => {
    fetchSummary.mockReset();
    store.setState({ instance: 'one', panels: {}, summaries: {}, summaryErrors: {} });
});
it('删除并重开时忽略旧请求，只清除当前实例', async () => {
    store.setState({ panels: { 'two:a': EMPTY_PANEL, 'one:a': EMPTY_PANEL }, summaryErrors: { a: '失败' } });
    fetchSummary
        .mockResolvedValueOnce({ code: 0, data: [turn(8)] })
        .mockResolvedValueOnce({ code: 0, data: [turn(1)] });
    const first = state().load('a');
    state().forget('a');
    expect(state().summaryErrors).toEqual({});
    const next = state().load('a');
    await Promise.all([first, next]);
    expect(state().summaries.a).toEqual([turn(1)]);
    expect(state().panels).toEqual({ 'two:a': EMPTY_PANEL });
});
it('保留实时新增和更新的轮次，清除回滚轮次和对应文件，保留附件', async () => {
    state().receive(turn(1, 'removed'));
    state().openFile('a', { kind: 'attachment', name: 'a', attachmentId: 'f', turnId: 'removed' });
    state().openFile('a', { kind: 'workspace', name: 'b', path: 'b', turnId: 'removed' });
    fetchSummary.mockResolvedValue({ code: 0, data: [turn(1)] });
    const load = state().load('a');
    state().receive(turn(2));
    state().receive(turn(1, 'new'));
    await load;
    expect(state().summaries.a).toEqual([turn(2), turn(1, 'new')]);
    expect(state().panels['one:a'].tabs.map((t) => t.reference.kind)).toEqual(['attachment']);
});
it('实时摘要清除错误，过期失败不会覆盖更新', async () => {
    fetchSummary.mockResolvedValue({ code: 500, message: '失败' });
    await state().load('a');
    expect(state().summaryErrors.a).toBe('失败');
    const load = state().load('a');
    state().receive(turn(1));
    await load;
    expect(state().summaryErrors.a).toBe('');
});

it('释放摘要阻止迟到请求重新填充，保留文件标签', async () => {
    state().openFile('a', { kind: 'attachment', name: 'a', attachmentId: 'f' });
    state().receive(turn(1));
    fetchSummary.mockResolvedValueOnce({ code: 0, data: [turn(2)] });
    const load = state().load('a');
    state().release('a');
    await load;
    expect(state().summaries.a).toBeUndefined();
    expect(state().panels['one:a'].tabs).toHaveLength(1);
});

it('一次清空当前实例的面板和在途读取，不影响其他实例', async () => {
    store.setState({
        panels: { 'one:a': EMPTY_PANEL, 'one:b': EMPTY_PANEL, 'two:a': EMPTY_PANEL },
        summaryErrors: { b: '旧错误' }
    });
    fetchSummary.mockResolvedValueOnce({ code: 0, data: [turn(1)] });
    const pending = state().load('a');
    vi.mocked(localStorage.setItem).mockClear();
    state().forgetAll();
    await pending;
    expect(state().panels).toEqual({ 'two:a': EMPTY_PANEL });
    expect(state().summaries).toEqual({});
    expect(state().summaryErrors).toEqual({});
    expect(localStorage.setItem).toHaveBeenCalledTimes(1);
});
it('保留最近修改的 100 个面板', () => {
    for (let i = 0; i < 100; i++) state().change(String(i), (p) => p);
    state().change('0', (p) => p);
    state().change('100', (p) => p);
    expect(Object.keys(state().panels)).toHaveLength(100);
    expect(state().panels['one:0']).toBeDefined();
    expect(state().panels['one:1']).toBeUndefined();
});
