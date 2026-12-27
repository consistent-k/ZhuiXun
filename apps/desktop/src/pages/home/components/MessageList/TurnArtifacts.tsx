import { useChatStore } from '@/stores';
import { useWorkspacePanelStore } from '@/stores/workspacePanelStore';

import { FileReference } from '../WorkspacePanel/FileReference';

import { registeredFiles } from './turn-artifacts';

export function TurnArtifacts({ turnId }: { turnId: string }) {
    const id = useChatStore((state) => state.currentConversationId);
    const summary = useWorkspacePanelStore((state) =>
        id ? state.summaries[id]?.find((turn) => turn.turnId === turnId) : undefined
    );
    const files = registeredFiles(summary, id, turnId);
    if (!files.length) return null;
    return (
        <div className="turn-artifacts">
            {files.map((file) => (
                <FileReference delivery key={file.path} reference={file} />
            ))}
        </div>
    );
}
