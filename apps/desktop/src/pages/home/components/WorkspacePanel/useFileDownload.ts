import type { WorkspaceFileReference } from '@zhuixun/shared';
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { SUCCESS_CODE } from '@/constant/code';
import { approveWorkspaceFileApi, downloadWorkspaceFileApi, resolveWorkspaceFileApi } from '@/services/workspace';
import { API_BASE_URL } from '@/utils/request';

/** 预览和项目文件列表分别申请单次下载，重新确认权限与文件身份。 */
export function useFileDownload(id: string, reference?: WorkspaceFileReference) {
    const { modal, message } = App.useApp();
    const downloadTask = useRef<AbortController | null>(null);
    const [downloading, setDownloading] = useState(false);
    useEffect(() => () => downloadTask.current?.abort(), []);
    const download = async (target = reference) => {
        // React 更新按钮前可能已发生第二次点击。关闭标签或切换文件后撤销本次下载的请求和确认框。
        if (downloadTask.current || !target) return;
        const controller = new AbortController();
        const { signal } = controller;
        downloadTask.current = controller;
        setDownloading(true);
        try {
            const resolved = await resolveWorkspaceFileApi(id, target, signal);
            if (signal.aborted) return;
            if (resolved.code !== SUCCESS_CODE || !resolved.data) throw new Error(resolved.message ?? '文件解析失败');
            const file = resolved.data;
            if (file.approvalRequired) {
                const allowed = await new Promise<boolean>((resolve) => {
                    const dialog = modal.confirm({
                        title: '确认下载文件',
                        content: file.name,
                        onOk: () => resolve(true),
                        onCancel: () => resolve(false),
                        afterClose: () => resolve(false)
                    });
                    signal.addEventListener(
                        'abort',
                        () => {
                            dialog.destroy();
                            resolve(false);
                        },
                        { once: true }
                    );
                });
                if (!allowed || signal.aborted) return;
                const approved = await approveWorkspaceFileApi(id, file.fileId, signal);
                if (signal.aborted) return;
                if (approved.code !== SUCCESS_CODE) throw new Error(approved.message ?? '确认失败');
            }
            const result = await downloadWorkspaceFileApi(id, file.fileId, signal);
            if (signal.aborted) return;
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error(result.message ?? '下载失败');
            const anchor = document.createElement('a');
            anchor.href = `${API_BASE_URL}${result.data.url}`;
            anchor.download = file.name;
            anchor.referrerPolicy = 'no-referrer';
            anchor.click();
            return true;
        } catch (reason) {
            if (!signal.aborted) message.error(reason instanceof Error ? reason.message : '下载失败');
        } finally {
            downloadTask.current = null;
            if (!signal.aborted) setDownloading(false);
        }
    };
    return { download, downloading };
}
