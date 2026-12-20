import { ExclamationCircleOutlined, InboxOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { ReactNode } from 'react';

import './ContentState.css';

interface StateProps {
    title: string;
    hint?: string;
    icon?: ReactNode;
    children?: ReactNode;
}

export function EmptyState(props: StateProps) {
    return <StateContent {...props} />;
}

function StateContent({ title, hint, icon, children, failed }: StateProps & { failed?: boolean }) {
    return (
        <div className={failed ? 'content-state content-state-error' : 'content-state'}>
            <span className="content-state-icon" aria-hidden>
                {icon ?? <InboxOutlined />}
            </span>
            <div role={failed ? 'alert' : 'status'}>
                <div className="content-state-title">{title}</div>
                {hint && <div className="content-state-hint">{hint}</div>}
            </div>
            {children}
        </div>
    );
}

export function LoadingState({ title = '正在加载' }: { title?: string }) {
    return (
        <div className="content-state content-state-loading" role="status">
            <span className="content-state-ring" aria-hidden />
            {title}
        </div>
    );
}

export function LoadFailure({
    title,
    hint,
    retry,
    loading
}: Pick<StateProps, 'title' | 'hint'> & {
    retry: () => void;
    loading?: boolean;
}) {
    return (
        <StateContent title={title} hint={hint} failed icon={<ExclamationCircleOutlined />}>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => retry()}>
                重试
            </Button>
        </StateContent>
    );
}
