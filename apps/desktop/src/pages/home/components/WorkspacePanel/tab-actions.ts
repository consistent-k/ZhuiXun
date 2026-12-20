import type { PanelState } from '@/stores/workspacePanelStore';

export function closeTabs(panel: PanelState, action: 'others' | 'all'): PanelState {
    if (action === 'all') return { tabs: [], active: 'summary', open: false };
    const active = panel.tabs.find((tab) => tab.id === panel.active);
    return active ? { ...panel, tabs: [active] } : panel;
}

export function moveTab(panel: PanelState, source: string, target: string): PanelState {
    const from = panel.tabs.findIndex((tab) => tab.id === source);
    const to = panel.tabs.findIndex((tab) => tab.id === target);
    if (from < 0 || to < 0 || from === to) return panel;
    const tabs = [...panel.tabs];
    const [dragged] = tabs.splice(from, 1);
    tabs.splice(to, 0, dragged);
    return { ...panel, tabs };
}
