import type { WorkspaceFileReference } from '@zhuixun/shared';
import { Drawer, Alert } from 'antd';

import { FileTurnContext, StandalonePreview } from '@/pages/home/components/WorkspacePanel/file-reference';
import { FilePreview } from '@/pages/home/components/WorkspacePanel/FilePreview';
import useStyles from '@/pages/home/components/WorkspacePanel/styles';

export default function FileDrawer({
    id,
    preview,
    onClose
}: {
    id: string;
    preview: WorkspaceFileReference;
    onClose: () => void;
}) {
    const { styles, cx } = useStyles();
    return (
        <Drawer open title="交付预览" size="large" onClose={onClose}>
            <div className={cx(styles.toString(), 'chat-workspace')} style={{ height: '100%' }}>
                <Alert.ErrorBoundary>
                    <StandalonePreview.Provider value>
                        <FileTurnContext.Provider value={preview.turnId}>
                            <FilePreview
                                id={id}
                                tab={{
                                    id:
                                        'delivery:' +
                                        preview.turnId +
                                        ':' +
                                        (preview.kind === 'workspace' ? preview.path : preview.attachmentId),
                                    reference: preview
                                }}
                                changed=""
                            />
                        </FileTurnContext.Provider>
                    </StandalonePreview.Provider>
                </Alert.ErrorBoundary>
            </div>
        </Drawer>
    );
}
